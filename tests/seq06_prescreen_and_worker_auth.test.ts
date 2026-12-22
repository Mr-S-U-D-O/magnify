/**
 * Sequence 06 — PSI leanFieldsProjection, Cloudflare Worker Entrypoint & Single-Operator Auth Gate.
 */
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import type { D1DatabaseLike, D1PreparedStatementLike } from "../src/adapters/cloudflare/d1-repositories.js";
import { buildPageSpeedApiUrl } from "../src/modules/pagespeed.js";
import {
  createSessionCookieValue,
  verifySessionCookieValue,
} from "../src/server/middleware/operator-auth.js";
import worker from "../src/worker/index.js";

function makeFakeD1(): D1DatabaseLike {
  const db = new DatabaseSync(":memory:");
  const migDir = path.resolve(process.cwd(), "migrations");
  for (const file of fsSync.readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort()) {
    db.exec(fsSync.readFileSync(path.join(migDir, file), "utf-8"));
  }
  const wrapStmt = (sql: string, bound: unknown[] = []): D1PreparedStatementLike => ({
    bind: (...values: unknown[]) => wrapStmt(sql, values),
    all: async <T = Record<string, unknown>>() => ({
      results: db.prepare(sql).all(...(bound as never[])) as T[],
    }),
    first: async <T = Record<string, unknown>>() =>
      (db.prepare(sql).get(...(bound as never[])) as T | undefined) ?? null,
    run: async () => {
      const res = db.prepare(sql).run(...(bound as never[]));
      return { meta: { changes: Number(res.changes ?? 0) } };
    },
  });
  return {
    prepare: (sql: string) => wrapStmt(sql),
    batch: async (stmts) => {
      const out: Array<{ meta?: { changes?: number } }> = [];
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const s of stmts) out.push(await s.run());
        db.exec("COMMIT");
        return out;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

function makeFakeR2() {
  return {
    put: async () => ({}),
    get: async () => null,
    list: async () => ({ objects: [] }),
    delete: async () => {},
  };
}

describe("Seq06 — PSI leanFieldsProjection", () => {
  it("builds a PageSpeed API v5 URL with fields= projection when leanFieldsProjection is true", () => {
    const url = buildPageSpeedApiUrl("https://acme.co.za", "mobile", {
      leanFieldsProjection: true,
    });
    const parsed = new URL(url);
    const fields = parsed.searchParams.get("fields");
    expect(fields).toBeTruthy();
    expect(fields).toContain("lighthouseResult.categories");
    expect(fields).toContain("largest-contentful-paint");
  });
});

describe("Seq06 — Static Worker Bundle Isolation", () => {
  it("src/worker/index.ts transitively imports zero playwright, node:fs, or @hono/node-server modules", async () => {
    const visited = new Set<string>();
    const forbidden: string[] = [];

    async function walk(filePath: string) {
      const abs = path.resolve(filePath);
      if (visited.has(abs)) return;
      visited.add(abs);

      let content: string;
      try {
        content = await fs.readFile(abs, "utf-8");
      } catch {
        return;
      }

      const importRe = /(?:import|export)\s+(?:[^"']*?\s+from\s+)?["']([^"']+)["']/g;
      let m: RegExpExecArray | null;
      while ((m = importRe.exec(content)) !== null) {
        const spec = m[1]!;
        if (
          spec.includes("playwright") ||
          spec.includes("@hono/node-server") ||
          spec === "node:fs" ||
          spec.startsWith("node:fs/")
        ) {
          forbidden.push(`${path.relative(process.cwd(), abs)} -> ${spec}`);
        } else if (spec.startsWith(".")) {
          const tsPath = path.resolve(path.dirname(abs), spec.replace(/\.js$/, ".ts"));
          await walk(tsPath);
        }
      }
    }

    await walk(path.resolve(process.cwd(), "src/worker/index.ts"));
    expect(forbidden).toEqual([]);
  });
});

describe("Seq06 — Single-Operator Auth Gate & Route Perimeter", () => {
  const env = {
    DB: makeFakeD1(),
    ARTIFACTS_BUCKET: makeFakeR2(),
    OPERATOR_EMAIL: "owner@agency.co.za",
    SESSION_HMAC_SECRET: "super-secret-hmac-key-32-chars-min",
    RUNNER_CALLBACK_SECRET: "runner-secret-key",
    GOOGLE_OAUTH_CLIENT_ID: "client-id",
    GOOGLE_OAUTH_CLIENT_SECRET: "client-secret",
  };

  it("blocks unauthenticated /api/leads with 401, allows valid session cookie, and rejects cross-origin CSRF", async () => {
    const unauth = await worker.fetch(new Request("https://mag.workers.dev/api/leads"), env);
    expect(unauth.status).toBe(401);

    const badCookie = await createSessionCookieValue("stranger@evil.com", env.SESSION_HMAC_SECRET);
    const wrongUser = await worker.fetch(
      new Request("https://mag.workers.dev/api/leads", {
        headers: { Cookie: `mag_session=${badCookie}` },
      }),
      env,
    );
    expect(wrongUser.status).toBe(403);

    const goodCookie = await createSessionCookieValue(env.OPERATOR_EMAIL, env.SESSION_HMAC_SECRET);
    const verified = await verifySessionCookieValue(goodCookie, env.SESSION_HMAC_SECRET);
    expect(verified?.email).toBe(env.OPERATOR_EMAIL);

    const authed = await worker.fetch(
      new Request("https://mag.workers.dev/api/leads", {
        headers: { Cookie: `mag_session=${goodCookie}` },
      }),
      env,
    );
    expect(authed.status).toBe(200);

    const csrfBlocked = await worker.fetch(
      new Request("https://mag.workers.dev/api/leads", {
        method: "POST",
        headers: {
          Cookie: `mag_session=${goodCookie}`,
          Origin: "https://evil.example",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ url: "https://example.com" }),
      }),
      env,
    );
    expect(csrfBlocked.status).toBe(403);
  });

  it("allows unauthenticated public capability routes (/t/o/* and /r/*)", async () => {
    const pixel = await worker.fetch(
      new Request("https://mag.workers.dev/t/o/tok123.gif"),
      env,
    );
    expect(pixel.status).toBe(200);
    expect(pixel.headers.get("content-type")).toBe("image/gif");

    const microsite = await worker.fetch(
      new Request("https://mag.workers.dev/r/unknownslug"),
      env,
    );
    expect(microsite.status).toBe(404);
  });
});
