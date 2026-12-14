import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runDecisionEngine } from "../src/analysis/decision-engine.js";
import { summarizeMultiPageCrawl } from "../src/modules/multi-page-crawl.js";
import { computePaidAdSignals } from "../src/modules/paid-ad-signals.js";
import { analyzeSocialActivity, classifySocialHttpStatus } from "../src/modules/social-activity.js";
import { parseWaybackCdxRows } from "../src/modules/wayback-history.js";
import { computeV3HealthScore } from "../src/scoring/health-score.js";
import { deleteSavedAudit, resolveAuditPaths } from "../src/server/store.js";
import type {
  CrawledPageDiagnostic,
  CruxData,
  MdnObservatoryData,
  ModuleResult,
  NormalizedTarget,
  OpenPageRankData,
  Stage1Modules,
  TrancoData,
} from "../src/types/audit.js";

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

const TARGET: NormalizedTarget = {
  rawInput: "https://example.co.za",
  normalizedUrl: "https://example.co.za/",
  origin: "https://example.co.za",
  hostname: "example.co.za",
  registrableDomain: "example.co.za",
};

describe("V3 Sprint 1 — Wayback History CDX Parser", () => {
  it("slices header row (rows[0]), detects >35% major-change jump, and returns null on empty/header-only", () => {
    expect(parseWaybackCdxRows([])).toBeNull();
    expect(parseWaybackCdxRows([["timestamp", "statuscode", "length"]])).toBeNull();

    const rows = [
      ["timestamp", "statuscode", "length"],
      ["20240115120000", "200", "12000"],
      ["20240615120000", "200", "13000"],
      ["20260310120000", "200", "28000"], // >115% jump -> major change
      ["20261110120000", "200", "29000"],
    ];

    const parsed = parseWaybackCdxRows(rows, new Date("2026-12-14T00:00:00Z"));
    expect(parsed).not.toBeNull();
    expect(parsed!.firstArchivedYear).toBe(2024);
    expect(parsed!.latestSnapshotDate).toBe("2026-11-10");
    expect(parsed!.totalMonthlyCaptures).toBe(4);
    expect(parsed!.capturesLast12Months).toBe(2);
    expect(parsed!.estimatedLastMajorChangeDate).toBe("2026-03");
    expect(parsed!.monthlyTimeline).toHaveLength(4);
  });
});

describe("V3 Sprint 1 — Multi-Page Crawl Aggregation", () => {
  it("aggregates broken 404s, thin content, duplicate titles, missing alts, and missing OG cards", () => {
    const pages: CrawledPageDiagnostic[] = [
      {
        url: "https://example.co.za/",
        path: "/",
        statusCode: 200,
        redirectedTo: null,
        title: "Example Co",
        titleLength: 10,
        metaDescription: "Desc A",
        metaLength: 6,
        h1Count: 1,
        wordCount: 520,
        imgCount: 4,
        imgsMissingAlt: 1,
        hasOgTitle: true,
        hasOgImage: true,
        internalLinksCount: 10,
      },
      {
        url: "https://example.co.za/services",
        path: "/services",
        statusCode: 200,
        redirectedTo: null,
        title: "Example Co", // duplicate title
        titleLength: 10,
        metaDescription: "Desc A", // duplicate meta
        metaLength: 6,
        h1Count: 0,
        wordCount: 120, // thin
        imgCount: 3,
        imgsMissingAlt: 3,
        hasOgTitle: false,
        hasOgImage: false,
        internalLinksCount: 4,
      },
      {
        url: "https://example.co.za/old-promo",
        path: "/old-promo",
        statusCode: 404,
        redirectedTo: null,
        title: "Not Found",
        titleLength: 9,
        metaDescription: null,
        metaLength: 0,
        h1Count: 1,
        wordCount: 30,
        imgCount: 0,
        imgsMissingAlt: 0,
        hasOgTitle: false,
        hasOgImage: false,
        internalLinksCount: 0,
      },
    ];

    const summary = summarizeMultiPageCrawl(pages);
    expect(summary.pagesAudited).toBe(3);
    expect(summary.brokenPagesCount).toBe(1);
    expect(summary.thinContentPages).toEqual(["/services"]);
    expect(summary.duplicateTitleGroups).toEqual([["/", "/services"]]);
    expect(summary.duplicateMetaGroups).toEqual([["/", "/services"]]);
    expect(summary.missingH1Pages).toEqual(["/services"]);
    expect(summary.totalImgsMissingAlt).toBe(4);
    expect(summary.missingOgShareCardPagesCount).toBe(1);
  });
});

