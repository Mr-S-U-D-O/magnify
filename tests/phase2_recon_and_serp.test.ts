import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runBrandReputationRecon } from "../src/modules/brand-reputation.js";
import * as browserReconMod from "../src/modules/browser-recon.js";
import {
  detectMarketingSignals,
  detectPixels,
  runBrowserRecon,
} from "../src/modules/browser-recon.js";
import {
  analyzeSocialActivity,
  detectSocialPlatform,
} from "../src/modules/social-activity.js";
import { captureCompetitor1Screenshots } from "../src/modules/visual-capture.js";
import { runStage1Recon } from "../src/orchestrator/stage1.js";
import { buildAiCrmFields, type FullAuditReportLike } from "../src/outreach/crm-sync-logic.js";
import { computeV3HealthScore } from "../src/scoring/health-score.js";
import {
  buildProspectProfile,
  evaluateCandidateDeterministically,
} from "../src/serp/competitor-verifier.js";
import { ResilientSerpProvider } from "../src/serp/provider-factory.js";
import { resolveBusinessScope } from "../src/serp/query-builder.js";
import type { SerpProvider } from "../src/serp/types.js";
import * as browserMod from "../src/utils/browser.js";
import { installSsrfRouteGuard } from "../src/utils/browser.js";
import { fetchWithSafeRedirects, makeModuleResult } from "../src/utils/http.js";
import { normalizeTargetUrl, setDefaultDnsLookup, UnsafeUrlError } from "../src/utils/url.js";

