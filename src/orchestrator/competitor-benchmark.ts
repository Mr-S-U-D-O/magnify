import pLimit from "p-limit";
import { runBrowserRecon } from "../modules/browser-recon.js";
import { runDnsHygiene } from "../modules/dns-hygiene.js";
import { runMdnObservatory } from "../modules/mdn-observatory.js";
import { fetchOpenPageRank } from "../modules/open-pagerank.js";
import { runPageSpeed } from "../modules/pagespeed.js";
import { runSitemapAiReadiness } from "../modules/sitemap-ai-readiness.js";
import type { CompetitorCandidate, CompetitorSelectionResult } from "../serp/types.js";
import type {
  BrowserReconData,
  DnsHygieneData,
  MdnObservatoryData,
  ModuleResult,
  ModuleStatus,
  OpenPageRankData,
  PageSpeedData,
  SitemapAiReadinessData,
  Stage1AuditReport,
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
  mobilePerformance: MatrixField<number>;
  mobileLcp: MatrixField<string>;
  openPageRank: MatrixField<number>;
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

function naDisplay(status: ModuleStatus): string {
  if (status === "ok") return "N/A";
  return `N/A (${status})`;
}

function buildRowFromModules(params: {
  domain: string;
  role: "prospect" | "competitor";
  googleRank: number | null;
  bingRank: number | null;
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

  const hasEntitySchema =
    br.status === "ok" && br.data
      ? br.data.schemaTypes.some((t) => ENTITY_SCHEMAS.has(t))
      : null;

  return {
    domain: params.domain,
    role: params.role,
    googleRank: params.googleRank,
    bingRank: params.bingRank,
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
      display: params.openPageRankData
        ? params.openPageRankData.pageRankDecimal.toFixed(2)
        : naDisplay(params.openPageRankStatus),
      status: params.openPageRankStatus,
    },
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
      display:
        br.status === "ok" && br.data
          ? br.data.cmsAndStack.join(", ") || "Custom"
          : naDisplay(br.status),
      status: br.status,
    },
    hasLocalOrOrgSchema: {
      value: hasEntitySchema,
      display:
        hasEntitySchema !== null
          ? hasEntitySchema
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
}): Promise<{
  bundles: CompetitorBenchmarkBundle[];
  matrix: CompetitorMatrixRow[];
}> {
  const candidates = params.selection.selectedCompetitors.slice(0, 3);
  const bypassCache = Boolean(params.bypassCache);
  const psiStrategies: Array<"mobile" | "desktop"> = params.fullCompetitorPsi
    ? ["mobile", "desktop"]
    : ["mobile"];

  // Single batched Open PageRank call for prospect + competitors
  const oprMap = new Map<string, OpenPageRankData>();
  let oprBatchStatus: ModuleStatus = params.prospectReport.modules.openPageRank.status;

  if (candidates.length > 0) {
    const allDomains = [
      params.prospectReport.target.registrableDomain,
      ...candidates.map((c) => c.domain),
    ];
    const oprBatch = await fetchOpenPageRank(allDomains).catch((err) => ({
      status: "error" as const,
      reason: err instanceof Error ? err.message : String(err),
    }));

    if (oprBatch.status === "ok") {
      oprBatchStatus = "ok";
      for (const entry of oprBatch.entries) {
        if (entry.domain) oprMap.set(entry.domain.toLowerCase(), entry);
      }
    } else if (oprBatch.status === "skipped") {
      oprBatchStatus = "skipped";
    } else {
      oprBatchStatus = "error";
    }
  }

  const limit = pLimit(2);
  const benchmarkOne = (candidate: CompetitorCandidate) =>
    limit(async (): Promise<CompetitorBenchmarkBundle> => {
      const target = normalizeTargetUrl(candidate.sampleUrl || `https://${candidate.domain}`);
      const [browserRecon, pagespeed, sitemapAiReadiness, dnsHygiene, mdnObservatory] =
        await Promise.all([
          runBrowserRecon(target, { bypassCache }),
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
        openPageRank: oprMap.get(candidate.domain.toLowerCase()) ?? null,
      };
    });

  let bundles = await Promise.all(candidates.map(benchmarkOne));

  // Post-Recon Marketplace Safety Net: auto-promote 1 backupCandidate if a marketplace slipped through
  const marketplaceCount = bundles.filter((b) => b.isLikelyMarketplace).length;
  const backup = params.selection.backupCandidates[0];
  if (marketplaceCount > 0 && backup) {
    const replacement = await benchmarkOne(backup);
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
  };
}
