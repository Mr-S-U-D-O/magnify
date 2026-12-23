import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { isExcludedCompetitorDomain } from "../src/constants/directory-blocklist.js";
import type { FullAuditReport } from "../src/orchestrator/full-audit.js";
import {
  buildProspectProfile,
  verifySerpCompetitors,
} from "../src/serp/competitor-verifier.js";
import { buildTargetQuery, sanitizeKeywordTerms } from "../src/serp/query-builder.js";
import { createApp } from "../src/server/app.js";
import { saveAuditReport } from "../src/server/store.js";
import type { BrowserReconData } from "../src/types/audit.js";
import { normalizeTargetUrl } from "../src/utils/url.js";

describe("V2.0 Smart Query Sanitizer & Business Scope", () => {
  it("strips commas + marketing fluff and respects national_ecommerce vs local scope", () => {
    const cleaned = sanitizeKeywordTerms("cosmetics, body lotion, premium brand");
    expect(cleaned).toEqual(["body lotion", "cosmetics"]);

    const target = normalizeTargetUrl("https://shopdivinitycosmetics.co.za");
    const shopifyBr: BrowserReconData = {
      httpStatus: 200,
      finalUrl: "https://shopdivinitycosmetics.co.za/",
      redirected: false,
      headers: {
        server: "cloudflare",
        xPoweredBy: null,
        cfRay: null,
        xVercelId: null,
        strictTransportSecurity: null,
        contentSecurityPolicy: null,
      },
      cmsAndStack: ["Shopify"],
      trackingPixels: ["GA4"],
      title: "Divinity Cosmetics | Luxury Skincare",
      titleLength: 36,
      metaDescription: "Body lotion and skincare.",
      metaDescriptionLength: 25,
      canonicalUrl: "https://shopdivinitycosmetics.co.za/",
      h1: ["Body Lotion"],
      h1Count: 1,
      h2Count: 2,
      hasViewportMeta: true,
      brokenAssetCount: 0,
      hasMixedContent: false,
      schemaTypes: ["Product", "Organization"],
      navLinks: [{ label: "Shop", path: "/collections/all" }],
    };

    const ecomQuery = buildTargetQuery({
      target,
      browserRecon: shopifyBr,
      keyword: "cosmetics, body lotion, premium brand",
      city: "Johannesburg, Gauteng",
      country: "za",
      businessScope: "auto",
    });

    expect(ecomQuery.businessScope).toBe("national_ecommerce");
    expect(ecomQuery.queriesUsed).toEqual([
      "body lotion South Africa",
      "cosmetics South Africa",
    ]);

    const localQuery = buildTargetQuery({
      target: normalizeTargetUrl("https://macramos.co.za"),
      keyword: "best plumber, emergency repairs",
      city: "Johannesburg, Gauteng",
      country: "za",
      businessScope: "local",
    });

    expect(localQuery.businessScope).toBe("local");
    expect(localQuery.queriesUsed).toEqual([
      "emergency repairs Johannesburg",
      "plumber Johannesburg",
    ]);
  });
});

describe("V2.0 Directory Blocklist & Competitor Relevance Verifier", () => {
  it("blocks contactdetails.co.za and rejects agencies/directories while attaching honesty warning when <3 pass", async () => {
    expect(isExcludedCompetitorDomain("contactdetails.co.za", ["global", "za"]).excluded).toBe(true);

    const prospect = buildProspectProfile({
      domain: "shopdivinitycosmetics.co.za",
      businessScope: "national_ecommerce",
      targetQuery: "body lotion South Africa",
      browserRecon: {
        httpStatus: 200,
        finalUrl: "https://shopdivinitycosmetics.co.za/",
        redirected: false,
        headers: {
          server: null,
          xPoweredBy: null,
          cfRay: null,
          xVercelId: null,
          strictTransportSecurity: null,
          contentSecurityPolicy: null,
        },
        cmsAndStack: ["Shopify"],
        trackingPixels: [],
        title: "Divinity Cosmetics | Body Lotion & Skincare",
        titleLength: 44,
        metaDescription: "Natural body lotion and skincare in South Africa.",
        metaDescriptionLength: 49,
        canonicalUrl: null,
        h1: ["Body Lotion & Skincare"],
        h1Count: 1,
        h2Count: 0,
        hasViewportMeta: true,
        brokenAssetCount: 0,
        hasMixedContent: false,
        schemaTypes: ["Product"],
        navLinks: [{ label: "Body Lotion", path: "/collections/body-lotion" }],
      },
    });

    const res = await verifySerpCompetitors({
      prospect,
      noAi: true,
      candidates: [
        {
          domain: "dmc.co.za",
          sampleUrl: "https://dmc.co.za",
          title: "DMC Digital Marketing Agency South Africa",
          snippet: "Branding agency and web design services",
          googleRank: null,
          bingRank: 2,
        },
        {
          domain: "contactdetails.co.za",
          sampleUrl: "https://contactdetails.co.za/divinity",
          title: "Divinity Contact Details & Phone Number",
          snippet: "Business directory listings in Johannesburg",
          googleRank: null,
          bingRank: 3,
        },
        {
          domain: "skincarebrand.co.za",
          sampleUrl: "https://skincarebrand.co.za/body-lotion",
          title: "Skincare Brand — Body Lotion & Cosmetics South Africa",
          snippet: "Shop hydrating body lotion and natural skincare online",
          googleRank: 3,
          bingRank: 4,
        },
      ],
    });

    expect(res.kept.map((k) => k.domain)).toEqual(["skincarebrand.co.za"]);
    expect(res.reviewWarning).toContain("Only 1 verified direct competitor");
    const dmcLog = res.log.find((l) => l.domain === "dmc.co.za");
    expect(dmcLog?.classification).toBe("agency_or_vendor");
    expect(dmcLog?.decision).toBe("rejected");
  });
});