describe("V3 Sprint 1 — Social Activity & WAF Mapping", () => {
  it("maps LinkedIn 999/403 to linked_unverified (never broken), 404 to broken_link, and detects SERP-only profiles", async () => {
    expect(classifySocialHttpStatus(999, false)).toBe("linked_unverified");
    expect(classifySocialHttpStatus(403, false)).toBe("linked_unverified");
    expect(classifySocialHttpStatus(404, false)).toBe("broken_link");
    expect(classifySocialHttpStatus(200, false)).toBe("linked_and_found");

    const res = await analyzeSocialActivity(
      [
        "https://www.linkedin.com/company/example-co",
        "https://www.facebook.com/deadpage123",
      ],
      ["https://www.instagram.com/example.za/"],
      async (url) => {
        if (url.includes("linkedin.com")) return 999;
        if (url.includes("facebook.com")) return 404;
        return 200;
      },
    );

    const li = res.channels.find((c) => c.platform === "LinkedIn");
    const fb = res.channels.find((c) => c.platform === "Facebook");
    const ig = res.channels.find((c) => c.platform === "Instagram");

    expect(li?.status).toBe("linked_unverified");
    expect(fb?.status).toBe("broken_link");
    expect(ig?.status).toBe("found_in_serp_not_linked");
    expect(res.brokenSocialLinks).toEqual(["https://www.facebook.com/deadpage123"]);
    expect(res.activeChannelsCount).toBe(2); // LinkedIn + Instagram
  });
});

describe("V3 Sprint 1 — Paid Ad Signals Leak Warning", () => {
  it("triggers adSpendLeakWarning when active ad pixels run on a slow or low-CTA page", () => {
    const data = computePaidAdSignals({
      target: TARGET,
      browserRecon: {
        httpStatus: 200,
        finalUrl: "https://example.co.za/",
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
        trackingPixels: ["GA4", "Meta Pixel", "Google Ads"],
        title: "Example",
        titleLength: 7,
        metaDescription: null,
        metaDescriptionLength: 0,
        canonicalUrl: null,
        h1: ["Welcome"],
        h1Count: 1,
        h2Count: 2,
        hasViewportMeta: true,
        brokenAssetCount: 0,
        hasMixedContent: false,
        schemaTypes: [],
        navLinks: [],
      },
      pagespeed: {
        mobile: {
          strategy: "mobile",
          scores: { performance: 42, seo: 80, accessibility: 70, bestPractices: 80 },
          vitals: { lcpMs: 5200, lcpDisplay: "5.2 s", cls: 0.1, tbtMs: 400, fcpMs: 2200 },
          topCulprits: [],
        },
        desktop: null,
      },
      uxCroBrand: {
        brandProfile: {
          businessName: "Example Co",
          taglineOrDescription: null,
          logoUrl: null,
          brandColors: ["#112233"],
          primaryOfferingSummary: null,
        },
        croAudit: {
          hasAboveFoldCtaDesktop: true,
          hasAboveFoldCtaMobile: false,
          primaryCtaText: "Shop",
          hasClickToCall: false,
          phoneNumbersCount: 0,
          hasWhatsAppWidget: false,
          hasLeadOrContactForm: true,
          hasLiveChat: false,
          liveChatProvider: null,
          hasTrustSignals: false,
          trustSignalDetails: [],
          hasPricingOrTransparentOffer: false,
          mobileHorizontalOverflow: false,
          smallTapTargetsCount: 0,
          brokenImagesCount: 0,
        },
        accessibility: { totalViolations: 0, criticalCount: 0, seriousCount: 0, topViolations: [] },
      },
    });

    expect(data.adSpendLeakWarning).toBe(true);
    expect(data.adSpendLeakReason).toContain("Mobile speed is 42/100");
    expect(data.googleAdsTransparencyUrl).toContain("example.co.za");
  });
});

