import pLimit from "p-limit";
import { hasEntitySchema } from "../constants/schema-types.js";
import { runBrowserRecon } from "../modules/browser-recon.js";
import { runDnsHygiene } from "../modules/dns-hygiene.js";
import { runMdnObservatory } from "../modules/mdn-observatory.js";
import { fetchOpenPageRank } from "../modules/open-pagerank.js";
import { runPageSpeed } from "../modules/pagespeed.js";
import { runSitemapAiReadiness } from "../modules/sitemap-ai-readiness.js";
import { saveCompetitor1ScreenshotsFromPage } from "../modules/visual-capture.js";
import type {
  CompetitorCandidate,
  CompetitorClassification,
  CompetitorSelectionResult,
} from "../serp/types.js";
import type {
  AuthorityTrend,
  BrowserReconData,
  DnsHygieneData,
  MdnObservatoryData,
  ModuleResult,
  ModuleStatus,
  OpenPageRankData,
  PageSpeedData,
  SitemapAiReadinessData,
  Stage1AuditReport,
  VisualAssetFile,
} from "../types/audit.js";
import { normalizeTargetUrl } from "../utils/url.js";

export interface CompetitorBenchmarkBundle {
  candidate: CompetitorCandidate;
  isLikelyMarketplace?: boolean;
  browserRecon: ModuleResult<BrowserReconData>;
  pagespeed: ModuleResult<PageSpeedData>;
  sitemapAiReadiness: ModuleResult<SitemapAiReadinessData>;
  dnsHygiene: ModuleResult<DnsHygieneData>;
  mdnObservatory: ModuleResult<MdnObservatoryData>;
  openPageRank: OpenPageRankData | null;
}

const MARKETPLACE_NAV_CUES = [
  "become a pro",
  "become a professional",
  "list your business",
  "register your business",
  "browse categories",
  "how it works",
  "post a job",
];

function detectMarketplaceFromNav(br: ModuleResult<BrowserReconData>): boolean {
  if (br.status !== "ok" || !br.data) return false;
  const navText = br.data.navLinks.map((n) => n.label.toLowerCase()).join(" | ");
  let hits = 0;
  for (const cue of MARKETPLACE_NAV_CUES) {
    if (navText.includes(cue)) hits += 1;
  }
  return hits >= 2;
}

export interface MatrixField<T> {
  value: T | null;
  display: string;
  status: ModuleStatus;
}

export interface CompetitorMatrixRow {
  domain: string;
  role: "prospect" | "competitor";
  googleRank: number | null;
  bingRank: number | null;
  relevanceScore?: number;
  classification?: CompetitorClassification;
  relevanceReason?: string;
  geoTier?: "suburb" | "metro";
  benchmarkLabel?: string | null;
  commercialThreatScore?: number;
  winningDimensions?: string[];
  source?: "local_pack" | "paid_ad" | "organic";
  mobilePerformance: MatrixField<number>;
  mobileLcp: MatrixField<string>;
  openPageRank: MatrixField<number>;
  referringDomains?: number | null;
  authorityTrend?: AuthorityTrend;
  securityGrade: MatrixField<string>;
  dmarcStatus: MatrixField<string>;
  cms: MatrixField<string>;
  hasLocalOrOrgSchema: MatrixField<boolean>;
  daysSinceLastUpdate: MatrixField<number>;
  sitemapUrlCount: MatrixField<number>;
  navLinkCount: MatrixField<number>;
}

const ENTITY_SCHEMAS = new Set([
  "LocalBusiness",
  "Organization",
  "ProfessionalService",
]);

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

