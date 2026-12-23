import fsSync from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { runPreflightChecks } from "../scripts/preflight-check.js";
import {
  createCloudflareStoragePorts,
  R2ArtifactStore,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
} from "../src/adapters/cloudflare/d1-repositories.js";
import { createSessionCookieValue } from "../src/server/middleware/operator-auth.js";
import { createSignedUnsubscribeToken } from "../src/server/routes/tracking-and-unsub.js";
import { buildSynthesizedReportFromD1 } from "../src/worker/d1-report-fallback.js";
import worker, { type WorkerEnv } from "../src/worker/index.js";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeTestEnv(overrides: Partial<WorkerEnv> = {}) {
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
  const DB: D1DatabaseLike = {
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

  const store = new Map<string, { data: Uint8Array; contentType?: string }>();
  const ARTIFACTS_BUCKET = {
    put: async (
      key: string,
      value: ArrayBuffer | ArrayBufferView | string,
      options?: { httpMetadata?: { contentType?: string } },
    ) => {
      const bytes =
        typeof value === "string"
          ? new TextEncoder().encode(value)
          : value instanceof ArrayBuffer
            ? new Uint8Array(value)
            : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      store.set(key, { data: bytes, contentType: options?.httpMetadata?.contentType });
    },
    get: async (key: string) => {
      const hit = store.get(key);
      if (!hit) return null;
      const copy = hit.data.buffer.slice(
        hit.data.byteOffset,
        hit.data.byteOffset + hit.data.byteLength,
      ) as ArrayBuffer;
      return {
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(copy));
            controller.close();
          },
        }),
        size: hit.data.byteLength,
        arrayBuffer: async () => copy,
        httpMetadata: { contentType: hit.contentType },
      };
    },
    list: async (opts?: { prefix?: string; cursor?: string }) => ({
      objects: Array.from(store.keys())
        .filter((k) => !opts?.prefix || k.startsWith(opts.prefix))
        .map((key) => ({ key })),
      truncated: false,
    }),
    delete: async (keys: string | string[]) => {
      for (const k of Array.isArray(keys) ? keys : [keys]) store.delete(k);
    },
  };

  const env: WorkerEnv = {
    DB,
    ARTIFACTS_BUCKET,
    OPERATOR_EMAIL: "op@agency.co.za",
    SESSION_HMAC_SECRET: "secret-123\n",
    RUNNER_CALLBACK_SECRET: "runner-secret-32-chars",
    TOKEN_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    ...overrides,
  };
  return { env, store };
}

