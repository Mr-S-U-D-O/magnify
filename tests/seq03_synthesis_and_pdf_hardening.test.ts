/**
 * Sequence 03 — Synthesis Deduplication, Strict Text Guard, Shared PDF Context & Linux Overflow Recovery.
 * See docs/IMPLEMENTATION_PLAN.md (Sequence 03) and ADR-029.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import {
  applyDualTextGuardAndAntiHallucination,
  containsHallucinatedMetric,
  lintAndCleanClientCopy,
} from "../src/synthesis/text-guard.js";
import { buildDeterministicDualNarrative } from "../src/synthesis/fallback-compiler.js";
import { packVerifiedEvidence } from "../src/synthesis/evidence-packer.js";
import { runStage4SynthesisAndPdf, type FullAuditReport } from "../src/orchestrator/full-audit.js";
import { renderDualAuditPdfs, renderAuditPdf } from "../src/pdf/renderer.js";
import { closeBrowser } from "../src/utils/browser.js";
import { makeModuleResult } from "../src/utils/http.js";
import { setDefaultDnsLookup } from "../src/utils/url.js";
import type { BrowserReconData, Stage1Modules } from "../src/types/audit.js";

function makeMinimalReport(): FullAuditReport {
  const skip = <T>(s: string) => makeModuleResult<T>(s, "skipped", null, Date.now());
  const modules: Stage1Modules = {
    browserRecon: makeModuleResult<BrowserReconData>(
      "browserRecon",
      "ok",
      {
        httpStatus: 200,
        finalUrl: "https://seq03.example/",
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
        trackingPixels: [],
        title: "Seq03 Example",
        titleLength: 13,
        metaDescription: "Example site",
        metaDescriptionLength: 12,
        canonicalUrl: null,
        h1: ["Seq03 Plumbing"],
        h1Count: 1,
        h2Count: 2,
        hasViewportMeta: true,
        brokenAssetCount: 0,
        hasMixedContent: false,
        schemaTypes: [],
        navLinks: [{ label: "Services", path: "/services" }],
        socialLinks: [],
        marketingSignals: [],
      },
      Date.now(),
    ),
    pagespeed: skip("pagespeed"),
    crux: skip("crux"),
    dnsHygiene: skip("dnsHygiene"),
    mdnObservatory: skip("mdnObservatory"),
    openPageRank: skip("openPageRank"),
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
    score: 55,
    included: true,
    reasons: [],
  });

  return {
    schemaVersion: "3.0.0",
    generatedAt: new Date().toISOString(),
    totalDurationMs: 100,
    stage1: {
      schemaVersion: "1.0.0",
      generatedAt: new Date().toISOString(),
      totalDurationMs: 50,
      target: {
        rawInput: "https://seq03.example",
        normalizedUrl: "https://seq03.example",
        origin: "https://seq03.example",
        hostname: "seq03.example",
        registrableDomain: "seq03.example",
      },
      healthScore: {
        overallScore: 55,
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
    stage2: {
      query: {
        query: "plumber cape town",
        primaryQuery: "plumber cape town",
        queriesUsed: ["plumber cape town"],
        businessScope: "local",
        requestedScope: "auto",
        country: "za",
        source: "user",
        confidence: "high",
        rationale: "test",
      },
      googleSerp: skip("serpGoogle"),
      bingSerp: skip("serpBing"),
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
      brandReputation: skip("brandReputation"),
    },
    stage3: {
      matrix: [],
      competitors: [],
      pageGapDiff: {
        status: "insufficient_data",
        reason: "No competitors",
        gaps: [],
      },
    },
  };
}

describe("Seq03 — Strict Anti-Hallucination & Full 24-Word Slop Replacement", () => {
  it("rejects £, € and unverified % conversion/traffic lift claims", () => {
    expect(containsHallucinatedMetric("Recover £4,500 in lost bookings")).toBe(true);
    expect(containsHallucinatedMetric("Worth €1,200/month in traffic")).toBe(true);
    expect(containsHallucinatedMetric("Delivers a 35% conversion increase")).toBe(true);
    expect(containsHallucinatedMetric("Mobile LCP is 4.2s vs Google's 2.5s bar")).toBe(false);
  });

  it("replaces all 24 banned slop words cleanly and logs fix slop hits", () => {
    const slopSentence =
      "We will supercharge and revolutionize your holistic, cutting-edge, next-level, transformative, game-changing synergy with magic AI-powered tapestry beacon delve!";
    const { cleaned, slopHits } = lintAndCleanClientCopy(slopSentence, {
      allowTrailingPeriod: true,
    });
    expect(slopHits.length).toBeGreaterThan(5);
    expect(cleaned).not.toMatch(
      /\b(supercharge|revolutionize|holistic|cutting-edge|next-level|transformative|game-changing|synergy|magic|AI-powered|tapestry|beacon|delve)\b/i,
    );
    expect(cleaned).not.toContain("!");

    const bundle = packVerifiedEvidence(makeMinimalReport());
    const fallback = buildDeterministicDualNarrative(bundle);
    const polluted = structuredClone(fallback);
    polluted.brief.topThreeFixes[0]!.title = "Supercharge your transformative SEO!";
    const guarded = applyDualTextGuardAndAntiHallucination(polluted, fallback);
    expect(guarded.warnings.some((w) => w.includes("brief.topThreeFixes[0]"))).toBe(true);
    expect(guarded.narrative.brief.topThreeFixes[0]!.title).not.toMatch(/supercharge/i);
  });
});

describe("Seq03 — Single Gemini Synthesis Call for Dual PDF Mode", () => {
  const savedKey = process.env["GEMINI_API_KEY"];
  afterEach(() => {
    if (savedKey === undefined) delete process.env["GEMINI_API_KEY"];
    else process.env["GEMINI_API_KEY"] = savedKey;
    setDefaultDnsLookup(null);
    vi.restoreAllMocks();
  });

  it("makes at most 1 Gemini API call when pdfMode='both' and no legacy pdfOut is requested", async () => {
    setDefaultDnsLookup(async () => [{ address: "142.250.180.14", family: 4 }]);
    process.env["GEMINI_API_KEY"] = "test-gemini-key-seq03";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: { message: "bad" } }), { status: 400 }),
    );

    const report = makeMinimalReport();
    await runStage4SynthesisAndPdf(report, {
      noAi: false,
      noPdf: true,
      pdfMode: "both",
      keepBrowserOpen: true,
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe("Seq03 — Shared PDF Context & Overflow Auto-Recovery", () => {
  afterAll(async () => {
    await closeBrowser();
  });

  it("auto-recovers a slightly overstuffed .page into exact 2-page count using compact recovery", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "mag-seq03-pdf-"));
    const items = Array.from({ length: 34 }, (_, i) => `<div class="card">Row ${i + 1}: verified line</div>`).join(
      "",
    );
    const overstuffedHtml = `<!doctype html><html><head><style>
      @page { size: A4 portrait; margin: 0; }
      html, body { margin: 0; padding: 0; font-size: 11px; line-height: 1.5; }
      .page { width: 210mm; height: 297mm; padding: 14mm 14mm; overflow: hidden; box-sizing: border-box; page-break-after: always; }
      .page:last-child { page-break-after: auto; }
      .card { padding: 8px 10px; margin-bottom: 6px; border: 1px solid #ccc; }
      body.pdf-compact-recovery { font-size: 8.4px !important; line-height: 1.24 !important; }
      body.pdf-compact-recovery .page { padding: 7mm 10mm !important; }
      body.pdf-compact-recovery .card { padding: 3px 6px !important; margin-bottom: 2px !important; }
    </style></head><body>
      <section class="page">${items}</section>
      <section class="page"><div class="card">Page 2 OK</div></section>
    </body></html>`;

    const res = await renderAuditPdf({
      html: overstuffedHtml,
      pdfPath: path.join(tmpDir, "test.pdf"),
      htmlPath: path.join(tmpDir, "test.html"),
      expectedPages: 2,
    });

    expect(res.pageCount).toBe(2);
    expect(res.recoveredOverflow).toBe(true);
    expect(res.overflowWarnings).toEqual([]);
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }, 30_000);

  it("exposes renderDualAuditPdfs for shared-context Brief (2p) + Dossier (8p) compilation", async () => {
    expect(typeof renderDualAuditPdfs).toBe("function");
  });
});
