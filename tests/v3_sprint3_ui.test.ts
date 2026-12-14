import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { FullAuditReport } from "../src/orchestrator/full-audit.js";
import { computeHealthScore, computeV3HealthScore } from "../src/scoring/health-score.js";
import { createApp } from "../src/server/app.js";
import { saveAuditReport } from "../src/server/store.js";
import type { SerpSearchResponse } from "../src/serp/types.js";
import type {
  CruxData,
  MdnObservatoryData,
  ModuleResult,
  OpenPageRankData,
  RdapData,
  Stage1Modules,
  TrancoData,
} from "../src/types/audit.js";
import { closeBrowser } from "../src/utils/browser.js";

function makeStub<T>(
  source: string,
  status: ModuleResult<T>["status"],
  data: T | null,
  reason?: string,
): ModuleResult<T> {
  return {
    source,
    status,
    data,
    fetchedAt: "2026-12-14T00:00:00.000Z",
    durationMs: 10,
    fromCache: false,
    ...(reason ? { reason } : {}),
  };
}

function buildTestReport(): FullAuditReport {
  const target = {
    rawInput: "https://demo.co.za",
    normalizedUrl: "https://demo.co.za/",
    origin: "https://demo.co.za",
    hostname: "demo.co.za",
    registrableDomain: "demo.co.za",
  };
  const modules: Stage1Modules = {
    browserRecon: makeStub("browserRecon", "ok", {
      httpStatus: 200,
      finalUrl: "https://demo.co.za/",
      redirected: false,
      headers: {
        server: null,
        xPoweredBy: null,
        cfRay: null,
        xVercelId: null,
        strictTransportSecurity: null,
        contentSecurityPolicy: null,
      },
      cmsAndStack: ["WordPress"],
      trackingPixels: ["GA4"],
      title: "Demo Co",
      titleLength: 7,
      metaDescription: "Demo services in Johannesburg.",
      metaDescriptionLength: 30,
      canonicalUrl: "https://demo.co.za/",
      h1: ["Demo Co"],
      h1Count: 1,
      h2Count: 2,
      hasViewportMeta: true,
      brokenAssetCount: 0,
      hasMixedContent: false,
      schemaTypes: ["LocalBusiness"],
      navLinks: [{ label: "Services", path: "/services" }],
    }),
    pagespeed: makeStub("pagespeed", "ok", {
      mobile: {
        strategy: "mobile",
        scores: { performance: 78, seo: 90, accessibility: 85, bestPractices: 80 },
        vitals: { lcpMs: 2400, lcpDisplay: "2.4 s", cls: 0.02, tbtMs: 100, fcpMs: 1200 },
        topCulprits: [],
      },
      desktop: null,
    }),
    crux: makeStub<CruxData>("crux", "insufficient_data", null, "Low traffic"),
    dnsHygiene: makeStub("dnsHygiene", "ok", {
      mxRecords: ["10 mx.google.com"],
      emailHost: "Google Workspace",
      spfStatus: "valid",
      spfRecord: "v=spf1 include:_spf.google.com ~all",
      dmarcStatus: "missing",
      dmarcRecord: null,
      recommendedDmarcRecord: "v=DMARC1; p=none;",
      nameservers: ["ns1.demo.co.za"],
    }),
    mdnObservatory: makeStub<MdnObservatoryData>("mdnObservatory", "ok", {
      grade: "B",
      score: 70,
      testsPassed: 7,
      testsFailed: 3,
      testsQuantity: 10,
      failedHeaders: ["content-security-policy"],
    }),
    openPageRank: makeStub<OpenPageRankData>("openPageRank", "ok", {
      domain: "demo.co.za",
      pageRankDecimal: 2.1,
      pageRankInteger: 2,
      globalRank: null,
      referringDomains: 14,
      authorityTrend: "stable",
      delta12m: 0,
      asOf: "2026-12-01",
    }),
    tranco: makeStub<TrancoData>("tranco", "insufficient_data", null, "Unranked"),
    rdap: makeStub<RdapData>("rdap", "insufficient_data", null, "HTTP 404"),
    crtSubdomains: makeStub("crtSubdomains", "ok", {
      uniqueSubdomainCount: 2,
      notableSubdomains: [],
      sampleSubdomains: [],
    }),
    sitemapAiReadiness: makeStub("sitemapAiReadiness", "ok", {
      robotsTxtFound: true,
      hasLlmsTxt: false,
      aiBotPolicy: {
        gptBot: "allowed",
        oaiSearchBot: "allowed",
        googleExtended: "allowed",
        perplexityBot: "allowed",
        claudeBot: "allowed",
        ccBot: "allowed",
        allBlockedCount: 0,
      },
      sitemapFound: true,
      sitemapUrlsChecked: ["https://demo.co.za/sitemap.xml"],
      totalUrlsSampled: 12,
      newestLastmod: "2026-12-01T00:00:00Z",
      daysSinceLastUpdate: 13,
      internalPaths: ["/", "/services"],
    }),
  };

  const healthScore = computeHealthScore(modules);
  const v3HealthScore = computeV3HealthScore({ modules, prospectGoogleRank: 8 });

  return {
    schemaVersion: "3.0.0",
    generatedAt: "2026-12-14T00:00:00.000Z",
    totalDurationMs: 500,
    stage1: {
      schemaVersion: "1.0.0",
      generatedAt: "2026-12-14T00:00:00.000Z",
      totalDurationMs: 400,
      target,
      healthScore,
      v3HealthScore,
      modules,
    },
    stage2: {
      query: {
        query: "plumber Johannesburg",
        primaryQuery: "plumber Johannesburg",
        queriesUsed: ["plumber Johannesburg"],
        businessScope: "local",
        requestedScope: "local",
        country: "za",
        city: "Johannesburg",
        source: "user",
        confidence: "high",
        rationale: "test",
      },
      googleSerp: makeStub<SerpSearchResponse>("serpGoogle", "skipped", null, "test"),
      bingSerp: makeStub<SerpSearchResponse>("serpBing", "skipped", null, "test"),
      selection: {
        prospectRanks: {
          googleRank: 8,
          googleRankingUrl: "https://demo.co.za/",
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
      pageGapDiff: { status: "ok", gaps: [] },
    },
    v3HealthScore,
  };
}

describe("V3 Sprint 3 — Command Center UI API, Branding & Dual-PDF Routes", () => {
  const tempDirs: string[] = [];

  afterAll(async () => {
    await closeBrowser();
  });

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fsp.rm(dir, { recursive: true, force: true });
    }
  });

  it("handles branding CRUD, asset path containment, dual-narrative edit, recompile-pdfs, and Brief/Dossier PDF streaming", async () => {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "magnify-s3-"));
    tempDirs.push(tmp);
    const outDir = path.join(tmp, "output");
    const brandingPath = path.join(tmp, "branding.json");
    const blocklistPath = path.join(tmp, "custom-blocklist.json");

    await fsp.mkdir(path.join(outDir, "demo.co.za-assets"), { recursive: true });
    await fsp.writeFile(
      path.join(outDir, "demo.co.za-assets", "desktop-annotated.jpg"),
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
    );

    const report = buildTestReport();
    await saveAuditReport("demo.co.za", report, outDir);

    const app = createApp({
      outputDir: outDir,
      brandingPath,
      customBlocklistPath: blocklistPath,
    });

    // 1. Branding GET + PUT (valid & invalid hex)
    const brGet = await app.request("/api/branding");
    expect(brGet.status).toBe(200);
    const brGetJson = (await brGet.json()) as { branding: { agencyName: string } };
    expect(brGetJson.branding.agencyName).toBe("Magnify");

    const brBad = await app.request("/api/branding", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accentColor: "not-a-hex" }),
    });
    expect(brBad.status).toBe(400);

    const brPut = await app.request("/api/branding", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agencyName: "Rocket Digital SA", accentColor: "#0F766E" }),
    });
    expect(brPut.status).toBe(200);

    // 2. Asset streaming + path traversal rejection
    const assetOk = await app.request("/api/audits/demo.co.za/assets/desktop-annotated.jpg");
    expect(assetOk.status).toBe(200);
    expect(assetOk.headers.get("content-type")).toBe("image/jpeg");

    const assetBadExt = await app.request("/api/audits/demo.co.za/assets/evil.js");
    expect(assetBadExt.status).toBe(400);

    const assetTraversal = await app.request("/api/audits/demo.co.za/assets/..%2Fpackage.json");
    expect(assetTraversal.status).toBe(400);

    // 3. PATCH /api/audits/:id/dual-narrative -> enforces caps & compiles Brief (2p) + Dossier (8p)
    const patchRes = await app.request("/api/audits/demo.co.za/dual-narrative", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        brief: {
          coverHeadline: "Demo Co: " + "Very Long ".repeat(15),
        },
      }),
    });
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as {
      ok: boolean;
      dualNarrative: { brief: { coverHeadline: string } };
      pdfArtifacts: {
        brief: { pageCount: number; overflowWarnings: string[] };
        dossier: { pageCount: number; overflowWarnings: string[] };
      };
    };
    expect(patchJson.ok).toBe(true);
    expect(patchJson.dualNarrative.brief.coverHeadline.length).toBeLessThanOrEqual(96);
    expect(patchJson.pdfArtifacts.brief.pageCount).toBe(2);
    expect(patchJson.pdfArtifacts.brief.overflowWarnings).toEqual([]);
    expect(patchJson.pdfArtifacts.dossier.pageCount).toBe(8);
    expect(patchJson.pdfArtifacts.dossier.overflowWarnings).toEqual([]);

    // 4. POST /api/audits/:id/recompile-pdfs with updated branding
    const recompileRes = await app.request("/api/audits/demo.co.za/recompile-pdfs", {
      method: "POST",
    });
    expect(recompileRes.status).toBe(200);

    // 5. Stream Brief & Dossier PDFs inline
    const briefPdfRes = await app.request("/api/audits/demo.co.za/brief/pdf?inline=1");
    expect(briefPdfRes.status).toBe(200);
    expect(briefPdfRes.headers.get("content-disposition")).toContain("inline;");
    const briefBytes = Buffer.from(await briefPdfRes.arrayBuffer());
    expect(briefBytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");

    const dossierPdfRes = await app.request("/api/audits/demo.co.za/dossier/pdf?inline=1");
    expect(dossierPdfRes.status).toBe(200);
    expect(dossierPdfRes.headers.get("content-disposition")).toContain("inline;");
    const dossierBytes = Buffer.from(await dossierPdfRes.arrayBuffer());
    expect(dossierBytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");

    // Verify custom branding rendered into Brief HTML
    const briefHtmlRes = await app.request("/api/audits/demo.co.za/brief/preview");
    expect(briefHtmlRes.status).toBe(200);
    const briefHtml = await briefHtmlRes.text();
    expect(briefHtml).toContain("Rocket Digital SA");
  }, 45_000);
});
