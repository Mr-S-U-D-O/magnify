import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_BRANDING } from "../src/config/branding.js";
import {
  computeAuthorityTrend,
  fetchOpenPageRank,
} from "../src/modules/open-pagerank.js";
import type { FullAuditReport } from "../src/orchestrator/full-audit.js";
import { renderExecutiveBriefHtml } from "../src/pdf/brief-template.js";
import { renderAuditPdf } from "../src/pdf/renderer.js";
import { packVerifiedEvidence } from "../src/synthesis/evidence-packer.js";
import { buildDeterministicDualNarrative } from "../src/synthesis/fallback-compiler.js";
import type { ModuleResult, Stage1Modules } from "../src/types/audit.js";
import { closeBrowser } from "../src/utils/browser.js";

function makeStub<T>(
  source: string,
  status: ModuleResult<T>["status"],
  data: NoInfer<T> | null = null,
  reason?: string,
): ModuleResult<T> {
  return {
    source,
    status,
    data,
    fetchedAt: new Date().toISOString(),
    durationMs: 10,
    fromCache: false,
    reason,
  };
}

describe("computeAuthorityTrend (12-month history)", () => {
  it("classifies rising, declining, stable, and unknown trends accurately", () => {
    expect(
      computeAuthorityTrend([
        { date: "2025-11-01", open_page_rank: 3.1 },
        { date: "2026-05-01", open_page_rank: 3.3 },
        { date: "2026-11-01", open_page_rank: 3.65 },
      ]),
    ).toEqual({ authorityTrend: "rising", delta12m: 0.55 });

    expect(
      computeAuthorityTrend([
        { date: "2025-11-01", open_page_rank: 4.5 },
        { date: "2026-11-01", open_page_rank: 4.1 },
      ]),
    ).toEqual({ authorityTrend: "declining", delta12m: -0.4 });

    expect(
      computeAuthorityTrend([
        { date: "2025-11-01", open_page_rank: 3.5 },
        { date: "2026-11-01", open_page_rank: 3.6 },
      ]),
    ).toEqual({ authorityTrend: "stable", delta12m: 0.1 });

    expect(computeAuthorityTrend([])).toEqual({ authorityTrend: "unknown", delta12m: null });
    expect(
      computeAuthorityTrend([
        { date: "2026-10-01", open_page_rank: 3.5 },
        { date: "2026-11-01", open_page_rank: 4.0 },
      ]),
    ).toEqual({ authorityTrend: "unknown", delta12m: null });
  });
});

