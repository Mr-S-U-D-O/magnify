import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { z } from "zod";
import * as urlUtils from "../src/utils/url.js";
import { runBrowserRecon } from "../src/modules/browser-recon.js";
import { analyzeSiteHygieneAndBuildEvidenceBag } from "../src/analysis/site-hygiene-detector.js";
import { isExcludedCompetitorDomain } from "../src/constants/directory-blocklist.js";
import { prepareSerpCandidatePool } from "../src/serp/competitor-finder.js";
import { BrightDataSerpProvider } from "../src/serp/brightdata.js";
import { computePageGapDiff } from "../src/analysis/page-gap-diff.js";
import { detectStrategicArchetype } from "../src/analysis/decision-engine.js";
import { callGeminiJson } from "../src/utils/gemini-client.js";
import { buildDeterministicDualNarrative } from "../src/synthesis/fallback-compiler.js";
import { packVerifiedEvidence } from "../src/synthesis/evidence-packer.js";
import { renderExecutiveBriefHtml } from "../src/pdf/brief-template.js";
import { renderFullDossierHtml } from "../src/pdf/dossier-template.js";
import { DEFAULT_BRANDING } from "../src/config/branding.js";
import { computeHealthScore } from "../src/scoring/health-score.js";
import type { FullAuditReport } from "../src/orchestrator/full-audit.js";
import type { CompetitorBenchmarkBundle } from "../src/orchestrator/competitor-benchmark.js";
import type { EmbeddedVisualAssets } from "../src/pdf/asset-embedder.js";
import type {
  CrawledPageDiagnostic,
  ModuleResult,
  NormalizedTarget,
  Stage1AuditReport,
  Stage1Modules,
  V3PillarScore,
} from "../src/types/audit.js";

function makeTarget(domain = "boksburgroofing.co.za"): NormalizedTarget {
  return {
    rawInput: `https://${domain}/`,
    normalizedUrl: `https://${domain}/`,
    origin: `https://${domain}`,
    hostname: domain,
    registrableDomain: domain,
  };
}

function makeCrawledPage(
  domain: string,
  path: string,
  title: string,
  wordCount = 600,
): CrawledPageDiagnostic {
  return {
    url: `https://${domain}${path}`,
    path,
    statusCode: 200,
    redirectedTo: null,
    title,
    titleLength: title.length,
    metaDescription: `${title} description`,
    metaLength: title.length + 12,
    h1Count: 1,
    wordCount,
    imgCount: 2,
    imgsMissingAlt: 0,
    hasOgTitle: true,
    hasOgImage: true,
    internalLinksCount: 4,
  };
}

function makePillarScore(
  key: V3PillarScore["key"],
  label: string,
  baseWeight: number,
  score: number,
): V3PillarScore {
  return {
    key,
    label,
    baseWeight,
    effectiveWeight: baseWeight,
    score,
    included: true,
    reasons: [],
  };
}

const EMPTY_ASSETS: EmbeddedVisualAssets = {
  desktopHero: null,
  mobileHero: null,
  desktopAnnotated: null,
  mobileAnnotated: null,
  crop1: null,
  crop2: null,
  competitor1Desktop: null,
  competitor1Mobile: null,
};

