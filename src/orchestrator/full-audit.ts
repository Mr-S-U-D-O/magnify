import path from "node:path";
import { computePageGapDiff, type PageGapDiffResult } from "../analysis/page-gap-diff.js";
import { renderAuditPdf, type PdfRenderResult } from "../pdf/renderer.js";
import { renderAuditHtml } from "../pdf/template.js";
import { selectCompetitorsFromSerp } from "../serp/competitor-finder.js";
import { createSerpProvider } from "../serp/provider-factory.js";
import { buildTargetQuery } from "../serp/query-builder.js";
import type {
  CompetitorSelectionResult,
  SerpSearchResponse,
  TargetQueryInfo,
} from "../serp/types.js";
import { packVerifiedEvidence } from "../synthesis/evidence-packer.js";
import { compileReportNarrative } from "../synthesis/gemini-compiler.js";
import type { CompiledReportNarrative, VerifiedEvidenceBundle } from "../synthesis/types.js";
import type { ModuleResult, Stage1AuditReport } from "../types/audit.js";
import { closeBrowser } from "../utils/browser.js";
import { makeModuleResult } from "../utils/http.js";
import {
  benchmarkCompetitors,
  type CompetitorBenchmarkBundle,
  type CompetitorMatrixRow,
} from "./competitor-benchmark.js";
import { runStage1Recon } from "./stage1.js";

export interface FullAuditOptions {
  keyword?: string;
  city?: string;
  country?: string;
  competitors?: string[];
  regions?: string[];
  fullCompetitorPsi?: boolean;
  bypassCache?: boolean;
  noPdf?: boolean;
  noAi?: boolean;
  pdfOut?: string;
}

export interface Stage4SynthesisResult {
  bundle: VerifiedEvidenceBundle;
  narrative: CompiledReportNarrative;
  warnings: string[];
  pdf?: PdfRenderResult;
}

export interface FullAuditReport {
  schemaVersion: "3.0.0";
  generatedAt: string;
  totalDurationMs: number;
  stage1: Stage1AuditReport;
  stage2: {
    query: TargetQueryInfo;
    googleSerp: ModuleResult<SerpSearchResponse>;
    bingSerp: ModuleResult<SerpSearchResponse>;
    selection: CompetitorSelectionResult;
  };
  stage3: {
    matrix: CompetitorMatrixRow[];
    competitors: CompetitorBenchmarkBundle[];
    pageGapDiff: PageGapDiffResult;
  };
  stage4?: Stage4SynthesisResult;
}

/**
 * Runs Stage 4 (Evidence Packer -> Narrative Compiler -> 2-Page A4 PDF Renderer)
 * on an existing FullAuditReport (supports `--from-json` fast iteration).
 */
export async function runStage4SynthesisAndPdf(
  report: FullAuditReport,
  options: { noPdf?: boolean; noAi?: boolean; pdfOut?: string; keepBrowserOpen?: boolean } = {},
): Promise<Stage4SynthesisResult> {
  try {
    const bundle = packVerifiedEvidence(report);
    const { narrative, warnings } = await compileReportNarrative(bundle, {
      noAi: Boolean(options.noAi),
    });

    let pdf: PdfRenderResult | undefined;
    if (!options.noPdf) {
      const domain = report.stage1.target.registrableDomain;
      const pdfPath = options.pdfOut
        ? path.resolve(process.cwd(), options.pdfOut)
        : path.resolve(process.cwd(), "output", `${domain}-audit.pdf`);
      const htmlPath = pdfPath.replace(/\.pdf$/i, ".html");
      const html = renderAuditHtml({ report, bundle, narrative });
      pdf = await renderAuditPdf({ html, pdfPath, htmlPath });
      if (pdf.overflowWarnings.length > 0) {
        warnings.push(...pdf.overflowWarnings);
      }
    }

    return {
      bundle,
      narrative,
      warnings,
      ...(pdf ? { pdf } : {}),
    };
  } finally {
    if (!options.keepBrowserOpen) {
      await closeBrowser();
    }
  }
}

