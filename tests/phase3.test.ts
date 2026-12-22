import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { isBoilerplatePath } from "../src/analysis/page-gap-diff.js";
import { DEFAULT_BRANDING } from "../src/config/branding.js";
import { isExcludedCompetitorDomain } from "../src/constants/directory-blocklist.js";
import type { FullAuditReport } from "../src/orchestrator/full-audit.js";
import { renderExecutiveBriefHtml } from "../src/pdf/brief-template.js";
import { renderAuditPdf } from "../src/pdf/renderer.js";
import { selectCompetitorsFromSerp } from "../src/serp/competitor-finder.js";
import { normalizeSerperResponse } from "../src/serp/serper.js";
import { packVerifiedEvidence } from "../src/synthesis/evidence-packer.js";
import {
  buildDeterministicDualNarrative,
  buildDeterministicNarrative,
} from "../src/synthesis/fallback-compiler.js";
import { applyTextGuardAndAntiHallucination } from "../src/synthesis/text-guard.js";
import { CompiledReportNarrativeSchema } from "../src/synthesis/types.js";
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

function buildMockFullReport(): FullAuditReport {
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
      cmsAndStack: ["WordPress", "Elementor"],
      trackingPixels: ["GA4"],
      title: "Plumber Gauteng | MacRamos Plumbing",
      titleLength: 35,
      metaDescription: "24/7 emergency plumbing and geyser repairs across Johannesburg and Roodepoort.",
      metaDescriptionLength: 78,
      canonicalUrl: "https://macramos.co.za/",
      h1: ["Plumber Gauteng"],
      h1Count: 1,
      h2Count: 4,
      hasViewportMeta: true,
      brokenAssetCount: 0,
      hasMixedContent: false,
      schemaTypes: ["Organization", "FAQPage"],
      navLinks: [{ label: "Home", path: "/" }],
    }),
    pagespeed: makeStub("pagespeed", "ok", {
      mobile: {
        strategy: "mobile",
        scores: { performance: 69, seo: 92, accessibility: 88, bestPractices: 96 },
        vitals: { lcpMs: 3900, lcpDisplay: "3.9 s", cls: 0.04, tbtMs: 280, fcpMs: 2100 },
        topCulprits: [
          {
            auditId: "render-blocking-resources",
            title: "Eliminate render-blocking resources",
            topAsset: "https://macramos.co.za/wp-content/themes/hello/style.css",
            overallSavingsMs: 850,
            wastedBytes: 42000,
          },
        ],
      },
      desktop: {
        strategy: "desktop",
        scores: { performance: 91, seo: 92, accessibility: 88, bestPractices: 96 },
        vitals: { lcpMs: 1400, lcpDisplay: "1.4 s", cls: 0.01, tbtMs: 40, fcpMs: 800 },
        topCulprits: [],
      },
    }),
    crux: makeStub("crux", "insufficient_data", null, "404 low traffic"),
    dnsHygiene: makeStub("dnsHygiene", "ok", {
      mxRecords: ["10 mail.macramos.co.za"],
      emailHost: "cPanel/Custom",
      spfStatus: "valid",
      spfRecord: "v=spf1 +a +mx ~all",
      dmarcStatus: "missing",
      dmarcRecord: null,
      recommendedDmarcRecord: "v=DMARC1; p=quarantine; pct=100; adkim=r; aspf=r; rua=mailto:dmarc@macramos.co.za",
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
    openPageRank: makeStub("openPageRank", "error", null, "HTTP 401"),
    tranco: makeStub("tranco", "insufficient_data", null, "Unranked"),
    rdap: makeStub("rdap", "insufficient_data", null, "HTTP 404"),
    crtSubdomains: makeStub("crtSubdomains", "ok", {
      uniqueSubdomainCount: 2,
      notableSubdomains: [],
      sampleSubdomains: ["www.macramos.co.za"],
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
      newestLastmod: new Date().toISOString(),
      daysSinceLastUpdate: 17,
      internalPaths: ["/", "/geyser-repairs"],
    }),
  };

  return {
    schemaVersion: "3.0.0",
    generatedAt: new Date().toISOString(),
    totalDurationMs: 1200,
    stage1: {
      schemaVersion: "1.0.0",
      generatedAt: new Date().toISOString(),
      totalDurationMs: 1000,
      target: {
        rawInput: "https://macramos.co.za",
        normalizedUrl: "https://macramos.co.za",
        origin: "https://macramos.co.za",
        hostname: "macramos.co.za",
        registrableDomain: "macramos.co.za",
      },
      healthScore: {
        overallScore: 77,
        confidence: "high",
        availableWeightPercent: 91,
        pillarScores: {
          speedAndCwv: {
            key: "speedAndCwv",
            label: "Speed & Core Web Vitals",
            baseWeight: 30,
            effectiveWeight: 33,
            score: 69,
            included: true,
            reasons: ["Mobile PSI 69/100"],
          },
          onPageTechnicalSeo: {
            key: "onPageTechnicalSeo",
            label: "On-Page & Technical SEO",
            baseWeight: 25,
            effectiveWeight: 27.5,
            score: 100,
            included: true,
            reasons: ["Optimal title/meta/H1"],
          },
          securityAndEmail: {
            key: "securityAndEmail",
            label: "Security & Email Hygiene",
            baseWeight: 15,
            effectiveWeight: 16.5,
            score: 40,
            included: true,
            reasons: ["MDN D-, DMARC missing"],
          },
          authorityAndFreshness: {
            key: "authorityAndFreshness",
            label: "Authority & Freshness",
            baseWeight: 15,
            effectiveWeight: 6.6,
            score: 100,
            included: true,
            reasons: ["Sitemap 17d ago"],
          },
          aiSearchReadiness: {
            key: "aiSearchReadiness",
            label: "AI Search Readiness",
            baseWeight: 15,
            effectiveWeight: 16.5,
            score: 85,
            included: true,
            reasons: ["Organization schema present, /llms.txt missing"],
          },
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
        rationale: "User-supplied",
      },
      googleSerp: makeStub("serpGoogle", "ok", null),
      bingSerp: makeStub("serpBing", "timeout", null, "Timed out"),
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
          domain: "macramos.co.za",
          role: "prospect",
          googleRank: null,
          bingRank: null,
          mobilePerformance: { value: 69, display: "69/100", status: "ok" },
          mobileLcp: { value: "3.9 s", display: "3.9 s", status: "ok" },
          openPageRank: { value: null, display: "N/A (error)", status: "error" },
          securityGrade: { value: "D-", display: "D-", status: "ok" },
          dmarcStatus: { value: "missing", display: "missing", status: "ok" },
          cms: { value: "WordPress", display: "WordPress", status: "ok" },
          hasLocalOrOrgSchema: { value: true, display: "Yes", status: "ok" },
          daysSinceLastUpdate: { value: 17, display: "17d", status: "ok" },
          sitemapUrlCount: { value: 31, display: "31", status: "ok" },
          navLinkCount: { value: 1, display: "1", status: "ok" },
        },
      ],
      competitors: [],
      pageGapDiff: {
        status: "ok",
        gaps: [
          {
            topicLabel: "Leak Detection",
            category: "service",
            priority: "high",
            foundInCompetitorCount: 2,
            appearsInCompetitorNav: true,
            competitorExamples: [
              { domain: "comp1.co.za", path: "/leak-detection", source: "nav" },
            ],
          },
        ],
      },
    },
  };
}

