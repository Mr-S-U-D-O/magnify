import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { runDecisionEngine } from "../src/analysis/decision-engine.js";
import { DEFAULT_BRANDING } from "../src/config/branding.js";
import type { FullAuditReport } from "../src/orchestrator/full-audit.js";
import { renderBriefPdf, renderDossierPdf } from "../src/pdf/renderer.js";
import { computeHealthScore, computeV3HealthScore } from "../src/scoring/health-score.js";
import { createApp } from "../src/server/app.js";
import {
  clearBatchQueueState,
  loadBatchQueueState,
  saveBatchQueueState,
} from "../src/server/jobs.js";
import { saveAuditReport } from "../src/server/store.js";
import type { SerpSearchResponse } from "../src/serp/types.js";
import { packVerifiedEvidence } from "../src/synthesis/evidence-packer.js";
import { buildDeterministicDualNarrative } from "../src/synthesis/fallback-compiler.js";
import { lintAndCleanClientCopy } from "../src/synthesis/text-guard.js";
import type {
  CruxData,
  MdnObservatoryData,
  ModuleResult,
  OpenPageRankData,
  RdapData,
  Stage1Modules,
  TrancoData,
  VisualCaptureData,
  WaybackHistoryData,
} from "../src/types/audit.js";
import { closeBrowser } from "../src/utils/browser.js";
import { loadMonthlyUsage, recordApiUsage } from "../src/utils/usage-tracker.js";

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
    rawInput: "https://craftdemo.co.za",
    normalizedUrl: "https://craftdemo.co.za/",
    origin: "https://craftdemo.co.za",
    hostname: "craftdemo.co.za",
    registrableDomain: "craftdemo.co.za",
  };

  const modules: Stage1Modules = {
    browserRecon: makeStub("browserRecon", "ok", {
      httpStatus: 200,
      finalUrl: "https://craftdemo.co.za/",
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
      trackingPixels: ["GA4", "Google Ads"],
      title: "Craft Demo Plumbing",
      titleLength: 19,
      metaDescription: "Reliable residential plumbing in Cape Town.",
      metaDescriptionLength: 43,
      canonicalUrl: "https://craftdemo.co.za/",
      h1: ["Cape Town Plumbing Repairs"],
      h1Count: 1,
      h2Count: 4,
      hasViewportMeta: true,
      brokenAssetCount: 0,
      hasMixedContent: false,
      schemaTypes: ["LocalBusiness"],
      navLinks: [{ label: "Services", path: "/services" }],
    }),
    pagespeed: makeStub("pagespeed", "ok", {
      mobile: {
        strategy: "mobile",
        scores: { performance: 48, seo: 86, accessibility: 78, bestPractices: 82 },
        vitals: { lcpMs: 6400, lcpDisplay: "6.4 s", cls: 0.14, tbtMs: 520, fcpMs: 2900 },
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
      nameservers: ["ns1.craftdemo.co.za"],
    }),
    mdnObservatory: makeStub<MdnObservatoryData>("mdnObservatory", "ok", {
      grade: "D",
      score: 40,
      testsPassed: 6,
      testsFailed: 4,
      testsQuantity: 10,
      failedHeaders: ["content-security-policy", "strict-transport-security"],
    }),
    openPageRank: makeStub<OpenPageRankData>("openPageRank", "ok", {
      domain: "craftdemo.co.za",
      pageRankDecimal: 1.4,
      pageRankInteger: 1,
      globalRank: null,
      referringDomains: 4,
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
      sitemapUrlsChecked: ["https://craftdemo.co.za/sitemap.xml"],
      totalUrlsSampled: 14,
      newestLastmod: "2026-12-01T00:00:00Z",
      daysSinceLastUpdate: 13,
      internalPaths: ["/", "/services"],
    }),
    uxCroBrand: makeStub("uxCroBrand", "ok", {
      brandProfile: {
        businessName: "Craft Demo Plumbing",
        taglineOrDescription: "Reliable residential plumbing in Cape Town.",
        logoUrl: null,
        brandColors: ["#03192A", "#FE8C08"],
        primaryOfferingSummary: "Cape Town Plumbing Repairs",
      },
      croAudit: {
        hasAboveFoldCtaDesktop: true,
        hasAboveFoldCtaMobile: false,
        primaryCtaText: "Book a plumber",
        hasClickToCall: true,
        phoneNumbersCount: 1,
        hasWhatsAppWidget: true,
        hasLeadOrContactForm: true,
        hasLiveChat: false,
        liveChatProvider: null,
        hasTrustSignals: false,
        trustSignalDetails: [],
        hasPricingOrTransparentOffer: false,
        mobileHorizontalOverflow: false,
        smallTapTargetsCount: 3,
        brokenImagesCount: 0,
      },
      accessibility: {
        totalViolations: 4,
        criticalCount: 1,
        seriousCount: 2,
        topViolations: [
          {
            id: "color-contrast",
            impact: "serious",
            help: "Elements must meet minimum color contrast ratio thresholds",
            nodesCount: 5,
            sampleSelector: ".hero-sub",
          },
        ],
      },
    }),
    visualCapture: makeStub<VisualCaptureData>("visualCapture", "skipped", null, "Skipped in unit test"),
    multiPageCrawl: makeStub("multiPageCrawl", "ok", {
      pagesCrawled: [
        {
          url: "https://craftdemo.co.za/",
          path: "/",
          statusCode: 200,
          redirectedTo: null,
          title: "Craft Demo Plumbing",
          titleLength: 19,
          metaDescription: "Reliable residential plumbing in Cape Town.",
          metaLength: 43,
          h1Count: 1,
          wordCount: 480,
          imgCount: 6,
          imgsMissingAlt: 2,
          hasOgTitle: true,
          hasOgImage: false,
          internalLinksCount: 5,
        },
      ],
      summary: {
        pagesAudited: 4,
        brokenPagesCount: 0,
        redirectChainsCount: 0,
        thinContentPages: [],
        duplicateTitleGroups: [],
        duplicateMetaGroups: [],
        missingH1Pages: [],
        totalImgsMissingAlt: 2,
        missingOgShareCardPagesCount: 1,
        avgWordCount: 420,
      },
    }),
    paidAdSignals: makeStub("paidAdSignals", "ok", {
      adPixels: ["Google Ads (AW-)"],
      analyticsTools: ["GA4"],
      crmAndEmail: [],
      conversionTools: ["WhatsApp"],
      prospectRunningGoogleAdsOnTargetQuery: false,
      competitorsRunningGoogleAds: [],
      adSpendLeakWarning: true,
      adSpendLeakReason: "Google Ads pixel active while mobile LCP is 6.4s.",
      googleAdsTransparencyUrl: "https://adstransparency.google.com/?domain=craftdemo.co.za",
    }),
    waybackHistory: makeStub<WaybackHistoryData>(
      "waybackHistory",
      "insufficient_data",
      null,
      "No Wayback snapshots available",
    ),
  };

  const healthScore = computeHealthScore(modules);
  const v3HealthScore = computeV3HealthScore({ modules, prospectGoogleRank: 14 });
  const decisionEngine = runDecisionEngine({
    target,
    modules,
    v3HealthScore,
    prospectGoogleRank: 14,
  });

  const report: FullAuditReport = {
    schemaVersion: "3.0.0",
    generatedAt: "2026-12-14T00:00:00.000Z",
    totalDurationMs: 1200,
    stage1: {
      schemaVersion: "1.0.0",
      generatedAt: "2026-12-14T00:00:00.000Z",
      totalDurationMs: 800,
      target,
      healthScore,
      v3HealthScore,
      modules,
    },
    stage2: {
      query: {
        query: "plumber Cape Town",
        primaryQuery: "plumber Cape Town",
        queriesUsed: ["plumber Cape Town"],
        businessScope: "local",
        requestedScope: "local",
        country: "za",
        city: "Cape Town",
        source: "user",
        confidence: "high",
        rationale: "test",
      },
      googleSerp: makeStub<SerpSearchResponse>("serpGoogle", "skipped", null, "test"),
      bingSerp: makeStub<SerpSearchResponse>("serpBing", "skipped", null, "test"),
      selection: {
        prospectRanks: {
          googleRank: 14,
          googleRankingUrl: "https://craftdemo.co.za/",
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
      pageGapDiff: {
        status: "ok",
        gaps: [],
      },
    },
    v3HealthScore,
    decisionEngine,
  };

  return report;
}

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await fsp.rm(dir, { recursive: true, force: true });
  }
});

