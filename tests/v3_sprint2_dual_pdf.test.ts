import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { runDecisionEngine } from "../src/analysis/decision-engine.js";
import {
  DEFAULT_BRANDING,
  loadBrandingConfig,
  saveBrandingConfig,
  validateHexColor,
} from "../src/config/branding.js";
import { cleanBrandDisplayName } from "../src/modules/ux-cro-brand.js";
import type { FullAuditReport } from "../src/orchestrator/full-audit.js";
import {
  renderActivityTimelineSvg,
  renderComparisonBarsSvg,
  renderConversionFrictionFunnelSvg,
  renderImpactEffortMatrixSvg,
  renderRadarChartSvg,
  renderScoreDonutSvg,
  renderSiteGapDiagramSvg,
  renderSpeedWaterfallSvg,
} from "../src/pdf/diagrams.js";
import { renderBriefPdf, renderDossierPdf } from "../src/pdf/renderer.js";
import { computeHealthScore, computeV3HealthScore } from "../src/scoring/health-score.js";
import { packVerifiedEvidence } from "../src/synthesis/evidence-packer.js";
import { buildDeterministicDualNarrative } from "../src/synthesis/fallback-compiler.js";
import { containsInternalJargon } from "../src/synthesis/text-guard.js";
import { ClientDualNarrativeSchema } from "../src/synthesis/types.js";
import type {
  CruxData,
  MdnObservatoryData,
  ModuleResult,
  OpenPageRankData,
  RdapData,
  Stage1Modules,
  TrancoData,
} from "../src/types/audit.js";
import type { SerpSearchResponse } from "../src/serp/types.js";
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