function buildRowFromModules(params: {
  domain: string;
  role: "prospect" | "competitor";
  googleRank: number | null;
  bingRank: number | null;
  relevanceScore?: number;
  classification?: CompetitorClassification;
  relevanceReason?: string;
  geoTier?: "suburb" | "metro";
  benchmarkLabel?: string | null;
  commercialThreatScore?: number;
  winningDimensions?: string[];
  source?: "local_pack" | "paid_ad" | "organic";
  browserRecon: ModuleResult<BrowserReconData>;
  pagespeed: ModuleResult<PageSpeedData>;
  sitemapAiReadiness: ModuleResult<SitemapAiReadinessData>;
  dnsHygiene: ModuleResult<DnsHygieneData>;
  mdnObservatory: ModuleResult<MdnObservatoryData>;
  openPageRankStatus: ModuleStatus;
  openPageRankData: OpenPageRankData | null;
}): CompetitorMatrixRow {
  const { browserRecon: br, pagespeed: psi, sitemapAiReadiness: sm, dnsHygiene: dns, mdnObservatory: mdn } = params;

  const mobPerf = psi.status === "ok" ? psi.data?.mobile?.scores.performance ?? null : null;
  const mobLcp = psi.status === "ok" ? psi.data?.mobile?.vitals.lcpDisplay ?? null : null;

  const hasEntitySchemaFlag =
    br.status === "ok" && br.data ? hasEntitySchema(br.data.schemaTypes) : null;

  return {
    domain: params.domain,
    role: params.role,
    googleRank: params.googleRank,
    bingRank: params.bingRank,
    ...(params.relevanceScore !== undefined ? { relevanceScore: params.relevanceScore } : {}),
    ...(params.classification ? { classification: params.classification } : {}),
    ...(params.relevanceReason ? { relevanceReason: params.relevanceReason } : {}),
    ...(params.geoTier ? { geoTier: params.geoTier } : {}),
    ...(params.benchmarkLabel !== undefined ? { benchmarkLabel: params.benchmarkLabel } : {}),
    ...(params.commercialThreatScore !== undefined
      ? { commercialThreatScore: params.commercialThreatScore }
      : {}),
    ...(params.winningDimensions ? { winningDimensions: params.winningDimensions } : {}),
    ...(params.source ? { source: params.source } : {}),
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
      value: params.openPageRankData ? params.openPageRankData.pageRankDecimal : null,
      display:
        params.openPageRankData && params.openPageRankData.pageRankDecimal > 0
          ? params.openPageRankData.pageRankDecimal.toFixed(1)
          : params.openPageRankStatus === "ok"
            ? "Unindexed"
            : naDisplay(params.openPageRankStatus, "opr"),
      status: params.openPageRankData ? "ok" : params.openPageRankStatus,
    },
    referringDomains: params.openPageRankData?.referringDomains ?? null,
    authorityTrend: params.openPageRankData?.authorityTrend ?? "unknown",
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
      display:
        br.status === "ok" && br.data
          ? br.data.cmsAndStack.join(", ") || "Custom"
          : naDisplay(br.status),
      status: br.status,
    },
    hasLocalOrOrgSchema: {
      value: hasEntitySchemaFlag,
      display:
        hasEntitySchemaFlag !== null
          ? hasEntitySchemaFlag
            ? "Yes"
            : "No"
          : naDisplay(br.status),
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
      display:
        sm.status === "ok" && sm.data
          ? String(sm.data.totalUrlsSampled)
          : naDisplay(sm.status),
      status: sm.status,
    },
    navLinkCount: {
      value: br.status === "ok" && br.data ? br.data.navLinks.length : null,
      display:
        br.status === "ok" && br.data
          ? String(br.data.navLinks.length)
          : naDisplay(br.status),
      status: br.status,
    },
  };
}

/**
 * Benchmarks up to 3 selected competitors in parallel (concurrency 2)
 * using Mobile-only PSI by default (ADR-006) + a single batched Open PageRank call.
 */
