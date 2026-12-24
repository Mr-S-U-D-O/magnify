import { describe, expect, it } from "vitest";
import { runDecisionEngine } from "../src/analysis/decision-engine.js";
import { buildSaLocalCitationChecklist } from "../src/analysis/local-citations.js";
import { resolveEffectiveSpeedProfile } from "../src/analysis/speed-waterfall.js";
import { DEFAULT_BRANDING } from "../src/config/branding.js";
import { computePaidAdSignals } from "../src/modules/paid-ad-signals.js";
import { generateOutreachEmailPair } from "../src/outreach/ai-email-writer.js";
import { buildWhatsAppOutreachMessage } from "../src/outreach/whatsapp-helper.js";
import { renderExecutiveBriefHtml } from "../src/pdf/brief-template.js";
import { renderFullDossierHtml } from "../src/pdf/dossier-template.js";
import { computeHealthScore, computeV3HealthScore } from "../src/scoring/health-score.js";
import { normalizeBrightDataResponse } from "../src/serp/brightdata.js";
import { normalizeSerperResponse } from "../src/serp/serper.js";
import type { SerpSearchResponse } from "../src/serp/types.js";
import { buildDeterministicDualNarrative } from "../src/synthesis/fallback-compiler.js";
import { packVerifiedEvidence } from "../src/synthesis/evidence-packer.js";
import type {
  BrandReputationData,
  BrowserReconData,
  CruxData,
  DnsHygieneData,
  MdnObservatoryData,
  MultiPageCrawlData,
  OpenPageRankData,
  PageSpeedData,
  RdapData,
  SitemapAiReadinessData,
  SocialActivityData,
  Stage1Modules,
  UxCroBrandData,
} from "../src/types/audit.js";
import { makeModuleResult } from "../src/utils/http.js";
import { normalizeTargetUrl } from "../src/utils/url.js";