describe("Phase 2 — Recon, SSRF, Competitors, Social & Latency", () => {
  const savedEnv = { ...process.env };
  const tmpDirs: string[] = [];

  function makeTmpDir(prefix = "magnify-p2-"): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tmpDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    process.env = { ...savedEnv };
    setDefaultDnsLookup(null);
    vi.restoreAllMocks();
    while (tmpDirs.length > 0) {
      fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("1. installSsrfRouteGuard aborts private/metadata subrequests and fetchWithSafeRedirects blocks 302 to 127.0.0.1", async () => {
    setDefaultDnsLookup(async (host) => {
      if (host === "public.example") return [{ address: "93.184.216.34", family: 4 }];
      return [{ address: "127.0.0.1", family: 4 }];
    });

    type RouteHandler = (route: {
      request: () => { url: () => string };
      abort: (reason?: string) => Promise<void>;
      continue: () => Promise<void>;
    }) => Promise<void>;
    let capturedHandler: RouteHandler | null = null;
    const fakePage = {
      route: async (_pattern: string, handler: RouteHandler) => {
        capturedHandler = handler;
      },
    } as never;

    await installSsrfRouteGuard(fakePage);
    expect(capturedHandler).not.toBeNull();

    const abortedUrls: string[] = [];
    const continuedUrls: string[] = [];
    for (const testUrl of [
      "http://127.0.0.1/admin",
      "http://169.254.169.254/latest/meta-data/",
      "file:///etc/passwd",
      "https://public.example/app.js",
      "data:image/png;base64,AAAA",
    ]) {
      await capturedHandler!({
        request: () => ({ url: () => testUrl }),
        abort: async () => {
          abortedUrls.push(testUrl);
        },
        continue: async () => {
          continuedUrls.push(testUrl);
        },
      });
    }

    expect(abortedUrls).toEqual([
      "http://127.0.0.1/admin",
      "http://169.254.169.254/latest/meta-data/",
      "file:///etc/passwd",
    ]);
    expect(continuedUrls).toEqual([
      "https://public.example/app.js",
      "data:image/png;base64,AAAA",
    ]);

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: "http://127.0.0.1:8080/internal" },
      }),
    );
    await expect(
      fetchWithSafeRedirects("https://public.example/redirect", {}, 5_000),
    ).rejects.toThrow(UnsafeUrlError);
  });

  it("2. browser-recon returns status: 'error' (never 'ok') on HTTP 404 and 500", async () => {
    setDefaultDnsLookup(async () => [{ address: "93.184.216.34", family: 4 }]);

    for (const statusCode of [404, 500]) {
      vi.spyOn(browserMod, "withIsolatedBrowserContext").mockImplementationOnce(async (fn) => {
        const fakePage = {
          setDefaultTimeout: () => {},
          route: async () => {},
          on: () => {},
          goto: async () => ({
            status: () => statusCode,
            headers: () => ({}),
          }),
          url: () => "https://notfound.example/",
          waitForLoadState: async () => {},
          content: async () => "<html><body>Not found</body></html>",
        };
        const fakeCtx = { newPage: async () => fakePage } as never;
        return fn(fakeCtx);
      });

      const res = await runBrowserRecon(normalizeTargetUrl("https://notfound.example"), {
        bypassCache: true,
      });
      expect(res.status).toBe("error");
      expect(res.httpStatus).toBe(statusCode);
    }
  });

  it("3. detectPixels & detectMarketingSignals avoid body-copy false positives and detect real scripts/network URLs", () => {
    const bodyOnlyHtml = `
      <html><body>
        <p>We stock Model G-1234567 heaters, part AW-500, intercom system installation, and tidio valves.</p>
      </body></html>
    `;
    expect(detectPixels(bodyOnlyHtml, [])).toEqual([]);
    expect(detectMarketingSignals(bodyOnlyHtml, [])).toEqual([]);

    const realHtml = `
      <html><head>
        <script src="https://www.googletagmanager.com/gtag/js?id=G-ABC12345"></script>
        <script src="https://widget.intercom.io/widget/xyz"></script>
      </head><body></body></html>
    `;
    expect(detectPixels(realHtml, ["https://www.googletagmanager.com/gtag/js?id=G-ABC12345"])).toContain("GA4");
    expect(detectMarketingSignals(realHtml, ["https://widget.intercom.io/widget/xyz"])).toContain("Intercom");
  });

  it("4. captureCompetitor1Screenshots refuses to save screenshot and returns {} on 403 / WAF challenge", async () => {
    setDefaultDnsLookup(async () => [{ address: "93.184.216.34", family: 4 }]);
    const tmpOut = makeTmpDir();
    let screenshotCalled = false;

    const fakePage = {
      setDefaultTimeout: () => {},
      route: async () => {},
      setViewportSize: async () => {},
      goto: async () => ({
        status: () => 403,
        headers: () => ({ server: "cloudflare" }),
      }),
      content: async () => "<html><body>Just a moment... cf-turnstile</body></html>",
      url: () => "https://blocked-rival.co.za/",
      waitForLoadState: async () => {},
      screenshot: async () => {
        screenshotCalled = true;
        return Buffer.from("fake");
      },
      close: async () => {},
    };
    const fakeCtx = { newPage: async () => fakePage } as never;

    const res = await captureCompetitor1Screenshots("audit_waf_1", "https://blocked-rival.co.za/", {
      outputDir: tmpOut,
      context: fakeCtx,
    });
    expect(res).toEqual({});
    expect(screenshotCalled).toBe(false);
    expect(fs.existsSync(path.join(tmpOut, "audit_waf_1-assets", "competitor1-desktop.jpg"))).toBe(
      false,
    );
  });

  it("5. social-activity matches bare non-www URLs, detects login-wall redirects, and crm-sync uses activeChannelsCount", async () => {
    expect(detectSocialPlatform("https://facebook.com/acmesa")).toBe("Facebook");
    expect(detectSocialPlatform("https://instagram.com/acmesa")).toBe("Instagram");
    expect(detectSocialPlatform("https://linkedin.com/company/acmesa")).toBe("LinkedIn");

    const socialData = await analyzeSocialActivity(
      ["https://facebook.com/acmesa", "https://instagram.com/acmesa"],
      [],
      async (url) => {
        if (url.includes("instagram.com")) {
          return { status: 200, finalUrl: "https://www.instagram.com/accounts/login/?next=/acmesa/" };
        }
        return { status: 200, finalUrl: "https://facebook.com/acmesa" };
      },
    );

    const fb = socialData.channels.find((c) => c.platform === "Facebook");
    const ig = socialData.channels.find((c) => c.platform === "Instagram");
    expect(fb?.status).toBe("linked_and_found");
    expect(ig?.status).toBe("linked_unverified");
    expect(socialData.activeChannelsCount).toBe(2);

    const fields = buildAiCrmFields({
      stage1: {
        target: { registrableDomain: "acme.co.za", normalizedUrl: "https://acme.co.za" },
        modules: {
          socialActivity: makeModuleResult("socialActivity", "ok", socialData, Date.now()),
        },
      },
    } as unknown as FullAuditReportLike);
    expect(fields.onlineVisibilityAndIssue).toContain("2 social channels");
    expect(fields.onlineVisibilityAndIssue).not.toContain("7 social channels");
  });

  it("6. SERP fixes: no double fallback, city/country forwarded, skipped SERP no rank=25 penalty, brand-reputation indexCoverage unknown & no plain FB review", async () => {
    // (a) ResilientSerpProvider calls primary once and fallback once (no external double-call)
    const primary: SerpProvider = {
      name: "brightdata",
      search: vi.fn().mockResolvedValue(makeModuleResult("serp:brightdata", "timeout", null, Date.now())),
    };
    const fallback: SerpProvider = {
      name: "serper",
      search: vi.fn().mockResolvedValue(makeModuleResult("serp:serper", "error", null, Date.now())),
    };
    const resilient = new ResilientSerpProvider(primary, fallback);
    const serpRes = await resilient.search({ query: "plumber cape town", engine: "google", country: "za" });
    expect(serpRes.status).toBe("timeout");
    expect(primary.search).toHaveBeenCalledTimes(1);
    expect(fallback.search).toHaveBeenCalledTimes(1);

    // (b) city/country forwarded & local scope default
    const scope = resolveBusinessScope({
      requestedScope: "auto",
      city: "Cape Town",
      browserRecon: {
        cmsAndStack: [],
        schemaTypes: ["Product"],
        navLinks: [{ label: "Products", path: "/products" }],
      } as never,
    });
    expect(scope).toBe("local");

    const profile = buildProspectProfile({
      domain: "acme.co.za",
      businessScope: "local",
      targetQuery: "plumber cape town",
      city: "Cape Town",
      country: "za",
    });
    expect(profile.city).toBe("Cape Town");
    expect(profile.country).toBe("za");
    const localEval = evaluateCandidateDeterministically(profile, {
      domain: "capetownplumber.co.za",
      sampleUrl: "https://capetownplumber.co.za/",
      title: "Plumber Cape Town",
      snippet: "Emergency plumber in Cape Town",
      googleRank: 2,
      bingRank: null,
    });
    expect(localEval.relevanceScore).toBeGreaterThanOrEqual(70);

    // (c) Skipped SERP (prospectGoogleRank: undefined) does NOT penalize SEO with rankScore = 25
    const baseModules = {
      browserRecon: makeModuleResult("browserRecon", "ok", {
        httpStatus: 200,
        finalUrl: "https://acme.co.za/",
        redirected: false,
        headers: { server: null, xPoweredBy: null, cfRay: null, xVercelId: null, strictTransportSecurity: null, contentSecurityPolicy: null },
        cmsAndStack: [],
        trackingPixels: [],
        title: "Acme",
        titleLength: 4,
        metaDescription: "Desc",
        metaDescriptionLength: 4,
        canonicalUrl: "https://acme.co.za/",
        h1: ["Acme"],
        h1Count: 1,
        h2Count: 2,
        hasViewportMeta: true,
        brokenAssetCount: 0,
        hasMixedContent: false,
        schemaTypes: ["LocalBusiness"],
        navLinks: [],
        socialLinks: [],
        marketingSignals: [],
      }, Date.now()),
      pagespeed: makeModuleResult("pagespeed", "skipped", null, Date.now()),
      crux: makeModuleResult("crux", "skipped", null, Date.now()),
      dnsHygiene: makeModuleResult("dnsHygiene", "skipped", null, Date.now()),
      mdnObservatory: makeModuleResult("mdnObservatory", "skipped", null, Date.now()),
      openPageRank: makeModuleResult("openPageRank", "skipped", null, Date.now()),
      rdap: makeModuleResult("rdap", "skipped", null, Date.now()),
      sitemapAiReadiness: makeModuleResult("sitemapAiReadiness", "ok", {
        robotsFound: true,
        sitemapFound: true,
        sitemapUrls: ["https://acme.co.za/sitemap.xml"],
        totalUrlsSampled: 10,
        daysSinceLastUpdate: 5,
        internalPaths: [],
        aiBotPolicy: {
          allowedCount: 3,
          blockedCount: 0,
          allBlockedCount: 0,
          bots: [],
        },
        llmsTxtFound: false,
      }, Date.now()),
      uxCroBrand: makeModuleResult("uxCroBrand", "skipped", null, Date.now()),
      visualCapture: makeModuleResult("visualCapture", "skipped", null, Date.now()),
      multiPageCrawl: makeModuleResult("multiPageCrawl", "skipped", null, Date.now()),
      waybackHistory: makeModuleResult("waybackHistory", "skipped", null, Date.now()),
    } as never;

    const scoreNoSerp = computeV3HealthScore({
      modules: baseModules,
      prospectGoogleRank: undefined,
    });
    const scoreUnranked = computeV3HealthScore({
      modules: baseModules,
      prospectGoogleRank: null,
    });
    expect(scoreNoSerp.pillarScores.searchAndMultiPageSeo.score).toBeGreaterThan(
      scoreUnranked.pillarScores.searchAndMultiPageSeo.score ?? 0,
    );

    // (d) brand-reputation: indexCoverage unknown when estimatedTotalResults missing, and plain FB page not counted as review platform
    const brandProvider: SerpProvider = {
      name: "serper",
      search: vi.fn().mockImplementation(async (req) => {
        if (req.query.startsWith("site:")) {
          return makeModuleResult("serp:serper", "ok", {
            engine: "google",
            query: req.query,
            country: "za",
            organic: [{ position: 1, title: "Home", url: "https://acme.co.za/", domain: "acme.co.za", snippet: "Home" }],
            localPack: [],
            paidAds: [],
            relatedSearches: [],
            peopleAlsoAsk: [],
            estimatedTotalResults: null,
          }, Date.now());
        }
        return makeModuleResult("serp:serper", "ok", {
          engine: "google",
          query: req.query,
          country: "za",
          organic: [
            { position: 1, title: "Acme on Facebook", url: "https://facebook.com/acmesa", domain: "facebook.com", snippet: "Follow us on Facebook" },
          ],
          localPack: [],
          paidAds: [],
          relatedSearches: [],
          peopleAlsoAsk: [],
          estimatedTotalResults: null,
        }, Date.now());
      }),
    };
    const brandRes = await runBrandReputationRecon(normalizeTargetUrl("https://acme.co.za"), {
      bypassCache: true,
      businessName: "Acme",
      city: "Cape Town",
      country: "za",
      serpProvider: brandProvider,
      sitemapUrlCount: 50,
    });
    expect(brandRes.status).toBe("ok");
    expect(brandRes.data?.indexCoverage.status).toBe("unknown");
    expect(brandRes.data?.indexCoverage.indexedPagesEstimate).toBeNull();
    expect(brandRes.data?.thirdPartyReviewSites.some((s) => s.platform === "Facebook")).toBe(false);
  });

  it("7. stage1.ts no longer invokes tranco or crtSubdomains", async () => {
    setDefaultDnsLookup(async () => [{ address: "93.184.216.34", family: 4 }]);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("not found", { status: 404 }));
    vi.spyOn(browserReconMod, "runBrowserRecon").mockResolvedValue(
      makeModuleResult<browserReconMod.WafDetectionResult extends never ? never : never>(
        "browserRecon",
        "error",
        null,
        Date.now(),
        { reason: "stubbed" },
      ),
    );

    const report = await runStage1Recon("https://pruned.example", {
      skipVisuals: true,
      keepBrowserOpen: true,
      bypassCache: true,
    });
    expect(report.modules.tranco).toBeUndefined();
    expect(report.modules.crtSubdomains).toBeUndefined();
  });
});
