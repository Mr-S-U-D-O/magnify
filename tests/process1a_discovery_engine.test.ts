import { describe, expect, it, vi } from "vitest";
import { runDecisionEngine } from "../src/analysis/decision-engine.js";
import {
  analyzeSiteHygieneAndBuildEvidenceBag,
  quarantineAgencyCredits,
} from "../src/analysis/site-hygiene-detector.js";
import { DEFAULT_BRANDING } from "../src/config/branding.js";
import {
  classifyLocalTrade,
  findSaGeoMentions,
  resolveSaLandlineMetro,
  resolveSaPostalCode,
} from "../src/constants/sa-geo-taxonomy.js";
import { runBrandReputationRecon } from "../src/modules/brand-reputation.js";
import { renderFullDossierHtml } from "../src/pdf/dossier-template.js";
import { computeHealthScore, computeV3HealthScore } from "../src/scoring/health-score.js";
import { resolveProspectLocation } from "../src/serp/location-resolver.js";
import {
  buildAdaptiveQueryLadder,
  validateBuyerIntentQuery,
} from "../src/serp/query-builder.js";
import type { SerpProvider, SerpSearchResponse } from "../src/serp/types.js";
import type {
  BrowserReconData,
  CruxData,
  DnsHygieneData,
  MdnObservatoryData,
  MultiPageCrawlData,
  OpenPageRankData,
  PageSpeedData,
  RdapData,
  SitemapAiReadinessData,
  Stage1Modules,
} from "../src/types/audit.js";
import { makeModuleResult } from "../src/utils/http.js";
import { normalizeTargetUrl } from "../src/utils/url.js";

function makeMinimalBrowserRecon(overrides: Partial<BrowserReconData> = {}): BrowserReconData {
  return {
    httpStatus: 200,
    finalUrl: "https://theroofco.co.za/",
    redirected: false,
    headers: {
      server: "nginx",
      xPoweredBy: null,
      cfRay: null,
      xVercelId: null,
      strictTransportSecurity: "max-age=31536000",
      contentSecurityPolicy: null,
    },
    cmsAndStack: ["WordPress"],
    trackingPixels: [],
    title: "Home - Roofing Co",
    titleLength: 17,
    metaDescription: "Welcome to our company",
    metaDescriptionLength: 22,
    canonicalUrl: "https://theroofco.co.za/",
    h1: [],
    h1Count: 0,
    h2Count: 1,
    hasViewportMeta: true,
    brokenAssetCount: 0,
    hasMixedContent: false,
    schemaTypes: ["LocalBusiness", "PostalAddress"],
    navLinks: [
      { label: "Roof Repairs", path: "/services/roof-repairs" },
      { label: "Waterproofing", path: "/services/waterproofing" },
      { label: "Contact", path: "/contact" },
    ],
    socialLinks: [],
    marketingSignals: [],
    ...overrides,
  };
}

