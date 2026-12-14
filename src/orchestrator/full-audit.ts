import path from "node:path";
import { runDecisionEngine } from "../analysis/decision-engine.js";
import { computePageGapDiff, type PageGapDiffResult } from "../analysis/page-gap-diff.js";
import { addCustomBlockedDomain } from "../constants/directory-blocklist.js";
import { runBrandReputationRecon } from "../modules/brand-reputation.js";
import { cleanBrandDisplayName } from "../modules/ux-cro-brand.js";
import { runBrowserRecon } from "../modules/browser-recon.js";
import { runDnsHygiene } from "../modules/dns-hygiene.js";
import { runMdnObservatory } from "../modules/mdn-observatory.js";
import { fetchOpenPageRank } from "../modules/open-pagerank.js";
import { runPageSpeed } from "../modules/pagespeed.js";
import { runPaidAdSignals } from "../modules/paid-ad-signals.js";
import { runSitemapAiReadiness } from "../modules/sitemap-ai-readiness.js";
import { runSocialActivity } from "../modules/social-activity.js";
import { captureCompetitor1Screenshots } from "../modules/visual-capture.js";
import { computeV3HealthScore } from "../scoring/health-score.js";
import { loadBrandingConfig, loadBrandingLogoDataUri } from "../config/branding.js";
import { embedAuditVisualAssets } from "../pdf/asset-embedder.js";
import {
  renderAuditPdf,
  renderBriefPdf,
  renderDossierPdf,
  renderDualAuditPdfs,
  type PdfRenderResult,
} from "../pdf/renderer.js";
import { renderAuditHtml } from "../pdf/template.js";
import { prepareSerpCandidatePool } from "../serp/competitor-finder.js";
import {
  buildProspectProfile,
  verifySerpCompetitors,
} from "../serp/competitor-verifier.js";
import { createSerpProvider } from "../serp/provider-factory.js";
import { buildTargetQuery } from "../serp/query-builder.js";
import type {
  BusinessScope,
  CompetitorCandidate,
  CompetitorSelectionResult,
  SerpSearchResponse,
  TargetQueryInfo,
} from "../serp/types.js";
import { packVerifiedEvidence } from "../synthesis/evidence-packer.js";
import {
  buildDeterministicDualNarrative,
  buildDeterministicNarrative,
} from "../synthesis/fallback-compiler.js";
import { compileDualReportNarrative, compileReportNarrative } from "../synthesis/gemini-compiler.js";
import {
  applyDualTextGuardAndAntiHallucination,
  truncateAtWordBoundary,
} from "../synthesis/text-guard.js";
import type {
  ActionableFix,
  ClientDualNarrative,
  CompiledReportNarrative,
  VerifiedEvidenceBundle,
} from "../synthesis/types.js";
import type {
  BrandReputationData,
  DecisionEngineResult,
  ModuleResult,
  ModuleStatus,
  Stage1AuditReport,
  V3HealthScoreBreakdown,
} from "../types/audit.js";
import { closeBrowser } from "../utils/browser.js";
import { makeModuleResult } from "../utils/http.js";
import { recordApiUsage } from "../utils/usage-tracker.js";
import { normalizeTargetUrl } from "../utils/url.js";
import {
  benchmarkCompetitors,
  type CompetitorBenchmarkBundle,
  type CompetitorMatrixRow,
} from "./competitor-benchmark.js";
import { runStage1Recon } from "./stage1.js";

export type AuditStageKey =
  | "stage1_recon"
  | "stage2_serp"
  | "stage3_competitors"
  | "stage4_synthesis"
  | "stage4_pdf"
  | "completed"
  | "failed";

export interface AuditProgressEvent {
  stage: AuditStageKey;
  message: string;
  elapsedSeconds: number;
}

export interface FullAuditOptions {
  keyword?: string;
  city?: string;
  country?: string;
  businessScope?: BusinessScope;
  competitors?: string[];
  regions?: string[];
  fullCompetitorPsi?: boolean;
  bypassCache?: boolean;
  skipVisuals?: boolean;
  leanSerpMode?: boolean;
  auditId?: string;
  outputDir?: string;
  noPdf?: boolean;
  pdfMode?: "both" | "brief" | "dossier" | "none";
  noAi?: boolean;
  pdfOut?: string;
  keepBrowserOpen?: boolean;
  onProgress?: (event: AuditProgressEvent) => void;
}

export interface Stage4SynthesisResult {
  bundle: VerifiedEvidenceBundle;
  narrative: CompiledReportNarrative;
  dualNarrative?: ClientDualNarrative;
  warnings: string[];
  pdf?: PdfRenderResult;
  pdfArtifacts?: {
    brief?: PdfRenderResult;
    dossier?: PdfRenderResult;
  };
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
    brandReputation?: ModuleResult<BrandReputationData>;
  };
  stage3: {
    matrix: CompetitorMatrixRow[];
    competitors: CompetitorBenchmarkBundle[];
    pageGapDiff: PageGapDiffResult;
  };
  v3HealthScore?: V3HealthScoreBreakdown;
  decisionEngine?: DecisionEngineResult;
  workflow?: {
    status: "new" | "reviewed" | "brief_sent" | "dossier_sent" | "replied";
    note: string;
    updatedAt: string;
  };
  stage4?: Stage4SynthesisResult;
}