describe("Pre-Phase-3 Accuracy Hardening", () => {
  it("blocks yep.co.za, proconnectsa.co.za, and SERP directory heuristics", () => {
    expect(isExcludedCompetitorDomain("yep.co.za", ["global", "za"]).excluded).toBe(true);
    expect(isExcludedCompetitorDomain("proconnectsa.co.za", ["global", "za"]).excluded).toBe(true);

    const googleSerp = normalizeSerperResponse(
      {
        organic: [
          {
            position: 1,
            title: "Top 10 Plumbers in Johannesburg",
            link: "https://randomlisticle.co.za/plumbers",
            snippet: "Compare quotes from verified local pros",
          },
          {
            position: 2,
            title: "Real Local Plumber",
            link: "https://realplumber.co.za/",
            snippet: "24/7 emergency burst pipe repairs",
          },
        ],
      },
      { engine: "google", query: "plumber Johannesburg", country: "za" },
    );

    const selection = selectCompetitorsFromSerp({
      prospectDomain: "macramos.co.za",
      googleSerp,
      bingSerp: null,
      regions: ["global", "za"],
    });

    expect(selection.selectedCompetitors.map((c) => c.domain)).toEqual(["realplumber.co.za"]);
    expect(selection.filteredOut).toEqual([
      {
        domain: "randomlisticle.co.za",
        googleRank: 1,
        bingRank: null,
        reason: "serp_directory_heuristic",
      },
    ]);
  });

  it("filters blog listicles and marketplace utility paths while keeping /book in Page-Gap Diff", () => {
    expect(isBoilerplatePath("/hydro-jetting-drain-services-7-reasons-to-book-today")).toBe(true);
    expect(isBoilerplatePath("/book")).toBe(false);
    expect(isBoilerplatePath("/become-a-professional")).toBe(true);
    expect(isBoilerplatePath("/services/leak-detection")).toBe(false);
  });
});