function makeMinimalStage1Modules(domain = "boksburgroofing.co.za"): Stage1Modules {
  const target = makeTarget(domain);
  return {
    browserRecon: {
      source: "test",
      status: "ok",
      fetchedAt: new Date().toISOString(),
      durationMs: 120,
      fromCache: false,
      data: {
        httpStatus: 200,
        finalUrl: target.normalizedUrl,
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
        trackingPixels: [],
        title: "Boksburg Roofing | Roof Repairs & Waterproofing",
        titleLength: 48,
        metaDescription: "Trusted roof repairs and waterproofing in Boksburg.",
        metaDescriptionLength: 52,
        canonicalUrl: target.normalizedUrl,
        h1: ["Roof Repairs & Waterproofing in Boksburg"],
        h1Count: 1,
        h2Count: 2,
        h2Texts: ["Roof Leak Repairs", "Torch-On Waterproofing"],
        hasViewportMeta: true,
        brokenAssetCount: 0,
        hasMixedContent: false,
        schemaTypes: ["RoofingContractor"],
        navLinks: [
          { label: "Home", path: "/" },
          { label: "Roof Repairs", path: "/roof-repairs" },
          { label: "Contact", path: "/contact" },
        ],
        socialLinks: [],
        marketingSignals: [],
        addressTexts: ["62 Leeuwpoort St, Boksburg, 1459"],
        mainBodyExcerpt: "Roof repairs, waterproofing, and gutter replacement across Boksburg.",
      },
    },
    pagespeed: {
      source: "test",
      status: "ok",
      fetchedAt: new Date().toISOString(),
      durationMs: 100,
      fromCache: false,
      data: {
        mobile: {
          strategy: "mobile",
          scores: {
            performance: 92,
            seo: 91,
            accessibility: 90,
            bestPractices: 95,
          },
          vitals: {
            lcpMs: 1600,
            lcpDisplay: "1.6s",
            cls: 0.02,
            tbtMs: 80,
            fcpMs: 900,
          },
          topCulprits: [],
        },
        desktop: null,
      },
    },
    crux: makeSkipped(),
    rdap: makeSkipped(),
    dnsHygiene: {
      source: "test",
      status: "ok",
      fetchedAt: new Date().toISOString(),
      durationMs: 20,
      fromCache: false,
      data: {
        mxRecords: ["mx.example.co.za"],
        emailHost: "Google Workspace",
        spfStatus: "valid",
        spfRecord: "v=spf1 include:_spf.google.com ~all",
        dmarcStatus: "missing",
        dmarcRecord: null,
        recommendedDmarcRecord: "v=DMARC1; p=quarantine; rua=mailto:dmarc@boksburgroofing.co.za;",
        nameservers: ["ns1.example.co.za"],
      },
    },
    mdnObservatory: makeSkipped(),
    openPageRank: makeSkipped("No Open PageRank key"),
    multiPageCrawl: {
      source: "test",
      status: "ok",
      fetchedAt: new Date().toISOString(),
      durationMs: 50,
      fromCache: false,
      data: {
        pagesCrawled: [makeCrawledPage(domain, "/", "Home", 420)],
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
          avgWordCount: 420,
        },
      },
    },
    sitemapAiReadiness: makeSkipped(),
    waybackHistory: makeSkipped(),
    uxCroBrand: {
      source: "test",
      status: "ok",
      fetchedAt: new Date().toISOString(),
      durationMs: 80,
      fromCache: false,
      data: {
        croAudit: {
          hasAboveFoldCtaDesktop: true,
          hasAboveFoldCtaMobile: true,
          primaryCtaText: "Get a Quote",
          hasClickToCall: true,
          phoneNumbersCount: 1,
          hasWhatsAppWidget: true,
          hasLeadOrContactForm: true,
          hasLiveChat: false,
          liveChatProvider: null,
          hasTrustSignals: true,
          trustSignalDetails: ["5-year warranty"],
          hasPricingOrTransparentOffer: false,
          mobileHorizontalOverflow: false,
          smallTapTargetsCount: 0,
          brokenImagesCount: 0,
        },
        brandProfile: {
          businessName: "Boksburg Roofing",
          taglineOrDescription: "Boksburg Roofing Specialists",
          logoUrl: null,
          brandColors: ["#03192A", "#FE8C08"],
          primaryOfferingSummary: "Roof repairs and waterproofing in Boksburg.",
        },
        accessibility: {
          totalViolations: 0,
          criticalCount: 0,
          seriousCount: 0,
          topViolations: [],
        },
      },
    },
  };
}

function makeSkipped<T>(reason = "Skipped in test"): ModuleResult<T> {
  return {
    source: "test",
    status: "skipped",
    data: null,
    fetchedAt: new Date().toISOString(),
    durationMs: 0,
    fromCache: false,
    reason,
  };
}