const ENTITY_SCHEMAS = new Set(["LocalBusiness", "Organization", "ProfessionalService"]);

function naDisplay(status: ModuleStatus): string {
  return status === "ok" ? "N/A" : `N/A (${status})`;
}

function buildMatrixRowForBundle(
  b: CompetitorBenchmarkBundle,
  oprStatus: ModuleStatus,
): CompetitorMatrixRow {
  const { browserRecon: br, pagespeed: psi, sitemapAiReadiness: sm, dnsHygiene: dns, mdnObservatory: mdn } = b;
  const mobPerf = psi.status === "ok" ? psi.data?.mobile?.scores.performance ?? null : null;
  const mobLcp = psi.status === "ok" ? psi.data?.mobile?.vitals.lcpDisplay ?? null : null;
  const hasEntitySchema =
    br.status === "ok" && br.data ? br.data.schemaTypes.some((t) => ENTITY_SCHEMAS.has(t)) : null;

  return {
    domain: b.candidate.domain,
    role: "competitor",
    googleRank: b.candidate.googleRank,
    bingRank: b.candidate.bingRank,
    mobilePerformance: {
      value: mobPerf,
      display: mobPerf !== null ? `${mobPerf}/100` : naDisplay(psi.status),
      status: psi.status,
    },
    mobileLcp: {
      value: mobLcp,
      display: mobLcp ?? naDisplay(psi.status),
      status: psi.status,
    },
    openPageRank: {
      value: b.openPageRank ? b.openPageRank.pageRankDecimal : null,
      display: b.openPageRank ? b.openPageRank.pageRankDecimal.toFixed(1) : naDisplay(oprStatus),
      status: b.openPageRank ? "ok" : oprStatus,
    },
    referringDomains: b.openPageRank?.referringDomains ?? null,
    authorityTrend: b.openPageRank?.authorityTrend ?? "unknown",
    securityGrade: {
      value: mdn.status === "ok" && mdn.data ? mdn.data.grade : null,
      display: mdn.status === "ok" && mdn.data ? mdn.data.grade : naDisplay(mdn.status),
      status: mdn.status,
    },
    dmarcStatus: {
      value: dns.status === "ok" && dns.data ? dns.data.dmarcStatus : null,
      display: dns.status === "ok" && dns.data ? dns.data.dmarcStatus : naDisplay(dns.status),
      status: dns.status,
    },
    cms: {
      value: br.status === "ok" && br.data ? br.data.cmsAndStack.join(", ") || "Custom/Unknown" : null,
      display: br.status === "ok" && br.data ? br.data.cmsAndStack.join(", ") || "Custom" : naDisplay(br.status),
      status: br.status,
    },
    hasLocalOrOrgSchema: {
      value: hasEntitySchema,
      display: hasEntitySchema !== null ? (hasEntitySchema ? "Yes" : "No") : naDisplay(br.status),
      status: br.status,
    },
    daysSinceLastUpdate: {
      value: sm.status === "ok" && sm.data ? sm.data.daysSinceLastUpdate : null,
      display:
        sm.status === "ok" && sm.data && sm.data.daysSinceLastUpdate !== null
          ? `${sm.data.daysSinceLastUpdate}d`
          : naDisplay(sm.status),
      status: sm.status,
    },
    sitemapUrlCount: {
      value: sm.status === "ok" && sm.data ? sm.data.totalUrlsSampled : null,
      display: sm.status === "ok" && sm.data ? String(sm.data.totalUrlsSampled) : naDisplay(sm.status),
      status: sm.status,
    },
    navLinkCount: {
      value: br.status === "ok" && br.data ? br.data.navLinks.length : null,
      display: br.status === "ok" && br.data ? String(br.data.navLinks.length) : naDisplay(br.status),
      status: br.status,
    },
  };
}

/**
 * Runs Stage 4 (Evidence Packer -> Narrative Compiler -> 2-Page A4 PDF Renderer)
 * on an existing FullAuditReport (supports `--from-json` and UI resynthesize).
 */