function buildSampleReport(): FullAuditReport {
  const target = {
    rawInput: "https://macramos.co.za",
    normalizedUrl: "https://macramos.co.za/",
    origin: "https://macramos.co.za",
    hostname: "macramos.co.za",
    registrableDomain: "macramos.co.za",
  };

  const modules: Stage1Modules = {
    browserRecon: makeStub("browserRecon", "ok", {
      httpStatus: 200,
      finalUrl: "https://macramos.co.za/",
      redirected: false,
      headers: {
        server: "Apache",
        xPoweredBy: null,
        cfRay: null,
        xVercelId: null,
        strictTransportSecurity: null,
        contentSecurityPolicy: null,
      },
      cmsAndStack: ["WordPress"],
      trackingPixels: ["GA4"],
      title: "MacRamos Plumbing®™ Call 082-550-3306 No Call Out Fees",
      titleLength: 55,
      metaDescription: "Plumber Gauteng: MacRamos Plumbing covers 20 cities from Pretoria to the Vaal.",
      metaDescriptionLength: 76,
      canonicalUrl: "https://macramos.co.za/",
      h1: ["Plumber Gauteng: MacRamos Plumbing"],
      h1Count: 1,
      h2Count: 4,
      hasViewportMeta: true,
      brokenAssetCount: 0,
      hasMixedContent: false,
      schemaTypes: ["LocalBusiness"],
      navLinks: [{ label: "Services", path: "/services" }],
      socialLinks: ["https://www.instagram.com/macramos/"],
      marketingSignals: [],
    }),
    pagespeed: makeStub("pagespeed", "ok", {
      mobile: {
        strategy: "mobile",
        scores: { performance: 70, seo: 90, accessibility: 85, bestPractices: 80 },
        vitals: { lcpMs: 17200, lcpDisplay: "17.2 s", cls: 0.02, tbtMs: 200, fcpMs: 2500 },
        topCulprits: [
          {
            auditId: "unused-css-rules",
            title: "Reduce unused CSS",
            topAsset: "pagelayer/css/combined.css",
            overallSavingsMs: 150,
            wastedBytes: 36000,
          },
        ],
      },
      desktop: {
        strategy: "desktop",
        scores: { performance: 88, seo: 90, accessibility: 88, bestPractices: 85 },
        vitals: { lcpMs: 2100, lcpDisplay: "2.1 s", cls: 0.01, tbtMs: 50, fcpMs: 900 },
        topCulprits: [],
      },
    }),
    crux: makeStub<CruxData>("crux", "insufficient_data", null, "Low traffic"),
    dnsHygiene: makeStub("dnsHygiene", "ok", {
      mxRecords: ["10 mail.macramos.co.za"],
      emailHost: "cPanel/Custom",
      spfStatus: "valid",
      spfRecord: "v=spf1 +a +mx ~all",
      dmarcStatus: "missing",
      dmarcRecord: null,
      recommendedDmarcRecord: "v=DMARC1; p=none;",
      nameservers: ["ns1.macramos.co.za"],
    }),
    mdnObservatory: makeStub<MdnObservatoryData>("mdnObservatory", "ok", {
      grade: "D-",
      score: 30,
      testsPassed: 5,
      testsFailed: 5,
      testsQuantity: 10,
      failedHeaders: ["strict-transport-security", "content-security-policy"],
    }),
    openPageRank: makeStub<OpenPageRankData>("openPageRank", "ok", {
      domain: "macramos.co.za",
      pageRankDecimal: 0.7,
      pageRankInteger: 1,
      globalRank: null,
      referringDomains: 2,
      authorityTrend: "stable",
      delta12m: 0,
      asOf: "2026-12-01",
    }),
    tranco: makeStub<TrancoData>("tranco", "insufficient_data", null, "Unranked"),
    rdap: makeStub<RdapData>("rdap", "insufficient_data", null, "HTTP 404"),
    crtSubdomains: makeStub("crtSubdomains", "ok", {
      uniqueSubdomainCount: 3,
      notableSubdomains: [],
      sampleSubdomains: ["mail.macramos.co.za"],
    }),
    sitemapAiReadiness: makeStub("sitemapAiReadiness", "ok", {
      robotsTxtFound: true,
      hasLlmsTxt: false,
      aiBotPolicy: {
        gptBot: "unspecified",
        oaiSearchBot: "unspecified",
        googleExtended: "unspecified",
        perplexityBot: "unspecified",
        claudeBot: "unspecified",
        ccBot: "unspecified",
        allBlockedCount: 0,
      },
      sitemapFound: true,
      sitemapUrlsChecked: ["https://macramos.co.za/sitemap.xml"],
      totalUrlsSampled: 31,
      newestLastmod: "2026-11-27T00:00:00Z",
      daysSinceLastUpdate: 17,
      internalPaths: ["/", "/services", "/contact"],
    }),
    uxCroBrand: makeStub("uxCroBrand", "ok", {
      brandProfile: {
        businessName: "MacRamos Plumbing®™ Call 082-550-3306 No Call Out Fees",
        taglineOrDescription: "Plumber Gauteng covering 20 cities from Pretoria to the Vaal.",
        logoUrl: null,
        brandColors: ["#4169e1", "#0072b7", "#fb5400"],
        primaryOfferingSummary: "Plumber Gauteng: MacRamos Plumbing",
      },
      croAudit: {
        hasAboveFoldCtaDesktop: true,
        hasAboveFoldCtaMobile: true,
        primaryCtaText: "Contact",
        hasClickToCall: true,
        phoneNumbersCount: 3,
        hasWhatsAppWidget: true,
        hasLeadOrContactForm: false,
        hasLiveChat: false,
        liveChatProvider: null,
        hasTrustSignals: true,
        trustSignalDetails: ["Guarantee/Certification"],
        hasPricingOrTransparentOffer: true,
        mobileHorizontalOverflow: false,
        smallTapTargetsCount: 0,
        brokenImagesCount: 0,
      },
      accessibility: { totalViolations: 3, criticalCount: 0, seriousCount: 3, topViolations: [] },
    }),
    multiPageCrawl: makeStub("multiPageCrawl", "ok", {
      pagesCrawled: [
        {
          url: "https://macramos.co.za/",
          path: "/",
          statusCode: 200,
          redirectedTo: null,
          title: "MacRamos Plumbing",
          titleLength: 17,
          metaDescription: "Plumber Gauteng",
          metaLength: 15,
          h1Count: 1,
          wordCount: 1200,
          imgCount: 8,
          imgsMissingAlt: 0,
          hasOgTitle: true,
          hasOgImage: true,
          internalLinksCount: 12,
        },
      ],
      summary: {
        pagesAudited: 1,
        brokenPagesCount: 0,
        redirectChainsCount: 0,
        thinContentPages: [],
        duplicateTitleGroups: [],
        duplicateMetaGroups: [],
        missingH1Pages: [],
        totalImgsMissingAlt: 0,
        missingOgShareCardPagesCount: 0,
        avgWordCount: 1200,
      },
    }),
    socialActivity: makeStub("socialActivity", "ok", {
      channels: [
        { platform: "Instagram", status: "found_in_serp_not_linked", url: "https://instagram.com/macramos", handle: "macramos" },
        { platform: "Facebook", status: "not_detected", url: null, handle: null },
        { platform: "LinkedIn", status: "not_detected", url: null, handle: null },
        { platform: "TikTok", status: "not_detected", url: null, handle: null },
        { platform: "YouTube", status: "not_detected", url: null, handle: null },
        { platform: "X", status: "not_detected", url: null, handle: null },
        { platform: "WhatsApp", status: "linked_and_found", url: "https://wa.me/27825503306", handle: "27825503306" },
      ],
      activeChannelsCount: 2,
      missingCoreChannels: ["Facebook", "LinkedIn", "TikTok", "YouTube"],
      brokenSocialLinks: [],
    }),
    paidAdSignals: makeStub("paidAdSignals", "ok", {
      adPixels: [],
      analyticsTools: ["GA4"],
      crmAndEmail: [],
      conversionTools: ["WhatsApp"],
      prospectRunningGoogleAdsOnTargetQuery: false,
      competitorsRunningGoogleAds: [],
      adSpendLeakWarning: false,
      adSpendLeakReason: null,
      googleAdsTransparencyUrl: "https://adstransparency.google.com/?domain=macramos.co.za",
    }),
    waybackHistory: makeStub("waybackHistory", "ok", {
      firstArchivedYear: 2020,
      latestSnapshotDate: "2026-08-10",
      totalMonthlyCaptures: 24,
      capturesLast12Months: 2,
      estimatedLastMajorChangeDate: "2024-05",
      monthlyTimeline: [
        { month: "2025-01", captures: 1, avgBytes: 42000 },
        { month: "2025-06", captures: 2, avgBytes: 43000 },
        { month: "2026-01", captures: 1, avgBytes: 44000 },
        { month: "2026-08", captures: 1, avgBytes: 45000 },
      ],
    }),
  };

  const healthScore = computeHealthScore(modules);
  const v3HealthScore = computeV3HealthScore({
    modules,
    prospectGoogleRank: null,
    prospectBingRank: null,
    pageGapCount: 3,
  });

  const decisionEngine = runDecisionEngine({
    target,
    modules,
    v3HealthScore,
    prospectGoogleRank: null,
    competitorCount: 3,
  });

  return {
    schemaVersion: "3.0.0",
    generatedAt: "2026-12-14T00:00:00.000Z",
    totalDurationMs: 1200,
    stage1: {
      schemaVersion: "1.0.0",
      generatedAt: "2026-12-14T00:00:00.000Z",
      totalDurationMs: 1000,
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
        rationale: "User query",
      },
      googleSerp: makeStub<SerpSearchResponse>("serpGoogle", "skipped", null, "Test"),
      bingSerp: makeStub<SerpSearchResponse>("serpBing", "skipped", null, "Test"),
      selection: {
        prospectRanks: {
          googleRank: null,
          googleRankingUrl: null,
          bingRank: null,
          bingRankingUrl: null,
          googleLocalPackMentioned: false,
        },
        selectedCompetitors: [
          { domain: "topplumber.co.za", sampleUrl: "https://topplumber.co.za", googleRank: 2, bingRank: 3, selectionSource: "serp" },
        ],
        backupCandidates: [],
        filteredOut: [],
      },
      brandReputation: makeStub("brandReputation", "ok", {
        brandQuery: '"MacRamos Plumbing" Johannesburg',
        prospectGbp: {
          found: true,
          title: "MacRamos Plumbing",
          rating: 5,
          reviewCount: 38,
          address: null,
          phone: "082 550 3306",
          category: "Plumber",
          hasKnowledgePanel: true,
        },
        competitorReviews: [{ domain: "topplumber.co.za", title: "Top Plumber", rating: 4.8, reviewCount: 92 }],
        thirdPartyReviewSites: [],
        brandSerpOwnership: { holdsRank1: true, prospectRank: 1, competitorsBiddingOnBrand: [] },
        indexCoverage: { indexedPagesEstimate: 28, sitemapUrlCount: 31, status: "healthy" },
        peopleAlsoAsk: [{ question: "How much does a plumber charge in Johannesburg?" }],
        relatedSearches: ["emergency plumber johannesburg"],
        discoveredSocialUrls: [],
      }),
    },
    stage3: {
      matrix: [
        {
          domain: "macramos.co.za",
          role: "prospect",
          googleRank: null,
          bingRank: null,
          mobilePerformance: { value: 70, display: "70/100", status: "ok" },
          mobileLcp: { value: "17.2 s", display: "17.2 s", status: "ok" },
          openPageRank: { value: 0.7, display: "0.7", status: "ok" },
          referringDomains: 2,
          authorityTrend: "stable",
          securityGrade: { value: "D-", display: "D-", status: "ok" },
          dmarcStatus: { value: "missing", display: "missing", status: "ok" },
          cms: { value: "WordPress", display: "WordPress", status: "ok" },
          hasLocalOrOrgSchema: { value: true, display: "Yes", status: "ok" },
          daysSinceLastUpdate: { value: 17, display: "17d", status: "ok" },
          sitemapUrlCount: { value: 31, display: "31", status: "ok" },
          navLinkCount: { value: 5, display: "5", status: "ok" },
        },
        {
          domain: "topplumber.co.za",
          role: "competitor",
          googleRank: 2,
          bingRank: 3,
          mobilePerformance: { value: 92, display: "92/100", status: "ok" },
          mobileLcp: { value: "2.1 s", display: "2.1 s", status: "ok" },
          openPageRank: { value: 2.4, display: "2.4", status: "ok" },
          referringDomains: 45,
          authorityTrend: "rising",
          securityGrade: { value: "C", display: "C", status: "ok" },
          dmarcStatus: { value: "enforced", display: "enforced", status: "ok" },
          cms: { value: "WordPress", display: "WordPress", status: "ok" },
          hasLocalOrOrgSchema: { value: true, display: "Yes", status: "ok" },
          daysSinceLastUpdate: { value: 5, display: "5d", status: "ok" },
          sitemapUrlCount: { value: 100, display: "100", status: "ok" },
          navLinkCount: { value: 8, display: "8", status: "ok" },
        },
      ],
      competitors: [],
      pageGapDiff: {
        status: "ok",
        gaps: [
          {
            topicLabel: "Geyser Repairs",
            category: "service",
            priority: "high",
            foundInCompetitorCount: 2,
            appearsInCompetitorNav: true,
            competitorExamples: [{ domain: "topplumber.co.za", path: "/geyser-repairs", source: "nav" }],
          },
          {
            topicLabel: "Pricing",
            category: "trust_conversion",
            priority: "high",
            foundInCompetitorCount: 1,
            appearsInCompetitorNav: true,
            competitorExamples: [{ domain: "topplumber.co.za", path: "/pricing", source: "nav" }],
          },
        ],
      },
    },
    v3HealthScore,
    decisionEngine,
  };
}