function buildTheroofcoModules(now: number): Stage1Modules {
  const browserRecon = makeModuleResult<BrowserReconData>(
    "browserRecon",
    "ok",
    {
      httpStatus: 200,
      finalUrl: "https://theroofco.co.za/",
      redirected: false,
      headers: {
        server: "nginx",
        xPoweredBy: null,
        cfRay: null,
        xVercelId: null,
        strictTransportSecurity: null,
        contentSecurityPolicy: null,
      },
      cmsAndStack: ["WordPress"],
      trackingPixels: ["Google Ads", "GA4"],
      title: "The Roofing Co",
      titleLength: 14,
      metaDescription: "Roofing in Fourways",
      metaDescriptionLength: 19,
      canonicalUrl: "https://theroofco.co.za/",
      h1: [],
      h1Count: 0,
      h2Count: 2,
      hasViewportMeta: true,
      brokenAssetCount: 0,
      hasMixedContent: false,
      schemaTypes: [],
      navLinks: [{ label: "Contact", path: "/contact" }],
      socialLinks: ["https://www.facebook.com/theroofco"],
      perfTiming: {
        ttfbMs: 920,
        domContentLoadedMs: 2400,
        loadEventMs: 4100,
        measuredLcpMs: 3900,
        totalTransferKb: 2800,
        imageTransferKb: 2100,
        topHeavyAssets: [
          { url: "https://theroofco.co.za/wp-content/uploads/hero.jpg", resourceType: "img", sizeKb: 1840 },
        ],
      },
    },
    now,
  );

  const crux = makeModuleResult<CruxData>(
    "crux",
    "ok",
    {
      formFactor: "PHONE",
      origin: "https://theroofco.co.za",
      lcp: { p75: 6864, rating: "poor" },
      inp: { p75: 180, rating: "good" },
      cls: { p75: 0, rating: "good" },
      trend6Months: "degrading",
    },
    now,
  );

  const pagespeed = makeModuleResult<PageSpeedData>("pagespeed", "timeout", null, now, {
    reason: "PSI timed out at 45s",
  });

  const dnsHygiene = makeModuleResult<DnsHygieneData>(
    "dnsHygiene",
    "ok",
    {
      spfStatus: "valid",
      spfRecord: "v=spf1 include:_spf.google.com ~all",
      dmarcStatus: "missing",
      dmarcRecord: null,
      recommendedDmarcRecord: "v=DMARC1; p=none; rua=mailto:dmarc@theroofco.co.za",
      mxRecords: ["aspmx.l.google.com"],
      nameservers: ["ns1.example.com"],
      emailHost: "Google Workspace",
    },
    now,
  );

  const mdnObservatory = makeModuleResult<MdnObservatoryData>(
    "mdnObservatory",
    "ok",
    {
      grade: "F",
      score: 15,
      testsPassed: 4,
      testsFailed: 6,
      testsQuantity: 10,
      failedHeaders: ["Content-Security-Policy", "Strict-Transport-Security"],
    },
    now,
  );

  const uxCroBrand = makeModuleResult<UxCroBrandData>(
    "uxCroBrand",
    "ok",
    {
      brandProfile: {
        businessName: "The Roofing Co",
        taglineOrDescription: "Fourways roofing specialists",
        primaryOfferingSummary: "Roof repairs and waterproofing in Fourways",
        brandColors: ["#03192A", "#FE8C08"],
        logoUrl: null,
      },
      croAudit: {
        hasAboveFoldCtaDesktop: true,
        hasAboveFoldCtaMobile: false,
        primaryCtaText: null,
        hasClickToCall: true,
        phoneNumbersCount: 1,
        hasWhatsAppWidget: false,
        hasLeadOrContactForm: true,
        hasLiveChat: false,
        liveChatProvider: null,
        hasPricingOrTransparentOffer: false,
        hasTrustSignals: false,
        trustSignalDetails: [],
        mobileHorizontalOverflow: false,
        smallTapTargetsCount: 0,
        brokenImagesCount: 0,
      },
      accessibility: {
        criticalCount: 0,
        seriousCount: 0,
        totalViolations: 0,
        topViolations: [],
      },
    },
    now,
  );

  const multiPageCrawl = makeModuleResult<MultiPageCrawlData>(
    "multiPageCrawl",
    "ok",
    {
      pagesCrawled: [],
      summary: {
        pagesAudited: 8,
        brokenPagesCount: 0,
        redirectChainsCount: 0,
        thinContentPages: ["/a", "/b", "/c"],
        duplicateTitleGroups: [["/a", "/b"]],
        duplicateMetaGroups: [],
        missingH1Pages: ["/a"],
        totalImgsMissingAlt: 12,
        missingOgShareCardPagesCount: 4,
        avgWordCount: 190,
      },
    },
    now,
  );

  return {
    browserRecon,
    pagespeed,
    crux,
    dnsHygiene,
    mdnObservatory,
    openPageRank: makeModuleResult<OpenPageRankData>("openPageRank", "skipped", null, now),
    rdap: makeModuleResult<RdapData>("rdap", "skipped", null, now),
    sitemapAiReadiness: makeModuleResult<SitemapAiReadinessData>(
      "sitemapAiReadiness",
      "ok",
      {
        robotsTxtFound: true,
        sitemapFound: true,
        sitemapUrlsChecked: ["https://theroofco.co.za/sitemap.xml"],
        totalUrlsSampled: 8,
        newestLastmod: null,
        daysSinceLastUpdate: 15,
        internalPaths: [],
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
      },
      now,
    ),
    uxCroBrand,
    multiPageCrawl,
  };
}