export async function runStage4SynthesisAndPdf(
  report: FullAuditReport,
  options: {
    noPdf?: boolean;
    pdfMode?: "both" | "brief" | "dossier" | "none";
    noAi?: boolean;
    pdfOut?: string;
    auditId?: string;
    outputDir?: string;
    keepBrowserOpen?: boolean;
    onProgress?: (stage: "stage4_synthesis" | "stage4_pdf", msg: string) => void;
  } = {},
): Promise<Stage4SynthesisResult> {
  try {
    options.onProgress?.("stage4_synthesis", "Compiling client-facing dual narrative...");

    // Refresh decisionEngine on --from-json if v3HealthScore is available
    const effectiveReport: FullAuditReport =
      report.v3HealthScore
        ? {
            ...report,
            decisionEngine: runDecisionEngine({
              target: report.stage1.target,
              modules: report.stage1.modules,
              v3HealthScore: report.v3HealthScore,
              brandReputation: report.stage2.brandReputation,
              pageGapDiff: report.stage3.pageGapDiff,
              prospectGoogleRank: report.stage2.selection.prospectRanks.googleRank,
              competitorCount: report.stage2.selection.selectedCompetitors.length,
            }),
          }
        : report;

    const bundle = packVerifiedEvidence(effectiveReport);
    const needLegacyAi = Boolean(options.pdfOut) && !options.noAi;
    const [{ narrative, warnings }, dualRes] = await Promise.all([
      compileReportNarrative(bundle, { noAi: !needLegacyAi }),
      compileDualReportNarrative(bundle, { noAi: Boolean(options.noAi) }),
    ]);
    warnings.push(...dualRes.warnings);

    const mode = options.noPdf ? "none" : (options.pdfMode ?? "both");
    let pdf: PdfRenderResult | undefined;
    const pdfArtifacts: { brief?: PdfRenderResult; dossier?: PdfRenderResult } = {};

    if (mode !== "none") {
      options.onProgress?.("stage4_pdf", "Rendering Dual Client PDFs (Brief 2p + Dossier 8p)...");
      const domain = effectiveReport.stage1.target.registrableDomain;
      const outDir = options.outputDir ?? path.resolve(process.cwd(), "output");
      const branding = await loadBrandingConfig();
      const [logoDataUri, assets] = await Promise.all([
        loadBrandingLogoDataUri(branding.logoPath),
        embedAuditVisualAssets(options.auditId ?? domain, outDir).catch(() => ({
          desktopHero: null,
          mobileHero: null,
          desktopAnnotated: null,
          mobileAnnotated: null,
          crop1: null,
          crop2: null,
          competitor1Desktop: null,
          competitor1Mobile: null,
        })),
      ]);

      const dualRendered = await renderDualAuditPdfs({
        report: effectiveReport,
        bundle,
        dual: dualRes.narrative,
        branding,
        logoDataUri,
        assets,
        ...(mode === "both" || mode === "brief"
          ? {
              brief: {
                pdfPath: path.resolve(outDir, `${domain}-executive-brief.pdf`),
                htmlPath: path.resolve(outDir, `${domain}-executive-brief.html`),
              },
            }
          : {}),
        ...(mode === "both" || mode === "dossier"
          ? {
              dossier: {
                pdfPath: path.resolve(outDir, `${domain}-full-dossier.pdf`),
                htmlPath: path.resolve(outDir, `${domain}-full-dossier.html`),
              },
            }
          : {}),
      });

      if (dualRendered.brief) {
        pdfArtifacts.brief = dualRendered.brief;
        if (dualRendered.brief.overflowWarnings.length > 0) {
          warnings.push(...dualRendered.brief.overflowWarnings);
        }
        pdf = dualRendered.brief;
      }
      if (dualRendered.dossier) {
        pdfArtifacts.dossier = dualRendered.dossier;
        if (dualRendered.dossier.overflowWarnings.length > 0) {
          warnings.push(...dualRendered.dossier.overflowWarnings);
        }
        if (!pdf) pdf = dualRendered.dossier;
      }

      if (options.pdfOut) {
        const pdfPath = path.resolve(process.cwd(), options.pdfOut);
        const htmlPath = pdfPath.replace(/\.pdf$/i, ".html");
        const html = renderAuditHtml({ report: effectiveReport, bundle, narrative });
        pdf = await renderAuditPdf({ html, pdfPath, htmlPath, expectedPages: 2 });
        if (pdf.overflowWarnings.length > 0) warnings.push(...pdf.overflowWarnings);
      }
    }

    return {
      bundle,
      narrative,
      dualNarrative: dualRes.narrative,
      warnings,
      ...(pdf ? { pdf } : {}),
      ...(pdfArtifacts.brief || pdfArtifacts.dossier ? { pdfArtifacts } : {}),
    };
  } finally {
    if (!options.keepBrowserOpen) {
      await closeBrowser();
    }
  }
}

/**
 * ADR-012: Inline Narrative Edit + Instant PDF Recompile (~1–2s).
 * Enforces character limits cleanly at word boundaries without re-running Gemini or Stage 1–3.
 */