describe("V3 Sprint 2 — Brand Sanitizer & Archetype Speed Guard", () => {
  it("strips phone numbers, trademark symbols, and sales taglines in cleanBrandDisplayName", () => {
    expect(
      cleanBrandDisplayName("MacRamos Plumbing®™ Call 082-550-3306 No Call Out Fees", "macramos.co.za"),
    ).toBe("MacRamos Plumbing");
    expect(cleanBrandDisplayName("Divinity Cosmetics | Shop Now", "shopdivinitycosmetics.co.za")).toBe(
      "Divinity Cosmetics",
    );
  });

  it("does NOT classify a 17.2s mobile LCP site as Invisible on Search Despite a Solid Site", () => {
    const report = buildSampleReport();
    expect(report.decisionEngine?.archetype.id).not.toBe("invisible_on_search_solid_site");
    expect(report.decisionEngine?.archetype.id).toBe("outpaced_by_faster_rivals");
  });
});

describe("V3 Sprint 2 — Agency Branding Config & Hex Validation", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fsp.rm(dir, { recursive: true, force: true });
    }
  });

  it("loads defaults, saves and loads branding.json override, and validates hex colors", async () => {
    expect(validateHexColor("#12abEF", "#000000")).toBe("#12abEF");
    expect(validateHexColor("javascript:alert(1)", "#1D4ED8")).toBe("#1D4ED8");

    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "magnify-branding-"));
    tempDirs.push(dir);
    const customPath = path.join(dir, "branding.json");

    const def = await loadBrandingConfig(customPath);
    expect(def.agencyName).toBe(DEFAULT_BRANDING.agencyName);

    await saveBrandingConfig(
      {
        agencyName: "Apex Digital SA",
        accentColor: "#0F766E",
        agencyEmail: "hello@apexdigital.co.za",
      },
      customPath,
    );

    const loaded = await loadBrandingConfig(customPath);
    expect(loaded.agencyName).toBe("Apex Digital SA");
    expect(loaded.accentColor).toBe("#0F766E");
    expect(loaded.agencyEmail).toBe("hello@apexdigital.co.za");
  });
});

