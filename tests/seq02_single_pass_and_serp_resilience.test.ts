/**
 * Sequence 02 — Single-Pass Page Inspection Session, Resilient SERP Fallback & Swap Asset Fix.
 * See docs/IMPLEMENTATION_PLAN.md (Sequence 02) and ADR-028.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ResilientSerpProvider } from "../src/serp/provider-factory.js";
import type { SerpProvider, SerpSearchResponse } from "../src/serp/types.js";
import { verifySerpCompetitors } from "../src/serp/competitor-verifier.js";
import { makeModuleResult } from "../src/utils/http.js";
import { loadMonthlyUsage } from "../src/utils/usage-tracker.js";
import { setDefaultDnsLookup } from "../src/utils/url.js";
import * as browserReconMod from "../src/modules/browser-recon.js";
import * as uxCroMod from "../src/modules/ux-cro-brand.js";
import * as visualCaptureMod from "../src/modules/visual-capture.js";
import * as openPageRankMod from "../src/modules/open-pagerank.js";
import { runStage1Recon } from "../src/orchestrator/stage1.js";
import { benchmarkCompetitors } from "../src/orchestrator/competitor-benchmark.js";
import type {
  BrowserReconData,
  ModuleResult,
  OpenPageRankData,
  Stage1Modules,
  UxCroBrandData,
  VisualCaptureData,
} from "../src/types/audit.js";

function makeDummySerp(domain: string): SerpSearchResponse {
  return {
    engine: "google",
    query: "plumber cape town",
    country: "za",
    organic: [
      {
        position: 1,
        title: "Rival Plumbing",
        url: `https://${domain}/`,
        domain,
        snippet: "Plumbing services",
      },
    ],
    localPack: [],
    paidAds: [],
    relatedSearches: [],
    peopleAlsoAsk: [],
    estimatedTotalResults: 100,
  };
}

describe("Seq02 — ResilientSerpProvider fallback", () => {
  it("falls back to secondary provider when primary returns timeout/error/blocked", async () => {
    const primary: SerpProvider = {
      name: "brightdata",
      search: vi.fn().mockResolvedValue(
        makeModuleResult("serp:brightdata:google", "timeout", null, Date.now(), {
          reason: "Bright Data timed out",
        }),
      ),
    };
    const fallback: SerpProvider = {
      name: "serper",
      search: vi.fn().mockResolvedValue(
        makeModuleResult("serp:serper:google", "ok", makeDummySerp("rival.co.za"), Date.now()),
      ),
    };

    const resilient = new ResilientSerpProvider(primary, fallback);
    const res = await resilient.search({
      query: "plumber cape town",
      engine: "google",
      country: "za",
    });
    expect(res.status).toBe("ok");
    expect(res.data?.organic[0]?.domain).toBe("rival.co.za");
    expect(primary.search).toHaveBeenCalledTimes(1);
    expect(fallback.search).toHaveBeenCalledTimes(1);
  });

  it("does not call fallback when primary succeeds", async () => {
    const primary: SerpProvider = {
      name: "brightdata",
      search: vi.fn().mockResolvedValue(
        makeModuleResult("serp:brightdata:google", "ok", makeDummySerp("rival.co.za"), Date.now()),
      ),
    };
    const fallback: SerpProvider = {
      name: "serper",
      search: vi.fn(),
    };

    const resilient = new ResilientSerpProvider(primary, fallback);
    const res = await resilient.search({
      query: "plumber cape town",
      engine: "google",
      country: "za",
    });
    expect(res.status).toBe("ok");
    expect(fallback.search).not.toHaveBeenCalled();
  });
});

describe("Seq02 — competitor-verifier Gemini usage tracking", () => {
  const savedKey = process.env["GEMINI_API_KEY"];
  const savedUsageFile = process.env["MAGNIFY_USAGE_FILE"];
  let tmpUsageDir: string | null = null;
  afterEach(async () => {
    if (savedKey === undefined) delete process.env["GEMINI_API_KEY"];
    else process.env["GEMINI_API_KEY"] = savedKey;
    if (savedUsageFile === undefined) delete process.env["MAGNIFY_USAGE_FILE"];
    else process.env["MAGNIFY_USAGE_FILE"] = savedUsageFile;
    if (tmpUsageDir) {
      await fs.rm(tmpUsageDir, { recursive: true, force: true }).catch(() => {});
      tmpUsageDir = null;
    }
    setDefaultDnsLookup(null);
    vi.restoreAllMocks();
  });

  it("records geminiCalls in monthly usage when verifySerpCompetitors calls Gemini", async () => {
    setDefaultDnsLookup(async () => [{ address: "142.250.180.14", family: 4 }]);
    process.env["GEMINI_API_KEY"] = "test-gemini-key-12345";
    tmpUsageDir = await fs.mkdtemp(path.join(os.tmpdir(), "mag-seq02-usage-"));
    process.env["MAGNIFY_USAGE_FILE"] = path.join(tmpUsageDir, "usage.json");
    const before = await loadMonthlyUsage();

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      evaluations: [
                        {
                          domain: "rival.co.za",
                          classification: "direct_competitor",
                          relevanceScore: 90,
                          keep: true,
                          reason: "Direct local plumbing rival",
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    await verifySerpCompetitors({
      prospect: {
        domain: "acme-plumbing.co.za",
        businessScope: "local",
        targetQuery: "plumber cape town",
        title: "Acme Plumbing",
        metaDescription: null,
        h1: "Acme Plumbing",
        cmsAndStack: [],
        schemaTypes: [],
        navLabels: ["Services", "Contact"],
      },
      candidates: [
        {
          domain: "rival.co.za",
          sampleUrl: "https://rival.co.za/",
          googleRank: 1,
          bingRank: null,
          title: "Rival Plumbing",
          snippet: "Cape Town plumber",
        },
      ],
      bypassCache: true,
      cacheDir: tmpUsageDir,
    });

    const after = await loadMonthlyUsage();
    expect(after.geminiCalls).toBeGreaterThan(before.geminiCalls);
  });
});

describe("Seq02 — Single-pass Stage 1 Page Inspection & Competitor OPR reuse", () => {
  afterEach(() => {
    setDefaultDnsLookup(null);
    vi.restoreAllMocks();
  });

  it("runs uxCroBrand and visualCapture inside browserRecon onPageReady using the same Page", async () => {
    setDefaultDnsLookup(async () => [{ address: "93.184.216.34", family: 4 }]);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("not found", { status: 404 }));
    const fakePage = { url: () => "https://singlepass.example/" } as never;
    const fakeBrData: BrowserReconData = {
      httpStatus: 200,
      finalUrl: "https://singlepass.example/",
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
      title: "Single Pass",
      titleLength: 11,
      metaDescription: "Desc",
      metaDescriptionLength: 4,
      canonicalUrl: null,
      h1: ["Hello"],
      h1Count: 1,
      h2Count: 1,
      hasViewportMeta: true,
      brokenAssetCount: 0,
      hasMixedContent: false,
      schemaTypes: [],
      navLinks: [],
      socialLinks: [],
      marketingSignals: [],
    };

    const fakeUx: UxCroBrandData = {
      brandProfile: {
        businessName: "Single Pass",
        taglineOrDescription: null,
        logoUrl: null,
        brandColors: [],
        primaryOfferingSummary: null,
      },
      croAudit: {
        hasAboveFoldCtaDesktop: true,
        hasAboveFoldCtaMobile: true,
        primaryCtaText: "Get Quote",
        hasClickToCall: false,
        phoneNumbersCount: 0,
        hasWhatsAppWidget: false,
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
      accessibility: {
        totalViolations: 0,
        criticalCount: 0,
        seriousCount: 0,
        topViolations: [],
      },
    };

    const fakeVisuals: VisualCaptureData = {
      assetsDir: "/tmp/assets",
      crops: [],
      annotations: [],
    };

    vi.spyOn(browserReconMod, "runBrowserRecon").mockImplementation(async (_target, opts) => {
      await opts?.onPageReady?.({ page: fakePage, data: fakeBrData });
      return makeModuleResult("browserRecon", "ok", fakeBrData, Date.now(), { fromCache: false });
    });

    const uxSpy = vi
      .spyOn(uxCroMod, "runUxCroBrand")
      .mockResolvedValue(makeModuleResult("uxCroBrand", "ok", fakeUx, Date.now()));
    const visSpy = vi
      .spyOn(visualCaptureMod, "runVisualCapture")
      .mockResolvedValue(makeModuleResult("visualCapture", "ok", fakeVisuals, Date.now()));

    const report = await runStage1Recon("https://singlepass.example", {
      skipVisuals: false,
      keepBrowserOpen: true,
    });

    expect(uxSpy).toHaveBeenCalledTimes(1);
    expect(uxSpy.mock.calls[0]?.[1]?.page).toBe(fakePage);
    expect(visSpy).toHaveBeenCalledTimes(1);
    expect(visSpy.mock.calls[0]?.[1]?.page).toBe(fakePage);
    expect(report.modules.visualCapture?.status).toBe("ok");
  });

  it("omits prospect domain from Stage 3 bulk OPR call when prospectOprResult is already ok", async () => {
    const oprSpy = vi.spyOn(openPageRankMod, "fetchOpenPageRank").mockResolvedValue({
      status: "ok",
      entries: [
        {
          domain: "rival.example",
          pageRankDecimal: 4.1,
          pageRankInteger: 4,
          globalRank: 50000,
          referringDomains: 120,
          authorityTrend: "stable",
          delta12m: 0,
          asOf: "2026-12-01",
        },
      ],
      notFoundDomains: [],
    });

    vi.spyOn(browserReconMod, "runBrowserRecon").mockResolvedValue(
      makeModuleResult<BrowserReconData>("browserRecon", "blocked", null, Date.now()),
    );

    const prospectOpr: ModuleResult<OpenPageRankData> = makeModuleResult(
      "openPageRank",
      "ok",
      {
        domain: "prospect.example",
        pageRankDecimal: 3.5,
        pageRankInteger: 4,
        globalRank: 90000,
        referringDomains: 40,
        authorityTrend: "stable",
        delta12m: 0,
        asOf: "2026-12-01",
      },
      Date.now(),
    );

    const skip = <T>(source: string) =>
      makeModuleResult<T>(source, "skipped", null, Date.now());

    const modules: Stage1Modules = {
      browserRecon: skip("browserRecon"),
      pagespeed: skip("pagespeed"),
      crux: skip("crux"),
      dnsHygiene: skip("dnsHygiene"),
      mdnObservatory: skip("mdnObservatory"),
      openPageRank: prospectOpr,
      tranco: skip("tranco"),
      rdap: skip("rdap"),
      crtSubdomains: skip("crtSubdomains"),
      sitemapAiReadiness: skip("sitemapAiReadiness"),
    };

    const emptyPillar = (
      key:
        | "speedAndCwv"
        | "onPageTechnicalSeo"
        | "securityAndEmail"
        | "authorityAndFreshness"
        | "aiSearchReadiness",
      label: string,
      baseWeight: number,
    ) => ({
      key,
      label,
      baseWeight,
      effectiveWeight: baseWeight,
      score: 50,
      included: true,
      reasons: [],
    });

    await benchmarkCompetitors({
      prospectReport: {
        schemaVersion: "1.0.0",
        generatedAt: new Date().toISOString(),
        totalDurationMs: 10,
        target: {
          rawInput: "https://prospect.example",
          normalizedUrl: "https://prospect.example",
          origin: "https://prospect.example",
          hostname: "prospect.example",
          registrableDomain: "prospect.example",
        },
        healthScore: {
          overallScore: 50,
          confidence: "medium",
          availableWeightPercent: 50,
          pillarScores: {
            speedAndCwv: emptyPillar("speedAndCwv", "Speed & CWV", 30),
            onPageTechnicalSeo: emptyPillar("onPageTechnicalSeo", "On-Page SEO", 25),
            securityAndEmail: emptyPillar("securityAndEmail", "Security", 15),
            authorityAndFreshness: emptyPillar("authorityAndFreshness", "Authority", 15),
            aiSearchReadiness: emptyPillar("aiSearchReadiness", "AI Search", 15),
          },
          excludedSignals: [],
        },
        modules,
      },
      selection: {
        prospectRanks: {
          googleRank: null,
          googleRankingUrl: null,
          bingRank: null,
          bingRankingUrl: null,
          googleLocalPackMentioned: false,
        },
        selectedCompetitors: [
          {
            domain: "rival.example",
            sampleUrl: "https://rival.example/",
            googleRank: 1,
            bingRank: null,
            selectionSource: "serp",
          },
        ],
        backupCandidates: [],
        filteredOut: [],
      },
      bypassCache: true,
    });

    expect(oprSpy).toHaveBeenCalledTimes(1);
    expect(oprSpy.mock.calls[0]?.[0]).toEqual(["rival.example"]);
  }, 15_000);
});