afterAll(async () => {
  await closeBrowser();
});

describe("Magnify V3.1 Anti-Slop Craft, Persistence & Editorial PDFs", () => {
  it("strips exclamation marks, trailing periods on titles, and banned slop words in lintAndCleanClientCopy", () => {
    const headlineRes = lintAndCleanClientCopy(
      "Unlock your seamless digital presence with synergy today!",
      { allowTrailingPeriod: false },
    );
    expect(headlineRes.cleaned).not.toContain("!");
    expect(headlineRes.cleaned.endsWith(".")).toBe(false);
    expect(headlineRes.cleaned.toLowerCase()).not.toContain("unlock");
    expect(headlineRes.cleaned.toLowerCase()).not.toContain("digital presence");
    expect(headlineRes.slopHits).toContain("synergy");

    const paraRes = lintAndCleanClientCopy(
      "Your mobile page needs immediate attention. Take a deep dive into the fix!",
      { allowTrailingPeriod: true },
    );
    expect(paraRes.cleaned).not.toContain("!");
    expect(paraRes.cleaned.toLowerCase()).not.toContain("immediate attention");
    expect(paraRes.cleaned.toLowerCase()).not.toContain("deep dive");
    expect(paraRes.cleaned.endsWith(".")).toBe(true);
  });

  it("produces zero slop hits and zero exclamation marks in buildDeterministicDualNarrative", () => {
    const report = buildTestReport();
    const bundle = packVerifiedEvidence(report);
    const dual = buildDeterministicDualNarrative(bundle);

    const fieldsToCheck: Array<{ text: string; allowPeriod: boolean }> = [
      { text: dual.brief.coverHeadline, allowPeriod: false },
      { text: dual.brief.brandSnapshot, allowPeriod: true },
      { text: dual.brief.executiveVerdict, allowPeriod: true },
      { text: dual.brief.competitorTakeaway, allowPeriod: true },
      { text: dual.brief.dossierBridgeTeaser, allowPeriod: true },
      { text: dual.dossier.executiveSummary, allowPeriod: true },
      { text: dual.dossier.uxTeardownNarrative, allowPeriod: true },
      { text: dual.dossier.speedNarrative, allowPeriod: true },
      { text: dual.dossier.onlineActivityNarrative, allowPeriod: true },
      { text: dual.dossier.competitorShowdownNarrative, allowPeriod: true },
      { text: dual.dossier.technicalAndAiNarrative, allowPeriod: true },
      { text: dual.dossier.buyerDemandNarrative, allowPeriod: true },
      { text: dual.dossier.roadmapIntro, allowPeriod: true },
      ...dual.brief.topThreeFixes.map((f) => ({ text: f.title, allowPeriod: false })),
      ...dual.dossier.roadmapFixes.map((f) => ({ text: f.title, allowPeriod: false })),
    ];

    for (const item of fieldsToCheck) {
      expect(item.text).not.toContain("!");
      const res = lintAndCleanClientCopy(item.text, { allowTrailingPeriod: item.allowPeriod });
      expect(res.slopHits).toEqual([]);
    }
  });

  it("tracks monthly uncached API usage atomically in usage-tracker.ts", async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "magnify-usage-"));
    tempDirs.push(tmpDir);
    const usageFile = path.join(tmpDir, "usage-2026-12.json");
    const fixedDate = new Date("2026-12-14T10:00:00Z");

    const initial = await loadMonthlyUsage(usageFile, fixedDate);
    expect(initial.brightDataSerp).toBe(0);

    await recordApiUsage("brightDataSerp", 2, usageFile, fixedDate);
    await recordApiUsage("openPageRankDomains", 4, usageFile, fixedDate);
    const updated = await recordApiUsage("auditsRunThisMonth", 1, usageFile, fixedDate);

    expect(updated.month).toBe("2026-12");
    expect(updated.brightDataSerp).toBe(2);
    expect(updated.openPageRankDomains).toBe(4);
    expect(updated.auditsRunThisMonth).toBe(1);
  });

  it("persists batch queue state and serves /api/jobs/active + PATCH /api/audits/:id/workflow", async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "magnify-v31-api-"));
    tempDirs.push(tmpDir);
    const outputDir = path.join(tmpDir, "output");
    const queuePath = path.join(tmpDir, "queue-state.json");
    const usagePath = path.join(tmpDir, "usage.json");
    await fsp.mkdir(outputDir, { recursive: true });

    const report = buildTestReport();
    await saveAuditReport("craftdemo.co.za", report, outputDir);

    await saveBatchQueueState(
      {
        batchId: "batch-test-1",
        createdAt: "2026-12-14T00:00:00.000Z",
        updatedAt: "2026-12-14T00:00:00.000Z",
        items: [
          {
            url: "https://craftdemo.co.za",
            keyword: "plumber",
            city: "Cape Town",
            status: "completed",
            auditId: "craftdemo.co.za",
          },
          {
            url: "https://pending.co.za",
            keyword: "plumber",
            city: "Cape Town",
            status: "running",
          },
        ],
      },
      queuePath,
    );

    const loadedQueue = await loadBatchQueueState(queuePath);
    expect(loadedQueue?.items[1]?.status).toBe("pending");

    const app = createApp({
      outputDir,
      customBlocklistPath: path.join(tmpDir, "blocklist.json"),
      brandingPath: path.join(tmpDir, "branding.json"),
      queueStatePath: queuePath,
      usagePath,
    });

    const activeJobsRes = await app.request("/api/jobs/active");
    expect(activeJobsRes.status).toBe(200);
    const activeJobsBody = (await activeJobsRes.json()) as { jobs: unknown[] };
    expect(Array.isArray(activeJobsBody.jobs)).toBe(true);

    const batchStateRes = await app.request("/api/batch/state");
    expect(batchStateRes.status).toBe(200);
    const batchStateBody = (await batchStateRes.json()) as {
      state: { batchId: string; items: Array<{ status: string }> };
    };
    expect(batchStateBody.state.batchId).toBe("batch-test-1");
    expect(batchStateBody.state.items[1]?.status).toBe("pending");

    const wfBad = await app.request("/api/audits/craftdemo.co.za/workflow", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "invalid_stage" }),
    });
    expect(wfBad.status).toBe(400);

    const wfOk = await app.request("/api/audits/craftdemo.co.za/workflow", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "brief_sent", note: "Sent to owner on Monday" }),
    });
    expect(wfOk.status).toBe(200);
    const wfBody = (await wfOk.json()) as { workflow: { status: string; note: string } };
    expect(wfBody.workflow.status).toBe("brief_sent");
    expect(wfBody.workflow.note).toBe("Sent to owner on Monday");

    const listRes = await app.request("/api/audits");
    const listBody = (await listRes.json()) as { audits: Array<{ workflowStatus?: string }> };
    expect(listBody.audits[0]?.workflowStatus).toBe("brief_sent");

    await clearBatchQueueState(queuePath);
    expect(await loadBatchQueueState(queuePath)).toBeNull();
  });

  it("renders editorial 2p Brief and 8p Dossier with 0 overflow, 0 uppercase transforms, and hides empty Wayback/CrUX boxes", async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "magnify-pdf-v31-"));
    tempDirs.push(tmpDir);

    const report = buildTestReport();
    const bundle = packVerifiedEvidence(report);
    const dual = buildDeterministicDualNarrative(bundle);
    const emptyAssets = {
      desktopHero: null,
      mobileHero: null,
      desktopAnnotated: null,
      mobileAnnotated: null,
      crop1: null,
      crop2: null,
      competitor1Desktop: null,
      competitor1Mobile: null,
    };

    const brief = await renderBriefPdf({
      report,
      bundle,
      dual,
      branding: DEFAULT_BRANDING,
      logoDataUri: null,
      assets: emptyAssets,
      pdfPath: path.join(tmpDir, "brief.pdf"),
      htmlPath: path.join(tmpDir, "brief.html"),
    });
    const dossier = await renderDossierPdf({
      report,
      bundle,
      dual,
      branding: DEFAULT_BRANDING,
      logoDataUri: null,
      assets: emptyAssets,
      pdfPath: path.join(tmpDir, "dossier.pdf"),
      htmlPath: path.join(tmpDir, "dossier.html"),
    });

    expect(brief.pageCount).toBe(2);
    expect(brief.overflowWarnings).toEqual([]);
    expect(dossier.pageCount).toBe(8);
    expect(dossier.overflowWarnings).toEqual([]);

    const briefHtml = await fsp.readFile(brief.htmlPath, "utf-8");
    const dossierHtml = await fsp.readFile(dossier.htmlPath, "utf-8");

    expect(briefHtml).not.toContain("text-transform: uppercase");
    expect(dossierHtml).not.toContain("text-transform: uppercase");
    expect(dossierHtml).not.toContain("Insufficient Data");
    expect(dossierHtml).not.toContain("Wayback history unavailable");
    expect(dossierHtml).not.toContain("No 6-month CrUX field history");
  }, 45_000);
});
