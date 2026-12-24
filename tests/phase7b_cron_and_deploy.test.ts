import fsSync from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runPreflightChecks } from "../scripts/preflight-check.js";
import type {
  D1DatabaseLike,
  D1PreparedStatementLike,
  R2BucketLike,
} from "../src/adapters/cloudflare/d1-repositories.js";
import { createCloudflareStoragePorts } from "../src/adapters/cloudflare/d1-repositories.js";
import { createLocalStoragePorts } from "../src/adapters/local/local-repositories.js";
import * as gmailSyncMod from "../src/outreach/gmail-sync.js";
import { handleScheduledCron } from "../src/worker/cron.js";
import type { WorkerEnv } from "../src/worker/types.js";

function makeMigratedFakeD1(): D1DatabaseLike {
  const db = new DatabaseSync(":memory:");
  const migrationsDir = path.resolve(process.cwd(), "migrations");
  const files = fsSync
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const f of files) {
    db.exec(fsSync.readFileSync(path.join(migrationsDir, f), "utf-8"));
  }

  const makeStmt = (sql: string, bound: unknown[] = []): D1PreparedStatementLike => ({
    bind(...params: unknown[]) {
      return makeStmt(sql, params);
    },
    async first<T = Record<string, unknown>>() {
      const row = db
        .prepare(sql)
        .get(...(bound as Array<string | number | Uint8Array | null>)) as T | undefined;
      return row ?? null;
    },
    async all<T = Record<string, unknown>>() {
      const rows = db
        .prepare(sql)
        .all(...(bound as Array<string | number | Uint8Array | null>)) as T[];
      return { results: rows, success: true };
    },
    async run() {
      const res = db
        .prepare(sql)
        .run(...(bound as Array<string | number | Uint8Array | null>));
      return { success: true, meta: { changes: Number(res.changes ?? 0) } };
    },
  });

  return {
    prepare(sql: string) {
      return makeStmt(sql, []);
    },
    async batch(statements: D1PreparedStatementLike[]) {
      const out: Array<{ results?: Record<string, unknown>[]; success: boolean; meta?: { changes?: number } }> = [];
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const s of statements) {
          const res = await s.run();
          out.push({ success: true, meta: res.meta });
        }
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
      return out;
    },
  };
}

function makeFakeR2(): R2BucketLike {
  const store = new Map<string, Uint8Array>();
  return {
    async put(key: string, value: ArrayBuffer | Uint8Array | string) {
      const bytes =
        typeof value === "string"
          ? new TextEncoder().encode(value)
          : value instanceof Uint8Array
            ? value
            : new Uint8Array(value);
      store.set(key, bytes);
    },
    async get(key: string) {
      const bytes = store.get(key);
      if (!bytes) return null;
      return {
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          },
        }),
        arrayBuffer: async () => bytes.slice().buffer,
        size: bytes.byteLength,
        httpMetadata: { contentType: "application/octet-stream" },
      };
    },
    async list() {
      return { objects: [] };
    },
    async delete(key: string) {
      store.delete(key);
    },
  };
}

function makeBaseEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    DB: makeMigratedFakeD1(),
    ARTIFACTS_BUCKET: makeFakeR2(),
    OPERATOR_EMAIL: "op@agency.co.za",
    SESSION_HMAC_SECRET: "session-secret-123",
    RUNNER_CALLBACK_SECRET: "runner-secret-123",
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    GOOGLE_OAUTH_CLIENT_ID: "client-id",
    GOOGLE_OAUTH_CLIENT_SECRET: "client-secret",
    ...overrides,
  };
}