/**
 * Executes the complete Phase 2 pipeline:
 * Stage 1 (Prospect Recon) -> Stage 2 (Query & SERP Competitor Discovery) ->
 * Stage 3 (Parallel Competitor Benchmarking + Sitemap/Nav Page-Gap Diff).
 */
export async function runFullAudit(
  rawUrl: string,
  options: FullAuditOptions = {},
): Promise<FullAuditReport> {
  const startedAtMs = Date.now();
  const bypassCache = Boolean(options.bypassCache);
  const country = (options.country ?? "za").trim().toLowerCase() || "za";
  const regions = options.regions ?? (country === "za" ? ["global", "za"] : ["global", country]);

  try {
    // Stage 1: Prospect Recon (keep browser open for Stage 3)
    const stage1 = await runStage1Recon(rawUrl, {
      bypassCache,
      keepBrowserOpen: true,
    });

    // Stage 2: Query Resolution + SERP Lookup
    const queryInfo = buildTargetQuery({
      target: stage1.target,
      browserRecon: stage1.modules.browserRecon.data,
      keyword: options.keyword,
      city: options.city,
      country,
    });

    const serpRes = createSerpProvider();
    let googleSerp: ModuleResult<SerpSearchResponse>;
    let bingSerp: ModuleResult<SerpSearchResponse>;

    if (!serpRes.provider) {
      const reason = serpRes.reason ?? "No SERP provider configured";
      googleSerp = makeModuleResult<SerpSearchResponse>("serpGoogle", "skipped", null, Date.now(), {
        reason,
      });
      bingSerp = makeModuleResult<SerpSearchResponse>("serpBing", "skipped", null, Date.now(), {
        reason,
      });
    } else {
      const [g, b] = await Promise.all([
        serpRes.provider.search({
          engine: "google",
          query: queryInfo.query,
          country: queryInfo.country,
          location: queryInfo.city,
          bypassCache,
        }),
        serpRes.provider.search({
          engine: "bing",
          query: queryInfo.query,
          country: queryInfo.country,
          location: queryInfo.city,
          bypassCache,
        }),
      ]);
      googleSerp = g;
      bingSerp = b;

      // Automatic fallback to Serper if primary Google SERP failed
      if (googleSerp.status !== "ok" && serpRes.fallbackProvider) {
        googleSerp = await serpRes.fallbackProvider.search({
          engine: "google",
          query: queryInfo.query,
          country: queryInfo.country,
          location: queryInfo.city,
          bypassCache,
        });
      }
    }

    const selection = selectCompetitorsFromSerp({
      prospectDomain: stage1.target.registrableDomain,
      googleSerp: googleSerp.status === "ok" ? googleSerp.data : null,
      bingSerp: bingSerp.status === "ok" ? bingSerp.data : null,
      regions,
      manualCompetitors: options.competitors,
    });

    // Stage 3: Competitor Benchmarking + Page-Gap Diff
    const benchmark = await benchmarkCompetitors({
      prospectReport: stage1,
      selection,
      bypassCache,
      fullCompetitorPsi: Boolean(options.fullCompetitorPsi),
    });

    const pageGapDiff = computePageGapDiff(stage1, benchmark.bundles);

    const baseReport: FullAuditReport = {
      schemaVersion: "3.0.0",
      generatedAt: new Date().toISOString(),
      totalDurationMs: 0,
      stage1,
      stage2: {
        query: queryInfo,
        googleSerp,
        bingSerp,
        selection,
      },
      stage3: {
        matrix: benchmark.matrix,
        competitors: benchmark.bundles,
        pageGapDiff,
      },
    };

    const stage4 = await runStage4SynthesisAndPdf(baseReport, {
      noPdf: options.noPdf,
      noAi: options.noAi,
      pdfOut: options.pdfOut,
      keepBrowserOpen: true,
    });

    return {
      ...baseReport,
      totalDurationMs: Math.max(0, Date.now() - startedAtMs),
      stage4,
    };
  } finally {
    await closeBrowser();
  }
}