describe("V3 Sprint 1 — 6-Pillar Weight Re-Normalization & Decision Engine", () => {
  it("re-normalizes weights when pillars are unavailable and classifies archetype + 30-60-90 day quadrants", () => {
    const modules: Stage1Modules = {
      browserRecon: makeStub("browserRecon", "ok", {
        httpStatus: 200,
        finalUrl: "https://example.co.za/",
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
        trackingPixels: ["Meta Pixel"],
        title: "Example Shop — Quality Skincare",
        titleLength: 31,
        metaDescription: "Shop natural skincare products in South Africa with fast nationwide delivery.",
        metaDescriptionLength: 78,
        canonicalUrl: "https://example.co.za/",
        h1: ["Natural Skincare"],
        h1Count: 1,
        h2Count: 4,
        hasViewportMeta: true,
        brokenAssetCount: 0,
        hasMixedContent: false,
        schemaTypes: ["Organization"],
        navLinks: [],
      }),
      pagespeed: makeStub("pagespeed", "ok", {
        mobile: {
          strategy: "mobile",
          scores: { performance: 45, seo: 88, accessibility: 80, bestPractices: 85 },
          vitals: { lcpMs: 4500, lcpDisplay: "4.5 s", cls: 0.05, tbtMs: 300, fcpMs: 1800 },
          topCulprits: [{ auditId: "lcp", title: "Largest Contentful Paint", topAsset: "hero.jpg", overallSavingsMs: 1200, wastedBytes: 400000 }],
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
        nameservers: ["ns1.example.co.za"],
      }),
      mdnObservatory: makeStub<MdnObservatoryData>("mdnObservatory", "skipped", null, "Rate limited"),
      openPageRank: makeStub<OpenPageRankData>("openPageRank", "skipped", null, "Key unset"),
      tranco: makeStub<TrancoData>("tranco", "insufficient_data", null, "Unranked"),
      rdap: makeStub("rdap", "ok", {
        registeredAt: "2022-01-01T00:00:00Z",
        domainAgeYears: 4.9,
        expiresAt: null,
        registrar: "ZACR",
      }),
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
        sitemapUrlsChecked: ["https://example.co.za/sitemap.xml"],
        totalUrlsSampled: 25,
        newestLastmod: "2026-12-01T00:00:00Z",
        daysSinceLastUpdate: 13,
        internalPaths: ["/"],
      }),
      uxCroBrand: makeStub("uxCroBrand", "ok", {
        brandProfile: {
          businessName: "Example Shop",
          taglineOrDescription: "Natural skincare",
          logoUrl: null,
          brandColors: ["#224466"],
          primaryOfferingSummary: "Natural Skincare",
        },
        croAudit: {
          hasAboveFoldCtaDesktop: false,
          hasAboveFoldCtaMobile: false,
          primaryCtaText: null,
          hasClickToCall: false,
          phoneNumbersCount: 0,
          hasWhatsAppWidget: false,
          hasLeadOrContactForm: true,
          hasLiveChat: false,
          liveChatProvider: null,
          hasTrustSignals: true,
          trustSignalDetails: ["Payment/Security Badges"],
          hasPricingOrTransparentOffer: true,
          mobileHorizontalOverflow: false,
          smallTapTargetsCount: 0,
          brokenImagesCount: 0,
        },
        accessibility: { totalViolations: 2, criticalCount: 0, seriousCount: 1, topViolations: [] },
      }),
      paidAdSignals: makeStub("paidAdSignals", "ok", {
        adPixels: ["Meta Pixel"],
        analyticsTools: ["GA4"],
        crmAndEmail: [],
        conversionTools: ["Shopify Checkout"],
        prospectRunningGoogleAdsOnTargetQuery: false,
        competitorsRunningGoogleAds: [],
        adSpendLeakWarning: true,
        adSpendLeakReason: "Active ad pixels (Meta Pixel) detected while Mobile speed is 45/100 (< 60) and no clear above-the-fold CTA.",
        googleAdsTransparencyUrl: "https://adstransparency.google.com/?domain=example.co.za",
      }),
    };

    const v3Score = computeV3HealthScore({
      modules,
      prospectGoogleRank: null,
    });

    // All 6 pillars have some weight, MDN & OPR partial -> availableWeightPercent < 100
    expect(v3Score.availableWeightPercent).toBeGreaterThan(70);
    expect(v3Score.availableWeightPercent).toBeLessThan(100);
    expect(v3Score.pillarScores.speedAndMobile.score).toBe(45);
    expect(v3Score.pillarScores.uxAndConversion.score).toBeLessThan(80);

    const decision = runDecisionEngine({
      target: TARGET,
      modules,
      v3HealthScore: v3Score,
      prospectGoogleRank: null,
      competitorCount: 3,
    });

    expect(decision.archetype.id).toBe("paying_for_clicks_leaky_site");
    expect(decision.opportunities.length).toBeGreaterThanOrEqual(3);
    expect(decision.opportunities[0]!.quadrant).toBe("quick_win");
    expect(decision.opportunities[0]!.roadmapPhase).toBe("days_1_30");
  });
});

describe("V3 Sprint 1 — Store Assets Cleanup on Delete", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fsp.rm(dir, { recursive: true, force: true });
    }
  });

  it("removes ./output/<id>-assets/ directory when deleting an audit", async () => {
    const outDir = await fsp.mkdtemp(path.join(os.tmpdir(), "magnify-store-v3-"));
    tempDirs.push(outDir);

    const paths = resolveAuditPaths("demo.co.za", outDir);
    await fsp.writeFile(paths.jsonPath, "{}", "utf-8");
    await fsp.mkdir(paths.assetsDir, { recursive: true });
    await fsp.writeFile(path.join(paths.assetsDir, "desktop-hero.jpg"), "fakejpg", "utf-8");

    expect(fs.existsSync(paths.assetsDir)).toBe(true);
    const res = await deleteSavedAudit("demo.co.za", outDir);
    expect(res.deleted).toBe(true);
    expect(fs.existsSync(paths.assetsDir)).toBe(false);
    expect(fs.existsSync(paths.jsonPath)).toBe(false);
  });
});