describe("Phase 6B — Worker Control Plane, Auth, Parity & R2 Streaming", () => {
  it("1. Auth trims trailing newline on SESSION_HMAC_SECRET, enforces POST logout CSRF, and supports SESSION_HMAC_SECRET_PREVIOUS (R3-07)", async () => {
    const { env } = makeTestEnv({
      SESSION_HMAC_SECRET: "secret-new\n",
      SESSION_HMAC_SECRET_PREVIOUS: "secret-old",
    });

    const cookieNew = await createSessionCookieValue("op@agency.co.za", "secret-new");
    const okRes = await worker.fetch(
      new Request("https://mag.workers.dev/api/system/status", {
        headers: { Cookie: `mag_session=${cookieNew}` },
      }),
      env,
    );
    expect(okRes.status).toBe(200);

    // GET /auth/google/logout renders confirmation form and does NOT clear cookie
    const getLogout = await worker.fetch(
      new Request("https://mag.workers.dev/auth/google/logout", {
        headers: { Cookie: `mag_session=${cookieNew}` },
      }),
      env,
    );
    expect(getLogout.status).toBe(200);
    expect(getLogout.headers.get("set-cookie")).toBeNull();
    expect(await getLogout.text()).toContain('method="POST"');

    // POST /auth/google/logout clears cookie
    const postLogout = await worker.fetch(
      new Request("https://mag.workers.dev/auth/google/logout", {
        method: "POST",
        headers: { Cookie: `mag_session=${cookieNew}` },
      }),
      env,
    );
    expect(postLogout.status).toBe(200);
    expect(postLogout.headers.get("set-cookie")).toContain("Max-Age=0");

    // Previous secret verifies older session cookie and unsubscribe token
    const cookieOld = await createSessionCookieValue("op@agency.co.za", "secret-old");
    const rotatedRes = await worker.fetch(
      new Request("https://mag.workers.dev/api/system/status", {
        headers: { Cookie: `mag_session=${cookieOld}` },
      }),
      env,
    );
    expect(rotatedRes.status).toBe(200);

    const oldUnsubTok = await createSignedUnsubscribeToken(
      {
        leadId: "lead-1",
        contactId: "c-1",
        email: "lead@example.co.za",
        operatorId: "op-1",
      },
      "secret-old",
    );
    const unsubRes = await worker.fetch(
      new Request(`https://mag.workers.dev/unsubscribe/${oldUnsubTok}`),
      env,
    );
    expect(unsubRes.status).toBe(200);
  });

  it("2. Worker validates blocklist domains, persists agencyEmail in branding, scrubs secrets in onError, and sanitizes Content-Disposition (R1-14, R3-05, R3-07)", async () => {
    const { env } = makeTestEnv({ GEMINI_API_KEY: "super-secret-gemini-key-999" });
    const cookie = await createSessionCookieValue("op@agency.co.za", "secret-123");

    const badBlock = await worker.fetch(
      new Request("https://mag.workers.dev/api/blocklist", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `mag_session=${cookie}`,
        },
        body: JSON.stringify({ domain: "not a domain!!!" }),
      }),
      env,
    );
    expect(badBlock.status).toBe(400);

    const putBrand = await worker.fetch(
      new Request("https://mag.workers.dev/api/branding", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Cookie: `mag_session=${cookie}`,
        },
        body: JSON.stringify({
          agencyName: "Cape Growth",
          agencyEmail: "hello@capegrowth.co.za",
        }),
      }),
      env,
    );
    expect(putBrand.status).toBe(200);
    const putJson = (await putBrand.json()) as { branding: { agencyEmail: string } };
    expect(putJson.branding.agencyEmail).toBe("hello@capegrowth.co.za");

    const getBrand = await worker.fetch(
      new Request("https://mag.workers.dev/api/branding", {
        headers: { Cookie: `mag_session=${cookie}` },
      }),
      env,
    );
    expect(getBrand.status).toBe(200);
    const getJson = (await getBrand.json()) as { branding: { agencyEmail: string } };
    expect(getJson.branding.agencyEmail).toBe("hello@capegrowth.co.za");

    // Trigger an unexpected exception in onError (bad DB prepare) and verify generic 500 without secret leak
    const brokenEnv: WorkerEnv = {
      ...env,
      DB: {
        prepare: () => {
          throw new Error("Boom with super-secret-gemini-key-999");
        },
      },
    };
    const errRes = await worker.fetch(
      new Request("https://mag.workers.dev/api/system/status", {
        headers: { Cookie: `mag_session=${cookie}` },
      }),
      brokenEnv,
    );
    expect(errRes.status).toBe(500);
    const errBody = await errRes.text();
    expect(errBody).toContain("Internal server error");
    expect(errBody).not.toContain("super-secret-gemini-key-999");

    // Content-Disposition filename sanitization on artifact download
    const ports = createCloudflareStoragePorts(env);
    const op = await ports.operators.ensureDefaultOperator("op@agency.co.za");
    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: 'bad"domain.co.za',
      normalizedUrl: "https://acme.co.za/",
      sourceType: "manual",
    });
    const audit = await ports.audits.create({
      leadId: lead.id,
      tier: "full_deep",
      status: "completed",
      publicSlug: "acme-slug-1234",
    });
    await ports.artifacts.put(`audits/${audit.id}/brief_pdf.pdf`, new Uint8Array([37, 80, 68, 70]), "application/pdf");

    const pdfRes = await worker.fetch(
      new Request(`https://mag.workers.dev/api/audits/${audit.publicSlug}/brief/pdf`, {
        headers: { Cookie: `mag_session=${cookie}` },
      }),
      env,
    );
    expect(pdfRes.status).toBe(200);
    const cd = pdfRes.headers.get("content-disposition") ?? "";
    expect(cd).not.toContain('bad"domain');
  });

  it("3. Batch deduplicates registrable domains and continues when GitHub dispatch fails on one item (R3-03)", async () => {
    const { env } = makeTestEnv({
      GH_DISPATCH_PAT: "ghp_test",
      GH_REPO_OWNER: "agency",
      GH_REPO_NAME: "magnify",
    });
    const cookie = await createSessionCookieValue("op@agency.co.za", "secret-123");

    let dispatchCount = 0;
    globalThis.fetch = (async () => {
      dispatchCount += 1;
      if (dispatchCount === 1) {
        return new Response("Unprocessable Entity", { status: 422 });
      }
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    const res = await worker.fetch(
      new Request("https://mag.workers.dev/api/audits/batch", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `mag_session=${cookie}`,
        },
        body: JSON.stringify({
          leads: [
            { url: "https://www.acme.co.za" },
            { url: "https://shop.acme.co.za/about" },
            { url: "https://second-rival.co.za" },
          ],
        }),
      }),
      env,
    );
    expect(res.status).toBe(202);
    const json = (await res.json()) as {
      skippedDuplicates: number;
      jobs: Array<{ domain: string }>;
      errors?: Array<{ domain: string }>;
    };
    expect(json.skippedDuplicates).toBe(1);
    expect(json.jobs).toHaveLength(1);
    expect(json.jobs[0]?.domain).toBe("second-rival.co.za");
    expect(json.errors).toHaveLength(1);
    expect(json.errors![0]?.domain).toBe("acme.co.za");
  });

  it("4. Worker provides rerun, dual-narrative, resynthesize parity, honest D1 fallback, and R2ArtifactStore.getStream (R1-09, R3-10, R5-08)", async () => {
    const { env } = makeTestEnv();
    const cookie = await createSessionCookieValue("op@agency.co.za", "secret-123");
    const ports = createCloudflareStoragePorts(env);
    const op = await ports.operators.ensureDefaultOperator("op@agency.co.za");
    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "parity.co.za",
      normalizedUrl: "https://parity.co.za/",
      sourceType: "manual",
    });
    const audit = await ports.audits.create({
      leadId: lead.id,
      tier: "full_deep",
      status: "completed",
      publicSlug: "parity-co-za-12345678",
      v3HealthScore: 58,
    });
    await ports.leads.setLatestAudit(lead.id, audit.id, 58, "slow_funnel");

    // Honest D1 fallback when full_json is absent
    const fallback = buildSynthesizedReportFromD1(lead, audit, []);
    expect(fallback.reconstructedFromSummary).toBe(true);
    expect(fallback.stage1.modules.browserRecon.status).toBe("insufficient_data");
    expect(fallback.stage3.pageGapDiff.status).toBe("insufficient_data");

    // Seed full_json in R2
    const fullReport = {
      schemaVersion: "3.0.0",
      generatedAt: "2026-06-01T10:00:00.000Z",
      stage1: {
        target: { registrableDomain: "parity.co.za", normalizedUrl: "https://parity.co.za/" },
        healthScore: { overallScore: 58, confidence: "medium" },
      },
      stage4: {
        bundle: {
          prospectDomain: "parity.co.za",
          normalizedUrl: "https://parity.co.za/",
          targetQuery: "plumber",
          country: "za",
          healthScore: {
            overallScore: 58,
            confidence: "medium",
            availableWeightPercent: 100,
            pillarScores: {},
            excludedSignals: [],
          },
          verifiedFacts: {
            speed: { mobilePerformance: 48, topCulprits: [] },
            securityAndEmail: { dmarcStatus: "missing", missingSecurityHeaders: [] },
            onPageAndAi: { schemaTypes: [], blockedAiBots: [] },
            serpAndCompetitors: {
              googleRank: null,
              bingRank: null,
              googleLocalPackMentioned: false,
              competitorMatrix: [],
              missingMoneyPages: [],
            },
          },
          unavailableSignals: [],
        },
        dualNarrative: {
          source: "deterministic_fallback",
          brief: {
            coverHeadline: "Old Headline",
            brandSnapshot: "Old brand",
            executiveVerdict: "Old verdict",
            competitorTakeaway: "Old takeaway",
            topThreeFixes: [
              {
                id: "f1",
                priority: "HIGH",
                roadmapPhase: "days_1_30",
                pillarLabel: "Speed",
                effort: "1 hr",
                impactScore: 8,
                effortScore: 3,
                title: "Fix 1",
                whatWeFound: "Slow",
                whyItMatters: "Leads drop",
                steps: ["Step 1", "Step 2"],
              },
              {
                id: "f2",
                priority: "HIGH",
                roadmapPhase: "days_1_30",
                pillarLabel: "SEO",
                effort: "1 hr",
                impactScore: 7,
                effortScore: 3,
                title: "Fix 2",
                whatWeFound: "No schema",
                whyItMatters: "Rankings",
                steps: ["Step 1", "Step 2"],
              },
              {
                id: "f3",
                priority: "QUICK_WIN",
                roadmapPhase: "days_1_30",
                pillarLabel: "Security",
                effort: "10 min",
                impactScore: 7,
                effortScore: 2,
                title: "Fix 3",
                whatWeFound: "No DMARC",
                whyItMatters: "Deliverability",
                steps: ["Step 1", "Step 2"],
              },
            ],
            dossierBridgeTeaser: "More inside",
          },
          dossier: {
            executiveSummary: "Summary",
            keyTakeaways: ["T1", "T2", "T3"],
            uxTeardownNarrative: "UX",
            speedNarrative: "Speed",
            onlineActivityNarrative: "Activity",
            competitorShowdownNarrative: "Competitors",
            technicalAndAiNarrative: "Tech",
            buyerDemandNarrative: "Demand",
            roadmapIntro: "Intro",
            roadmapFixes: [
              {
                id: "f1",
                priority: "HIGH",
                roadmapPhase: "days_1_30",
                pillarLabel: "Speed",
                effort: "1 hr",
                impactScore: 8,
                effortScore: 3,
                title: "Fix 1",
                whatWeFound: "Slow",
                whyItMatters: "Leads drop",
                steps: ["Step 1", "Step 2"],
              },
            ],
          },
        },
      },
    };
    await ports.artifacts.put(
      `audits/${audit.id}/full_json.json`,
      JSON.stringify(fullReport),
      "application/json",
    );

    const patchDualRes = await worker.fetch(
      new Request(`https://mag.workers.dev/api/audits/${audit.publicSlug}/dual-narrative`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `mag_session=${cookie}`,
        },
        body: JSON.stringify({ brief: { coverHeadline: "New Edited Headline" } }),
      }),
      env,
    );
    expect(patchDualRes.status).toBe(202);
    const patchDualJson = (await patchDualRes.json()) as {
      dualNarrative: { brief: { coverHeadline: string } };
    };
    expect(patchDualJson.dualNarrative.brief.coverHeadline).toBe("New Edited Headline");

    const resynthRes = await worker.fetch(
      new Request(`https://mag.workers.dev/api/audits/${audit.publicSlug}/resynthesize`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `mag_session=${cookie}`,
        },
        body: JSON.stringify({ noAi: true }),
      }),
      env,
    );
    expect(resynthRes.status).toBe(202);

    const rerunRes = await worker.fetch(
      new Request(`https://mag.workers.dev/api/audits/${audit.publicSlug}/rerun`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `mag_session=${cookie}`,
        },
        body: JSON.stringify({}),
      }),
      env,
    );
    expect(rerunRes.status).toBe(202);

    // Verify R2ArtifactStore.getStream streams bytes cleanly
    const r2Store = new R2ArtifactStore(env.ARTIFACTS_BUCKET);
    await r2Store.put("stream-test.bin", new Uint8Array([1, 2, 3, 4]), "application/octet-stream");
    const streamObj = await r2Store.getStream("stream-test.bin");
    expect(streamObj).not.toBeNull();
    const buf = new Uint8Array(await new Response(streamObj!.body).arrayBuffer());
    expect(Array.from(buf)).toEqual([1, 2, 3, 4]);
  });

  it("5. Preflight enforces 3 MB Worker Free bundle limit and passes cleanly", async () => {
    const preflight = await runPreflightChecks({ cwd: process.cwd(), env: {} });
    expect(preflight.passed).toBe(true);
    expect(preflight.workerPure).toBe(true);
    expect(preflight.workerBundleWithinLimit).toBe(true);
    if (preflight.workerBundleBytes !== null) {
      expect(preflight.workerBundleBytes).toBeLessThan(3 * 1024 * 1024);
    }
  }, 15_000);
});