describe("Stage 4 Evidence Packer, Text Guard & Fallback Compiler", () => {
  it("segregates unavailable signals and builds valid deterministic narrative", () => {
    const report = buildMockFullReport();
    const bundle = packVerifiedEvidence(report);

    expect(bundle.unavailableSignals.some((u) => u.source === "crux")).toBe(true);
    expect(bundle.unavailableSignals.some((u) => u.source === "openPageRank")).toBe(true);
    expect(bundle.unavailableSignals.some((u) => u.source === "serpBing")).toBe(true);

    const narrative = buildDeterministicNarrative(bundle);
    const parsed = CompiledReportNarrativeSchema.safeParse(narrative);
    expect(parsed.success).toBe(true);
    expect(narrative.priorityFixes).toHaveLength(4);
    expect(narrative.priorityFixes[0]?.copyPasteSnippet).toContain("v=DMARC1");
  });

  it("enforces character limits and replaces hallucinated search volume or revenue claims", () => {
    const report = buildMockFullReport();
    const bundle = packVerifiedEvidence(report);
    const fallback = buildDeterministicNarrative(bundle);

    const hallucinated = {
      ...fallback,
      source: "gemini" as const,
      headline: "A".repeat(120),
      priorityFixes: fallback.priorityFixes.map((f, idx) =>
        idx === 0
          ? {
              ...f,
              businessImpact: "Capture 12,400 monthly searches and $5,000 in extra bookings.",
            }
          : f,
      ),
    };

    const { narrative, warnings } = applyTextGuardAndAntiHallucination(hallucinated, fallback);
    expect(narrative.headline.length).toBeLessThanOrEqual(78);
    expect(warnings.some((w) => w.includes("priorityFixes[0]"))).toBe(true);
    expect(narrative.priorityFixes[0]?.businessImpact).not.toContain("12,400 monthly searches");
  });
});

describe("Playwright 2-Page A4 PDF Renderer", () => {
  const tempDirs: string[] = [];

  afterAll(async () => {
    await closeBrowser();
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("generates a valid 2-page PDF binary with zero layout overflow", async () => {
    const outDir = await fs.mkdtemp(path.join(os.tmpdir(), "auditforge-pdf-"));
    tempDirs.push(outDir);

    const report = buildMockFullReport();
    const bundle = packVerifiedEvidence(report);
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

    const pdfPath = path.join(outDir, "test-audit.pdf");
    const htmlPath = path.join(outDir, "test-audit.html");
    const res = await renderAuditPdf({ html, pdfPath, htmlPath });

    expect(res.pageCount).toBe(2);
    expect(res.overflowWarnings).toEqual([]);
    const stat = await fs.stat(pdfPath);
    expect(stat.size).toBeGreaterThan(10_000);
  }, 30_000);
});
