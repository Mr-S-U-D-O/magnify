import path from "node:path";
import { hasEntitySchema } from "../constants/schema-types.js";
import { runDecisionEngine } from "../analysis/decision-engine.js";
import { resolveEffectiveSpeedProfile } from "../analysis/speed-waterfall.js";
import { computePageGapDiff, type PageGapDiffResult } from "../analysis/page-gap-diff.js";
import { addCustomBlockedDomain } from "../constants/directory-blocklist.js";
import { runBrandReputationRecon } from "../modules/brand-reputation.js";
import { enrichDecisionMakerFromSerp } from "../modules/decision-maker.js";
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
  renderBriefPdf,
  renderDossierPdf,
  renderDualAuditPdfs,
  type PdfRenderResult,
} from "../pdf/renderer.js";
import { prepareSerpCandidatePool } from "../serp/competitor-finder.js";
import {
  buildProspectProfile,
  verifySerpCompetitors,
} from "../serp/competitor-verifier.js";
import { createSerpProvider } from "../serp/provider-factory.js";
import { resolveProspectLocation } from "../serp/location-resolver.js";
import { buildAdaptiveQueryLadder, buildTargetQuery } from "../serp/query-builder.js";
import {
  probeRivalCandidates,
  selectUrgencyFirstRivals,
  type ProspectThreatSignals,
} from "../serp/rival-selector.js";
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
import { applyDualTextGuardAndAntiHallucination } from "../synthesis/text-guard.js";
import type {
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
  brandingPath?: string;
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

function naDisplay(status: ModuleStatus, kind?: "opr"): string {
  if (status === "ok") return "N/A";
  if (status === "insufficient_data") return kind === "opr" ? "Unranked" : "Low data";
  if (status === "skipped") return "Skipped";
  if (status === "blocked") return "Blocked";
  if (status === "timeout") return "Timed out";
  return "Unavailable";
}

function formatDmarcLabel(val: string | null | undefined, fallbackStatus: ModuleStatus): string {
  if (!val) return naDisplay(fallbackStatus);
  if (val === "enforced") return "Enforced";
  if (val === "monitoring_only") return "Monitor";
  if (val === "missing") return "Missing";
  if (val === "invalid") return "Invalid";
  return val;
}

function buildMatrixRowForBundle(
  b: CompetitorBenchmarkBundle,
  oprStatus: ModuleStatus,
): CompetitorMatrixRow {
  const { browserRecon: br, pagespeed: psi, sitemapAiReadiness: sm, dnsHygiene: dns, mdnObservatory: mdn } = b;
  const mobPerf = psi.status === "ok" ? psi.data?.mobile?.scores.performance ?? null : null;
  const mobLcp = psi.status === "ok" ? psi.data?.mobile?.vitals.lcpDisplay ?? null : null;
  const hasEntitySchemaFlag =
    br.status === "ok" && br.data ? hasEntitySchema(br.data.schemaTypes) : null;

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
      display: b.openPageRank ? b.openPageRank.pageRankDecimal.toFixed(1) : naDisplay(oprStatus, "opr"),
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
      display:
        dns.status === "ok" && dns.data
          ? formatDmarcLabel(dns.data.dmarcStatus, dns.status)
          : naDisplay(dns.status),
      status: dns.status,
    },
    cms: {
      value: br.status === "ok" && br.data ? br.data.cmsAndStack.join(", ") || "Custom/Unknown" : null,
      display: br.status === "ok" && br.data ? br.data.cmsAndStack.join(", ") || "Custom" : naDisplay(br.status),
      status: br.status,
    },
    hasLocalOrOrgSchema: {
      value: hasEntitySchemaFlag,
      display: hasEntitySchemaFlag !== null ? (hasEntitySchemaFlag ? "Yes" : "No") : naDisplay(br.status),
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
    brandingPath?: string;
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
    const [legacyRes, dualRes] = await Promise.all([
      compileReportNarrative(bundle, { noAi: !needLegacyAi }),
      compileDualReportNarrative(bundle, { noAi: Boolean(options.noAi) }),
    ]);
    const narrative = legacyRes.narrative;
    // Only surface legacy V2 narrative warnings when legacy single-PDF mode was explicitly requested;
    // filter internal "Cleaned AI slop in ..." auto-fix logs so operator Review Notices stay clean & actionable.
    const warnings = (needLegacyAi ? [...legacyRes.warnings, ...dualRes.warnings] : [...dualRes.warnings]).filter(
      (w) => !w.startsWith("Cleaned AI slop in "),
    );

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
        pdf = await renderBriefPdf({
          report: effectiveReport,
          bundle,
          dual: dualRes.narrative,
          branding,
          logoDataUri,
          assets,
          pdfPath,
          htmlPath,
        });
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
    brandingPath?: string;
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

    const updatedPageGap = computePageGapDiff(report.stage1, existingCompetitors, {
      country: report.stage2?.query?.country,
      prospectLocation: report.stage1.locationResolution
        ? {
            suburb: report.stage1.locationResolution.suburb ?? null,
            metro: report.stage1.locationResolution.metro ?? null,
          }
        : undefined,
    });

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
      brandingPath: params.brandingPath,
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
    const serpRes = createSerpProvider();
    const businessName =
      stage1.modules.uxCroBrand?.data?.brandProfile.businessName ??
      stage1.target.registrableDomain;
    const cleanBrandName = businessName.trim() || stage1.target.registrableDomain;
    const preBrandLocHint =
      options.city?.trim() || (country === "za" ? "South Africa" : country.toUpperCase());

    let preFetchedBrandSerp: ModuleResult<SerpSearchResponse> | null = null;
    if (serpRes.provider) {
      preFetchedBrandSerp = await serpRes.provider
        .search({
          engine: "google",
          query: `"${cleanBrandName}" ${preBrandLocHint}`.trim(),
          country,
          location: options.city,
          bypassCache,
        })
        .catch(() => null);

      if (preFetchedBrandSerp?.status === "ok" && preFetchedBrandSerp.data) {
        const kg = preFetchedBrandSerp.data.knowledgeGraph;
        if (kg && stage1.evidenceBag) {
          stage1.evidenceBag.zone5GbpCategory = kg.type ?? null;
          stage1.evidenceBag.zone5GbpAddress = kg.address ?? null;
        } else if (!kg && stage1.discoveryDiagnostics) {
          if (!stage1.discoveryDiagnostics.some((d) => d.code === "MISSING_GBP_PROFILE")) {
            stage1.discoveryDiagnostics.push({
              code: "MISSING_GBP_PROFILE",
              severity: "high",
              clientTitle: "No Google Business Profile Knowledge Panel found",
              verifiedEvidence: `Brand search for "${cleanBrandName}" returned no Google Knowledge Graph listing.`,
              businessImpact:
                "Local customers searching your name or trade on Google Maps may not see a verified listing with phone, address, or reviews.",
              recommendedFix:
                "Claim and verify your Google Business Profile with your exact South African street address, phone number, and primary trade category.",
            });
          }
        }
      }
    }

    const locationResolution = stage1.evidenceBag
      ? resolveProspectLocation({
          evidenceBag: stage1.evidenceBag,
          typedCity: options.city,
          country,
          diagnostics: stage1.discoveryDiagnostics,
        })
      : undefined;
    if (locationResolution) {
      stage1.locationResolution = locationResolution;
    }

    if (stage1.modules.contactDiscovery?.data) {
      const cdData = stage1.modules.contactDiscovery.data;
      const enrichedDm = await enrichDecisionMakerFromSerp({
        existingDecisionMaker: cdData.decisionMaker ?? null,
        serpProvider: serpRes.provider,
        cleanBusinessName: cleanBrandName,
        registrableDomain: stage1.target.registrableDomain,
        metro: locationResolution?.metro,
        country,
        bypassCache,
      });
      if (enrichedDm) {
        cdData.decisionMaker = enrichedDm;
        if (cdData.contacts[0]) {
          if (!cdData.contacts[0].fullName) cdData.contacts[0].fullName = enrichedDm.fullName;
          if (!cdData.contacts[0].firstName) cdData.contacts[0].firstName = enrichedDm.firstName;
          if (!cdData.contacts[0].roleTitle && enrichedDm.roleTitle) {
            cdData.contacts[0].roleTitle = enrichedDm.roleTitle;
          }
        }
      }
    }

    const queryInfo =
      stage1.evidenceBag && locationResolution
        ? await buildAdaptiveQueryLadder({
            target: stage1.target,
            evidenceBag: stage1.evidenceBag,
            location: locationResolution,
            browserRecon: stage1.modules.browserRecon.data,
            businessName: cleanBrandName,
            keyword: options.keyword,
            businessScope: options.businessScope,
            country,
            geminiApiKey: process.env.GEMINI_API_KEY,
            geminiModel: process.env.GEMINI_MODEL,
          })
        : buildTargetQuery({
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
    const googleSerps: SerpSearchResponse[] = [];
    const bingSerps: SerpSearchResponse[] = [];
    const serpGeoTiers: Array<"suburb" | "metro"> = [];
    const initialTier: "suburb" | "metro" = locationResolution?.suburb ? "suburb" : "metro";
    const metroLabel = locationResolution?.metro ?? queryInfo.city ?? "Metro";
    let commercialSerpCalls = 0;
    const MAX_COMMERCIAL_SERP_CALLS = 5;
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
      const serpsLocation =
        queryInfo.businessScope === "local"
          ? locationResolution?.suburb
            ? `${locationResolution.suburb}, ${metroLabel}, South Africa`
            : `${metroLabel}, South Africa`
          : undefined;
      const allowBing =
        !options.leanSerpMode && serpRes.provider.name.includes("brightdata");

      const queryResults = await Promise.all(
        queryInfo.queriesUsed.slice(0, 2).map(async (qStr) => {
          commercialSerpCalls += 1;
          const [g0, b0] = await Promise.all([
            serpRes.provider!.search({
              engine: "google",
              query: qStr,
              country: queryInfo.country,
              location: serpsLocation,
              bypassCache,
            }),
            allowBing
              ? serpRes.provider!.search({
                  engine: "bing",
                  query: qStr,
                  country: queryInfo.country,
                  location: serpsLocation,
                  bypassCache,
                })
              : Promise.resolve(
                  makeModuleResult<SerpSearchResponse>("serpBing", "skipped", null, Date.now(), {
                    reason: options.leanSerpMode
                      ? "Skipped via Lean SERP Mode"
                      : "Bing not configured for active provider",
                  }),
                ),
          ]);
          return { gFinal: g0, b0 };
        }),
      );

      googleSerp = queryResults[0]!.gFinal;
      bingSerp = queryResults[0]!.b0;
      for (const qr of queryResults) {
        if (qr.gFinal.status === "ok" && qr.gFinal.data) {
          googleSerps.push(qr.gFinal.data);
          serpGeoTiers.push(initialTier);
        }
        if (qr.b0.status === "ok" && qr.b0.data) bingSerps.push(qr.b0.data);
      }
    }

    let pool = prepareSerpCandidatePool({
      prospectDomain: stage1.target.registrableDomain,
      googleSerps,
      bingSerps,
      regions,
      manualCompetitors: options.competitors,
      geoTier: initialTier,
      serpGeoTiers,
    });

    // Branch S1: Directory Clog (>70% directories or <4 clean candidates) -> Maps /places backup
    if (
      !pool.manualSelected &&
      serpRes.provider?.searchPlaces &&
      commercialSerpCalls < MAX_COMMERCIAL_SERP_CALLS &&
      (pool.directoryRatio > 0.7 || pool.candidatesForVerification.length < 4)
    ) {
      commercialSerpCalls += 1;
      const mapsLoc = locationResolution?.suburb
        ? `${locationResolution.suburb}, ${metroLabel}, South Africa`
        : `${metroLabel}, South Africa`;
      const places = await serpRes.provider
        .searchPlaces(queryInfo.queryLadder?.mapsQuery ?? queryInfo.primaryQuery, {
          gl: queryInfo.country,
          location: mapsLoc,
          bypassCache,
        })
        .catch(() => []);
      if (places.length > 0) {
        googleSerps.push({
          engine: "google",
          query: queryInfo.queryLadder?.mapsQuery ?? queryInfo.primaryQuery,
          country: queryInfo.country,
          location: mapsLoc,
          organic: [],
          localPack: places,
        });
        serpGeoTiers.push(initialTier);
        pool = prepareSerpCandidatePool({
          prospectDomain: stage1.target.registrableDomain,
          googleSerps,
          bingSerps,
          regions,
          geoTier: initialTier,
          serpGeoTiers,
        });
      }
    }

    const brandReputationPromise: Promise<ModuleResult<BrandReputationData>> = serpRes.provider
      ? runBrandReputationRecon(stage1.target, {
          bypassCache,
          businessName,
          city: locationResolution?.city ?? options.city,
          country: queryInfo.country,
          serpProvider: serpRes.provider,
          commercialGoogleSerp: googleSerp.data,
          selectedCompetitors: pool.manualSelected ?? [],
          sitemapUrlCount: stage1.modules.sitemapAiReadiness.data?.totalUrlsSampled ?? null,
          skipIndexQuery: Boolean(
            options.leanSerpMode && stage1.modules.sitemapAiReadiness.data?.sitemapFound,
          ),
          preFetchedBrandSerp,
        })
      : Promise.resolve(
          makeModuleResult<BrandReputationData>("brandReputation", "skipped", null, Date.now(), {
            reason: serpRes.reason ?? "No SERP provider configured",
          }),
        );

    let selection: CompetitorSelectionResult;
    let brandReputation: ModuleResult<BrandReputationData>;
    if (pool.manualSelected) {
      selection = {
        prospectRanks: pool.prospectRanks,
        selectedCompetitors: pool.manualSelected,
        backupCandidates: [],
        filteredOut: [],
      };
      brandReputation = await brandReputationPromise;
    } else {
      const prospectProfile = buildProspectProfile({
        domain: stage1.target.registrableDomain,
        browserRecon: stage1.modules.browserRecon.data,
        businessScope: queryInfo.businessScope,
        targetQuery: queryInfo.primaryQuery,
        city: locationResolution?.city ?? queryInfo.city,
        country: queryInfo.country,
      });

      const [initialVerified, brandRepRes] = await Promise.all([
        verifySerpCompetitors({
          prospect: prospectProfile,
          candidates: pool.candidatesForVerification,
          noAi: Boolean(options.noAi),
          bypassCache,
        }),
        brandReputationPromise,
      ]);
      brandReputation = brandRepRes;

      const brData = stage1.modules.browserRecon.data;
      const uxCro = stage1.modules.uxCroBrand?.data?.croAudit;
      const psiData = stage1.modules.pagespeed.data;
      const oprData = stage1.modules.openPageRank.data;
      const prospectSignals: ProspectThreatSignals = {
        googleRank: pool.prospectRanks.googleRank,
        googleLocalPackMentioned: pool.prospectRanks.googleLocalPackMentioned,
        gbpReviews: brandReputation.data?.prospectGbp.reviewCount ?? null,
        gbpRating: brandReputation.data?.prospectGbp.rating ?? null,
        sitemapUrlCount: stage1.modules.sitemapAiReadiness.data?.totalUrlsSampled ?? null,
        hasWhatsApp: uxCro?.hasWhatsAppWidget ?? false,
        hasH1: (brData?.h1Count ?? 0) > 0,
        hasQuoteForm: uxCro?.hasLeadOrContactForm ?? false,
        hasEntitySchema: brData ? hasEntitySchema(brData.schemaTypes) : false,
        mobileLcpMs: psiData?.mobile?.vitals.lcpMs ?? null,
        openPageRank: oprData?.pageRankDecimal ?? null,
      };

      let verified = initialVerified;
      let probed = await probeRivalCandidates(verified.verifiedBench);
      let rivalSelection = selectUrgencyFirstRivals(
        prospectSignals,
        probed.liveCandidates,
        metroLabel,
      );

      // Branch S2: Fewer than 3 qualifying rivals -> escalate to Greater Metro (respecting 5-call hard cap)
      const canEscalateMetro =
        rivalSelection.featured.length < 3 &&
        Boolean(serpRes.provider) &&
        commercialSerpCalls < MAX_COMMERCIAL_SERP_CALLS &&
        Boolean(locationResolution?.suburb) &&
        locationResolution?.suburb?.toLowerCase() !== metroLabel.toLowerCase();

      if (canEscalateMetro && serpRes.provider) {
        const metroQuery =
          queryInfo.queryLadder?.metroSpecific ??
          `${queryInfo.tradeCategory ?? queryInfo.primaryQuery} ${metroLabel}`;
        commercialSerpCalls += 1;
        const metroSerp = await serpRes.provider
          .search({
            engine: "google",
            query: metroQuery,
            country: queryInfo.country,
            location: `${metroLabel}, South Africa`,
            bypassCache,
          })
          .catch(() => null);
        if (metroSerp?.status === "ok" && metroSerp.data) {
          googleSerps.push(metroSerp.data);
          serpGeoTiers.push("metro");
        }

        if (serpRes.provider.searchPlaces && commercialSerpCalls < MAX_COMMERCIAL_SERP_CALLS) {
          commercialSerpCalls += 1;
          const metroPlaces = await serpRes.provider
            .searchPlaces(`${queryInfo.tradeCategory ?? queryInfo.primaryQuery} near ${metroLabel}`, {
              gl: queryInfo.country,
              location: `${metroLabel}, South Africa`,
              bypassCache,
            })
            .catch(() => []);
          if (metroPlaces.length > 0) {
            googleSerps.push({
              engine: "google",
              query: metroQuery,
              country: queryInfo.country,
              location: `${metroLabel}, South Africa`,
              organic: [],
              localPack: metroPlaces,
            });
            serpGeoTiers.push("metro");
          }
        }

        pool = prepareSerpCandidatePool({
          prospectDomain: stage1.target.registrableDomain,
          googleSerps,
          bingSerps,
          regions,
          geoTier: initialTier,
          serpGeoTiers,
        });
        verified = await verifySerpCompetitors({
          prospect: prospectProfile,
          candidates: pool.candidatesForVerification,
          noAi: Boolean(options.noAi),
          bypassCache,
        });
        probed = await probeRivalCandidates(verified.verifiedBench);
        rivalSelection = selectUrgencyFirstRivals(
          prospectSignals,
          probed.liveCandidates,
          metroLabel,
        );
      }

      if (
        rivalSelection.featured.some((r) => Boolean(r.benchmarkLabel)) &&
        stage1.discoveryDiagnostics &&
        !stage1.discoveryDiagnostics.some((d) => d.code === "SUBURB_ESCALATED_TO_METRO")
      ) {
        stage1.discoveryDiagnostics.push({
          code: "SUBURB_ESCALATED_TO_METRO",
          severity: "info",
          clientTitle: `Expanded competitor benchmark to ${metroLabel}`,
          verifiedEvidence: `Fewer than 3 qualifying local rivals existed inside ${locationResolution?.suburb ?? "your suburb"}; promoted stronger ${metroLabel} benchmarks.`,
          businessImpact:
            "Shows how leading regional operators win local service searches across your metro.",
          recommendedFix:
            "Use the metro benchmark patterns (service pages, reviews, and speed) to dominate your immediate suburb.",
        });
      }

      const toCandidate = (
        item: (typeof rivalSelection.featured)[number],
      ): CompetitorCandidate => ({
        domain: item.domain,
        sampleUrl: item.sampleUrl,
        googleRank: item.googleRank,
        bingRank: item.bingRank,
        selectionSource: "serp",
        source: item.source,
        gbpRating: item.gbpRating,
        gbpReviews: item.gbpReviews,
        geoTier: item.geoTier,
        benchmarkLabel: item.benchmarkLabel,
        commercialThreatScore: item.commercialThreatScore,
        winningDimensions: item.winningDimensions,
        relevanceScore: item.relevanceScore,
        classification: item.classification,
        relevanceReason: item.reason,
      });

      // Fallback to verifiedBench only if probe rejected everything (e.g. offline test mode)
      const featuredList =
        rivalSelection.featured.length > 0
          ? rivalSelection.featured.map(toCandidate)
          : verified.verifiedBench.slice(0, 3).map((item) => ({
              domain: item.domain,
              sampleUrl: item.sampleUrl,
              googleRank: item.googleRank,
              bingRank: item.bingRank,
              selectionSource: "serp" as const,
              source: item.source,
              gbpRating: item.gbpRating,
              gbpReviews: item.gbpReviews,
              geoTier: item.geoTier,
              relevanceScore: item.relevanceScore,
              classification: item.classification,
              relevanceReason: item.reason,
            }));

      const backupList =
        rivalSelection.backupBench.length > 0
          ? rivalSelection.backupBench.map(toCandidate)
          : verified.verifiedBench.slice(3, 6).map((item) => ({
              domain: item.domain,
              sampleUrl: item.sampleUrl,
              googleRank: item.googleRank,
              bingRank: item.bingRank,
              selectionSource: "serp" as const,
              source: item.source,
              gbpRating: item.gbpRating,
              gbpReviews: item.gbpReviews,
              geoTier: item.geoTier,
              relevanceScore: item.relevanceScore,
              classification: item.classification,
              relevanceReason: item.reason,
            }));

      selection = {
        prospectRanks: pool.prospectRanks,
        selectedCompetitors: featuredList,
        backupCandidates: backupList,
        filteredOut: pool.filteredOut,
        serpCandidatesLog: verified.log,
        ...(verified.reviewWarning ? { reviewWarning: verified.reviewWarning } : {}),
      };

      if (brandReputation.data) {
        const commercialLocal = googleSerp.data?.localPack ?? [];
        brandReputation.data.competitorReviews = selection.selectedCompetitors.map((comp) => {
          const match = commercialLocal.find((lp) => lp.domain === comp.domain);
          return {
            domain: comp.domain,
            title: match?.title ?? comp.domain,
            rating: match?.rating ?? null,
            reviewCount: match?.reviews ?? null,
          };
        });
      }
    }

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

    if (brandReputation.status === "ok" && brandReputation.data) {
      const seenPaa = new Set<string>();
      const mergedPaa: Array<{ question: string; snippet?: string }> = [];
      const seenRel = new Set<string>();
      const mergedRel: string[] = [];

      for (const gs of googleSerps) {
        for (const p of gs.peopleAlsoAsk ?? []) {
          const k = p.question.trim().toLowerCase();
          if (k && !seenPaa.has(k)) {
            seenPaa.add(k);
            mergedPaa.push(p);
          }
        }
        for (const r of gs.relatedSearches ?? []) {
          const k = r.trim().toLowerCase();
          if (k && !seenRel.has(k)) {
            seenRel.add(k);
            mergedRel.push(r.trim());
          }
        }
      }
      for (const p of brandReputation.data.peopleAlsoAsk ?? []) {
        const k = p.question.trim().toLowerCase();
        if (k && !seenPaa.has(k)) {
          seenPaa.add(k);
          mergedPaa.push(p);
        }
      }
      for (const r of brandReputation.data.relatedSearches ?? []) {
        const k = r.trim().toLowerCase();
        if (k && !seenRel.has(k)) {
          seenRel.add(k);
          mergedRel.push(r.trim());
        }
      }
      if (mergedPaa.length > 0) {
        brandReputation.data.peopleAlsoAsk = mergedPaa.slice(0, 6);
      }
      if (mergedRel.length > 0) {
        brandReputation.data.relatedSearches = mergedRel.slice(0, 6);
      }
    }

    const socialActivity = await runSocialActivity(stage1.target, {
      bypassCache,
      domSocialUrls: stage1.modules.browserRecon.data?.socialLinks ?? [],
      serpSocialUrls: brandReputation.data?.discoveredSocialUrls ?? [],
    });

    const effectiveSpeed = resolveEffectiveSpeedProfile(stage1.modules);
    const hasWhatsAppTextOnly = Boolean(
      stage1.modules.contactDiscovery?.data?.contactDiagnostics?.some(
        (d) => d.code === "WHATSAPP_TEXT_ONLY",
      ),
    );
    const paidAdSignals = runPaidAdSignals({
      target: stage1.target,
      browserRecon: stage1.modules.browserRecon.data,
      uxCroBrand: stage1.modules.uxCroBrand?.data,
      pagespeed: stage1.modules.pagespeed.data,
      effectiveSpeed,
      hasWhatsAppTextOnly,
      h1Count: stage1.modules.browserRecon.data?.h1Count,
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

    const pageGapDiff = computePageGapDiff(stage1, benchmark.bundles, {
      country: queryInfo.country,
      prospectLocation: locationResolution
        ? {
            suburb: locationResolution.suburb ?? null,
            metro: locationResolution.metro ?? null,
          }
        : undefined,
    });

    const v3HealthScore = computeV3HealthScore({
      modules: stage1.modules,
      brandReputation,
      prospectGoogleRank: googleSerp.status === "ok" ? selection.prospectRanks.googleRank : undefined,
      prospectBingRank: bingSerp.status === "ok" ? selection.prospectRanks.bingRank : undefined,
      pageGapCount: pageGapDiff.gaps.length,
    });
    stage1.v3HealthScore = v3HealthScore;

    const decisionEngine = runDecisionEngine({
      target: stage1.target,
      modules: stage1.modules,
      v3HealthScore,
      brandReputation,
      pageGapDiff,
      prospectGoogleRank: googleSerp.status === "ok" ? selection.prospectRanks.googleRank : undefined,
      competitorCount: selection.selectedCompetitors.length,
      discoveryDiagnostics: stage1.discoveryDiagnostics,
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
      brandingPath: options.brandingPath,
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