function makeStage1Report(domain = "boksburgroofing.co.za"): Stage1AuditReport {
  const modules = makeMinimalStage1Modules(domain);
  return {
    schemaVersion: "1.0.0",
    generatedAt: new Date().toISOString(),
    totalDurationMs: 500,
    target: makeTarget(domain),
    modules,
    healthScore: computeHealthScore(modules),
  };
}

describe("Live Stabilization Fixes", () => {
  describe("1. browserRecon __name fix & hygiene error guards", () => {
    let server: http.Server;
    let baseUrl: string;

    beforeAll(async () => {
      server = http.createServer((_req, res) => {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<!doctype html>
<html>
  <head>
    <title>Boksburg Roofing Co | Roof Repairs</title>
    <meta name="description" content="Trusted roof repairs in Boksburg." />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
  </head>
  <body>
    <header>
      <nav>
        <a href="/">Home</a>
        <a href="/roof-repairs">Roof Repairs</a>
        <a href="/contact">Contact</a>
      </nav>
    </header>
    <main>
      <h1>Roof Repairs in Boksburg</h1>
      <h2>Torch-On Waterproofing</h2>
      <p>Fast leak detection and slate roof repairs across the East Rand.</p>
      <div class="testimonial">
        <p>"Fixed our roof leak in one afternoon. Highly recommend!"</p>
      </div>
      <a href="tel:0115551234">011 555 1234</a>
    </main>
    <footer>
      <address>62 Leeuwpoort St, Boksburg, 1459</address>
    </footer>
  </body>
</html>`);
      });
      await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", () => {
          const addr = server.address() as AddressInfo;
          baseUrl = `http://127.0.0.1:${addr.port}/`;
          resolve();
        });
      });
    });

    afterAll(async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    });

    it("runs real Playwright runBrowserRecon without ReferenceError: __name is not defined", async () => {
      const target: NormalizedTarget = {
        rawInput: baseUrl,
        normalizedUrl: baseUrl,
        origin: baseUrl.slice(0, -1),
        hostname: "127.0.0.1",
        registrableDomain: "127.0.0.1",
      };

      const spy = vi.spyOn(urlUtils, "assertSafeResolvedUrl").mockImplementation(async (raw) => new URL(raw));
      try {
        const res = await runBrowserRecon(target, { bypassCache: true });
        expect(res.status).toBe("ok");
        expect(res.reason).toBeUndefined();
        expect(res.data?.h1Count).toBe(1);
        expect(res.data?.h1).toContain("Roof Repairs in Boksburg");
        expect(res.data?.addressTexts?.some((t) => t.includes("Boksburg"))).toBe(true);
      } finally {
        spy.mockRestore();
      }
    }, 25_000);

    it("does not emit VAGUE_HOMEPAGE_OFFER or MISSING_ADDRESS_ELEMENT when browserRecon is null/failed", () => {
      const { discoveryDiagnostics } = analyzeSiteHygieneAndBuildEvidenceBag({
        target: makeTarget(),
        browserRecon: null,
        multiPageCrawl: null,
        phones: ["0115551234"],
      });
      const codes = discoveryDiagnostics.map((d) => d.code);
      expect(codes).not.toContain("VAGUE_HOMEPAGE_OFFER");
      expect(codes).not.toContain("MISSING_ADDRESS_ELEMENT");
    });
  });

  describe("2. g.co blocklist & Bright Data google.com/goto recovery/failover", () => {
    it("blocks g.co, business.site, and SA lead-gen directories in blocklist and localPack harvesting", () => {
      expect(isExcludedCompetitorDomain("g.co").excluded).toBe(true);
      expect(isExcludedCompetitorDomain("maps.app.goo.gl").excluded).toBe(true);
      expect(isExcludedCompetitorDomain("fnbdirectory.co.za").excluded).toBe(true);
      expect(isExcludedCompetitorDomain("apexroofing.co.za").excluded).toBe(false);

      const pool = prepareSerpCandidatePool({
        prospectDomain: "boksburgroofing.co.za",
        googleSerps: [
          {
            engine: "google",
            query: "roof repairs boksburg",
            country: "za",
            organic: [
              {
                position: 1,
                url: "https://fnbdirectory.co.za/roofing",
                domain: "fnbdirectory.co.za",
                title: "Roofing Directory",
                snippet: "Directory",
              },
              {
                position: 2,
                url: "https://apexroofing.co.za/",
                domain: "apexroofing.co.za",
                title: "Apex Roofing Boksburg",
                snippet: "Roof repairs in Boksburg",
              },
            ],
            localPack: [
              {
                position: 1,
                title: "Google Shortlink Roofer",
                website: "https://g.co/kgs/12345",
                rating: 4.9,
                reviews: 40,
              },
              {
                position: 2,
                title: "East Rand Roofs",
                website: "https://eastrandroofs.co.za/",
                rating: 4.8,
                reviews: 25,
              },
            ],
            paidAds: [],
          },
        ],
        bingSerps: [],
      });

      const domains = pool.candidatesForVerification.map((c) => c.domain);
      expect(domains).not.toContain("g.co");
      expect(domains).not.toContain("fnbdirectory.co.za");
      expect(domains).toContain("apexroofing.co.za");
      expect(domains).toContain("eastrandroofs.co.za");
    });

    it("returns status error when >50% of >=4 Bright Data organic links are unrecoverable google.com/goto redirects", async () => {
      const prevKey = process.env["BRIGHTDATA_API_KEY"];
      const prevZone = process.env["BRIGHTDATA_SERP_ZONE"];
      process.env["BRIGHTDATA_API_KEY"] = "bd-test-key";
      process.env["BRIGHTDATA_SERP_ZONE"] = "serp_test_zone";
      try {
        const mockFetch: typeof fetch = async () =>
          new Response(
            JSON.stringify({
              organic: [
                { rank: 1, link: "https://www.google.com/goto?id=abc1", title: "R1" },
                { rank: 2, link: "https://www.google.com/goto?id=abc2", title: "R2" },
                { rank: 3, link: "https://www.google.com/goto?id=abc3", title: "R3" },
                { rank: 4, link: "https://www.google.com/goto?id=abc4", title: "R4" },
                { rank: 5, link: "https://realroofer.co.za/", title: "Real Roofer" },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );

        const provider = new BrightDataSerpProvider({ fetchFn: mockFetch });
        const res = await provider.search({
          query: "roof repairs boksburg",
          engine: "google",
          country: "za",
          bypassCache: true,
        });
        expect(res.status).toBe("error");
        expect(res.reason).toContain("google.com/goto");
      } finally {
        if (prevKey === undefined) delete process.env["BRIGHTDATA_API_KEY"];
        else process.env["BRIGHTDATA_API_KEY"] = prevKey;
        if (prevZone === undefined) delete process.env["BRIGHTDATA_SERP_ZONE"];
        else process.env["BRIGHTDATA_SERP_ZONE"] = prevZone;
      }
    });

    it("recovers real destination URLs from Bright Data google.com/goto?q=... links", async () => {
      const prevKey = process.env["BRIGHTDATA_API_KEY"];
      const prevZone = process.env["BRIGHTDATA_SERP_ZONE"];
      process.env["BRIGHTDATA_API_KEY"] = "bd-test-key";
      process.env["BRIGHTDATA_SERP_ZONE"] = "serp_test_zone";
      try {
        const mockFetch: typeof fetch = async () =>
          new Response(
            JSON.stringify({
              organic: [
                {
                  rank: 1,
                  link: "https://www.google.com/goto?q=https%3A%2F%2Fapexroofing.co.za%2F",
                  title: "Apex Roofing",
                },
                {
                  rank: 2,
                  link: "https://eastrandroofs.co.za/",
                  title: "East Rand Roofs",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );

        const provider = new BrightDataSerpProvider({ fetchFn: mockFetch });
        const res = await provider.search({
          query: "roof repairs boksburg",
          engine: "google",
          country: "za",
          bypassCache: true,
        });
        expect(res.status).toBe("ok");
        expect(res.data?.organic[0]?.domain).toBe("apexroofing.co.za");
        expect(res.data?.organic[0]?.url).toBe("https://apexroofing.co.za/");
      } finally {
        if (prevKey === undefined) delete process.env["BRIGHTDATA_API_KEY"];
        else process.env["BRIGHTDATA_API_KEY"] = prevKey;
        if (prevZone === undefined) delete process.env["BRIGHTDATA_SERP_ZONE"];
        else process.env["BRIGHTDATA_SERP_ZONE"] = prevZone;
      }
    });
  });

  describe("3. page-gap-diff boilerplate & off-suburb SA location filtering", () => {
    it("drops WordPress boilerplate slugs and single-competitor off-suburb pages while keeping local topics", () => {
      const stage1 = makeStage1Report("boksburgroofing.co.za");
      const compBundle: CompetitorBenchmarkBundle = {
        candidate: {
          domain: "rivalroofing.co.za",
          sampleUrl: "https://rivalroofing.co.za/",
          googleRank: 1,
          bingRank: null,
          selectionSource: "serp",
        },
        browserRecon: makeSkipped(),
        pagespeed: makeSkipped(),
        sitemapAiReadiness: {
          source: "test",
          status: "ok",
          fetchedAt: new Date().toISOString(),
          durationMs: 20,
          fromCache: false,
          data: {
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
            sitemapUrlsChecked: ["https://rivalroofing.co.za/sitemap.xml"],
            totalUrlsSampled: 5,
            newestLastmod: null,
            daysSinceLastUpdate: null,
            internalPaths: [
              "/thank-you",
              "/hello-world",
              "/service",
              "/roof-repairs-sandton",
              "/slate-tile-replacement-boksburg",
            ],
          },
        },
        openPageRank: null,
        dnsHygiene: makeSkipped(),
        mdnObservatory: makeSkipped(),
      };

      const diff = computePageGapDiff(stage1, [compBundle], {
        country: "za",
        prospectLocation: { suburb: "Boksburg", metro: "Johannesburg" },
      });

      const paths = diff.gaps.flatMap((g) => g.competitorExamples.map((e) => e.path));
      expect(paths).not.toContain("/thank-you");
      expect(paths).not.toContain("/hello-world");
      expect(paths).not.toContain("/service");
      expect(paths).not.toContain("/roof-repairs-sandton");
      expect(paths).toContain("/slate-tile-replacement-boksburg");
    });
  });

  describe("4. Fast-site archetype, Gemini 503 failover, clean fallbacks & hidden Authority column", () => {
    it("never emits 'Slow mobile load times' or 'Mobile speed' when mobile score >= 80 and LCP <= 2.5s", () => {
      const stage1Modules = makeMinimalStage1Modules();
      const archetype = detectStrategicArchetype({
        target: makeTarget(),
        modules: stage1Modules,
        v3HealthScore: {
          overallScore: 68,
          confidence: "high",
          availableWeightPercent: 100,
          excludedSignals: [],
          pillarScores: {
            speedAndMobile: makePillarScore("speedAndMobile", "Mobile Speed", 20, 92),
            uxAndConversion: makePillarScore("uxAndConversion", "UX & Conversion", 20, 55),
            searchAndMultiPageSeo: makePillarScore("searchAndMultiPageSeo", "Search & SEO", 20, 45),
            onlineActivityBrandSocial: makePillarScore("onlineActivityBrandSocial", "Brand & Social", 15, 50),
            authorityAndCompetitive: makePillarScore("authorityAndCompetitive", "Site Authority", 15, 50),
            securityEmailAiReadiness: makePillarScore("securityEmailAiReadiness", "Security & AI", 10, 60),
          },
        },
        prospectGoogleRank: null,
        competitorCount: 3,
        pageGapDiff: {
          status: "ok",
          gaps: [
            {
              topicLabel: "Waterproofing",
              category: "service",
              priority: "high",
              foundInCompetitorCount: 2,
              appearsInCompetitorNav: true,
              competitorExamples: [],
            },
            {
              topicLabel: "Gutter Replacement",
              category: "service",
              priority: "high",
              foundInCompetitorCount: 2,
              appearsInCompetitorNav: true,
              competitorExamples: [],
            },
            {
              topicLabel: "Roof Painting",
              category: "service",
              priority: "medium",
              foundInCompetitorCount: 2,
              appearsInCompetitorNav: false,
              competitorExamples: [],
            },
          ],
        },
      });

      expect(archetype.summary).not.toMatch(/Slow mobile/i);
      expect(archetype.primaryBottleneck).not.toMatch(/Mobile speed/i);
    });

    it("fails over from 503 primary Gemini model to gemini-2.5-flash", async () => {
      const seenUrls: string[] = [];
      const mockFetch: typeof fetch = async (input) => {
        const url = String(input);
        seenUrls.push(url);
        if (url.includes("gemini-3.5-flash-lite")) {
          return new Response("Service Unavailable", { status: 503 });
        }
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: JSON.stringify({ headline: "Recovered Headline" }) }],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      };

      const res = await callGeminiJson({
        apiKey: "test-gemini-key-123456",
        model: "gemini-3.5-flash-lite",
        prompt: "Return JSON",
        schema: z.object({ headline: z.string() }),
        retryDelaysMs: [],
        fetchFn: mockFetch,
      });

      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.model).toBe("gemini-2.5-flash");
        expect(res.data.headline).toBe("Recovered Headline");
      }
      expect(seenUrls.some((u) => u.includes("gemini-3.5-flash-lite"))).toBe(true);
      expect(seenUrls.some((u) => u.includes("gemini-2.5-flash"))).toBe(true);
    });

    it("omits 'Skipped authority' from fallback takeaways, avoids generic filler steps, and hides Authority column when all OPR values are null", () => {
      const stage1 = makeStage1Report("boksburgroofing.co.za");
      const v3HealthScore = {
        overallScore: 68,
        confidence: "high" as const,
        availableWeightPercent: 85,
        excludedSignals: [],
        pillarScores: {
          speedAndMobile: makePillarScore("speedAndMobile", "Mobile Speed", 20, 92),
          uxAndConversion: makePillarScore("uxAndConversion", "UX & Conversion", 20, 75),
          searchAndMultiPageSeo: makePillarScore("searchAndMultiPageSeo", "Search & SEO", 20, 50),
          onlineActivityBrandSocial: makePillarScore("onlineActivityBrandSocial", "Brand & Social", 15, 45),
          authorityAndCompetitive: makePillarScore("authorityAndCompetitive", "Site Authority", 15, 50),
          securityEmailAiReadiness: makePillarScore("securityEmailAiReadiness", "Security & AI", 10, 65),
        },
      };

      const decisionEngine = {
        archetype: {
          id: "invisible_on_search_solid_site" as const,
          label: "Invisible on Search Despite a Solid Site",
          summary: "Good site speed, missing search pages.",
          primaryBottleneck: "Search visibility & missing commercial pages",
        },
        opportunities: [
          {
            id: "opp-missing-money-pages",
            pillar: "searchAndMultiPageSeo" as const,
            quadrant: "quick_win" as const,
            roadmapPhase: "days_1_30" as const,
            impactScore: 9,
            effortScore: 4,
            commercialTier: 1 as const,
            title: "Publish dedicated waterproofing service page",
            evidence: "Competitors rank with /torch-on-waterproofing.",
            clientImpact: "Prospects searching waterproofing do not find you.",
            painConsequence: "Lost waterproofing quotes to rivals.",
            fixOutcome: "Capture direct waterproofing enquiries.",
            estimatedTime: "2 hours",
          },
        ],
        quickWinsCount: 1,
        majorProjectsCount: 0,
        totalEstimatedEffort: "2 hours",
      };

      const report: FullAuditReport = {
        schemaVersion: "3.0.0",
        generatedAt: new Date().toISOString(),
        totalDurationMs: 500,
        stage1,
        stage2: {
          query: {
            query: "roof repairs boksburg",
            primaryQuery: "roof repairs boksburg",
            queriesUsed: ["roof repairs boksburg"],
            businessScope: "local",
            requestedScope: "local",
            country: "za",
            city: "Boksburg",
            source: "inferred_heuristic",
            confidence: "high",
            rationale: "test",
          },
          googleSerp: makeSkipped(),
          bingSerp: makeSkipped(),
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
          matrix: [
            {
              domain: "boksburgroofing.co.za",
              role: "prospect",
              googleRank: null,
              bingRank: null,
              mobilePerformance: { value: 92, display: "92/100", status: "ok" },
              mobileLcp: { value: "1.6s", display: "1.6s", status: "ok" },
              openPageRank: { value: null, display: "Skipped", status: "skipped" },
              securityGrade: { value: "B", display: "B", status: "ok" },
              dmarcStatus: { value: "missing", display: "Missing", status: "ok" },
              cms: { value: "WordPress", display: "WordPress", status: "ok" },
              hasLocalOrOrgSchema: { value: true, display: "Yes", status: "ok" },
              daysSinceLastUpdate: { value: null, display: "N/A", status: "skipped" },
              sitemapUrlCount: { value: 3, display: "3", status: "ok" },
              navLinkCount: { value: 5, display: "5", status: "ok" },
            },
            {
              domain: "apexroofing.co.za",
              role: "competitor",
              googleRank: 1,
              bingRank: null,
              mobilePerformance: { value: 84, display: "84/100", status: "ok" },
              mobileLcp: { value: "2.1s", display: "2.1s", status: "ok" },
              openPageRank: { value: null, display: "Skipped", status: "skipped" },
              securityGrade: { value: "A", display: "A", status: "ok" },
              dmarcStatus: { value: "valid", display: "Valid", status: "ok" },
              cms: { value: "WordPress", display: "WordPress", status: "ok" },
              hasLocalOrOrgSchema: { value: true, display: "Yes", status: "ok" },
              daysSinceLastUpdate: { value: null, display: "N/A", status: "skipped" },
              sitemapUrlCount: { value: 12, display: "12", status: "ok" },
              navLinkCount: { value: 6, display: "6", status: "ok" },
            },
          ],
          competitors: [],
          pageGapDiff: {
            status: "ok",
            gaps: [
              {
                topicLabel: "Torch-On Waterproofing",
                category: "service",
                priority: "high",
                foundInCompetitorCount: 2,
                appearsInCompetitorNav: true,
                competitorExamples: [],
              },
            ],
          },
        },
        v3HealthScore,
        decisionEngine,
      };

      const bundle = packVerifiedEvidence(report);
      const dual = buildDeterministicDualNarrative(bundle);

      expect(dual.brief.competitorTakeaway).not.toMatch(/Skipped/i);
      expect(dual.dossier.roadmapFixes[0]?.steps.join(" ")).not.toMatch(/Review the affected area/i);
      expect(dual.dossier.roadmapFixes[0]?.steps.join(" ")).not.toMatch(/Implement this update with your web team/i);

      const briefHtml = renderExecutiveBriefHtml({
        report,
        bundle,
        dual,
        branding: DEFAULT_BRANDING,
        logoDataUri: null,
        assets: EMPTY_ASSETS,
      });
      const dossierHtml = renderFullDossierHtml({
        report,
        bundle,
        dual,
        branding: DEFAULT_BRANDING,
        logoDataUri: null,
        assets: EMPTY_ASSETS,
      });

      expect(briefHtml).not.toContain("<th>Authority</th>");
      expect(dossierHtml).not.toContain("<th>Authority</th>");
    });
  });
});
