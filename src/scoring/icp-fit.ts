import { hasEntitySchema } from "../constants/schema-types.js";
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

const PARKED_PATTERNS =
  /\b(domain\s+is\s+for\s+sale|buy\s+this\s+domain|parked\s+free|coming\s+soon)\b/i;

const ENTITY_SCHEMAS = new Set([
  "Organization",
  "LocalBusiness",
  "HomeAndConstructionBusiness",
  "Plumber",
  "Electrician",
  "RoofingContractor",
  "HVACBusiness",
  "GeneralContractor",
  "Locksmith",
  "MovingCompany",
  "MedicalBusiness",
  "Dentist",
  "LegalService",
  "AutoRepair",
  "ProfessionalService",
  "Store",
]);

/**
 * Computes deterministic ICP Fit (`0-100`) calibrated for local South African service
 * businesses (trades, contractors, clinics, local providers) without requiring eCommerce or ads.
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
  const activeSocialCount =
    modules.socialActivity?.status === "ok"
      ? modules.socialActivity.data?.activeChannelsCount ?? 0
      : 0;
  const cro = modules.uxCroBrand?.status === "ok" ? modules.uxCroBrand.data?.croAudit ?? null : null;
  const discoveredPhones = modules.contactDiscovery?.data?.phones ?? [];
  const hasDirectContact =
    Boolean(cro?.hasClickToCall) || Boolean(cro?.hasWhatsAppWidget) || discoveredPhones.length > 0;
  const hasLeadForm = Boolean(cro?.hasLeadOrContactForm);

  if (
    rdap?.domainAgeYears !== null &&
    rdap?.domainAgeYears !== undefined &&
    rdap.domainAgeYears < 0.25 &&
    gbpReviews === 0 &&
    activeSocialCount === 0 &&
    !hasDirectContact &&
    !hasLeadForm
  ) {
    return {
      score: 10,
      tier: "skip",
      abilityToPaySignals: [],
      fixablePainSignals: [],
      disqualifierReason: "Domain < 3 months old with zero reviews, social, or contact signals",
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

  // 1. Established GBP presence
  if (gbpReviews >= 25) {
    score += 20;
    abilityToPaySignals.push(`Established GBP (${gbpReviews} reviews, +20)`);
  } else if (gbpReviews >= 5) {
    score += 12;
    abilityToPaySignals.push(`Active GBP (${gbpReviews} reviews, +12)`);
  }

  // 2. Direct local service contact channels
  if (hasDirectContact || hasLeadForm) {
    score += 10;
    abilityToPaySignals.push("Direct local service contact channel active (+10)");
  }

  // 3. Established business footprint
  const wb = modules.waybackHistory?.status === "ok" ? modules.waybackHistory.data : null;
  const crawl = modules.multiPageCrawl?.status === "ok" ? modules.multiPageCrawl.data : null;
  const establishedFootprint =
    (rdap?.domainAgeYears !== null && rdap?.domainAgeYears !== undefined && rdap.domainAgeYears >= 1) ||
    (wb?.capturesLast12Months ?? 0) >= 2 ||
    (crawl?.summary.pagesAudited ?? 0) >= 4;
  if (establishedFootprint) {
    score += 10;
    abilityToPaySignals.push("Established business footprint (+10)");
  }

  // 4. Active social presence
  if (activeSocialCount >= 1) {
    score += 5;
    abilityToPaySignals.push(`${activeSocialCount} active social channel(s) (+5)`);
  }

  // 5. Optional active growth spend bonus (never required)
  const ads = modules.paidAdSignals?.status === "ok" ? modules.paidAdSignals.data : null;
  const pixels = br.data?.trackingPixels ?? [];
  const hasGrowthSpend =
    (ads?.adPixels.length ?? 0) > 0 ||
    pixels.some((p) => /google ads|meta pixel|tiktok|linkedin/i.test(p)) ||
    Boolean(ads?.prospectRunningGoogleAdsOnTargetQuery);
  if (hasGrowthSpend) {
    score += 10;
    abilityToPaySignals.push("Active growth/ad spend signals (+10)");
  }

  // 6. Clear website improvement opportunity
  if (v3HealthScore.overallScore >= 25 && v3HealthScore.overallScore <= 78) {
    score += 15;
    fixablePainSignals.push(`Clear optimization upside (score ${v3HealthScore.overallScore}/100, +15)`);
  }

  // 7. High-impact conversion/speed leak
  const mobilePsi =
    modules.pagespeed.status === "ok" ? modules.pagespeed.data?.mobile?.scores.performance ?? null : null;
  const hasConversionOrSpeedLeak =
    (mobilePsi !== null && mobilePsi < 65) ||
    (cro !== null && (!cro.hasAboveFoldCtaDesktop || !cro.hasAboveFoldCtaMobile)) ||
    (!hasDirectContact && !hasLeadForm) ||
    Boolean(ads?.adSpendLeakWarning);
  if (hasConversionOrSpeedLeak) {
    score += 15;
    fixablePainSignals.push("High-impact mobile speed or conversion leak (+15)");
  }

  // 8. Local SEO / content gap
  const serpRan = input.prospectGoogleRank !== undefined;
  const weakLocalRank =
    serpRan &&
    input.prospectGoogleRank !== undefined &&
    (input.prospectGoogleRank === null || input.prospectGoogleRank > 5);
  if (weakLocalRank || (input.pageGapCount ?? 0) >= 2) {
    score += 15;
    fixablePainSignals.push("Local Google rank or commercial page gap (+15)");
  }

  // 9. Trust / email / schema gap
  const dns = modules.dnsHygiene.status === "ok" ? modules.dnsHygiene.data : null;
  const dmarcGap = dns?.dmarcStatus === "missing" || dns?.dmarcStatus === "monitoring_only";
  const entitySchemaPresent = hasEntitySchema(br.data?.schemaTypes);
  if (dmarcGap || !entitySchemaPresent) {
    score += 5;
    fixablePainSignals.push("DMARC or LocalBusiness schema gap (+5)");
  }

  const clamped = Math.min(100, score);
  const tier: IcpTier =
    clamped >= 65 ? "hot" : clamped >= 45 ? "warm" : clamped >= 25 ? "cold" : "skip";

  return {
    score: clamped,
    tier,
    abilityToPaySignals,
    fixablePainSignals,
  };
}

export function computeIcpFitFromReport(report: {
  stage1: { modules: Stage1Modules };
  v3HealthScore?: V3HealthScoreBreakdown;
  stage2?: {
    brandReputation?: {
      status?: string;
      data?: { prospectGbp?: { reviewCount?: number | null } | null } | null;
    };
    selection?: { prospectRanks?: { googleRank?: number | null } };
  };
  stage3?: { pageGapDiff?: { gaps?: unknown[] } };
}): IcpFitResult {
  if (!report.v3HealthScore) {
    return {
      score: 50,
      tier: "warm",
      abilityToPaySignals: [],
      fixablePainSignals: [],
    };
  }
  const brRep = report.stage2?.brandReputation;
  const normalizedBrandRep: ModuleResult<BrandReputationData> | undefined =
    brRep && brRep.status === "ok" && brRep.data
      ? ({
          source: "brandReputation",
          status: "ok",
          data: {
            prospectGbp: {
              reviewCount: brRep.data.prospectGbp?.reviewCount ?? 0,
            },
          } as BrandReputationData,
          fetchedAt: "",
          durationMs: 0,
          fromCache: false,
        })
      : undefined;
  return computeIcpFit({
    modules: report.stage1.modules,
    v3HealthScore: report.v3HealthScore,
    brandReputation: normalizedBrandRep,
    pageGapCount: report.stage3?.pageGapDiff?.gaps?.length ?? 0,
    prospectGoogleRank: report.stage2?.selection?.prospectRanks?.googleRank,
  });
}
