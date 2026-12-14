import type {
  BrandReputationData,
  ModuleResult,
  Stage1Modules,
  V3HealthScoreBreakdown,
} from "../types/audit.js";

export type IcpTier = "hot" | "warm" | "cold" | "skip";

export interface IcpFitInput {
  modules: Stage1Modules;
  v3HealthScore: V3HealthScoreBreakdown;
  brandReputation?: ModuleResult<BrandReputationData>;
  pageGapCount?: number;
  prospectGoogleRank?: number | null;
}

export interface IcpFitResult {
  score: number;
  tier: IcpTier;
  abilityToPaySignals: string[];
  fixablePainSignals: string[];
  disqualifierReason?: string;
}

const PARKED_PATTERNS = /\b(domain\s+is\s+for\s+sale|buy\s+this\s+domain|parked\s+free|coming\s+soon)\b/i;

/**
 * Computes deterministic ICP Fit (`0-100`) separately from website health:
 * a business actively spending on ads or eCommerce with a leaky/slow site
 * scores `hot`, whereas an unreachable/parked/brand-new empty domain is `skip`.
 */
export function computeIcpFit(input: IcpFitInput): IcpFitResult {
  const { modules, v3HealthScore } = input;
  const br = modules.browserRecon;

  if (br.status === "error" || br.status === "timeout") {
    return {
      score: 0,
      tier: "skip",
      abilityToPaySignals: [],
      fixablePainSignals: [],
      disqualifierReason: `Target unreachable (${br.status}${br.reason ? `: ${br.reason}` : ""})`,
    };
  }

  if (br.status === "ok" && br.data?.title && PARKED_PATTERNS.test(br.data.title)) {
    return {
      score: 0,
      tier: "skip",
      abilityToPaySignals: [],
      fixablePainSignals: [],
      disqualifierReason: "Domain appears parked or for sale",
    };
  }

  const rdap = modules.rdap.status === "ok" ? modules.rdap.data : null;
  const gbpReviews =
    input.brandReputation?.status === "ok"
      ? input.brandReputation.data?.prospectGbp.reviewCount ?? 0
      : 0;
  const socialCount =
    modules.socialActivity?.status === "ok"
      ? modules.socialActivity.data?.activeChannelsCount ?? 0
      : 0;

  if (
    rdap?.domainAgeYears !== null &&
    rdap?.domainAgeYears !== undefined &&
    rdap.domainAgeYears < 0.25 &&
    gbpReviews === 0 &&
    socialCount === 0 &&
    (br.data?.trackingPixels.length ?? 0) === 0
  ) {
    return {
      score: 10,
      tier: "skip",
      abilityToPaySignals: [],
      fixablePainSignals: [],
      disqualifierReason: "Domain < 3 months old with zero reviews, social or tracking signals",
    };
  }

  if (
    v3HealthScore.overallScore >= 90 &&
    input.prospectGoogleRank !== null &&
    input.prospectGoogleRank !== undefined &&
    input.prospectGoogleRank <= 3
  ) {
    return {
      score: 20,
      tier: "skip",
      abilityToPaySignals: [],
      fixablePainSignals: [],
      disqualifierReason: "Site already scores >=90 and ranks top 3 on Google",
    };
  }

  const abilityToPaySignals: string[] = [];
  const fixablePainSignals: string[] = [];
  let score = 0;

  const ads = modules.paidAdSignals?.status === "ok" ? modules.paidAdSignals.data : null;
  const pixels = br.data?.trackingPixels ?? [];
  const hasAdPixels =
    (ads?.adPixels.length ?? 0) > 0 ||
    pixels.some((p) => /google ads|meta pixel|tiktok|linkedin/i.test(p));
  if (hasAdPixels) {
    score += 25;
    abilityToPaySignals.push("Active ad tracking pixels installed (+25)");
  }

  if (ads?.prospectRunningGoogleAdsOnTargetQuery) {
    score += 15;
    abilityToPaySignals.push("Running live Google Search ads (+15)");
  }

  const cms = br.data?.cmsAndStack ?? [];
  const isEcom =
    cms.some((c) => /shopify|woocommerce|magento|bigcommerce/i.test(c)) ||
    (br.data?.schemaTypes.includes("Product") ?? false);
  if (isEcom) {
    score += 15;
    abilityToPaySignals.push("Active eCommerce stack (+15)");
  }

  if (gbpReviews >= 10) {
    score += 15;
    abilityToPaySignals.push(`Verified Google Business Profile (${gbpReviews} reviews, +15)`);
  }

  const wb = modules.waybackHistory?.status === "ok" ? modules.waybackHistory.data : null;
  if ((wb?.capturesLast12Months ?? 0) >= 2) {
    score += 10;
    abilityToPaySignals.push("Active historical site updates (+10)");
  }

  const crawl = modules.multiPageCrawl?.status === "ok" ? modules.multiPageCrawl.data : null;
  if ((crawl?.summary.pagesAudited ?? 0) >= 5) {
    score += 10;
    abilityToPaySignals.push("Multi-page commercial site footprint (+10)");
  }

  // Fixable pain signals
  if (ads?.adSpendLeakWarning) {
    score += 20;
    fixablePainSignals.push("Paid traffic hitting slow/unoptimized landing page (+20)");
  }

  if (v3HealthScore.overallScore >= 30 && v3HealthScore.overallScore <= 72) {
    score += 15;
    fixablePainSignals.push(`Clear optimization upside (score ${v3HealthScore.overallScore}/100, +15)`);
  }

  const dns = modules.dnsHygiene.status === "ok" ? modules.dnsHygiene.data : null;
  if (dns?.dmarcStatus === "missing") {
    score += 10;
    fixablePainSignals.push("Missing DMARC email protection (+10)");
  }

  if ((input.pageGapCount ?? 0) >= 3) {
    score += 10;
    fixablePainSignals.push(`Missing ${input.pageGapCount} commercial rival pages (+10)`);
  }

  const clamped = Math.min(100, score);
  const tier: IcpTier =
    clamped >= 70 ? "hot" : clamped >= 50 ? "warm" : clamped >= 25 ? "cold" : "skip";

  return {
    score: clamped,
    tier,
    abilityToPaySignals,
    fixablePainSignals,
  };
}