describe("Process 3 — 3-Tier Speed Waterfall, Revenue-First Pain & Outreach Copy", () => {
  it("1. Resolves CrUX 6.9s field LCP when PageSpeed times out, falls back to playwright_live, and flags Paid Ad-Spend Leak", () => {
    const now = Date.now();
    const target = normalizeTargetUrl("https://theroofco.co.za");
    const modules = buildTheroofcoModules(now);

    const eff = resolveEffectiveSpeedProfile(modules);
    expect(eff.source).toBe("crux_field");
    expect(eff.mobileLcpSeconds).toBe(6.9);
    expect(eff.mobileLcpDisplay).toBe("6.9s");
    expect(eff.effectiveScore).not.toBeNull();
    expect(eff.bottlenecks.length).toBeGreaterThan(0);

    const v3Score = computeV3HealthScore({ modules });
    expect(v3Score.pillarScores.speedAndMobile.included).toBe(true);
    expect(v3Score.pillarScores.speedAndMobile.score).toBeGreaterThan(0);

    // Both PageSpeed and CrUX unavailable -> Playwright live fallback
    const liveOnly = resolveEffectiveSpeedProfile({
      ...modules,
      crux: makeModuleResult<CruxData>("crux", "insufficient_data", null, now),
    });
    expect(liveOnly.source).toBe("playwright_live");
    expect(liveOnly.mobileLcpSeconds).toBe(3.9);

    // Paid Ad-Spend Leak uses effectiveSpeed
    const paidAds = computePaidAdSignals({
      target,
      browserRecon: modules.browserRecon.data,
      uxCroBrand: modules.uxCroBrand?.data,
      pagespeed: modules.pagespeed.data,
      effectiveSpeed: eff,
      hasWhatsAppTextOnly: true,
      h1Count: 0,
    });
    expect(paidAds.adSpendLeakWarning).toBe(true);
    expect(paidAds.adSpendLeakReason).toContain("6.9s");
  });

  it("2. Revenue-First Pain Hierarchy stops DMARC from hijacking Tier-1 leads, and keeps DMARC archetype when Tier-1 is healthy", () => {
    const now = Date.now();
    const target = normalizeTargetUrl("https://theroofco.co.za");
    const modules = buildTheroofcoModules(now);
    modules.paidAdSignals = makeModuleResult(
      "paidAdSignals",
      "ok",
      computePaidAdSignals({
        target,
        browserRecon: modules.browserRecon.data,
        uxCroBrand: modules.uxCroBrand?.data,
        pagespeed: modules.pagespeed.data,
        effectiveSpeed: resolveEffectiveSpeedProfile(modules),
        hasWhatsAppTextOnly: true,
        h1Count: 0,
      }),
      now,
    );
    const v3HealthScore = computeV3HealthScore({ modules });
    const decision = runDecisionEngine({
      target,
      modules,
      v3HealthScore,
      prospectGoogleRank: null,
      competitorCount: 3,
      pageGapDiff: {
        status: "ok",
        gaps: [
          {
            topicLabel: "Roof Repairs",
            category: "service",
            priority: "high",
            foundInCompetitorCount: 2,
            appearsInCompetitorNav: true,
            competitorExamples: [{ domain: "allroofrepairs.co.za", path: "/roof-repairs", source: "nav" }],
          },
        ],
      },
      discoveryDiagnostics: [
        {
          code: "WHATSAPP_TEXT_ONLY",
          severity: "high",
          clientTitle: "WhatsApp number is plain text instead of a 1-tap wa.me link",
          verifiedEvidence: "Found +27810169752",
          businessImpact: "Mobile visitors cannot tap once to message.",
          recommendedFix: "Add wa.me link.",
        },
      ],
    });

    expect(decision.archetype.id).not.toBe("trust_and_deliverability_risk");
    expect(decision.opportunities[0]?.commercialTier).toBe(1);
    expect(decision.opportunities[1]?.commercialTier).toBe(1);
    expect(decision.opportunities[0]?.painConsequence).toBeTruthy();
    expect(decision.opportunities[0]?.fixOutcome).toBeTruthy();
    const dmarcOpp = decision.opportunities.find((o) => o.id === "opp-dmarc");
    if (dmarcOpp) {
      expect(dmarcOpp.commercialTier).toBe(3);
      expect(dmarcOpp.impactScore).toBeLessThanOrEqual(5);
    }

    // Healthy Tier-1 + missing DMARC + poor MDN -> trust_and_deliverability_risk IS selected
    const healthyModules = buildTheroofcoModules(now);
    healthyModules.browserRecon.data!.h1 = ["Roofing"];
    healthyModules.browserRecon.data!.h1Count = 1;
    healthyModules.browserRecon.data!.trackingPixels = [];
    healthyModules.crux = makeModuleResult<CruxData>(
      "crux",
      "ok",
      {
        formFactor: "PHONE",
        origin: "https://theroofco.co.za",
        lcp: { p75: 1800, rating: "good" },
        inp: { p75: 120, rating: "good" },
        cls: { p75: 0, rating: "good" },
        trend6Months: "stable",
      },
      now,
    );
    healthyModules.uxCroBrand!.data!.croAudit.hasAboveFoldCtaMobile = true;
    healthyModules.multiPageCrawl!.data!.summary.thinContentPages = [];
    const healthyScore = computeV3HealthScore({ modules: healthyModules });
    const healthyDecision = runDecisionEngine({
      target,
      modules: healthyModules,
      v3HealthScore: healthyScore,
      prospectGoogleRank: 2,
      competitorCount: 2,
      pageGapDiff: { status: "ok", gaps: [] },
    });
    expect(healthyDecision.archetype.id).toBe("trust_and_deliverability_risk");
  });

  it("3. Parses commercial People Also Ask & Related Searches and builds 6-platform SA Local Citations", () => {
    const serperNorm = normalizeSerperResponse(
      {
        peopleAlsoAsk: [{ question: "How much does roof repair cost in Johannesburg?" }],
        relatedSearches: [{ query: "roof leak repair fourways" }],
        organic: [],
      },
      { engine: "google", query: "roof repairs Fourways", country: "za" },
    );
    expect(serperNorm.peopleAlsoAsk?.[0]?.question).toContain("roof repair");
    expect(serperNorm.relatedSearches?.[0]).toBe("roof leak repair fourways");

    const bdNorm = normalizeBrightDataResponse(
      {
        people_also_ask: [{ question: "Who fixes leaking tiled roofs?" }],
        related: [{ text: "emergency roofer fourways" }],
        organic: [],
      },
      { engine: "google", query: "roof repairs Fourways", country: "za" },
    );
    expect(bdNorm.peopleAlsoAsk?.[0]?.question).toContain("tiled roofs");
    expect(bdNorm.relatedSearches?.[0]).toBe("emergency roofer fourways");

    const brandRep: BrandReputationData = {
      brandQuery: '"The Roofing Co" Fourways',
      prospectGbp: {
        found: true,
        title: "The Roofing Co",
        rating: 4.5,
        reviewCount: 39,
        address: "Fourways",
        phone: null,
        category: "Roofing contractor",
        hasKnowledgePanel: true,
      },
      competitorReviews: [],
      thirdPartyReviewSites: [
        { platform: "HelloPeter", url: "https://www.hellopeter.com/the-roofing-co", title: "HelloPeter" },
        { platform: "Snupit", url: "https://www.snupit.co.za/the-roofing-co", title: "Snupit" },
      ],
      brandSerpOwnership: {
        holdsRank1: true,
        prospectRank: 1,
        competitorsBiddingOnBrand: [],
      },
      indexCoverage: {
        indexedPagesEstimate: 12,
        sitemapUrlCount: 8,
        status: "healthy",
      },
      discoveredSocialUrls: ["https://www.instagram.com/theroofco"],
      peopleAlsoAsk: [],
      relatedSearches: [],
    };
    const social: SocialActivityData = {
      channels: [
        { platform: "Facebook", url: "https://facebook.com/theroofco", status: "linked_and_found", handle: "theroofco" },
      ],
      activeChannelsCount: 1,
      missingCoreChannels: ["Instagram", "LinkedIn"],
      brokenSocialLinks: [],
    };
    const citations = buildSaLocalCitationChecklist({
      brandReputation: brandRep,
      socialActivity: social,
      browserRecon: null,
    });
    expect(citations.map((c) => c.platform)).toEqual([
      "Google Business Profile",
      "HelloPeter",
      "Facebook",
      "Instagram",
      "LinkedIn",
      "SA Local Directories",
    ]);
    expect(citations[0]?.status).toBe("verified");
    expect(citations[1]?.status).toBe("verified");
    expect(citations[5]?.status).toBe("verified");
  });

  it("4. Pain-First Dual PDFs lead with Tier-1 fixes and render 6.9s CrUX LCP, SA Citations & commercial PAA", () => {
    const now = Date.now();
    const target = normalizeTargetUrl("https://theroofco.co.za");
    const modules = buildTheroofcoModules(now);
    const healthScore = computeHealthScore(modules);
    const v3HealthScore = computeV3HealthScore({ modules });
    const decisionEngine = runDecisionEngine({
      target,
      modules,
      v3HealthScore,
      prospectGoogleRank: null,
      competitorCount: 1,
      pageGapDiff: {
        status: "ok",
        gaps: [
          {
            topicLabel: "Roof Repairs",
            category: "service",
            priority: "high",
            foundInCompetitorCount: 2,
            appearsInCompetitorNav: true,
            competitorExamples: [{ domain: "allroofrepairs.co.za", path: "/roof-repairs", source: "nav" }],
          },
        ],
      },
    });
    const report = {
      schemaVersion: "3.0.0" as const,
      generatedAt: new Date().toISOString(),
      totalDurationMs: 1200,
      stage1: {
        schemaVersion: "1.0.0" as const,
        generatedAt: new Date().toISOString(),
        totalDurationMs: 800,
        target,
        healthScore,
        v3HealthScore,
        modules,
      },
      stage2: {
        query: {
          query: "roof repairs Fourways",
          primaryQuery: "roof repairs Fourways",
          queriesUsed: ["roof repairs Fourways"],
          businessScope: "local" as const,
          requestedScope: "local" as const,
          country: "za",
          city: "Fourways, Johannesburg",
          source: "inferred_taxonomy" as const,
          confidence: "high" as const,
          rationale: "Taxonomy",
        },
        googleSerp: makeModuleResult<SerpSearchResponse>("serpGoogle", "skipped", null, now),
        bingSerp: makeModuleResult<SerpSearchResponse>("serpBing", "skipped", null, now),
        brandReputation: makeModuleResult<BrandReputationData>(
          "brandReputation",
          "ok",
          {
            brandQuery: '"The Roofing Co" Fourways',
            prospectGbp: {
              found: true,
              title: "The Roofing Co",
              rating: 4.5,
              reviewCount: 39,
              address: "Fourways",
              phone: null,
              category: "Roofing contractor",
              hasKnowledgePanel: true,
            },
            competitorReviews: [],
            thirdPartyReviewSites: [
              { platform: "HelloPeter", url: "https://www.hellopeter.com/the-roofing-co", title: "HelloPeter" },
            ],
            brandSerpOwnership: {
              holdsRank1: true,
              prospectRank: 1,
              competitorsBiddingOnBrand: [],
            },
            indexCoverage: {
              indexedPagesEstimate: 8,
              sitemapUrlCount: 8,
              status: "healthy",
            },
            discoveredSocialUrls: [],
            peopleAlsoAsk: [{ question: "How much does roof leak repair cost?" }],
            relatedSearches: ["roof repairs fourways"],
          },
          now,
        ),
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
        pageGapDiff: {
          status: "ok" as const,
          gaps: [
            {
              topicLabel: "Roof Repairs",
              category: "service" as const,
              priority: "high" as const,
              foundInCompetitorCount: 2,
              appearsInCompetitorNav: true,
              competitorExamples: [{ domain: "allroofrepairs.co.za", path: "/roof-repairs", source: "nav" as const }],
            },
          ],
        },
      },
      decisionEngine,
    };

    const bundle = packVerifiedEvidence(report);
    const dual = buildDeterministicDualNarrative(bundle);
    expect(dual.brief.topThreeFixes[0]?.id).not.toBe("opp-dmarc");

    const assets = {
      desktopHero: null,
      mobileHero: null,
      desktopAnnotated: null,
      mobileAnnotated: null,
      crop1: null,
      crop2: null,
      competitor1Desktop: null,
      competitor1Mobile: null,
    };

    const briefHtml = renderExecutiveBriefHtml({
      report,
      bundle,
      dual,
      branding: DEFAULT_BRANDING,
      logoDataUri: null,
      assets,
    });
    expect(briefHtml).toContain("Why this costs you enquiries:");
    expect(briefHtml).toContain("What fixing it unlocks:");

    const dossierHtml = renderFullDossierHtml({
      report,
      bundle,
      dual,
      branding: DEFAULT_BRANDING,
      logoDataUri: null,
      assets,
    });
    expect(dossierHtml).toContain("6.9s");
    expect(dossierHtml).toContain("SA local trust &amp; citation footprint");
    expect(dossierHtml).toContain("How much does roof leak repair cost?");
  });

  it("5. Email 1 and WhatsApp lead with Tier-1 pain, greet 'Hi David,', and block robotic/DMARC hijacks", async () => {
    const email1 = await generateOutreachEmailPair({
      mode: "email1_brief",
      domain: "theroofco.co.za",
      companyName: "The Roofing Co",
      firstName: "David",
      micrositeUrl: "https://app.example/r/theroofco",
      senderName: "Mosa",
      senderAgency: "Magnify",
      report: {
        stage2: { query: { primaryQuery: "roof repairs Fourways", city: "Fourways" } },
        stage3: {
          matrix: [{ domain: "allroofrepairs.co.za", role: "competitor", googleRank: 1 }],
        },
        decisionEngine: {
          opportunities: [
            {
              id: "opp-missing-money-pages",
              title: "Create 8 Missing Commercial Pages Competitors Rank For",
              commercialTier: 1,
              painConsequence:
                "Homeowners searching for roof repairs in Fourways see competitors first while your site is outside the top 20",
            },
          ],
        },
      },
    });

    expect(email1.bodyText.startsWith("Hi David,")).toBe(true);
    expect(email1.bodyText).toContain("allroofrepairs.co.za");
    expect(email1.bodyText).not.toMatch(/public DNS|DMARC|Executive Brief|interactive dossier/i);
    expect(email1.bodyText).not.toMatch(/https?:\/\//i);
    expect(email1.bodyText.split(/\s+/).length).toBeLessThanOrEqual(115);

    const waMsg = buildWhatsAppOutreachMessage({
      firstName: "David",
      domain: "theroofco.co.za",
      targetQuery: "roof repairs Fourways",
      topFinding: "Add DMARC email protection",
      operatorName: "Mosa",
    });
    expect(waMsg).toContain("Hi David,");
    expect(waMsg).toContain("roof repairs Fourways");
    expect(waMsg).not.toMatch(/DMARC/i);
  });
});