export async function updateNarrativeAndRecompilePdf(
  report: FullAuditReport,
  patch: Partial<Pick<
    CompiledReportNarrative,
    "headline" | "executiveVerdict" | "biggestCompetitiveGap" | "quickSummaryBullets" | "priorityFixes"
  >>,
  options: { pdfOut?: string; keepBrowserOpen?: boolean } = {},
): Promise<{
  updatedReport: FullAuditReport;
  trimmedFields: string[];
  pdf: PdfRenderResult;
}> {
  const bundle = report.stage4?.bundle ?? packVerifiedEvidence(report);
  const current = report.stage4?.narrative ?? buildDeterministicNarrative(bundle);
  const trimmedFields: string[] = [];

  const checkTrim = (label: string, raw: string, limit: number): string => {
    const cleaned = raw.replace(/\s+/g, " ").trim();
    if (cleaned.length > limit) trimmedFields.push(`${label} (${cleaned.length}/${limit})`);
    return truncateAtWordBoundary(cleaned, limit);
  };

  const headline =
    patch.headline !== undefined ? checkTrim("headline", patch.headline, 78) : current.headline;
  const executiveVerdict =
    patch.executiveVerdict !== undefined
      ? checkTrim("executiveVerdict", patch.executiveVerdict, 250)
      : current.executiveVerdict;
  const biggestCompetitiveGap =
    patch.biggestCompetitiveGap !== undefined
      ? checkTrim("biggestCompetitiveGap", patch.biggestCompetitiveGap, 165)
      : current.biggestCompetitiveGap;

  const quickSummaryBullets =
    patch.quickSummaryBullets !== undefined
      ? patch.quickSummaryBullets
          .slice(0, 3)
          .map((b, idx) => checkTrim(`quickSummaryBullets[${idx}]`, b, 95))
      : current.quickSummaryBullets;

  const priorityFixes: ActionableFix[] =
    patch.priorityFixes !== undefined
      ? patch.priorityFixes.slice(0, 4).map((f, idx) => ({
          ...f,
          effort: checkTrim(`fix[${idx}].effort`, f.effort, 20),
          title: checkTrim(`fix[${idx}].title`, f.title, 68),
          verifiedEvidence: checkTrim(`fix[${idx}].verifiedEvidence`, f.verifiedEvidence, 155),
          businessImpact: checkTrim(`fix[${idx}].businessImpact`, f.businessImpact, 135),
          steps: f.steps
            .slice(0, 3)
            .map((s, sIdx) => checkTrim(`fix[${idx}].steps[${sIdx}]`, s, 125)),
          ...(f.copyPasteSnippet
            ? { copyPasteSnippet: f.copyPasteSnippet.slice(0, 190) }
            : {}),
        }))
      : current.priorityFixes;

  const narrative: CompiledReportNarrative = {
    ...current,
    headline,
    executiveVerdict,
    biggestCompetitiveGap,
    quickSummaryBullets,
    priorityFixes,
  };

  const domain = report.stage1.target.registrableDomain;
  const pdfPath = options.pdfOut
    ? path.resolve(process.cwd(), options.pdfOut)
    : path.resolve(process.cwd(), "output", `${domain}-audit.pdf`);
  const htmlPath = pdfPath.replace(/\.pdf$/i, ".html");

  try {
    const html = renderAuditHtml({ report, bundle, narrative });
    const pdf = await renderAuditPdf({ html, pdfPath, htmlPath });

    const warnings = [...(report.stage4?.warnings ?? []).filter((w) => !w.startsWith("Page "))];
    if (pdf.overflowWarnings.length > 0) {
      warnings.push(...pdf.overflowWarnings);
    }

    const updatedReport: FullAuditReport = {
      ...report,
      schemaVersion: "3.0.0",
      stage4: {
        bundle,
        narrative,
        warnings,
        pdf,
      },
    };

    return { updatedReport, trimmedFields, pdf };
  } finally {
    if (!options.keepBrowserOpen) {
      await closeBrowser();
    }
  }
}

export interface DualNarrativePatch {
  brief?: Partial<ClientDualNarrative["brief"]>;
  dossier?: Partial<ClientDualNarrative["dossier"]>;
}

async function renderBothClientPdfs(params: {
  report: FullAuditReport;
  bundle: VerifiedEvidenceBundle;
  dual: ClientDualNarrative;
  auditId?: string;
  outputDir?: string;
  brandingPath?: string;
}): Promise<{
  brief: PdfRenderResult;
  dossier: PdfRenderResult;
  warnings: string[];
}> {
  const domain = params.report.stage1.target.registrableDomain;
  const outDir = params.outputDir ?? path.resolve(process.cwd(), "output");
  const branding = await loadBrandingConfig(params.brandingPath);
  const [logoDataUri, assets] = await Promise.all([
    loadBrandingLogoDataUri(branding.logoPath),
    embedAuditVisualAssets(params.auditId ?? domain, outDir).catch(() => ({
      desktopHero: null,
      mobileHero: null,
      desktopAnnotated: null,
      mobileAnnotated: null,
      crop1: null,
      crop2: null,
      competitor1Desktop: null,
      competitor1Mobile: null,
    })),
  ]);

  const brief = await renderBriefPdf({
    report: params.report,
    bundle: params.bundle,
    dual: params.dual,
    branding,
    logoDataUri,
    assets,
    pdfPath: path.resolve(outDir, `${domain}-executive-brief.pdf`),
    htmlPath: path.resolve(outDir, `${domain}-executive-brief.html`),
  });

  const dossier = await renderDossierPdf({
    report: params.report,
    bundle: params.bundle,
    dual: params.dual,
    branding,
    logoDataUri,
    assets,
    pdfPath: path.resolve(outDir, `${domain}-full-dossier.pdf`),
    htmlPath: path.resolve(outDir, `${domain}-full-dossier.html`),
  });

  return {
    brief,
    dossier,
    warnings: [...brief.overflowWarnings, ...dossier.overflowWarnings],
  };
}

