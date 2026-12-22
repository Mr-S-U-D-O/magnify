import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLocalStoragePorts } from "../src/adapters/local/local-repositories.js";
import { runDecisionEngine } from "../src/analysis/decision-engine.js";
import { computePageGapDiff } from "../src/analysis/page-gap-diff.js";
import { buildQuickWinFixPack } from "../src/lead-magnet/fix-pack.js";
import * as browserReconMod from "../src/modules/browser-recon.js";
import * as multiPageCrawlMod from "../src/modules/multi-page-crawl.js";
import * as uxCroMod from "../src/modules/ux-cro-brand.js";
import type { CompetitorBenchmarkBundle } from "../src/orchestrator/competitor-benchmark.js";
import { runStage1Recon } from "../src/orchestrator/stage1.js";
import { syncCompletedAuditToPorts, type FullAuditReportLike } from "../src/outreach/crm-sync-logic.js";
import { computeV3HealthScore } from "../src/scoring/health-score.js";
import { computeIcpFit, computeIcpFitFromReport } from "../src/scoring/icp-fit.js";
import type {
  BrandReputationData,
  BrowserReconData,
  CruxData,
  MdnObservatoryData,
  MultiPageCrawlData,
  OpenPageRankData,
  Stage1Modules,
  VisualCaptureData,
} from "../src/types/audit.js";
import { makeModuleResult } from "../src/utils/http.js";
import { normalizeTargetUrl, setDefaultDnsLookup } from "../src/utils/url.js";

