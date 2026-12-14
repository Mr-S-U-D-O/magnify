/**
 * Sequence 06 — Tier-A `prescreen` Worker Engine, Cloudflare Worker Entrypoint & Single-Operator Auth Gate.
 * See docs/IMPLEMENTATION_PLAN.md (Sequence 06) and ADR-032.
 */
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import type { D1DatabaseLike, D1PreparedStatementLike } from "../src/adapters/cloudflare/d1-repositories.js";
import { buildPageSpeedApiUrl } from "../src/modules/pagespeed.js";
import { runPrescreenAudit } from "../src/orchestrator/prescreen.js";
import {
  createSessionCookieValue,
  verifySessionCookieValue,
} from "../src/server/middleware/operator-auth.js";
import worker from "../src/worker/index.js";

function makeFakeD1(): D1DatabaseLike {
  const db = new DatabaseSync(":memory:");
  db.exec(fsSync.readFileSync(path.resolve(process.cwd(), "migrations/0001_init.sql"), "utf-8"));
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
  return { prepare: (sql: string) => wrapStmt(sql) };
}

function makeFakeR2() {
  return {
    put: async () => ({}),
    get: async () => null,
    list: async () => ({ objects: [] }),
    delete: async () => {},
  };
}

describe("Seq06 — PSI leanFieldsProjection & Tier-A Prescreen Engine", () => {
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

  it("runs edge-safe prescreen audit with <256KB homepage cap, 0 Playwright, 0 SERP", async () => {
    const hugePadding = "x".repeat(300 * 1024);
    const html = `<html><head><title>Acme Plumbing</title><meta name="description" content="Cape Town plumbers"><script src="https://www.googletagmanager.com/gtag/js?id=AW-123"></script></head><body><a href="mailto:sarah@acme.co.za">Email</a><a href="tel:+27215550100">Call</a>${hugePadding}</body></html>`;

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("cloudflare-dns.com")) {
        if (url.includes("type=MX")) {
          return new Response(JSON.stringify({ Status: 0, Answer: [{ data: "10 aspmx.l.google.com." }] }));
        }
        return new Response(JSON.stringify({ Status: 0, Answer: [{ data: "\"v=spf1 ~all\"" }] }));
      }
      if (url.includes("observatory-api.mdn.mozilla.net")) {
        return new Response(JSON.stringify({ grade: "D", score: 35, tests_passed: 6, tests_failed: 4, tests_quantity: 10 }));
      }
      if (url.includes("rdap.org")) {
        return new Response(JSON.stringify({ events: [{ eventAction: "registration", eventDate: "2019-01-01T00:00:00Z" }] }));
      }
      if (url.includes("pagespeedonline")) {
        return new Response(
          JSON.stringify({
            lighthouseResult: {
              categories: {
                performance: { score: 0.42 },
                seo: { score: 0.88 },
                accessibility: { score: 0.72 },
                "best-practices": { score: 0.75 },
              },
              audits: {
                "largest-contentful-paint": { numericValue: 5400, displayValue: "5.4 s" },
                "cumulative-layout-shift": { numericValue: 0.08 },
                "total-blocking-time": { numericValue: 300 },
                "first-contentful-paint": { numericValue: 2200 },
              },
            },
          }),
        );
      }
      if (url.endsWith("/robots.txt")) {
        return new Response("User-agent: *\nAllow: /\n", { status: 200 });
      }
      if (url.endsWith("/llms.txt")) {
        return new Response("not found", { status: 404 });
      }
      return new Response(html, { status: 200, headers: { "content-type": "text/html" } });
    };

    const result = await runPrescreenAudit("https://acme.co.za", { fetchFn: mockFetch });
    expect(result.tier).toBe("prescreen");
    expect(result.v3HealthScore.overallScore).toBeGreaterThan(0);
    expect(result.icpFit.score).toBeGreaterThan(0);
    expect(result.discoveredContacts.some((c) => c.email === "sarah@acme.co.za")).toBe(true);
    expect(result.homepageBytesRead).toBeLessThanOrEqual(256 * 1024);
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
