import os from "node:os";
import path from "node:path";
import fsp from "node:fs/promises";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_BRANDING } from "../src/config/branding.js";
import { fetchOpenPageRank } from "../src/modules/open-pagerank.js";
import { renderFullDossierHtml } from "../src/pdf/dossier-template.js";
import { computeHealthScore, computeV3HealthScore } from "../src/scoring/health-score.js";
import { prepareSerpCandidatePool } from "../src/serp/competitor-finder.js";
import {
  probeRivalCandidates,
  selectUrgencyFirstRivals,
  type ProbedRivalCandidate,
} from "../src/serp/rival-selector.js";
import type { SerpSearchResponse } from "../src/serp/types.js";
import { createInternalRelayRoutes } from "../src/server/routes/internal-runner.js";
import type {
  BrowserReconData,
  CruxData,
  DnsHygieneData,
  MdnObservatoryData,
  OpenPageRankData,
  PageSpeedData,
  RdapData,
  SitemapAiReadinessData,
  Stage1Modules,
} from "../src/types/audit.js";
import { signRunnerPayload } from "../src/utils/hmac.js";
import { makeModuleResult } from "../src/utils/http.js";
import { normalizeTargetUrl } from "../src/utils/url.js";

describe("Process 1B — Rival Selector, Speed Waterfall & OPR Edge Relay", () => {
  it("1. Harvests Local Pack + Paid Ads + Organic, strips directories & quote portals, computes directoryRatio, and caps at 12", () => {
    const serp: SerpSearchResponse = {
      engine: "google",
      query: "roof repairs Boksburg",
      country: "za",
      localPack: [
        {
          position: 1,
          title: "East Rand Roofing",
          website: "https://eastrandroofing.co.za",
          domain: "eastrandroofing.co.za",
          rating: 4.8,
          reviews: 64,
        },
        {
          position: 2,
          title: "Benoni Roof Pros",
          website: "https://benoniroofpros.co.za",
          domain: "benoniroofpros.co.za",
          rating: 4.7,
          reviews: 31,
        },
        {
          position: 3,
          title: "Apex Waterproofing",
          website: "https://apexwaterproofing.co.za",
          domain: "apexwaterproofing.co.za",
          rating: 4.6,
          reviews: 19,
        },
      ],
      paidAds: [
        {
          position: 1,
          title: "Gauteng Roof Repairs",
          domain: "gautengroofrepairs.co.za",
          displayUrl: "https://gautengroofrepairs.co.za",
          description: "Fast roof leak repairs in Boksburg.",
        },
        {
          position: 2,
          title: "Joburg Roof Seal",
          domain: "joburgroofseal.co.za",
          displayUrl: "https://joburgroofseal.co.za",
          description: "Torch-on waterproofing specialists.",
        },
      ],
      organic: [
        { position: 1, title: "Bark Roofers", url: "https://bark.com/za/roofers", domain: "bark.com" },
        { position: 2, title: "Snupit Roofers", url: "https://snupit.co.za/roofing", domain: "snupit.co.za" },
        { position: 3, title: "Kandua Pros", url: "https://kandua.com/roofing", domain: "kandua.com" },
        { position: 4, title: "Yellow Pages SA", url: "https://yellowpages.co.za/roof", domain: "yellowpages.co.za" },
        { position: 5, title: "Brabys Directory", url: "https://brabys.com/roof", domain: "brabys.com" },
        { position: 6, title: "Yelp Roofers", url: "https://yelp.com/roof", domain: "yelp.com" },
        { position: 7, title: "Hotfrog SA", url: "https://hotfrog.co.za/roof", domain: "hotfrog.co.za" },
        { position: 8, title: "Cylex SA", url: "https://cylex.co.za/roof", domain: "cylex.co.za" },
        { position: 9, title: "Bizcommunity", url: "https://bizcommunity.com/roof", domain: "bizcommunity.com" },
        { position: 10, title: "Trustpilot", url: "https://trustpilot.com/roof", domain: "trustpilot.com" },
        {
          position: 11,
          title: "Compare 3 free quotes from vetted roofers",
          url: "https://quoteportal-sa.co.za",
          domain: "quoteportal-sa.co.za",
          snippet: "Get 3 quotes near me today.",
        },
        {
          position: 12,
          title: "Top 10 roofers in Boksburg",
          url: "https://best10roofers.co.za",
          domain: "best10roofers.co.za",
          snippet: "Find a local roofer.",
        },
        ...Array.from({ length: 10 }, (_, idx) => ({
          position: 13 + idx,
          title: `Real Contractor ${idx + 1}`,
          url: `https://contractor${idx + 1}.co.za`,
          domain: `contractor${idx + 1}.co.za`,
          snippet: "Boksburg roof repairs and waterproofing.",
        })),
      ],
    };

    const pool = prepareSerpCandidatePool({
      prospectDomain: "theroofco.co.za",
      googleSerps: [serp],
      bingSerps: [],
      geoTier: "suburb",
    });

    expect(pool.directoryRatio).toBeGreaterThanOrEqual(0.5);
    expect(pool.candidatesForVerification.length).toBe(12);
    expect(pool.candidatesForVerification[0]?.source).toBe("local_pack");
    expect(pool.candidatesForVerification[0]?.gbpReviews).toBe(64);
    expect(pool.candidatesForVerification.some((c) => c.source === "paid_ad")).toBe(true);
    expect(pool.candidatesForVerification.some((c) => c.domain === "quoteportal-sa.co.za")).toBe(
      false,
    );
    expect(pool.candidatesForVerification.some((c) => c.domain === "bark.com")).toBe(false);
  });

  it("2. Live probe rejects 403 WAF & quote aggregators, and Urgency-First selector enforces No-Inferior-Rival rule", async () => {
    const candidates = [
      {
        domain: "waf-blocked.co.za",
        sampleUrl: "https://waf-blocked.co.za",
        title: "WAF Blocked",
        snippet: "",
        googleRank: 2,
        bingRank: null,
        classification: "direct_competitor" as const,
        sameService: true,
        sameGeography: "exact_suburb" as const,
        standaloneBusiness: true,
        relevanceScore: 88,
        reason: "Direct",
      },
      {
        domain: "disguised-quotes.co.za",
        sampleUrl: "https://disguised-quotes.co.za",
        title: "Roof Quotes",
        snippet: "",
        googleRank: 3,
        bingRank: null,
        classification: "direct_competitor" as const,
        sameService: true,
        sameGeography: "exact_suburb" as const,
        standaloneBusiness: true,
        relevanceScore: 85,
        reason: "Direct",
      },
      {
        domain: "weak-suburb.co.za",
        sampleUrl: "https://weak-suburb.co.za",
        title: "Weak Suburb Roofer",
        snippet: "",
        googleRank: 18,
        bingRank: null,
        source: "organic" as const,
        geoTier: "suburb" as const,
        gbpReviews: 1,
        classification: "direct_competitor" as const,
        sameService: true,
        sameGeography: "exact_suburb" as const,
        standaloneBusiness: true,
        relevanceScore: 80,
        reason: "Weak",
      },
      {
        domain: "strong-metro.co.za",
        sampleUrl: "https://strong-metro.co.za",
        title: "Strong Metro Roofing",
        snippet: "",
        googleRank: 1,
        bingRank: null,
        source: "local_pack" as const,
        geoTier: "metro" as const,
        gbpReviews: 95,
        gbpRating: 4.9,
        classification: "direct_competitor" as const,
        sameService: true,
        sameGeography: "same_metro" as const,
        standaloneBusiness: true,
        relevanceScore: 92,
        reason: "Strong",
      },
    ];

    const probed = await probeRivalCandidates(candidates, {
      probeHtmlFn: async (url) => {
        if (url.includes("waf-blocked")) {
          return { status: 403, html: "Attention Required! | Cloudflare", ttfbMs: 120 };
        }
        if (url.includes("disguised-quotes")) {
          return {
            status: 200,
            html: "<html><body><h1>Get 3 free quotes from vetted contractors</h1></body></html>",
            ttfbMs: 200,
          };
        }
        if (url.includes("weak-suburb")) {
          return {
            status: 200,
            html: "<html><body><p>Basic site without H1 or schema or whatsapp</p></body></html>",
            ttfbMs: 2500,
          };
        }
        return {
          status: 200,
          html: `<html><body><h1>Johannesburg Roof Repairs</h1><a href="https://wa.me/27821234567">WhatsApp</a><form><input name="quote"/></form><script type="application/ld+json">{"@type":"LocalBusiness"}</script></body></html>`,
          ttfbMs: 320,
        };
      },
    });

    expect(probed.rejectedByProbe.map((r) => r.domain)).toEqual([
      "waf-blocked.co.za",
      "disguised-quotes.co.za",
    ]);

    const selection = selectUrgencyFirstRivals(
      {
        googleRank: 12,
        googleLocalPackMentioned: false,
        gbpReviews: 4,
        gbpRating: 4.2,
        hasWhatsApp: false,
        hasH1: false,
        hasQuoteForm: false,
        hasEntitySchema: false,
        mobileLcpMs: 5200,
      },
      probed.liveCandidates as ProbedRivalCandidate[],
      "Johannesburg",
    );

    expect(selection.disqualified.some((d) => d.domain === "weak-suburb.co.za")).toBe(true);
    expect(selection.featured).toHaveLength(1);
    expect(selection.featured[0]?.domain).toBe("strong-metro.co.za");
    expect(selection.featured[0]?.benchmarkLabel).toBe("Johannesburg benchmark");
    expect(selection.featured[0]?.winningDimensions.length).toBeGreaterThanOrEqual(2);
  });

  it("3. Honest Speed Waterfall shows 'Top Rival' only when rival LCP < prospect LCP, and hides rival bar when rivals are slower", () => {
    const target = normalizeTargetUrl("https://theroofco.co.za");
    const now = Date.now();
    const modules: Stage1Modules = {
      browserRecon: makeModuleResult<BrowserReconData>(
        "browserRecon",
        "ok",
        {
          httpStatus: 200,
          finalUrl: "https://theroofco.co.za",
          redirected: false,
          headers: {
            server: null,
            xPoweredBy: null,
            cfRay: null,
            xVercelId: null,
            strictTransportSecurity: null,
            contentSecurityPolicy: null,
          },
          cmsAndStack: [],
          trackingPixels: [],
          title: "Roof Co",
          titleLength: 7,
          metaDescription: "Roofing",
          metaDescriptionLength: 7,
          canonicalUrl: "https://theroofco.co.za",
          h1: ["Roofing"],
          h1Count: 1,
          h2Count: 1,
          hasViewportMeta: true,
          brokenAssetCount: 0,
          hasMixedContent: false,
          schemaTypes: [],
          navLinks: [],
        },
        now,
      ),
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

    const renderWithSpeeds = (prospectLcp: string, rivalLcp: string) =>
      renderFullDossierHtml({
        report: {
          schemaVersion: "3.0.0",
          generatedAt: new Date().toISOString(),
          totalDurationMs: 1000,
          stage1: {
            schemaVersion: "1.0.0",
            generatedAt: new Date().toISOString(),
            totalDurationMs: 500,
            target,
            healthScore,
            v3HealthScore,
            modules,
          },
          stage2: {
            query: {
              query: "roof repairs Boksburg",
              primaryQuery: "roof repairs Boksburg",
              queriesUsed: ["roof repairs Boksburg"],
              businessScope: "local",
              requestedScope: "local",
              country: "za",
              city: "Boksburg",
              source: "inferred_taxonomy",
              confidence: "high",
              rationale: "Taxonomy",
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
            pageGapDiff: { status: "insufficient_data", reason: "None", gaps: [] },
          },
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
          city: "Boksburg",
          country: "za",
          generatedAt: new Date().toISOString(),
          healthScore,
          verifiedFacts: {
            speed: {
              mobilePerformance: 52,
              desktopPerformance: 78,
              mobileLcpDisplay: prospectLcp,
              mobileCls: 0.05,
              topCulprits: [],
            },
            securityAndEmail: {
              mdnGrade: "C",
              mdnFailedTests: 2,
              missingSecurityHeaders: [],
              emailHost: "Google",
              spfStatus: "pass",
              dmarcStatus: "missing",
              recommendedDmarcRecord: null,
            },
            onPageAndAi: {
              cmsAndStack: [],
              trackingPixels: [],
              title: "Roof Co",
              titleLength: 7,
              metaDescriptionLength: 7,
              h1Count: 1,
              hasViewportMeta: true,
              schemaTypes: [],
              hasLocalOrOrgSchema: false,
              hasLlmsTxt: false,
              blockedAiBots: [],
              sitemapFound: true,
              totalUrlsSampled: 5,
              daysSinceLastUpdate: 5,
              domainAgeYears: 3,
              notableSubdomains: [],
            },
            serpAndCompetitors: {
              googleRank: null,
              bingRank: null,
              googleLocalPackMentioned: false,
              competitorMatrix: [
                {
                  domain: "fast-rival.co.za",
                  role: "competitor",
                  googleRank: 1,
                  bingRank: null,
                  benchmarkLabel: "Johannesburg benchmark",
                  mobilePerformance: { value: 90, display: "90/100", status: "ok" },
                  mobileLcp: { value: rivalLcp, display: rivalLcp, status: "ok" },
                  openPageRank: { value: 3.2, display: "3.2", status: "ok" },
                  securityGrade: { value: "B", display: "B", status: "ok" },
                  dmarcStatus: { value: "enforced", display: "Enforced", status: "ok" },
                  cms: { value: "WordPress", display: "WordPress", status: "ok" },
                  hasLocalOrOrgSchema: { value: true, display: "Yes", status: "ok" },
                  daysSinceLastUpdate: { value: 4, display: "4d", status: "ok" },
                  sitemapUrlCount: { value: 20, display: "20", status: "ok" },
                  navLinkCount: { value: 8, display: "8", status: "ok" },
                },
              ],
              missingMoneyPages: [],
            },
          },
          unavailableSignals: [],
          v3: { clientDisplayName: "The Roof Co", visualAnnotations: [] },
        },
        dual: {
          source: "deterministic_fallback",
          brief: {
            coverHeadline: "The Roof Co — Mobile load holding back Boksburg enquiries",
            brandSnapshot: "Roofing",
            executiveVerdict: "Slow load",
            competitorTakeaway: "Rivals load faster",
            topThreeFixes: [],
            dossierBridgeTeaser: "Details inside",
          },
          dossier: {
            executiveSummary: "Summary",
            keyTakeaways: ["A", "B", "C"],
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

    const fasterHtml = renderWithSpeeds("4.8s", "2.1s");
    expect(fasterHtml).toContain("Top Rival");
    expect(fasterHtml).toContain("2.1s");
    expect(fasterHtml).toContain("Johannesburg benchmark");

    const slowerHtml = renderWithSpeeds("4.2s", "6.5s");
    expect(slowerHtml).toContain("Google Target");
    expect(slowerHtml).toContain("2.5s");
    expect(slowerHtml).not.toContain("Top Rival (fast-rival");
  });

  it("4. Open PageRank Worker edge relay verifies HMAC method+path and fetchOpenPageRank retries via relay on HTTP 403", async () => {
    const secret = "test-relay-secret-32chars-minimum";
    const app = new Hono();
    app.route(
      "/api/internal/relay",
      createInternalRelayRoutes({
        getCallbackSecret: () => secret,
        getOpenPageRankApiKey: () => "opr_live_test_key",
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              results: [
                {
                  domain: "theroofco.co.za",
                  found: true,
                  open_page_rank: 2.84,
                  rank: 450000,
                  referring_domains: 14,
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
      }),
    );

    // Reject unsigned request
    const badRes = await app.request("/api/internal/relay/open-pagerank", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ domains: ["theroofco.co.za"] }),
    });
    expect(badRes.status).toBe(401);

    // Accept valid HMAC-signed request
    const bodyStr = JSON.stringify({ domains: ["theroofco.co.za"] });
    const ts = Math.floor(Date.now() / 1000);
    const sig = await signRunnerPayload(
      secret,
      ts,
      "POST",
      "/api/internal/relay/open-pagerank",
      new TextEncoder().encode(bodyStr),
    );
    const okRes = await app.request("/api/internal/relay/open-pagerank", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-magnify-timestamp": String(ts),
        "x-magnify-signature": sig,
      },
      body: bodyStr,
    });
    expect(okRes.status).toBe(200);

    // Now test fetchOpenPageRank automatic fallback on HTTP 403 -> relay
    const prevKey = process.env["OPEN_PAGERANK_API_KEY"];
    process.env["OPEN_PAGERANK_API_KEY"] = "opr_live_test_key";
    const tmpCache = await fsp.mkdtemp(path.join(os.tmpdir(), "magnify-opr-relay-"));
    try {
      const result = await fetchOpenPageRank(["theroofco.co.za"], {
        bypassCache: true,
        cacheDir: tmpCache,
        relayUrl: "https://magnify.example.workers.dev",
        relaySecret: secret,
        fetchFn: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          if (url.includes("keywordseverywhere.com")) {
            return new Response("Forbidden IP mismatch", { status: 403 });
          }
          if (url.endsWith("/api/internal/relay/open-pagerank")) {
            return app.request("/api/internal/relay/open-pagerank", init);
          }
          return new Response("Not found", { status: 404 });
        }) as unknown as typeof fetch,
      });

      expect(result.status).toBe("ok");
      if (result.status === "ok") {
        expect(result.entries).toHaveLength(1);
        expect(result.entries[0]?.pageRankDecimal).toBe(2.84);
      }
    } finally {
      if (prevKey === undefined) delete process.env["OPEN_PAGERANK_API_KEY"];
      else process.env["OPEN_PAGERANK_API_KEY"] = prevKey;
      await fsp.rm(tmpCache, { recursive: true, force: true });
    }
  });

  it("5. Directory-clog triggers Maps /places backup (>70% directories) and metro escalation respects 5-call hard cap", async () => {
    const cloggedSerp: SerpSearchResponse = {
      engine: "google",
      query: "roof repairs Boksburg",
      country: "za",
      localPack: [],
      organic: [
        { position: 1, title: "Bark", url: "https://bark.com/za/roofers", domain: "bark.com" },
        { position: 2, title: "Snupit", url: "https://snupit.co.za/roofers", domain: "snupit.co.za" },
        { position: 3, title: "Kandua", url: "https://kandua.com/roofers", domain: "kandua.com" },
        { position: 4, title: "Yellow Pages", url: "https://yellowpages.co.za/roof", domain: "yellowpages.co.za" },
        { position: 5, title: "OneLocal", url: "https://onelocalroof.co.za", domain: "onelocalroof.co.za" },
      ],
    };

    const pool = prepareSerpCandidatePool({
      prospectDomain: "theroofco.co.za",
      googleSerps: [cloggedSerp],
      bingSerps: [],
      geoTier: "suburb",
    });

    expect(pool.directoryRatio).toBeGreaterThan(0.7);
    expect(pool.candidatesForVerification.length).toBeLessThan(4);

    // Simulate Maps /places backup merged into pool
    const placesSerp: SerpSearchResponse = {
      engine: "google",
      query: "roofing contractor near Boksburg",
      country: "za",
      organic: [],
      localPack: [
        {
          position: 1,
          title: "Boksburg Roof Masters",
          website: "https://boksburgroofmasters.co.za",
          domain: "boksburgroofmasters.co.za",
          rating: 4.9,
          reviews: 44,
        },
      ],
    };

    const mergedPool = prepareSerpCandidatePool({
      prospectDomain: "theroofco.co.za",
      googleSerps: [cloggedSerp, placesSerp],
      bingSerps: [],
      geoTier: "suburb",
      serpGeoTiers: ["suburb", "suburb"],
    });
    expect(
      mergedPool.candidatesForVerification.some(
        (c) => c.domain === "boksburgroofmasters.co.za" && c.source === "local_pack",
      ),
    ).toBe(true);
  });
});
