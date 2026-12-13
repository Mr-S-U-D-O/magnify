import type {
  ExcludedSignal,
  HealthScoreBreakdown,
  ModuleResult,
  PillarKey,
  PillarScore,
  Stage1Modules,
} from "../types/audit.js";

const BASE_WEIGHTS: Record<PillarKey, { label: string; weight: number }> = {
  speedAndCwv: { label: "Speed & Core Web Vitals", weight: 30 },
  onPageTechnicalSeo: { label: "On-Page & Technical SEO", weight: 25 },
  securityAndEmail: { label: "Security & Email Hygiene", weight: 15 },
  authorityAndFreshness: { label: "Authority & Freshness", weight: 15 },
  aiSearchReadiness: { label: "AI Search Readiness", weight: 15 },
};

const MDN_GRADE_SCORES: Record<string, number> = {
  "A+": 100,
  A: 95,
  "A-": 90,
  "B+": 85,
  B: 80,
  "B-": 75,
  "C+": 70,
  C: 65,
  "C-": 60,
  "D+": 50,
  D: 45,
  "D-": 40,
  F: 20,
};

function clamp100(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

function trackExclusion(
  mod: ModuleResult<unknown>,
  excluded: ExcludedSignal[],
): void {
  if (mod.status !== "ok") {
    excluded.push({
      source: mod.source,
      status: mod.status,
      reason: mod.reason ?? `Module returned status "${mod.status}"`,
    });
  }
}

function scoreSpeedAndCwv(modules: Stage1Modules): {
  included: boolean;
  score: number | null;
  reasons: string[];
} {
  const psi = modules.pagespeed;
  const crux = modules.crux;

  if (psi.status !== "ok" || !psi.data?.mobile) {
    return {
      included: false,
      score: null,
      reasons: [`Excluded: Mobile PageSpeed unavailable (${psi.status})`],
    };
  }

  const reasons: string[] = [];
  let score = psi.data.mobile.scores.performance ?? 50;
  reasons.push(`Mobile PSI Performance: ${score}/100`);

  if (crux.status === "ok" && crux.data) {
    const ratings = [crux.data.lcp.rating, crux.data.inp.rating, crux.data.cls.rating];
    const goodCount = ratings.filter((r) => r === "good").length;
    const poorCount = ratings.filter((r) => r === "poor").length;
    if (goodCount === 3) {
      score += 10;
      reasons.push("CrUX field vitals: all 3 good (+10)");
    } else if (poorCount > 0) {
      const penalty = poorCount * 5;
      score -= penalty;
      reasons.push(`CrUX field vitals: ${poorCount} poor (-${penalty})`);
    }
  } else {
    reasons.push(`CrUX field data ${crux.status} (scored on Lab PSI only)`);
  }

  return { included: true, score: clamp100(score), reasons };
}

function scoreOnPageTechnicalSeo(modules: Stage1Modules): {
  included: boolean;
  score: number | null;
  reasons: string[];
} {
  const br = modules.browserRecon;
  if (br.status !== "ok" || !br.data) {
    return {
      included: false,
      score: null,
      reasons: [`Excluded: Browser DOM recon unavailable (${br.status})`],
    };
  }

  const d = br.data;
  const reasons: string[] = [];
  let score = 0;

  if (d.title && d.titleLength >= 20 && d.titleLength <= 65) {
    score += 20;
    reasons.push(`Title length optimal (${d.titleLength} chars)`);
  } else if (d.title) {
    score += 10;
    reasons.push(`Title present but suboptimal length (${d.titleLength} chars)`);
  } else {
    reasons.push("Missing <title> tag");
  }

  if (d.metaDescription && d.metaDescriptionLength >= 70 && d.metaDescriptionLength <= 165) {
    score += 15;
    reasons.push(`Meta description optimal (${d.metaDescriptionLength} chars)`);
  } else if (d.metaDescription) {
    score += 8;
    reasons.push(`Meta description suboptimal (${d.metaDescriptionLength} chars)`);
  } else {
    reasons.push("Missing meta description");
  }

  if (d.h1Count === 1) {
    score += 20;
    reasons.push("Single H1 present");
  } else if (d.h1Count > 1) {
    score += 10;
    reasons.push(`Multiple H1 tags (${d.h1Count})`);
  } else {
    reasons.push("Missing H1 tag");
  }

  if (d.hasViewportMeta) {
    score += 15;
    reasons.push("Mobile viewport meta present");
  } else {
    reasons.push("Missing mobile viewport meta");
  }

  if (d.schemaTypes.length > 0) {
    score += 15;
    reasons.push(`JSON-LD schema detected (${d.schemaTypes.slice(0, 3).join(", ")})`);
  } else {
    reasons.push("No JSON-LD structured data detected");
  }

  if (modules.sitemapAiReadiness.status === "ok" && modules.sitemapAiReadiness.data) {
    if (modules.sitemapAiReadiness.data.sitemapFound) {
      score += 15;
      reasons.push("XML sitemap found");
    } else {
      reasons.push("No XML sitemap found");
    }
  } else {
    // Re-scale out of 85 if sitemap module didn't complete
    score = Math.round((score / 85) * 100);
  }

  return { included: true, score: clamp100(score), reasons };
}

function scoreSecurityAndEmail(modules: Stage1Modules): {
  included: boolean;
  score: number | null;
  activeBaseWeight: number;
  reasons: string[];
} {
  const mdn = modules.mdnObservatory;
  const dns = modules.dnsHygiene;

  const hasMdn = mdn.status === "ok" && mdn.data !== null;
  const hasDns = dns.status === "ok" && dns.data !== null;

  if (!hasMdn && !hasDns) {
    return {
      included: false,
      score: null,
      activeBaseWeight: 0,
      reasons: [`Excluded: Security & DNS unavailable (${mdn.status}, ${dns.status})`],
    };
  }

  const reasons: string[] = [];
  let totalPoints = 0;
  let maxPoints = 0;

  if (hasMdn && mdn.data) {
    const mdnScore = MDN_GRADE_SCORES[mdn.data.grade] ?? 50;
    totalPoints += mdnScore * 0.5;
    maxPoints += 50;
    reasons.push(`MDN Observatory grade: ${mdn.data.grade}`);
  }

  let dmarcDeduction = 0;
  if (hasDns && dns.data) {
    maxPoints += 50;
    if (dns.data.spfStatus === "valid") {
      totalPoints += 50;
      reasons.push("SPF record valid");
    } else {
      reasons.push(`SPF status: ${dns.data.spfStatus}`);
    }

    if (dns.data.dmarcStatus === "enforced") {
      reasons.push("DMARC enforced (quarantine/reject)");
    } else if (dns.data.dmarcStatus === "monitoring_only") {
      dmarcDeduction = 15;
      reasons.push("DMARC monitoring only (p=none, -15)");
    } else {
      dmarcDeduction = 30;
      reasons.push("DMARC record missing (-30)");
    }
  }

  const baseScore = maxPoints > 0 ? (totalPoints / maxPoints) * 100 : 0;
  const subRatio = (hasMdn ? 0.5 : 0) + (hasDns ? 0.5 : 0);
  return {
    included: true,
    score: clamp100(baseScore - dmarcDeduction),
    activeBaseWeight: Number((BASE_WEIGHTS.securityAndEmail.weight * subRatio).toFixed(2)),
    reasons,
  };
}

function scoreAuthorityAndFreshness(modules: Stage1Modules): {
  included: boolean;
  score: number | null;
  activeBaseWeight: number;
  reasons: string[];
} {
  const opr = modules.openPageRank;
  const sm = modules.sitemapAiReadiness;

  const hasOpr = opr.status === "ok" && opr.data !== null;
  const hasFreshness =
    sm.status === "ok" && sm.data !== null && sm.data.daysSinceLastUpdate !== null;

  if (!hasOpr && !hasFreshness) {
    return {
      included: false,
      score: null,
      activeBaseWeight: 0,
      reasons: [`Excluded: Authority & freshness unavailable (${opr.status}, ${sm.status})`],
    };
  }

  const reasons: string[] = [];
  let totalPoints = 0;
  let maxPoints = 0;

  // Internal sub-weights: Open PageRank 60% / Sitemap Freshness 40%
  if (hasOpr && opr.data) {
    maxPoints += 60;
    // Open PageRank is 0-10; 6.0+ is strong for local/SMB
    const oprScaled = Math.min(100, (opr.data.pageRankDecimal / 6) * 100);
    totalPoints += oprScaled * 0.6;
    reasons.push(`Open PageRank: ${opr.data.pageRankDecimal.toFixed(2)}/10`);
  } else {
    reasons.push(`Open PageRank unavailable (${opr.status}) — capped at 40% freshness sub-weight`);
  }

  if (hasFreshness && sm.data && sm.data.daysSinceLastUpdate !== null) {
    maxPoints += 40;
    const days = sm.data.daysSinceLastUpdate;
    let freshScore = 20;
    if (days <= 30) freshScore = 100;
    else if (days <= 90) freshScore = 80;
    else if (days <= 180) freshScore = 60;
    else if (days <= 365) freshScore = 40;
    totalPoints += freshScore * 0.4;
    reasons.push(`Sitemap last updated ${days} day(s) ago`);
  }

  const finalScore = maxPoints > 0 ? Math.round((totalPoints / maxPoints) * 100) : 0;
  const subRatio = (hasOpr ? 0.6 : 0) + (hasFreshness ? 0.4 : 0);
  return {
    included: true,
    score: clamp100(finalScore),
    activeBaseWeight: Number((BASE_WEIGHTS.authorityAndFreshness.weight * subRatio).toFixed(2)),
    reasons,
  };
}

function scoreAiSearchReadiness(modules: Stage1Modules): {
  included: boolean;
  score: number | null;
  activeBaseWeight: number;
  reasons: string[];
} {
  const br = modules.browserRecon;
  const sm = modules.sitemapAiReadiness;

  const hasBr = br.status === "ok" && br.data !== null;
  const hasSm = sm.status === "ok" && sm.data !== null;

  if (!hasBr && !hasSm) {
    return {
      included: false,
      score: null,
      activeBaseWeight: 0,
      reasons: [`Excluded: AI Search signals unavailable (${br.status}, ${sm.status})`],
    };
  }

  const reasons: string[] = [];
  let score = 100;

  if (hasBr && br.data) {
    const entitySchemas = new Set([
      "LocalBusiness",
      "Organization",
      "ProfessionalService",
    ]);
    const matchedEntity = br.data.schemaTypes.filter((t) => entitySchemas.has(t));
    if (matchedEntity.length > 0) {
      reasons.push(`Entity schema present (${matchedEntity.join(", ")})`);
    } else if (br.data.schemaTypes.length > 0) {
      score -= 35;
      reasons.push(`Missing LocalBusiness/Organization schema (-35; found ${br.data.schemaTypes.join(", ")})`);
    } else {
      score -= 35;
      reasons.push("Missing LocalBusiness/Organization JSON-LD schema (-35)");
    }
  }

  if (hasSm && sm.data) {
    if (sm.data.aiBotPolicy.allBlockedCount === 0) {
      reasons.push("AI crawlers allowed in robots.txt");
    } else {
      const botPenalty = Math.min(40, sm.data.aiBotPolicy.allBlockedCount * 10);
      score -= botPenalty;
      reasons.push(`${sm.data.aiBotPolicy.allBlockedCount} AI bot(s) blocked in robots.txt (-${botPenalty})`);
    }

    if (sm.data.hasLlmsTxt) {
      reasons.push("/llms.txt present");
    } else {
      score -= 15;
      reasons.push("/llms.txt not found (-15)");
    }
  }

  const subRatio = (hasBr ? 0.5 : 0) + (hasSm ? 0.5 : 0);
  return {
    included: true,
    score: clamp100(score),
    activeBaseWeight: Number((BASE_WEIGHTS.aiSearchReadiness.weight * subRatio).toFixed(2)),
    reasons,
  };
}

/**
 * Computes a transparent 0–100 Health Score across 5 weighted pillars,
 * dynamically re-normalizing weights when any source is blocked, skipped, or timed out.
 */
export function computeHealthScore(modules: Stage1Modules): HealthScoreBreakdown {
  const excludedSignals: ExcludedSignal[] = [];
  for (const mod of Object.values(modules)) {
    trackExclusion(mod, excludedSignals);
  }

  const rawPillars: Record<
    PillarKey,
    { included: boolean; score: number | null; activeBaseWeight?: number; reasons: string[] }
  > = {
    speedAndCwv: scoreSpeedAndCwv(modules),
    onPageTechnicalSeo: scoreOnPageTechnicalSeo(modules),
    securityAndEmail: scoreSecurityAndEmail(modules),
    authorityAndFreshness: scoreAuthorityAndFreshness(modules),
    aiSearchReadiness: scoreAiSearchReadiness(modules),
  };

  let availableWeight = 0;
  for (const [key, res] of Object.entries(rawPillars) as Array<
    [PillarKey, { included: boolean; score: number | null; activeBaseWeight?: number; reasons: string[] }]
  >) {
    if (res.included && res.score !== null) {
      availableWeight += res.activeBaseWeight ?? BASE_WEIGHTS[key].weight;
    }
  }

  const pillarScores = {} as Record<PillarKey, PillarScore>;
  let weightedSum = 0;

  for (const [key, res] of Object.entries(rawPillars) as Array<
    [PillarKey, { included: boolean; score: number | null; activeBaseWeight?: number; reasons: string[] }]
  >) {
    const baseWeight = BASE_WEIGHTS[key].weight;
    const pillarContrib = res.activeBaseWeight ?? baseWeight;
    const effectiveWeight =
      res.included && availableWeight > 0
        ? Number(((pillarContrib / availableWeight) * 100).toFixed(1))
        : 0;

    if (res.included && res.score !== null && availableWeight > 0) {
      weightedSum += res.score * (pillarContrib / availableWeight);
    }

    pillarScores[key] = {
      key,
      label: BASE_WEIGHTS[key].label,
      baseWeight,
      effectiveWeight,
      score: res.score,
      included: res.included,
      reasons: res.reasons,
    };
  }

  const confidence: "high" | "medium" | "low" =
    availableWeight >= 80 ? "high" : availableWeight >= 50 ? "medium" : "low";

  return {
    overallScore: availableWeight > 0 ? clamp100(weightedSum) : 0,
    confidence,
    availableWeightPercent: Number(availableWeight.toFixed(1)),
    pillarScores,
    excludedSignals,
  };
}