/**
 * V3.0 Sprint 3: Inline Dual Narrative Edit + Instant Dual-PDF Recompile (~2s).
 * Enforces character budgets + anti-hallucination guardrails without re-running Stage 1-3 or Gemini.
 */
export async function updateDualNarrativeAndRecompilePdfs(
  report: FullAuditReport,
  patch: DualNarrativePatch,
  options: {
    auditId?: string;
    outputDir?: string;
    brandingPath?: string;
    keepBrowserOpen?: boolean;
  } = {},
): Promise<{
  updatedReport: FullAuditReport;
  dualNarrative: ClientDualNarrative;
  pdfArtifacts: { brief: PdfRenderResult; dossier: PdfRenderResult };
  warnings: string[];
}> {
  try {
    const bundle = report.stage4?.bundle ?? packVerifiedEvidence(report);
    const fallback = buildDeterministicDualNarrative(bundle);
    const current = report.stage4?.dualNarrative ?? fallback;

    const mergedCandidate: ClientDualNarrative = {
      source: current.source,
      ...(current.modelUsed ? { modelUsed: current.modelUsed } : {}),
      brief: {
        ...current.brief,
        ...(patch.brief ?? {}),
      },
      dossier: {
        ...current.dossier,
        ...(patch.dossier ?? {}),
      },
    };

    const guarded = applyDualTextGuardAndAntiHallucination(mergedCandidate, fallback);
    const rendered = await renderBothClientPdfs({
      report,
      bundle,
      dual: guarded.narrative,
      auditId: options.auditId,
      outputDir: options.outputDir,
      brandingPath: options.brandingPath,
    });

    const warnings = [...guarded.warnings, ...rendered.warnings];
    const legacyNarrative = report.stage4?.narrative ?? buildDeterministicNarrative(bundle);

    const updatedReport: FullAuditReport = {
      ...report,
      schemaVersion: "3.0.0",
      stage4: {
        ...(report.stage4 ?? {}),
        bundle,
        narrative: legacyNarrative,
        dualNarrative: guarded.narrative,
        warnings,
        pdf: rendered.brief,
        pdfArtifacts: {
          brief: rendered.brief,
          dossier: rendered.dossier,
        },
      },
    };

    return {
      updatedReport,
      dualNarrative: guarded.narrative,
      pdfArtifacts: { brief: rendered.brief, dossier: rendered.dossier },
      warnings,
    };
  } finally {
    if (!options.keepBrowserOpen) {
      await closeBrowser();
    }
  }
}

/**
 * V3.0 Sprint 3: Re-renders BOTH Brief (2p) & Dossier (8p) using latest ./data/branding.json (~1.5-2.5s).
 */
export async function recompileAuditPdfsWithCurrentBranding(
  report: FullAuditReport,
  options: {
    auditId?: string;
    outputDir?: string;
    brandingPath?: string;
    keepBrowserOpen?: boolean;
  } = {},
): Promise<{
  updatedReport: FullAuditReport;
  pdfArtifacts: { brief: PdfRenderResult; dossier: PdfRenderResult };
  warnings: string[];
}> {
  const res = await updateDualNarrativeAndRecompilePdfs(report, {}, options);
  return {
    updatedReport: res.updatedReport,
    pdfArtifacts: res.pdfArtifacts,
    warnings: res.warnings,
  };
}

/**
 * ADR-012: 30-Second Review Gate Competitor Swap (~8–15s).
 * Optionally blocks `replaceDomain` permanently, benchmarks ONLY `withDomain`,
 * updates matrix & Page-Gap Diff, and re-runs Stage 4 narrative + 2-page PDF.
 */