describe("V2.0 Hono API Routes (DELETE, inline PDF, JSON export, System Status)", () => {
  const tempDirs: string[] = [];

  afterAll(async () => {
    for (const d of tempDirs.splice(0)) {
      await fs.rm(d, { recursive: true, force: true });
    }
  });

  it("supports DELETE /api/audits/:id, ?inline=1 PDF, /json export, and /api/system/status without leaking secrets", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "magnify-v2-api-"));
    tempDirs.push(tmpDir);
    const outDir = path.join(tmpDir, "output");
    await fs.mkdir(outDir, { recursive: true });

    const mockReport = {
      schemaVersion: "3.0.0",
      generatedAt: new Date().toISOString(),
      totalDurationMs: 500,
      stage1: {
        schemaVersion: "1.0.0",
        generatedAt: new Date().toISOString(),
        totalDurationMs: 400,
        target: normalizeTargetUrl("https://demo.co.za"),
        healthScore: {
          overallScore: 80,
          confidence: "high",
          availableWeightPercent: 100,
          pillarScores: {} as FullAuditReport["stage1"]["healthScore"]["pillarScores"],
          excludedSignals: [],
        },
        modules: {} as FullAuditReport["stage1"]["modules"],
      },
      stage2: {
        query: {
          query: "body lotion South Africa",
          primaryQuery: "body lotion South Africa",
          queriesUsed: ["body lotion South Africa"],
          businessScope: "national_ecommerce",
          requestedScope: "auto",
          country: "za",
          source: "user",
          confidence: "high",
          rationale: "test",
        },
        googleSerp: {} as FullAuditReport["stage2"]["googleSerp"],
        bingSerp: {} as FullAuditReport["stage2"]["bingSerp"],
        selection: {
          prospectRanks: {
            googleRank: null,
            googleRankingUrl: null,
            bingRank: null,
            bingRankingUrl: null,
            googleLocalPackMentioned: false,
          },
          selectedCompetitors: [],
          backupCandidates: [],
          filteredOut: [],
        },
      },
      stage3: {
        matrix: [],
        competitors: [],
        pageGapDiff: { status: "insufficient_data", gaps: [] },
      },
    } as FullAuditReport;

    await saveAuditReport("demo.co.za", mockReport, outDir);
    await fs.writeFile(path.join(outDir, "demo.co.za-executive-brief.pdf"), "%PDF-1.4\n", "utf-8");
    await fs.writeFile(path.join(outDir, "demo.co.za-executive-brief.html"), "<html></html>", "utf-8");

    const app = createApp({ outputDir: outDir });

    // System status
    const stRes = await app.request("/api/system/status");
    expect(stRes.status).toBe(200);
    const stJson = (await stRes.json()) as { brand: string; appVersion: string; apis: Record<string, unknown> };
    expect(stJson.brand).toBe("Magnify");
    expect(stJson.appVersion).toBe("4.0.0");
    expect(JSON.stringify(stJson)).not.toContain("opr_live_");

    // Inline PDF (serves 2-page Executive Brief)
    const inlinePdf = await app.request("/api/audits/demo.co.za/pdf?inline=1");
    expect(inlinePdf.status).toBe(200);
    expect(inlinePdf.headers.get("Content-Disposition")).toContain("inline;");
    expect(inlinePdf.headers.get("Content-Disposition")).toContain("demo.co.za-magnify-executive-brief.pdf");

    // JSON export
    const jsonExp = await app.request("/api/audits/demo.co.za/json");
    expect(jsonExp.status).toBe(200);
    expect(jsonExp.headers.get("Content-Disposition")).toContain("demo.co.za-magnify-audit.json");

    // Path traversal rejection on DELETE
    const badDel = await app.request("/api/audits/..%5Cevil", { method: "DELETE" });
    expect(badDel.status).toBe(400);

    // Valid DELETE removes files cleanly
    const delRes = await app.request("/api/audits/demo.co.za", { method: "DELETE" });
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ deleted: true, id: "demo.co.za" });

    const listAfter = await (await app.request("/api/audits")).json() as { audits: unknown[] };
    expect(listAfter.audits).toHaveLength(0);
  });
});