function makeBaseModules(): Stage1Modules {
  return {
    browserRecon: makeModuleResult<BrowserReconData>(
      "browserRecon",
      "ok",
      {
        httpStatus: 200,
        finalUrl: "https://plumber.co.za/",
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
        trackingPixels: [],
        title: "Cape Town Plumber",
        titleLength: 17,
        metaDescription: "Reliable plumbing repairs and emergency geyser installations in Cape Town.",
        metaDescriptionLength: 74,
        canonicalUrl: "https://plumber.co.za/",
        h1: ["Cape Town Plumber"],
        h1Count: 1,
        h2Count: 2,
        hasViewportMeta: true,
        brokenAssetCount: 0,
        hasMixedContent: false,
        schemaTypes: ["Plumber"],
        navLinks: [{ label: "Contact", path: "/contact" }],
        socialLinks: [],
        marketingSignals: [],
      },
      Date.now(),
    ),
    pagespeed: makeModuleResult("pagespeed", "ok", {
      mobile: {
        strategy: "mobile",
        scores: { performance: 48, seo: 80, accessibility: 85, bestPractices: 75 },
        vitals: { lcpMs: 4200, lcpDisplay: "4.2s", cls: 0.05, tbtMs: 250, fcpMs: 1800 },
        topCulprits: [],
      },
      desktop: null,
    }, Date.now()),
    crux: makeModuleResult<CruxData>("crux", "skipped", null, Date.now()),
    dnsHygiene: makeModuleResult("dnsHygiene", "ok", {
      mxRecords: ["10 aspmx.l.google.com"],
      emailHost: "Google Workspace",
      spfStatus: "valid",
      spfRecord: "v=spf1 include:_spf.google.com ~all",
      dmarcStatus: "missing",
      dmarcRecord: null,
      recommendedDmarcRecord: "v=DMARC1; p=none; rua=mailto:dmarc@plumber.co.za; adkim=r; aspf=r",
      nameservers: ["ns1.example.co.za"],
    }, Date.now()),
    mdnObservatory: makeModuleResult<MdnObservatoryData>("mdnObservatory", "ok", {
      grade: "F",
      score: 10,
      testsPassed: 2,
      testsFailed: 8,
      testsQuantity: 10,
      failedHeaders: ["content-security-policy", "strict-transport-security"],
    }, Date.now()),
    openPageRank: makeModuleResult("openPageRank", "ok", {
      domain: "plumber.co.za",
      pageRankDecimal: 2.4,
      pageRankInteger: 2,
      globalRank: 1200000,
      referringDomains: 18,
      authorityTrend: "stable",
      delta12m: 0,
    }, Date.now()),
    rdap: makeModuleResult("rdap", "ok", {
      domainAgeYears: 4.5,
      registeredAt: "2022-01-01",
      registrar: "ZACR",
      expiresAt: "2027-01-01",
    }, Date.now()),
    sitemapAiReadiness: makeModuleResult("sitemapAiReadiness", "ok", {
      robotsTxtFound: true,
      robotsFound: true,
      sitemapFound: true,
      sitemapUrlsChecked: ["https://plumber.co.za/sitemap.xml"],
      sitemapUrls: ["https://plumber.co.za/sitemap.xml"],
      totalUrlsSampled: 12,
      newestLastmod: "2026-10-01",
      daysSinceLastUpdate: 5,
      internalPaths: ["/contact", "/about"],
      aiBotPolicy: {
        gptBot: "allowed",
        oaiSearchBot: "allowed",
        googleExtended: "allowed",
        perplexityBot: "allowed",
        claudeBot: "allowed",
        ccBot: "allowed",
        allBlockedCount: 0,
      },
      hasLlmsTxt: false,
    }, Date.now()),
    uxCroBrand: makeModuleResult("uxCroBrand", "ok", {
      brandProfile: {
        businessName: "Cape Town Plumber",
        taglineOrDescription: null,
        logoUrl: null,
        brandColors: [],
        primaryOfferingSummary: "Emergency plumbing and geyser repairs in Cape Town",
      },
      croAudit: {
        hasAboveFoldCtaDesktop: false,
        hasAboveFoldCtaMobile: false,
        primaryCtaText: null,
        hasClickToCall: true,
        phoneNumbersCount: 1,
        hasWhatsAppWidget: true,
        hasLeadOrContactForm: true,
        hasLiveChat: false,
        liveChatProvider: null,
        hasTrustSignals: true,
        trustSignalDetails: [],
        hasPricingOrTransparentOffer: false,
        mobileHorizontalOverflow: false,
        smallTapTargetsCount: 0,
        brokenImagesCount: 0,
      },
      accessibility: { totalViolations: 0, criticalCount: 0, seriousCount: 0, topViolations: [] },
    }, Date.now()),
    visualCapture: makeModuleResult<VisualCaptureData>("visualCapture", "skipped", null, Date.now()),
    multiPageCrawl: makeModuleResult<MultiPageCrawlData>("multiPageCrawl", "ok", {
      pagesCrawled: [],
      summary: {
        pagesAudited: 5,
        brokenPagesCount: 0,
        thinContentPages: [],
        duplicateTitleGroups: [],
        duplicateMetaGroups: [],
        missingH1Pages: [],
        totalImgsMissingAlt: 0,
        missingOgShareCardPagesCount: 0,
        redirectChainsCount: 0,
        avgWordCount: 450,
      },
    }, Date.now()),
    waybackHistory: makeModuleResult("waybackHistory", "ok", {
      firstArchivedYear: 2022,
      capturesLast12Months: 4,
      lastCaptureDate: "2026-10-01",
      latestSnapshotDate: "2026-10-01",
      totalMonthlyCaptures: 4,
      estimatedLastMajorChangeDate: "2026-08-01",
      monthlyTimeline: [],
    }, Date.now()),
  };
}