export async function swapCompetitorAndRecompile(
  report: FullAuditReport,
  params: {
    replaceDomain: string;
    withDomain: string;
    blockReplacedDomain?: boolean;
    rerunAi?: boolean;
    pdfOut?: string;
    auditId?: string;
    outputDir?: string;
    keepBrowserOpen?: boolean;
  },
): Promise<FullAuditReport> {
  const replaceNorm = normalizeTargetUrl(params.replaceDomain).registrableDomain;
  const withTarget = normalizeTargetUrl(params.withDomain);
  const withNorm = withTarget.registrableDomain;

  if (withNorm === report.stage1.target.registrableDomain) {
    throw new Error("Cannot swap a competitor with the prospect's own domain.");
  }

  if (params.blockReplacedDomain) {
    await addCustomBlockedDomain(replaceNorm);
  }

  try {
    // Check if withDomain was in backupCandidates
    const existingBackup = report.stage2.selection.backupCandidates.find(
      (b) => b.domain.toLowerCase() === withNorm,
    );

    const newCandidate: CompetitorCandidate = existingBackup ?? {
      domain: withNorm,
      sampleUrl: withTarget.normalizedUrl,
      googleRank: null,
      bingRank: null,
      selectionSource: "manual",
    };

    // Benchmark ONLY the new competitor (using cache if available)
    const [browserRecon, pagespeed, sitemapAiReadiness, dnsHygiene, mdnObservatory, oprRes] =
      await Promise.all([
        runBrowserRecon(withTarget, { bypassCache: false }),
        runPageSpeed(withTarget, { bypassCache: false, strategies: ["mobile"] }),
        runSitemapAiReadiness(withTarget, { bypassCache: false }),
        runDnsHygiene(withTarget, { bypassCache: false }),
        runMdnObservatory(withTarget, { bypassCache: false }),
        fetchOpenPageRank([withNorm]).catch(() => ({
          status: "error" as const,
          reason: "Open PageRank failed",
        })),
      ]);

    const oprData = oprRes.status === "ok" ? oprRes.entries[0] ?? null : null;
    const oprStatus: ModuleStatus =
      oprRes.status === "ok" ? "ok" : oprRes.status === "skipped" ? "skipped" : "error";

    const newBundle: CompetitorBenchmarkBundle = {
      candidate: newCandidate,
      browserRecon,
      pagespeed,
      sitemapAiReadiness,
      dnsHygiene,
      mdnObservatory,
      openPageRank: oprData,
    };

    const existingCompetitors = [...report.stage3.competitors];
    const replaceIdx = existingCompetitors.findIndex(
      (c) => c.candidate.domain.toLowerCase() === replaceNorm,
    );
    if (replaceIdx >= 0) {
      existingCompetitors[replaceIdx] = newBundle;
    } else if (existingCompetitors.length < 3) {
      existingCompetitors.push(newBundle);
    } else {
      existingCompetitors[existingCompetitors.length - 1] = newBundle;
    }

    const prospectMatrixRow = report.stage3.matrix[0]!;
    const updatedMatrix: CompetitorMatrixRow[] = [
      prospectMatrixRow,
      ...existingCompetitors.map((b) => buildMatrixRowForBundle(b, oprStatus)),
    ];

    const updatedSelected = existingCompetitors.map((c) => c.candidate);
    const updatedBackups = report.stage2.selection.backupCandidates.filter(
      (b) => b.domain.toLowerCase() !== withNorm && b.domain.toLowerCase() !== replaceNorm,
    );
    const updatedFilteredOut = [...report.stage2.selection.filteredOut];
    if (params.blockReplacedDomain) {
      updatedFilteredOut.push({
        domain: replaceNorm,
        googleRank: null,
        bingRank: null,
        reason: `Blocked via Review Gate (${replaceNorm})`,
      });
    }

    const updatedPageGap = computePageGapDiff(report.stage1, existingCompetitors);

    // Refresh Competitor #1 screenshots if slot #0 changed or was replaced
    const effectiveAuditId = params.auditId ?? report.stage1.target.registrableDomain;
    const comp1Changed =
      replaceIdx === 0 || existingCompetitors[0]?.candidate.domain.toLowerCase() === withNorm;
    let updatedVisualCapture = report.stage1.modules.visualCapture;
    if (comp1Changed && updatedVisualCapture?.status === "ok" && updatedVisualCapture.data) {
      const comp1Url = existingCompetitors[0]?.candidate.sampleUrl;
      if (comp1Url) {
        const refreshedComp1Visuals = await captureCompetitor1Screenshots(
          effectiveAuditId,
          comp1Url,
          { outputDir: params.outputDir },
        );
        updatedVisualCapture = {
          ...updatedVisualCapture,
          data: {
            ...updatedVisualCapture.data,
            ...refreshedComp1Visuals,
          },
        };
      }
    }

    const interimReport: FullAuditReport = {
      ...report,
      schemaVersion: "3.0.0",
      stage1: {
        ...report.stage1,
        modules: {
          ...report.stage1.modules,
          visualCapture: updatedVisualCapture,
        },
      },
      stage2: {
        ...report.stage2,
        selection: {
          ...report.stage2.selection,
          selectedCompetitors: updatedSelected,
          backupCandidates: updatedBackups,
          filteredOut: updatedFilteredOut,
        },
      },
      stage3: {
        matrix: updatedMatrix,
        competitors: existingCompetitors,
        pageGapDiff: updatedPageGap,
      },
    };

    const stage4 = await runStage4SynthesisAndPdf(interimReport, {
      noAi: params.rerunAi === false,
      pdfOut: params.pdfOut,
      auditId: effectiveAuditId,
      outputDir: params.outputDir,
      keepBrowserOpen: true,
    });

    return {
      ...interimReport,
      stage4,
    };
  } finally {
    if (!params.keepBrowserOpen) {
      await closeBrowser();
    }
  }
}

/**
 * Executes the complete Phase 3/4 pipeline:
 * Stage 1 (Prospect Recon) -> Stage 2 (Query & SERP Competitor Discovery) ->
 * Stage 3 (Parallel Competitor Benchmarking + Sitemap/Nav Page-Gap Diff) ->
 * Stage 4 (Evidence-Locked Synthesis + 2-Page A4 PDF).
 */