describe("Process 1A Discovery Engine", () => {
  it("1. Quarantines agency credits, flags poisoned JSON-LD, and resolves SA suburb/metro from /contact + postal code", () => {
    const target = normalizeTargetUrl("https://theroofco.co.za");
    const q = quarantineAgencyCredits(
      "Expert roof repairs in East Rand. Website designed by Cape Town Digital Studio.",
    );
    expect(q.cleanedText).not.toContain("Cape Town");
    expect(q.quarantinedAgencyCredits.length).toBeGreaterThan(0);

    const browserRecon = makeMinimalBrowserRecon({
      h1: [],
      h2Texts: ["Welcome to our company"],
      mainBodyExcerpt:
        "Welcome to our company. Quality workmanship. Designed by Cape Town Digital Agency.",
      jsonLdRawAddresses: [
        {
          "@type": "PostalAddress",
          streetAddress: "123 Main St",
          addressLocality: "New York",
          addressRegion: "NY",
          postalCode: "10001",
          addressCountry: "US",
        },
      ],
    });

    const { evidenceBag, discoveryDiagnostics } = analyzeSiteHygieneAndBuildEvidenceBag({
      target,
      browserRecon,
      multiPageCrawl: null,
      phones: ["011 555 1234"],
      capturedPages: [
        {
          url: "https://theroofco.co.za/contact",
          html: "<html><body><p>Visit us at 62 Leeuwpoort St, Boksburg, 1459. Tel: 011 555 1234</p></body></html>",
        },
      ],
    });

    expect(discoveryDiagnostics.some((d) => d.code === "TEMPLATE_JSONLD_POISON")).toBe(true);
    expect(evidenceBag.quarantinedAgencyCredits.length).toBeGreaterThan(0);
    expect(evidenceBag.zone6MainBodyExcerpt).not.toContain("Cape Town");

    const loc = resolveProspectLocation({
      evidenceBag,
      country: "za",
      diagnostics: discoveryDiagnostics,
    });
    expect(loc.metro).toBe("Johannesburg");
    expect(loc.suburb).toBe("Boksburg");
    expect(loc.city).toContain("Boksburg");
    expect(loc.city).not.toContain("New York");
    expect(loc.city).not.toContain("Cape Town");

    expect(resolveSaPostalCode("1459")?.suburb).toBe("Boksburg");
    expect(resolveSaLandlineMetro(["+27 11 555 1234"])?.metro).toBe("Johannesburg");
    expect(findSaGeoMentions("Serving Boksburg and Benoni")).toHaveLength(2);
  });

  it("2. Overrides wrong typedCity via site evidence when GBP + postal + Maps embed disagree", () => {
    const target = normalizeTargetUrl("https://theroofco.co.za");
    const browserRecon = makeMinimalBrowserRecon({
      mapsEmbedUrls: ["https://www.google.com/maps?q=62+Leeuwpoort+St,+Boksburg,+1459"],
      addressTexts: ["62 Leeuwpoort St, Boksburg, 1459"],
    });
    const { evidenceBag, discoveryDiagnostics } = analyzeSiteHygieneAndBuildEvidenceBag({
      target,
      browserRecon,
      multiPageCrawl: null,
      phones: ["011 892 1000"],
    });
    evidenceBag.zone5GbpAddress = "62 Leeuwpoort St, Boksburg, 1459, South Africa";

    const loc = resolveProspectLocation({
      evidenceBag,
      typedCity: "Pretoria",
      country: "za",
      diagnostics: discoveryDiagnostics,
    });

    expect(loc.typedCityConflict).toBe("Pretoria");
    expect(loc.metro).toBe("Johannesburg");
    expect(loc.suburb).toBe("Boksburg");
    expect(loc.confidence).toBe("high");
  });

  it("3. Rejects brand-name queries ('Roofing Co' / 'theroofco') and builds 4-slot buyer-intent ladder from 45-trade taxonomy", async () => {
    const target = normalizeTargetUrl("https://theroofco.co.za");
    const browserRecon = makeMinimalBrowserRecon({
      title: "Home | Roofing Co",
      h1: [],
      navLinks: [
        { label: "Roof Repairs", path: "/services/roof-repairs" },
        { label: "Waterproofing", path: "/services/waterproofing" },
      ],
    });
    const multiPageCrawl: MultiPageCrawlData = {
      pagesCrawled: [
        {
          url: "https://theroofco.co.za/services/roof-repairs",
          path: "/services/roof-repairs",
          statusCode: 200,
          redirectedTo: null,
          wordCount: 420,
          title: "Roof Repairs & Waterproofing",
          titleLength: 28,
          metaDescription: "Professional roof repairs and torch-on waterproofing.",
          metaLength: 53,
          h1Count: 1,
          imgsMissingAlt: 0,
          imgCount: 2,
          hasOgTitle: true,
          hasOgImage: true,
          internalLinksCount: 3,
        },
      ],
      summary: {
        pagesAudited: 1,
        brokenPagesCount: 0,
        thinContentPages: [],
        duplicateTitleGroups: [],
        duplicateMetaGroups: [],
        missingH1Pages: [],
        totalImgsMissingAlt: 0,
        missingOgShareCardPagesCount: 0,
        redirectChainsCount: 0,
        avgWordCount: 420,
      },
    };

    const { evidenceBag, discoveryDiagnostics } = analyzeSiteHygieneAndBuildEvidenceBag({
      target,
      browserRecon,
      multiPageCrawl,
      phones: ["011 555 1234"],
    });
    const trade = classifyLocalTrade({
      gbpCategory: evidenceBag.zone5GbpCategory,
      commercialSlugs: evidenceBag.zone1CommercialSlugs,
      headingsAndNav: [
        ...evidenceBag.zone1PageTitles,
        ...evidenceBag.zone2H2Texts,
        ...evidenceBag.zone2H3Texts,
        ...evidenceBag.zone2NavLabels,
      ],
      imageClues: evidenceBag.zone4ImageClues,
      domainStem: "theroofco",
      bodyText: evidenceBag.zone6MainBodyExcerpt,
    });
    expect(trade.trade?.id).toBe("roofing");

    const loc = resolveProspectLocation({
      evidenceBag,
      typedCity: "Boksburg",
      country: "za",
      diagnostics: discoveryDiagnostics,
    });

    const queryInfo = await buildAdaptiveQueryLadder({
      target,
      evidenceBag,
      location: loc,
      browserRecon,
      businessName: "Roofing Co",
      country: "za",
    });

    expect(queryInfo.source).toBe("inferred_taxonomy");
    expect(queryInfo.queryLadder).toBeDefined();
    expect(queryInfo.queryLadder!.suburbSpecific.toLowerCase()).toContain("boksburg");
    expect(queryInfo.queryLadder!.suburbSpecific.toLowerCase()).not.toContain("roofing co");
    expect(queryInfo.queryLadder!.suburbSpecific.toLowerCase()).not.toContain("theroofco");
    expect(queryInfo.queryLadder!.metroSpecific.toLowerCase()).toContain("johannesburg");

    const brandCheck = validateBuyerIntentQuery({
      query: "Roofing Co",
      businessName: "Roofing Co",
      domain: "theroofco.co.za",
      fallbackQuery: "roofing contractor Boksburg",
      locationLabel: "Boksburg Johannesburg",
    });
    expect(brandCheck.valid).toBe(false);
    expect(brandCheck.cleanedQuery).toBe("roofing contractor Boksburg");
  });

  it("4. Reuses preFetchedBrandSerp in runBrandReputationRecon with zero extra SERP credits", async () => {
    const target = normalizeTargetUrl("https://theroofco.co.za");
    const searchSpy = vi.fn<SerpProvider["search"]>();
    const serpProvider: SerpProvider = {
      name: "mock-serp",
      search: searchSpy,
    };

    const preFetched: SerpSearchResponse = {
      engine: "google",
      query: '"The Roof Co" Boksburg',
      country: "za",
      organic: [
        {
          position: 1,
          title: "The Roof Co - Boksburg",
          url: "https://theroofco.co.za/",
          domain: "theroofco.co.za",
        },
      ],
      localPack: [],
      knowledgeGraph: {
        title: "The Roof Co",
        type: "Roofing contractor",
        address: "62 Leeuwpoort St, Boksburg, 1459",
        rating: 4.8,
        reviewCount: 42,
      },
    };

    const res = await runBrandReputationRecon(target, {
      bypassCache: true,
      businessName: "The Roof Co",
      city: "Boksburg",
      country: "za",
      serpProvider,
      skipIndexQuery: true,
      preFetchedBrandSerp: preFetched,
    });

    expect(searchSpy).not.toHaveBeenCalled();
    expect(res.status).toBe("ok");
    expect(res.data?.prospectGbp.found).toBe(true);
    expect(res.data?.prospectGbp.category).toBe("Roofing contractor");
    expect(res.data?.prospectGbp.rating).toBe(4.8);
  });

  it("5. Surfaces discoveryDiagnostics in DecisionEngine and renders 'How Google reads your business' in Dossier HTML", () => {
    const target = normalizeTargetUrl("https://theroofco.co.za");
    const now = Date.now();
    const modules: Stage1Modules = {
      browserRecon: makeModuleResult("browserRecon", "ok", makeMinimalBrowserRecon(), now),
      pagespeed: makeModuleResult<PageSpeedData>("pagespeed", "skipped", null, now),
      crux: makeModuleResult<CruxData>("crux", "skipped", null, now),
      dnsHygiene: makeModuleResult<DnsHygieneData>("dnsHygiene", "skipped", null, now),
      mdnObservatory: makeModuleResult<MdnObservatoryData>("mdnObservatory", "skipped", null, now),
      openPageRank: makeModuleResult<OpenPageRankData>("openPageRank", "skipped", null, now),
      rdap: makeModuleResult<RdapData>("rdap", "skipped", null, now),
      sitemapAiReadiness: makeModuleResult<SitemapAiReadinessData>(
        "sitemapAiReadiness",
        "skipped",
        null,
        now,
      ),
    };
    const healthScore = computeHealthScore(modules);
    const v3HealthScore = computeV3HealthScore({ modules });
    const discoveryDiagnostics = [
      {
        code: "TEMPLATE_JSONLD_POISON" as const,
        severity: "critical" as const,
        clientTitle: "Unedited template address in Google schema",
        verifiedEvidence: 'JSON-LD structured data lists "123 Main St, New York, NY, 10001, US".',
        businessImpact: "Google may read the wrong city or country from your hidden schema code.",
        recommendedFix: "Replace the template PostalAddress JSON-LD with your real SA address.",
      },
    ];

    const decision = runDecisionEngine({
      target,
      modules,
      v3HealthScore,
      discoveryDiagnostics,
    });
    expect(decision.opportunities.some((o) => o.id === "opp-diag-template_jsonld_poison")).toBe(
      true,
    );

    const html = renderFullDossierHtml({
      report: {
        schemaVersion: "3.0.0",
        generatedAt: new Date().toISOString(),
        totalDurationMs: 1200,
        stage1: {
          schemaVersion: "1.0.0",
          generatedAt: new Date().toISOString(),
          totalDurationMs: 600,
          target,
          healthScore,
          v3HealthScore,
          modules,
          discoveryDiagnostics,
        },
        stage2: {
          query: {
            query: "roof repairs Boksburg",
            primaryQuery: "roof repairs Boksburg",
            queriesUsed: ["roof repairs Boksburg"],
            businessScope: "local",
            requestedScope: "local",
            country: "za",
            city: "Boksburg, Johannesburg",
            source: "inferred_taxonomy",
            confidence: "high",
            rationale: "Offline SA trade taxonomy",
          },
          googleSerp: makeModuleResult<SerpSearchResponse>("serpGoogle", "skipped", null, now),
          bingSerp: makeModuleResult<SerpSearchResponse>("serpBing", "skipped", null, now),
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
            status: "insufficient_data",
            reason: "No competitor pages",
            gaps: [],
          },
        },
        decisionEngine: decision,
      },
      logoDataUri: null,
      assets: {
        desktopHero: null,
        mobileHero: null,
        desktopAnnotated: null,
        mobileAnnotated: null,
        crop1: null,
        crop2: null,
        competitor1Desktop: null,
        competitor1Mobile: null,
      },
      bundle: {
        prospectDomain: "theroofco.co.za",
        normalizedUrl: "https://theroofco.co.za",
        targetQuery: "roof repairs Boksburg",
        city: "Boksburg, Johannesburg",
        country: "za",
        generatedAt: new Date().toISOString(),
        healthScore,
        verifiedFacts: {
          securityAndEmail: {
            mdnGrade: "C",
            mdnFailedTests: 2,
            missingSecurityHeaders: [],
            emailHost: "Google Workspace",
            spfStatus: "pass",
            dmarcStatus: "missing",
            recommendedDmarcRecord: null,
          },
          onPageAndAi: {
            cmsAndStack: ["WordPress"],
            trackingPixels: [],
            title: "Home - Roofing Co",
            titleLength: 17,
            metaDescriptionLength: 22,
            h1Count: 0,
            hasViewportMeta: true,
            schemaTypes: ["LocalBusiness"],
            hasLocalOrOrgSchema: true,
            hasLlmsTxt: false,
            blockedAiBots: [],
            sitemapFound: true,
            totalUrlsSampled: 5,
            daysSinceLastUpdate: 10,
            domainAgeYears: 4,
            notableSubdomains: [],
          },
          serpAndCompetitors: {
            googleRank: null,
            bingRank: null,
            googleLocalPackMentioned: false,
            competitorMatrix: [],
            missingMoneyPages: [],
          },
        },
        unavailableSignals: [],
        v3: {
          clientDisplayName: "The Roof Co",
          visualAnnotations: [],
          discoveryDiagnostics,
        },
      },
      dual: {
        source: "deterministic_fallback",
        brief: {
          coverHeadline: "The Roof Co — Unedited New York schema address on your site",
          brandSnapshot: "Boksburg roofing contractor.",
          executiveVerdict: "Your schema lists New York instead of Boksburg.",
          competitorTakeaway: "Local rivals list verified SA addresses.",
          topThreeFixes: [],
          dossierBridgeTeaser: "Full breakdown inside.",
        },
        dossier: {
          executiveSummary: "Summary",
          keyTakeaways: ["Takeaway 1", "Takeaway 2", "Takeaway 3"],
          uxTeardownNarrative: "UX",
          speedNarrative: "Speed",
          onlineActivityNarrative: "Activity",
          competitorShowdownNarrative: "Showdown",
          technicalAndAiNarrative: "Tech",
          buyerDemandNarrative: "Demand",
          roadmapIntro: "Roadmap",
          roadmapFixes: [],
        },
      },
      branding: DEFAULT_BRANDING,
    });

    expect(html).toContain("How Google reads your business");
    expect(html).toContain("Unedited template address in Google schema");
  });
});