describe("fetchOpenPageRank (/v1/domains/bulk)", () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env["OPEN_PAGERANK_API_KEY"];
  const tempDirs: string[] = [];

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) {
      delete process.env["OPEN_PAGERANK_API_KEY"];
    } else {
      process.env["OPEN_PAGERANK_API_KEY"] = originalKey;
    }
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    for (const d of tempDirs.splice(0)) {
      await fs.rm(d, { recursive: true, force: true });
    }
  });

  it("returns skipped when OPEN_PAGERANK_API_KEY is unset", async () => {
    delete process.env["OPEN_PAGERANK_API_KEY"];
    const res = await fetchOpenPageRank(["macramos.co.za"]);
    expect(res.status).toBe("skipped");
  });

  it("parses bulk results, maps found:false to notFoundDomains, and reuses per-domain 72h cache", async () => {
    const cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), "auditforge-opr-"));
    tempDirs.push(cacheDir);
    process.env["OPEN_PAGERANK_API_KEY"] = ' "opr_live_test_key_123" ';

    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      expect(headers["Authorization"]).toBe("Bearer opr_live_test_key_123");
      const body = JSON.parse(String(init?.body)) as { domains: string[]; include_history: boolean };
      expect(body.include_history).toBe(true);

      if (body.domains.includes("macramos.co.za")) {
        return new Response(
          JSON.stringify({
            as_of: "2026-12-01",
            results: [
              {
                domain: "macramos.co.za",
                found: true,
                open_page_rank: 3.42,
                rank: 4501200,
                referring_domains: 48,
                history: [
                  { date: "2025-12-01", open_page_rank: 2.9 },
                  { date: "2026-12-01", open_page_rank: 3.42 },
                ],
              },
              {
                domain: "ghost-site.co.za",
                found: false,
                open_page_rank: null,
                rank: null,
                referring_domains: null,
              },
            ],
          }),
          { status: 200 },
        );
      }

      return new Response(
        JSON.stringify({
          as_of: "2026-12-01",
          results: [
            {
              domain: "skydental.co.za",
              found: true,
              open_page_rank: 4.6,
              rank: 1200000,
              referring_domains: 180,
              history: [
                { date: "2025-12-01", open_page_rank: 4.55 },
                { date: "2026-12-01", open_page_rank: 4.6 },
              ],
            },
          ],
        }),
        { status: 200 },
      );
    });

    globalThis.fetch = fetchMock as unknown as typeof fetch;

    // 1st batch call: macramos.co.za + ghost-site.co.za
    const first = await fetchOpenPageRank(["macramos.co.za", "ghost-site.co.za"], { cacheDir });
    expect(first.status).toBe("ok");
    if (first.status === "ok") {
      expect(first.entries).toHaveLength(1);
      expect(first.entries[0]).toMatchObject({
        domain: "macramos.co.za",
        pageRankDecimal: 3.42,
        pageRankInteger: 3,
        globalRank: 4501200,
        referringDomains: 48,
        authorityTrend: "rising",
        delta12m: 0.52,
        asOf: "2026-12-01",
      });
      expect(first.notFoundDomains).toEqual(["ghost-site.co.za"]);
    }

    // 2nd batch call: macramos.co.za (cached) + skydental.co.za (uncached)
    const second = await fetchOpenPageRank(["macramos.co.za", "skydental.co.za"], { cacheDir });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as { domains: string[] };
    expect(secondBody.domains).toEqual(["skydental.co.za"]); // macramos.co.za was NOT re-queried!
    if (second.status === "ok") {
      expect(second.entries).toHaveLength(2);
    }
  });

  it("maps 401, 403 IP mismatch, and 429 rate limit explicitly", async () => {
    const cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), "auditforge-opr-err-"));
    tempDirs.push(cacheDir);
    process.env["OPEN_PAGERANK_API_KEY"] = "opr_live_bad";

    globalThis.fetch = vi.fn(async () => new Response("Unauthorized", { status: 401 })) as unknown as typeof fetch;
    const r401 = await fetchOpenPageRank(["a.co.za"], { cacheDir, bypassCache: true });
    expect(r401.status).toBe("error");
    if (r401.status === "error") {
      expect(r401.httpStatus).toBe(401);
      expect(r401.reason).toContain("opr_live_");
    }

    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ error: "address_error" }), { status: 403 })) as unknown as typeof fetch;
    const r403 = await fetchOpenPageRank(["a.co.za"], { cacheDir, bypassCache: true });
    expect(r403.status).toBe("error");
    if (r403.status === "error") {
      expect(r403.httpStatus).toBe(403);
      expect(r403.reason).toContain("IP mismatch");
    }

    globalThis.fetch = vi.fn(async () => new Response("Too Many Requests", { status: 429 })) as unknown as typeof fetch;
    const r429 = await fetchOpenPageRank(["a.co.za"], { cacheDir, bypassCache: true });
    expect(r429.status).toBe("error");
    if (r429.status === "error") {
      expect(r429.httpStatus).toBe(429);
      expect(r429.reason).toContain("quota");
    }
  });
});