describe("Phase 7B — Worker scheduled() Cron & Deploy Gate", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reclaims stale running jobs AND runs runGmailInboxSyncTick", async () => {
    const env = makeBaseEnv();
    const ports = createCloudflareStoragePorts(env);
    const op = await ports.operators.ensureDefaultOperator(env.OPERATOR_EMAIL);
    const job = await ports.jobs.create({
      operatorId: op.id,
      leadId: null,
      auditId: null,
      jobType: "full_deep_audit",
      runner: "github_actions",
      payloadJson: JSON.stringify({ url: "https://stale.co.za" }),
    });
    const pastIso = new Date(Date.now() - 120_000).toISOString();
    await ports.jobs.claimLease(job.id, pastIso, pastIso);

    const syncSpy = vi.spyOn(gmailSyncMod, "runGmailInboxSyncTick").mockResolvedValue({
      connectionsChecked: 1,
      sentDetected: 0,
      draftsDiscarded: 0,
      repliesDetected: 0,
      bouncesDetected: 0,
      oooIgnored: 0,
      campaignsPaused: 0,
      httpSubrequests: 2,
      errors: [],
    });
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    await handleScheduledCron(env);

    expect(syncSpy).toHaveBeenCalledTimes(1);
    const reloaded = await ports.jobs.getById(job.id);
    expect(reloaded?.status).toBe("queued");
    expect(logSpy).toHaveBeenCalled();
  });

  it("isolates a Gmail sync failure cleanly without throwing out of scheduled()", async () => {
    const env = makeBaseEnv();
    vi.spyOn(gmailSyncMod, "runGmailInboxSyncTick").mockRejectedValue(
      new Error("Gmail API 503 unavailable"),
    );
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(handleScheduledCron(env)).resolves.toBeUndefined();
    expect(errSpy).toHaveBeenCalledWith(
      expect.stringContaining("[Worker Cron ERROR] Gmail API 503 unavailable"),
    );
  });

  it("skips cleanly with a warning log when TOKEN_ENCRYPTION_KEY is missing", async () => {
    const env = makeBaseEnv({ TOKEN_ENCRYPTION_KEY: undefined });
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const syncSpy = vi.spyOn(gmailSyncMod, "runGmailInboxSyncTick");

    await expect(handleScheduledCron(env)).resolves.toBeUndefined();
    expect(syncSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("TOKEN_ENCRYPTION_KEY"),
    );
  });

  it("runPreflightChecks({ strictDeploy: true }) fails on REPLACE_WITH_D1_DATABASE_ID while default passes with warning", async () => {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "magnify-preflight-"));
    try {
      const realWrangler = JSON.parse(
        await fsp.readFile(path.resolve(process.cwd(), "wrangler.jsonc"), "utf-8"),
      ) as { d1_databases: Array<{ database_id?: string }> };
      realWrangler.d1_databases[0]!.database_id = "REPLACE_WITH_D1_DATABASE_ID";
      await fsp.writeFile(path.join(tmp, "wrangler.jsonc"), JSON.stringify(realWrangler, null, 2));
      await fsp.cp(path.resolve(process.cwd(), "migrations"), path.join(tmp, "migrations"), { recursive: true });

      const defaultRes = await runPreflightChecks({ cwd: tmp });
      expect(defaultRes.wranglerValid).toBe(true);
      expect(defaultRes.warnings.some((w) => w.includes("REPLACE_WITH_D1_DATABASE_ID"))).toBe(true);

      const strictRes = await runPreflightChecks({ cwd: tmp, strictDeploy: true });
      expect(strictRes.passed).toBe(false);
      expect(strictRes.errors.some((e) => e.includes("REPLACE_WITH_D1_DATABASE_ID"))).toBe(true);
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("createLocalStoragePorts is idempotent across repeated startups on the same SQLite DB", async () => {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "magnify-local-mig-"));
    try {
      const dbPath = path.join(tmp, "magnify.db");
      const outDir = path.join(tmp, "output");
      await createLocalStoragePorts({ dbPath, outputDir: outDir });
      // Second startup on existing DB must not throw duplicate column name: heartbeat_at
      const ports2 = await createLocalStoragePorts({ dbPath, outputDir: outDir });
      const op = await ports2.operators.ensureDefaultOperator("op@local.test");
      expect(op.email).toBe("op@local.test");
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
    }
  });
});