describe("V3 Sprint 2 — Native SVG Diagram Library & XSS Escaping", () => {
  it("generates valid SVG strings for all 7 diagram types and escapes <script> payloads", () => {
    const xss = '<script>alert("xss")</script>';
    const svgs = [
      renderScoreDonutSvg(73, xss),
      renderRadarChartSvg([{ label: xss, score: 70 }, { label: "UX", score: 80 }, { label: "SEO", score: 65 }]),
      renderSpeedWaterfallSvg(17.2, 2.1, xss),
      renderConversionFrictionFunnelSvg([{ stage: xss, status: "warn", detail: xss }]),
      renderActivityTimelineSvg([{ month: "2026-01", captures: 2, avgBytes: 12000 }], 12, 2020),
      renderComparisonBarsSvg(xss, [{ label: xss, value: 38, isClient: true }], "reviews"),
      renderSiteGapDiagramSvg(8, [{ label: xss, path: "/test" }]),
      renderImpactEffortMatrixSvg([
        {
          id: "1",
          pillar: "speedAndMobile",
          title: xss,
          evidence: "ev",
          clientImpact: "imp",
          impactScore: 9,
          effortScore: 3,
          quadrant: "quick_win",
          roadmapPhase: "days_1_30",
          estimatedTime: "2h",
        },
      ]),
    ];

    for (const svg of svgs) {
      expect(svg.startsWith("<svg")).toBe(true);
      expect(svg.endsWith("</svg>")).toBe(true);
      expect(svg).not.toContain("<script>");
    }
  });
});