describe("Phase 3 — Contact Discovery, Local SA ICP, Health Score & Playbooks", () => {
  const tmpDirs: string[] = [];

  function makeTmpDir(prefix = "magnify-p3-"): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tmpDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    setDefaultDnsLookup(null);
    vi.restoreAllMocks();
    while (tmpDirs.length > 0) {
      fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("1. Stage 1 wires contact & phone discovery end-to-end and crm-sync persists contacts", async () => {
    setDefaultDnsLookup(async () => [{ address: "93.184.216.34", family: 4 }]);

    const homeHtml = `<html><body><a href="tel:+27 11 555 1234">Call</a><a href="mailto:newsletter@acme.co.za">Newsletter</a></body></html>`;
    const contactHtml = `<html><body><a href="mailto:info@acme.co.za">Info</a><a href="mailto:founder@acme.co.za">Founder</a></body></html>`;

    const baseBr = makeBaseModules().browserRecon.data!;
    vi.spyOn(browserReconMod, "runBrowserRecon").mockImplementation(async (_t, opts) => {
      opts?.onHtmlCaptured?.("https://acme.co.za/", homeHtml);
      return makeModuleResult("browserRecon", "ok", baseBr, Date.now());
    });
    vi.spyOn(uxCroMod, "runUxCroBrand").mockResolvedValue(
      makeBaseModules().uxCroBrand!,
    );
    vi.spyOn(multiPageCrawlMod, "runMultiPageCrawl").mockImplementation(async (_t, opts) => {
      opts?.onHtmlCaptured?.("https://acme.co.za/contact", contactHtml);
      return makeModuleResult<MultiPageCrawlData>(
        "multiPageCrawl",
        "ok",
        makeBaseModules().multiPageCrawl!.data!,
        Date.now(),
      );
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("dns-query") && url.includes("type=MX")) {
        return new Response(
          JSON.stringify({ Status: 0, Answer: [{ data: "10 aspmx.l.google.com." }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    });

    const report = await runStage1Recon("https://acme.co.za", {
      skipVisuals: true,
      keepBrowserOpen: true,
      bypassCache: true,
    });

    const cd = report.modules.contactDiscovery;
    expect(cd?.status).toBe("ok");
    expect(cd?.data?.phones).toContain("+27 11 555 1234");
    const emails = cd?.data?.contacts.map((c) => c.email) ?? [];
    expect(emails[0]).toBe("founder@acme.co.za");
    expect(emails.indexOf("info@acme.co.za")).toBeLessThan(emails.indexOf("newsletter@acme.co.za"));

    const tmpOut = makeTmpDir();
    const ports = await createLocalStoragePorts({
      dbPath: ":memory:",
      outputDir: tmpOut,
      operatorEmail: "op@agency.co.za",
    });
    const fullReport: FullAuditReportLike = {
      stage1: report,
      stage2: {
        query: {
          primaryQuery: "plumber cape town",
          queriesUsed: ["plumber cape town"],
          businessScope: "local",
          country: "za",
          city: "Cape Town",
        },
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
      stage3: { matrix: [], pageGapDiff: { gaps: [] } },
    };
    const { lead } = await syncCompletedAuditToPorts(ports, fullReport, { generateEmail1: false });
    const savedContacts = await ports.leads.listContacts(lead.id);
    expect(savedContacts.some((c) => c.email === "founder@acme.co.za" && c.isPrimary)).toBe(true);
  });

  it("2. Local SA service business scores 'hot' without eCommerce/ads, and computeIcpFitFromReport is consistent", () => {
    const modules = makeBaseModules();
    const v3 = computeV3HealthScore({ modules, prospectGoogleRank: null });
    const brandRep = makeModuleResult<BrandReputationData>("brandReputation", "ok", {
      brandQuery: "Cape Town Plumber",
      prospectGbp: {
        found: true,
        title: "Cape Town Plumber",
        rating: 4.8,
        reviewCount: 30,
        address: "Cape Town",
        phone: "021 555 0100",
        category: "Plumber",
        hasKnowledgePanel: true,
      },
      competitorReviews: [],
      thirdPartyReviewSites: [],
      brandSerpOwnership: { holdsRank1: true, prospectRank: 1, competitorsBiddingOnBrand: [] },
      indexCoverage: { indexedPagesEstimate: 10, sitemapUrlCount: 12, status: "healthy" },
      peopleAlsoAsk: [],
      relatedSearches: [],
      discoveredSocialUrls: [],
    }, Date.now());

    const res = computeIcpFit({
      modules,
      v3HealthScore: v3,
      brandReputation: brandRep,
      pageGapCount: 3,
      prospectGoogleRank: null,
    });
    expect(res.tier).toBe("hot");
    expect(res.score).toBeGreaterThanOrEqual(65);

    const fromReport = computeIcpFitFromReport({
      stage1: { modules },
      v3HealthScore: v3,
      stage2: {
        brandReputation: brandRep,
        selection: { prospectRanks: { googleRank: null } },
      },
      stage3: { pageGapDiff: { gaps: [{}, {}, {}] } },
    });
    expect(fromReport.score).toBe(res.score);
    expect(fromReport.tier).toBe(res.tier);
  });

  it("3. Health score avoids MDN 429 inflation, OPR skipped inflation, and skipped SERP rank=25 penalty", () => {
    const base = makeBaseModules();
    const gradeFScore = computeV3HealthScore({ modules: base, prospectGoogleRank: undefined });

    const mdnBlockedModules: Stage1Modules = {
      ...base,
      mdnObservatory: makeModuleResult<MdnObservatoryData>("mdnObservatory", "blocked", null, Date.now(), {
        httpStatus: 429,
        reason: "Rate limited",
      }),
    };
    const blockedScore = computeV3HealthScore({
      modules: mdnBlockedModules,
      prospectGoogleRank: undefined,
    });
    expect(blockedScore.overallScore).toBeLessThanOrEqual(gradeFScore.overallScore);

    const oprSkippedModules: Stage1Modules = {
      ...base,
      openPageRank: makeModuleResult<OpenPageRankData>("openPageRank", "skipped", null, Date.now(), {
        reason: "403 skipped",
      }),
    };
    const oprSkippedScore = computeV3HealthScore({
      modules: oprSkippedModules,
      prospectGoogleRank: undefined,
    });
    expect(oprSkippedScore.pillarScores.authorityAndCompetitive.effectiveWeight).toBeLessThan(
      gradeFScore.pillarScores.authorityAndCompetitive.effectiveWeight,
    );
    expect(oprSkippedScore.pillarScores.authorityAndCompetitive.effectiveWeight).toBeLessThan(6);
    expect(oprSkippedScore.pillarScores.authorityAndCompetitive.score ?? 0).toBeLessThanOrEqual(65);

    const serpUnrankedScore = computeV3HealthScore({
      modules: base,
      prospectGoogleRank: null,
    });
    expect(gradeFScore.pillarScores.searchAndMultiPageSeo.score).toBeGreaterThan(
      serpUnrankedScore.pillarScores.searchAndMultiPageSeo.score ?? 0,
    );
  });

  it("4. Cross-module consistency: schema allowlist, monitoring_only DMARC, enforced DMARC fix-pack, PostalAddress & llms.txt", () => {
    const modules = makeBaseModules();
    modules.browserRecon.data!.schemaTypes = ["Store"];
    modules.dnsHygiene.data!.dmarcStatus = "monitoring_only";
    modules.dnsHygiene.data!.recommendedDmarcRecord =
      "v=DMARC1; p=quarantine; pct=25; rua=mailto:dmarc@plumber.co.za; adkim=r; aspf=r";

    const v3 = computeV3HealthScore({ modules, prospectGoogleRank: 2 });
    const decision = runDecisionEngine({
      target: normalizeTargetUrl("https://plumber.co.za"),
      modules,
      v3HealthScore: v3,
      prospectGoogleRank: 2,
      competitorCount: 1,
    });

    expect(v3.pillarScores.securityEmailAiReadiness.reasons.some((r) => r.includes("Entity schema present"))).toBe(true);
    const dmarcOpp = decision.opportunities.find((o) => o.id === "opp-dmarc");
    expect(dmarcOpp).toBeDefined();
    expect(dmarcOpp?.copyPasteSnippet).toContain("p=quarantine");

    const aiOpp = decision.opportunities.find((o) => o.id === "opp-ai-readiness");
    expect(aiOpp?.copyPasteSnippet).toContain("/contact");

    const enforcedPack = buildQuickWinFixPack({
      domain: "plumber.co.za",
      origin: "https://plumber.co.za",
      businessName: "Cape Town Plumber",
      primaryOfferingSummary: "Emergency plumbing and geyser repairs in Cape Town",
      city: "Cape Town",
      country: "za",
      dmarcStatus: "enforced",
      commercialPaths: ["/contact"],
    });
    expect(enforcedPack.dmarcRecord).toBe("");
    expect(enforcedPack.metaTagsSnippet).not.toContain("fast quotes, clear pricing");
    expect(enforcedPack.jsonLdSnippet).toContain("PostalAddress");
    expect(enforcedPack.jsonLdSnippet).toContain('"addressCountry": "ZA"');
    expect(enforcedPack.llmsTxt).toBe(aiOpp?.copyPasteSnippet);
  });

  it("5. Page-gap-diff avoids 1-token masking & keeps /booking, and re-audit computes deltaVsPreviousJson", async () => {
    const base = makeBaseModules();
    base.browserRecon.data!.navLinks = [{ label: "Solar", path: "/solar" }];

    const competitor: CompetitorBenchmarkBundle = {
      candidate: {
        domain: "rival-solar.co.za",
        sampleUrl: "https://rival-solar.co.za/",
        googleRank: 1,
        bingRank: null,
        selectionSource: "serp",
      },
      isLikelyMarketplace: false,
      browserRecon: makeModuleResult<BrowserReconData>("browserRecon", "ok", {
        ...base.browserRecon.data!,
        navLinks: [
          { label: "Commercial Solar Battery Installation", path: "/commercial-solar-battery-installation" },
          { label: "Online Booking", path: "/booking" },
        ],
      }, Date.now()),
      pagespeed: base.pagespeed,
      sitemapAiReadiness: makeModuleResult("sitemapAiReadiness", "ok", {
        ...base.sitemapAiReadiness.data!,
        internalPaths: ["/commercial-solar-battery-installation", "/booking"],
      }, Date.now()),
      dnsHygiene: base.dnsHygiene,
      mdnObservatory: base.mdnObservatory,
      openPageRank: null,
    };

    const diff = computePageGapDiff(
      {
        schemaVersion: "1.0.0",
        generatedAt: new Date().toISOString(),
        totalDurationMs: 100,
        target: normalizeTargetUrl("https://plumber.co.za"),
        healthScore: {
          overallScore: 60,
          confidence: "medium",
          availableWeightPercent: 100,
          pillarScores: {} as never,
          excludedSignals: [],
        },
        modules: base,
      },
      [competitor],
      { country: "za" },
    );

    expect(
      diff.gaps.some((g) =>
        g.competitorExamples.some((e) => e.path === "/commercial-solar-battery-installation"),
      ),
    ).toBe(true);
    expect(
      diff.gaps.some((g) => g.competitorExamples.some((e) => e.path === "/booking")),
    ).toBe(true);

    // Re-audit delta check via syncFullAuditToCrm
    const tmpOut = makeTmpDir();
    const ports = await createLocalStoragePorts({
      dbPath: ":memory:",
      outputDir: tmpOut,
      operatorEmail: "op@agency.co.za",
    });
    const report1: FullAuditReportLike = {
      stage1: {
        schemaVersion: "1.0.0",
        generatedAt: new Date().toISOString(),
        totalDurationMs: 100,
        target: normalizeTargetUrl("https://reaudit.co.za"),
        healthScore: {
          overallScore: 52,
          confidence: "medium",
          availableWeightPercent: 100,
          pillarScores: {} as never,
          excludedSignals: [],
        },
        modules: base,
      },
      v3HealthScore: computeV3HealthScore({ modules: base, prospectGoogleRank: 8 }),
      stage2: {
        query: { primaryQuery: "plumber", queriesUsed: ["plumber"], businessScope: "local", country: "za" },
        selection: {
          prospectRanks: {
            googleRank: 8,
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
      stage3: { matrix: [], pageGapDiff: { gaps: [] } },
    };
    await syncCompletedAuditToPorts(ports, report1, { generateEmail1: false });

    const improvedModules = makeBaseModules();
    improvedModules.dnsHygiene.data!.dmarcStatus = "enforced";
    const report2: FullAuditReportLike = {
      ...report1,
      stage1: {
        schemaVersion: "1.0.0",
        generatedAt: new Date().toISOString(),
        totalDurationMs: 100,
        target: normalizeTargetUrl("https://reaudit.co.za"),
        healthScore: {
          overallScore: 74,
          confidence: "medium",
          availableWeightPercent: 100,
          pillarScores: {} as never,
          excludedSignals: [],
        },
        modules: improvedModules,
      },
      v3HealthScore: computeV3HealthScore({ modules: improvedModules, prospectGoogleRank: 4 }),
    };
    const { audit: secondAudit } = await syncCompletedAuditToPorts(ports, report2, { generateEmail1: false });
    expect(secondAudit.deltaVsPreviousJson).not.toBeNull();
    const parsedDelta = JSON.parse(secondAudit.deltaVsPreviousJson!) as { dmarcChanged: string | null };
    expect(parsedDelta.dmarcChanged).toBe("missing -> enforced");
  });
});
