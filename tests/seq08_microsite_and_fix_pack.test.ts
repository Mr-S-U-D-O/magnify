/**
 * Sequence 08 — Interactive Audit Microsite (/r/:slug), Quick-Win Fix Pack, Tally Popup & Telemetry.
 * See docs/IMPLEMENTATION_PLAN.md (Sequence 08) and ADR-034.
 */
import fsSync from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import type {
  D1DatabaseLike,
  D1PreparedStatementLike,
} from "../src/adapters/cloudflare/d1-repositories.js";
import { createCloudflareStoragePorts } from "../src/adapters/cloudflare/d1-repositories.js";
import { buildQuickWinFixPack } from "../src/lead-magnet/fix-pack.js";
import worker from "../src/worker/index.js";

function makeTestEnv() {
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
  const ARTIFACTS_BUCKET = {
    put: async () => ({}),
    get: async () => null,
    list: async () => ({ objects: [] }),
    delete: async () => {},
  };
  return {
    DB,
    ARTIFACTS_BUCKET,
    OPERATOR_EMAIL: "owner@agency.co.za",
    SESSION_HMAC_SECRET: "session-secret-key-32-chars-min",
    RUNNER_CALLBACK_SECRET: "runner-callback-secret-32-chars",
  };
}

describe("Seq08 — Quick-Win Fix Pack Generator", () => {
  it("generates valid DMARC, parseable JSON-LD schema, /llms.txt, and meta tags", () => {
    const pack = buildQuickWinFixPack({
      domain: "macramos.co.za",
      origin: "https://macramos.co.za",
      businessName: "MacRamos Plumbing",
      phone: "+27 21 555 0100",
      city: "Cape Town",
      socialLinks: ["https://facebook.com/macramos"],
      commercialPaths: ["/services", "/emergency-plumbing", "/contact"],
      primaryOfferingSummary: "24/7 residential and commercial plumbing in Cape Town.",
    });

    expect(pack.dmarcRecord).toContain("v=DMARC1;");
    expect(pack.dmarcHost).toBe("_dmarc.macramos.co.za");

    const jsonMatch = pack.jsonLdSnippet.match(/<script[^>]*>([\s\S]*?)<\/script>/i);
    expect(jsonMatch).toBeTruthy();
    const parsed = JSON.parse(jsonMatch![1]!) as { "@type": string; name: string; url: string };
    expect(parsed["@type"]).toBe("LocalBusiness");
    expect(parsed.name).toBe("MacRamos Plumbing");
    expect(parsed.url).toBe("https://macramos.co.za");

    expect(pack.llmsTxt).toContain("# MacRamos Plumbing");
    expect(pack.llmsTxt).toContain("https://macramos.co.za/services");
    expect(pack.metaTagsSnippet).toContain("<title>");
    expect(pack.metaTagsSnippet).toContain('name="description"');
  });
});

describe("Seq08 — Hosted Audit Microsite (/r/:slug), Tally Popup & Telemetry", () => {
  it("renders editorial microsite with Tally popup, escapes XSS, and returns 404 when disabled", async () => {
    const env = makeTestEnv();
    const ports = createCloudflareStoragePorts(env);
    const op = await ports.operators.ensureDefaultOperator(env.OPERATOR_EMAIL);
    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "xss-test.co.za",
      normalizedUrl: "https://xss-test.co.za",
      companyName: "<script>alert(1)</script>Acme",
      city: "Cape Town",
      sourceType: "manual",
    });

    const audit = await ports.audits.create({
      leadId: lead.id,
      tier: "full_deep",
      status: "completed",
      v3HealthScore: 52,
      archetypeId: "paying_for_clicks_leaky_site",
      topCompetitorDomain: "rival.co.za",
      publicSlug: "slug_valid_123",
      evidenceSummaryJson: JSON.stringify({
        headline: "Mobile speed & <img src=x onerror=alert(1)> CTA gap",
        archetypeLabel: "Paying for Clicks on a Leaky Site",
        topThreeFixes: [
          {
            title: "Add Above-Fold Booking Button",
            effort: "30 mins",
            whatWeFound: "No CTA visible on mobile",
            whyItMatters: "Paid visitors bounce before scrolling",
            steps: ["Place a high-contrast button above the fold"],
          },
        ],
      }),
    });

    const res = await worker.fetch(new Request("https://mag.workers.dev/r/slug_valid_123"), env);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");

    const html = await res.text();
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<img src=x onerror=alert(1)>");
    expect(html).toContain("https://tally.so/r/J12rNJ");
    expect(html).toContain("slug_valid_123");
    expect(html).toContain("Prospect Estimate");
    expect(html).toContain("/r/slug_valid_123/pdf");
    expect(html).toContain("Download full 8-page dossier PDF");
    expect(html).toContain("Full 8-Page Growth Dossier");

    await ports.audits.update(audit.id, { micrositeEnabled: false });
    const disabledRes = await worker.fetch(
      new Request("https://mag.workers.dev/r/slug_valid_123"),
      env,
    );
    expect(disabledRes.status).toBe(404);
  });

  it("logs 1st-party beacon events with salted ip_hash and rejects invalid event types", async () => {
    const env = makeTestEnv();
    const ports = createCloudflareStoragePorts(env);
    const op = await ports.operators.ensureDefaultOperator(env.OPERATOR_EMAIL);
    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "beacon.co.za",
      normalizedUrl: "https://beacon.co.za",
      sourceType: "manual",
    });
    const audit = await ports.audits.create({
      leadId: lead.id,
      tier: "full_deep",
      status: "completed",
      v3HealthScore: 60,
      publicSlug: "beacon_slug_99",
    });

    const viewRes = await worker.fetch(
      new Request("https://mag.workers.dev/r/beacon_slug_99/event", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": "196.15.20.42",
        },
        body: JSON.stringify({ eventType: "microsite_view" }),
      }),
      env,
    );
    expect(viewRes.status).toBe(200);

    const copyRes = await worker.fetch(
      new Request("https://mag.workers.dev/r/beacon_slug_99/event", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventType: "fix_snippet_copied", detail: "dmarc" }),
      }),
      env,
    );
    expect(copyRes.status).toBe(200);

    const badRes = await worker.fetch(
      new Request("https://mag.workers.dev/r/beacon_slug_99/event", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventType: "arbitrary_evil_event" }),
      }),
      env,
    );
    expect(badRes.status).toBe(400);

    const refreshed = await ports.audits.getById(audit.id);
    expect(refreshed?.micrositeViewsCount).toBe(1);

    const events = await ports.outreach.listEventsByLead(lead.id);
    expect(events.length).toBe(2);
    const viewEv = events.find((e) => e.eventType === "microsite_view");
    expect(viewEv?.ipHash).toBeTruthy();
    expect(viewEv?.ipHash).not.toContain("196.15.20.42");
  });
});