export async function benchmarkCompetitors(params: {
  prospectReport: Stage1AuditReport;
  selection: CompetitorSelectionResult;
  bypassCache?: boolean;
  fullCompetitorPsi?: boolean;
  captureCompetitor1Assets?: { auditId: string; outputDir?: string };
}): Promise<{
  bundles: CompetitorBenchmarkBundle[];
  matrix: CompetitorMatrixRow[];
  comp1Visuals?: {
    competitor1Desktop?: VisualAssetFile;
    competitor1Mobile?: VisualAssetFile;
  };
}> {
  const candidates = params.selection.selectedCompetitors.slice(0, 3);
  const bypassCache = Boolean(params.bypassCache);
  const psiStrategies: Array<"mobile" | "desktop"> = params.fullCompetitorPsi
    ? ["mobile", "desktop"]
    : ["mobile"];

  // Reuse prospect OPR from Stage 1 when already available to avoid duplicate API calls
  const oprMap = new Map<string, OpenPageRankData>();
  const prospectOpr = params.prospectReport.modules.openPageRank;
  let oprBatchStatus: ModuleStatus = prospectOpr.status;
  if (prospectOpr.status === "ok" && prospectOpr.data) {
    oprMap.set(params.prospectReport.target.registrableDomain.toLowerCase(), prospectOpr.data);
  }

  const oprBatchPromise =
    candidates.length > 0
      ? (() => {
          const needProspectOpr = prospectOpr.status !== "ok" || !prospectOpr.data;
          const allDomains = [
            ...(needProspectOpr ? [params.prospectReport.target.registrableDomain] : []),
            ...candidates.map((c) => c.domain),
          ];
          return fetchOpenPageRank(allDomains, { bypassCache }).catch((err) => ({
            status: "error" as const,
            reason: err instanceof Error ? err.message : String(err),
          }));
        })()
      : Promise.resolve(null);

  let comp1Visuals: {
    competitor1Desktop?: VisualAssetFile;
    competitor1Mobile?: VisualAssetFile;
  } = {};

  const limit = pLimit(2);
  const benchmarkOne = (candidate: CompetitorCandidate, idx: number) =>
    limit(async (): Promise<CompetitorBenchmarkBundle> => {
      const target = normalizeTargetUrl(candidate.sampleUrl || `https://${candidate.domain}`);
      const isComp1 = idx === 0 && Boolean(params.captureCompetitor1Assets);
      const [browserRecon, pagespeed, sitemapAiReadiness, dnsHygiene, mdnObservatory] =
        await Promise.all([
          runBrowserRecon(target, {
            bypassCache,
            ...(isComp1
              ? {
                  onPageReady: async ({ page }) => {
                    comp1Visuals = await saveCompetitor1ScreenshotsFromPage(
                      page,
                      params.captureCompetitor1Assets!.auditId,
                      params.captureCompetitor1Assets!.outputDir,
                    );
                  },
                }
              : {}),
          }),
          runPageSpeed(target, { bypassCache, strategies: psiStrategies }),
          runSitemapAiReadiness(target, { bypassCache }),
          runDnsHygiene(target, { bypassCache }),
          runMdnObservatory(target, { bypassCache }),
        ]);

      return {
        candidate,
        isLikelyMarketplace: detectMarketplaceFromNav(browserRecon),
        browserRecon,
        pagespeed,
        sitemapAiReadiness,
        dnsHygiene,
        mdnObservatory,
        openPageRank: null,
      };
    });

  const [oprBatch, initialBundles] = await Promise.all([
    oprBatchPromise,
    Promise.all(candidates.map((c, i) => benchmarkOne(c, i))),
  ]);

  if (oprBatch) {
    if (oprBatch.status === "ok") {
      oprBatchStatus =
        oprBatch.entries.length > 0 || oprMap.size > 0 ? "ok" : "insufficient_data";
      for (const entry of oprBatch.entries) {
        if (entry.domain) oprMap.set(entry.domain.toLowerCase(), entry);
      }
    } else if (oprBatch.status === "skipped") {
      if (oprMap.size === 0) oprBatchStatus = "skipped";
    } else if (oprMap.size === 0) {
      oprBatchStatus = "error";
    }
  }

  let bundles = initialBundles.map((b) => ({
    ...b,
    openPageRank: oprMap.get(b.candidate.domain.toLowerCase()) ?? null,
  }));

  // Post-Recon Marketplace Safety Net: auto-promote 1 backupCandidate if a marketplace slipped through
  const marketplaceCount = bundles.filter((b) => b.isLikelyMarketplace).length;
  const backup = params.selection.backupCandidates[0];
  if (marketplaceCount > 0 && backup) {
    const replacement = await benchmarkOne(backup, -1);
    // Fetch OPR for the promoted backup if needed
    if (oprBatchStatus === "ok" && !replacement.openPageRank) {
      const extraOpr = await fetchOpenPageRank([backup.domain]).catch(() => null);
      if (extraOpr?.status === "ok" && extraOpr.entries[0]) {
        replacement.openPageRank = extraOpr.entries[0];
        oprMap.set(backup.domain.toLowerCase(), extraOpr.entries[0]);
      }
    }
    bundles = bundles.filter((b) => !b.isLikelyMarketplace);
    if (!replacement.isLikelyMarketplace) {
      bundles.push(replacement);
    }
  }

  const prospectRow = buildRowFromModules({
    domain: params.prospectReport.target.registrableDomain,
    role: "prospect",
    googleRank: params.selection.prospectRanks.googleRank,
    bingRank: params.selection.prospectRanks.bingRank,
    browserRecon: params.prospectReport.modules.browserRecon,
    pagespeed: params.prospectReport.modules.pagespeed,
    sitemapAiReadiness: params.prospectReport.modules.sitemapAiReadiness,
    dnsHygiene: params.prospectReport.modules.dnsHygiene,
    mdnObservatory: params.prospectReport.modules.mdnObservatory,
    openPageRankStatus: params.prospectReport.modules.openPageRank.status,
    openPageRankData:
      params.prospectReport.modules.openPageRank.data ??
      oprMap.get(params.prospectReport.target.registrableDomain.toLowerCase()) ??
      null,
  });

  const compRows = bundles.map((b) =>
    buildRowFromModules({
      domain: b.candidate.domain,
      role: "competitor",
      googleRank: b.candidate.googleRank,
      bingRank: b.candidate.bingRank,
      relevanceScore: b.candidate.relevanceScore,
      classification: b.candidate.classification,
      relevanceReason: b.candidate.relevanceReason,
      geoTier: b.candidate.geoTier,
      benchmarkLabel: b.candidate.benchmarkLabel,
      commercialThreatScore: b.candidate.commercialThreatScore,
      winningDimensions: b.candidate.winningDimensions,
      source: b.candidate.source,
      browserRecon: b.browserRecon,
      pagespeed: b.pagespeed,
      sitemapAiReadiness: b.sitemapAiReadiness,
      dnsHygiene: b.dnsHygiene,
      mdnObservatory: b.mdnObservatory,
      openPageRankStatus: oprBatchStatus,
      openPageRankData: b.openPageRank,
    }),
  );

  return {
    bundles,
    matrix: [prospectRow, ...compRows],
    comp1Visuals,
  };
}