export async function runFullAudit(
  rawUrl: string,
  options: FullAuditOptions = {},
): Promise<FullAuditReport> {
  const startedAtMs = Date.now();
  const bypassCache = Boolean(options.bypassCache);
  const country = (options.country ?? "za").trim().toLowerCase() || "za";
  const regions = options.regions ?? (country === "za" ? ["global", "za"] : ["global", country]);

  const emit = (stage: AuditStageKey, message: string) => {
    options.onProgress?.({
      stage,
      message,
      elapsedSeconds: Number(((Date.now() - startedAtMs) / 1000).toFixed(1)),
    });
  };

  try {
    await recordApiUsage("auditsRunThisMonth", 1).catch(() => {});
    emit("stage1_recon", `Running 18-module V3.1 recon & visual capture on ${rawUrl}...`);
    const stage1 = await runStage1Recon(rawUrl, {
      bypassCache,
      keepBrowserOpen: true,
      skipVisuals: options.skipVisuals,
      auditId: options.auditId,
      outputDir: options.outputDir,
    });
    const effectiveAuditId = options.auditId ?? stage1.target.registrableDomain;

    const queryInfo = buildTargetQuery({
      target: stage1.target,
      browserRecon: stage1.modules.browserRecon.data,
      keyword: options.keyword,
      city: options.city,
      country,
      businessScope: options.businessScope,
    });

    emit(
      "stage2_serp",
      `Querying Google & Bing SERPs (${queryInfo.businessScope}) for "${queryInfo.primaryQuery}"...`,
    );
    const serpRes = createSerpProvider();
    const googleSerps: SerpSearchResponse[] = [];
    const bingSerps: SerpSearchResponse[] = [];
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
      // Run up to 2 clean queries sequentially/parallel on Google & Bing
      const queryResults = await Promise.all(
        queryInfo.queriesUsed.map(async (qStr) => {
          const [g0, b0] = await Promise.all([
            serpRes.provider!.search({
              engine: "google",
              query: qStr,
              country: queryInfo.country,
              location: queryInfo.businessScope === "local" ? queryInfo.city : undefined,
              bypassCache,
            }),
            options.leanSerpMode
              ? Promise.resolve(
                  makeModuleResult<SerpSearchResponse>("serpBing", "skipped", null, Date.now(), {
                    reason: "Skipped via Lean SERP Mode",
                  }),
                )
              : serpRes.provider!.search({
                  engine: "bing",
                  query: qStr,
                  country: queryInfo.country,
                  location: queryInfo.businessScope === "local" ? queryInfo.city : undefined,
                  bypassCache,
                }),
          ]);
          let gFinal = g0;
          if (gFinal.status !== "ok" && serpRes.fallbackProvider) {
            gFinal = await serpRes.fallbackProvider.search({
              engine: "google",
              query: qStr,
              country: queryInfo.country,
              location: queryInfo.businessScope === "local" ? queryInfo.city : undefined,
              bypassCache,
            });
          }
          return { gFinal, b0 };
        }),
      );

      googleSerp = queryResults[0]!.gFinal;
      bingSerp = queryResults[0]!.b0;
      for (const qr of queryResults) {
        if (qr.gFinal.status === "ok" && qr.gFinal.data) googleSerps.push(qr.gFinal.data);
        if (qr.b0.status === "ok" && qr.b0.data) bingSerps.push(qr.b0.data);
      }
    }

    const pool = prepareSerpCandidatePool({
      prospectDomain: stage1.target.registrableDomain,
      googleSerps,
      bingSerps,
      regions,
      manualCompetitors: options.competitors,
    });

    let selection: CompetitorSelectionResult;
    if (pool.manualSelected) {
      selection = {
        prospectRanks: pool.prospectRanks,
        selectedCompetitors: pool.manualSelected,
        backupCandidates: [],
        filteredOut: [],
      };
    } else {
      const prospectProfile = buildProspectProfile({
        domain: stage1.target.registrableDomain,
        browserRecon: stage1.modules.browserRecon.data,
        businessScope: queryInfo.businessScope,
        targetQuery: queryInfo.primaryQuery,
      });

      const verified = await verifySerpCompetitors({
        prospect: prospectProfile,
        candidates: pool.candidatesForVerification,
        noAi: Boolean(options.noAi),
        bypassCache,
      });

      const toCandidate = (
        item: (typeof verified.kept)[number],
      ): CompetitorCandidate => ({
        domain: item.domain,
        sampleUrl: item.sampleUrl,
        googleRank: item.googleRank,
        bingRank: item.bingRank,
        selectionSource: "serp",
        relevanceScore: item.relevanceScore,
        classification: item.classification,
        relevanceReason: item.reason,
      });

      selection = {
        prospectRanks: pool.prospectRanks,
        selectedCompetitors: verified.kept.slice(0, 3).map(toCandidate),
        backupCandidates: verified.kept.slice(3, 6).map(toCandidate),
        filteredOut: pool.filteredOut,
        serpCandidatesLog: verified.log,
        ...(verified.reviewWarning ? { reviewWarning: verified.reviewWarning } : {}),
      };
    }

    // Stage 2b: Brand Reputation, GBP Reviews & Index Coverage + Social & Paid Ad Signals
    const businessName =
      stage1.modules.uxCroBrand?.data?.brandProfile.businessName ??
      stage1.target.registrableDomain;

    const brandReputation: ModuleResult<BrandReputationData> = serpRes.provider
      ? await runBrandReputationRecon(stage1.target, {
          bypassCache,
          businessName,
          city: options.city,
          country: queryInfo.country,
          serpProvider: serpRes.provider,
          commercialGoogleSerp: googleSerp.data,
          selectedCompetitors: selection.selectedCompetitors,
          sitemapUrlCount: stage1.modules.sitemapAiReadiness.data?.totalUrlsSampled ?? null,
          skipIndexQuery: Boolean(
            options.leanSerpMode && stage1.modules.sitemapAiReadiness.data?.sitemapFound,
          ),
        })
      : makeModuleResult<BrandReputationData>("brandReputation", "skipped", null, Date.now(), {
          reason: serpRes.reason ?? "No SERP provider configured",
        });

    if (
      brandReputation.status === "ok" &&
      brandReputation.data?.prospectGbp.found &&
      brandReputation.data.prospectGbp.title &&
      stage1.modules.uxCroBrand?.data
    ) {
      const gbpClean = cleanBrandDisplayName(
        brandReputation.data.prospectGbp.title,
        stage1.target.registrableDomain,
      );
      const currentClean = cleanBrandDisplayName(
        stage1.modules.uxCroBrand.data.brandProfile.businessName,
        stage1.target.registrableDomain,
      );
      if (gbpClean.length >= 2 && gbpClean.length <= currentClean.length) {
        stage1.modules.uxCroBrand.data.brandProfile.businessName = gbpClean;
      } else {
        stage1.modules.uxCroBrand.data.brandProfile.businessName = currentClean;
      }
    }

    const socialActivity = await runSocialActivity(stage1.target, {
      bypassCache,
      domSocialUrls: stage1.modules.browserRecon.data?.socialLinks ?? [],
      serpSocialUrls: brandReputation.data?.discoveredSocialUrls ?? [],
    });

    const paidAdSignals = runPaidAdSignals({
      target: stage1.target,
      browserRecon: stage1.modules.browserRecon.data,
      uxCroBrand: stage1.modules.uxCroBrand?.data,
      pagespeed: stage1.modules.pagespeed.data,
      paidAds: googleSerp.data?.paidAds,
    });

    stage1.modules.socialActivity = socialActivity;
    stage1.modules.paidAdSignals = paidAdSignals;

    emit(
      "stage3_competitors",
      `Benchmarking ${selection.selectedCompetitors.length} real competitor(s) & running Page-Gap Diff...`,
    );
    const comp1 = selection.selectedCompetitors[0];
    const shouldCaptureComp1 =
      !options.skipVisuals && Boolean(comp1) && stage1.modules.visualCapture?.status === "ok";
    const benchmark = await benchmarkCompetitors({
      prospectReport: stage1,
      selection,
      bypassCache,
      fullCompetitorPsi: Boolean(options.fullCompetitorPsi),
      captureCompetitor1Assets: shouldCaptureComp1
        ? { auditId: effectiveAuditId, outputDir: options.outputDir }
        : undefined,
    });

    const comp1Visuals =
      benchmark.comp1Visuals?.competitor1Desktop
        ? benchmark.comp1Visuals
        : shouldCaptureComp1 && comp1
          ? await captureCompetitor1Screenshots(effectiveAuditId, comp1.sampleUrl, {
              outputDir: options.outputDir,
            })
          : {};

    if (stage1.modules.visualCapture?.data) {
      Object.assign(stage1.modules.visualCapture.data, comp1Visuals);
    }

    const pageGapDiff = computePageGapDiff(stage1, benchmark.bundles);

    const v3HealthScore = computeV3HealthScore({
      modules: stage1.modules,
      brandReputation,
      prospectGoogleRank: selection.prospectRanks.googleRank,
      prospectBingRank: selection.prospectRanks.bingRank,
      pageGapCount: pageGapDiff.gaps.length,
    });
    stage1.v3HealthScore = v3HealthScore;

    const decisionEngine = runDecisionEngine({
      target: stage1.target,
      modules: stage1.modules,
      v3HealthScore,
      brandReputation,
      pageGapDiff,
      prospectGoogleRank: selection.prospectRanks.googleRank,
      competitorCount: selection.selectedCompetitors.length,
    });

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
        brandReputation,
      },
      stage3: {
        matrix: benchmark.matrix,
        competitors: benchmark.bundles,
        pageGapDiff,
      },
      v3HealthScore,
      decisionEngine,
    };

    const stage4 = await runStage4SynthesisAndPdf(baseReport, {
      noPdf: options.noPdf,
      pdfMode: options.pdfMode,
      noAi: options.noAi,
      pdfOut: options.pdfOut,
      auditId: effectiveAuditId,
      outputDir: options.outputDir,
      keepBrowserOpen: true,
      onProgress: (st, msg) => emit(st, msg),
    });

    if (selection.reviewWarning) {
      stage4.warnings.unshift(selection.reviewWarning);
    }

    emit("completed", `Audit complete for ${stage1.target.registrableDomain}`);

    return {
      ...baseReport,
      totalDurationMs: Math.max(0, Date.now() - startedAtMs),
      stage4,
    };
  } finally {
    if (!options.keepBrowserOpen) {
      await closeBrowser();
    }
  }
}