describe("V1.1 Downstream Evidence Packer & 2-Page PDF OPR Column", () => {
  const tempDirs: string[] = [];

  afterAll(async () => {
    await closeBrowser();
    for (const d of tempDirs.splice(0)) {
      await fs.rm(d, { recursive: true, force: true });
    }
  });

  it("packs authorityAndLinks and renders 4.6 (180 ref) in 2-page PDF with zero overflow", async () => {
    const outDir = await fs.mkdtemp(path.join(os.tmpdir(), "auditforge-v11-pdf-"));
    tempDirs.push(outDir);

    const modules: Stage1Modules = {
      browserRecon: makeStub("browserRecon", "ok", {
        httpStatus: 200,
        finalUrl: "https://macramos.co.za/",
        redirected: false,
        headers: {
          server: "LiteSpeed",
          xPoweredBy: null,
          cfRay: null,
          xVercelId: null,
          strictTransportSecurity: null,
          contentSecurityPolicy: null,
        },
        cmsAndStack: ["WordPress"],
        trackingPixels: ["GA4"],
        title: "MacRamos Plumbing",
        titleLength: 17,
        metaDescription: "Local plumbers in Johannesburg.",
        metaDescriptionLength: 31,
        canonicalUrl: "https://macramos.co.za/",
        h1: ["MacRamos Plumbing"],
        h1Count: 1,
        h2Count: 2,
        hasViewportMeta: true,
        brokenAssetCount: 0,
        hasMixedContent: false,
        schemaTypes: ["LocalBusiness"],
        navLinks: [{ label: "Home", path: "/" }],
      }),
      pagespeed: makeStub("pagespeed", "ok", {
        mobile: {
          strategy: "mobile",
          scores: { performance: 70, seo: 90, accessibility: 88, bestPractices: 92 },
          vitals: { lcpMs: 3200, lcpDisplay: "3.2 s", cls: 0.02, tbtMs: 150, fcpMs: 1400 },
          topCulprits: [],
        },
        desktop: null,
      }),
      crux: makeStub("crux", "insufficient_data"),
      dnsHygiene: makeStub("dnsHygiene", "ok", {
        mxRecords: ["10 mail.macramos.co.za"],
        emailHost: "cPanel/Custom",
        spfStatus: "valid",
        spfRecord: "v=spf1 ~all",
        dmarcStatus: "missing",
        dmarcRecord: null,
        recommendedDmarcRecord: "v=DMARC1; p=quarantine; rua=mailto:dmarc@macramos.co.za",
        nameservers: ["ns1.host.co.za"],
      }),
      mdnObservatory: makeStub("mdnObservatory", "ok", {
        grade: "D-",
        score: 25,
        testsPassed: 5,
        testsFailed: 5,
        testsQuantity: 10,
        failedHeaders: [],
      }),
      openPageRank: makeStub("openPageRank", "ok", {
        domain: "macramos.co.za",
        pageRankDecimal: 3.42,
        pageRankInteger: 3,
        globalRank: 4501200,
        referringDomains: 42,
        authorityTrend: "rising",
        delta12m: 0.45,
        asOf: "2026-12-01",
      }),
      tranco: makeStub("tranco", "insufficient_data"),
      rdap: makeStub("rdap", "insufficient_data"),
      crtSubdomains: makeStub("crtSubdomains", "ok", {
        uniqueSubdomainCount: 1,
        notableSubdomains: [],
        sampleSubdomains: [],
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
        sitemapUrlsChecked: [],
        totalUrlsSampled: 31,
        newestLastmod: new Date().toISOString(),
        daysSinceLastUpdate: 17,
        internalPaths: ["/"],
      }),
    };

    const report: FullAuditReport = {
      schemaVersion: "3.0.0",
      generatedAt: new Date().toISOString(),
      totalDurationMs: 1000,
      stage1: {
        schemaVersion: "1.0.0",
        generatedAt: new Date().toISOString(),
        totalDurationMs: 900,
        target: {
          rawInput: "https://macramos.co.za",
          normalizedUrl: "https://macramos.co.za",
          origin: "https://macramos.co.za",
          hostname: "macramos.co.za",
          registrableDomain: "macramos.co.za",
        },
        healthScore: {
          overallScore: 76,
          confidence: "high",
          availableWeightPercent: 100,
          pillarScores: {
            speedAndCwv: { key: "speedAndCwv", label: "Speed & Core Web Vitals", baseWeight: 30, effectiveWeight: 30, score: 70, included: true, reasons: [] },
            onPageTechnicalSeo: { key: "onPageTechnicalSeo", label: "On-Page & Technical SEO", baseWeight: 25, effectiveWeight: 25, score: 100, included: true, reasons: [] },
            securityAndEmail: { key: "securityAndEmail", label: "Security & Email Hygiene", baseWeight: 15, effectiveWeight: 15, score: 40, included: true, reasons: [] },
            authorityAndFreshness: { key: "authorityAndFreshness", label: "Authority & Freshness", baseWeight: 15, effectiveWeight: 15, score: 74, included: true, reasons: [] },
            aiSearchReadiness: { key: "aiSearchReadiness", label: "AI Search Readiness", baseWeight: 15, effectiveWeight: 15, score: 85, included: true, reasons: [] },
          },
          excludedSignals: [],
        },
        modules,
      },
      stage2: {
        query: {
          query: "plumber Johannesburg",
          primaryQuery: "plumber Johannesburg",
          queriesUsed: ["plumber Johannesburg"],
          businessScope: "local",
          requestedScope: "auto",
          country: "za",
          city: "Johannesburg",
          source: "user",
          confidence: "high",
          rationale: "User",
        },
        googleSerp: makeStub("serpGoogle", "ok"),
        bingSerp: makeStub("serpBing", "ok"),
        selection: {
          prospectRanks: { googleRank: null, googleRankingUrl: null, bingRank: null, bingRankingUrl: null, googleLocalPackMentioned: false },
          selectedCompetitors: [],
          backupCandidates: [],
          filteredOut: [],
        },
      },
      stage3: {
        matrix: [
          {
            domain: "macramos.co.za",
            role: "prospect",
            googleRank: null,
            bingRank: null,
            mobilePerformance: { value: 70, display: "70/100", status: "ok" },
            mobileLcp: { value: "3.2 s", display: "3.2 s", status: "ok" },
            openPageRank: { value: 3.42, display: "3.4", status: "ok" },
            referringDomains: 42,
            authorityTrend: "rising",
            securityGrade: { value: "D-", display: "D-", status: "ok" },
            dmarcStatus: { value: "missing", display: "missing", status: "ok" },
            cms: { value: "WordPress", display: "WordPress", status: "ok" },
            hasLocalOrOrgSchema: { value: true, display: "Yes", status: "ok" },
            daysSinceLastUpdate: { value: 17, display: "17d", status: "ok" },
            sitemapUrlCount: { value: 31, display: "31", status: "ok" },
            navLinkCount: { value: 1, display: "1", status: "ok" },
          },
          {
            domain: "comp1.co.za",
            role: "competitor",
            googleRank: 1,
            bingRank: 2,
            mobilePerformance: { value: 92, display: "92/100", status: "ok" },
            mobileLcp: { value: "1.9 s", display: "1.9 s", status: "ok" },
            openPageRank: { value: 4.6, display: "4.6", status: "ok" },
            referringDomains: 180,
            authorityTrend: "stable",
            securityGrade: { value: "B", display: "B", status: "ok" },
            dmarcStatus: { value: "enforced", display: "enforced", status: "ok" },
            cms: { value: "WordPress", display: "WordPress", status: "ok" },
            hasLocalOrOrgSchema: { value: true, display: "Yes", status: "ok" },
            daysSinceLastUpdate: { value: 3, display: "3d", status: "ok" },
            sitemapUrlCount: { value: 120, display: "120", status: "ok" },
            navLinkCount: { value: 8, display: "8", status: "ok" },
          },
        ],
        competitors: [],
        pageGapDiff: { status: "ok", gaps: [] },
      },
    };

    const bundle = packVerifiedEvidence(report);
    expect(bundle.verifiedFacts.authorityAndLinks).toEqual({
      openPageRank: 3.42,
      referringDomainsLabel: "authority-weighted referring domains via Open Page Rank",
      referringDomains: 42,
      authorityTrend: "rising",
      delta12m: 0.45,
    });

    const dual = buildDeterministicDualNarrative(bundle);
    const html = renderExecutiveBriefHtml({
      report,
      bundle,
      dual,
      branding: DEFAULT_BRANDING,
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
    });
    expect(html).toContain("<td>4.6</td>");
    expect(html).toContain("<td>3.4</td>");

    const pdfPath = path.join(outDir, "v11-executive-brief.pdf");
    const htmlPath = path.join(outDir, "v11-executive-brief.html");
    const pdfRes = await renderAuditPdf({ html, pdfPath, htmlPath });
    expect(pdfRes.pageCount).toBe(2);
    expect(pdfRes.overflowWarnings).toEqual([]);
  }, 30_000);
});