describe("V3 Sprint 2 — ClientDualNarrative & Dual PDF Rendering (2p Brief + 8p Dossier)", () => {
  const tempDirs: string[] = [];

  afterAll(async () => {
    await closeBrowser();
  });

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fsp.rm(dir, { recursive: true, force: true });
    }
  });

  it("builds valid ClientDualNarrative with zero internal jargon and renders 2-page Brief + 8-page Dossier PDFs", async () => {
    const report = buildSampleReport();
    const bundle = packVerifiedEvidence(report);
    const dual = buildDeterministicDualNarrative(bundle);

    const parsed = ClientDualNarrativeSchema.safeParse({
      brief: dual.brief,
      dossier: dual.dossier,
    });
    expect(parsed.success).toBe(true);

    const fullText = JSON.stringify(dual);
    expect(containsInternalJargon(fullText)).toBe(false);
    expect(bundle.v3?.clientDisplayName).toBe("MacRamos Plumbing");

    const outDir = await fsp.mkdtemp(path.join(os.tmpdir(), "magnify-dual-pdf-"));
    tempDirs.push(outDir);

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

    const briefRes = await renderBriefPdf({
      report,
      bundle,
      dual,
      branding: DEFAULT_BRANDING,
      logoDataUri: null,
      assets: emptyAssets,
      pdfPath: path.join(outDir, "brief.pdf"),
      htmlPath: path.join(outDir, "brief.html"),
    });

    expect(briefRes.pageCount).toBe(2);
    expect(briefRes.overflowWarnings).toEqual([]);

    const dossierRes = await renderDossierPdf({
      report,
      bundle,
      dual,
      branding: DEFAULT_BRANDING,
      logoDataUri: null,
      assets: emptyAssets,
      pdfPath: path.join(outDir, "dossier.pdf"),
      htmlPath: path.join(outDir, "dossier.html"),
    });

    expect(dossierRes.pageCount).toBe(8);
    expect(dossierRes.overflowWarnings).toEqual([]);
  }, 30_000);
});
