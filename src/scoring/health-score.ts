import { resolveEffectiveSpeedProfile } from "../analysis/speed-waterfall.js";
import { ENTITY_SCHEMA_TYPES } from "../constants/schema-types.js";
import type {
  BrandReputationData,
  ExcludedSignal,
  HealthScoreBreakdown,
  ModuleResult,
  PillarKey,
  PillarScore,
  Stage1Modules,
  V3HealthScoreBreakdown,
  V3PillarKey,
  V3PillarScore,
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
  const effective = resolveEffectiveSpeedProfile(modules);
  if (effective.source === "unavailable" || effective.effectiveScore === null) {
    return {
      included: false,
      score: null,
      reasons: [
        `Excluded: Mobile speed unavailable (PSI ${modules.pagespeed.status}, CrUX ${modules.crux.status})`,
      ],
    };
  }

  const reasons: string[] = [];
  let score = effective.effectiveScore;

  if (effective.source === "pagespeed_and_crux") {
    reasons.push(`Mobile PSI Performance: ${score}/100`);
    const crux = modules.crux;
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
    }
  } else if (effective.source === "crux_field") {
    reasons.push(
      `Scored from Chrome real-user mobile LCP (${effective.mobileLcpDisplay}, ${effective.lcpRating}) — PageSpeed Lab ${modules.pagespeed.status}`,
    );
  } else if (effective.source === "pagespeed_lab") {
    reasons.push(`Mobile PSI Performance: ${score}/100`);
    reasons.push(`CrUX field data ${modules.crux.status} (scored on Lab PSI only)`);
  } else if (effective.source === "playwright_live") {
    reasons.push(
      `Scored from live browser load check (${effective.mobileLcpDisplay}) — PSI & CrUX unavailable`,
    );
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
  } else if (modules.browserRecon.status === "ok" && modules.browserRecon.data) {
    // Conservative header-based fallback when MDN is 429/unavailable so 429 never inflates score
    const hdr = modules.browserRecon.data.headers;
    const isHttps = modules.browserRecon.data.finalUrl.startsWith("https://");
    const fallbackScore =
      (isHttps ? 20 : 0) +
      (hdr.strictTransportSecurity ? 20 : 0) +
      (hdr.contentSecurityPolicy ? 20 : 0);
    totalPoints += fallbackScore * 0.5;
    maxPoints += 50;
    reasons.push(
      `MDN Observatory unavailable (${mdn.status}) — conservative header check (${fallbackScore}/100)`,
    );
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

  const hasBrHeadersFallback =
    !hasMdn && modules.browserRecon.status === "ok" && modules.browserRecon.data !== null;
  const baseScore = maxPoints > 0 ? (totalPoints / maxPoints) * 100 : 0;
  const subRatio = (hasMdn || hasBrHeadersFallback ? 0.5 : 0) + (hasDns ? 0.5 : 0);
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

  const rawFinalScore = maxPoints > 0 ? Math.round((totalPoints / maxPoints) * 100) : 0;
  // Cap standalone sitemap-only authority at 65 so missing OPR never inflates pillar to 100
  const finalScore = !hasOpr && hasFreshness ? Math.min(65, rawFinalScore) : rawFinalScore;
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
    const matchedEntity = br.data.schemaTypes.filter((t) => ENTITY_SCHEMA_TYPES.has(t));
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
    if (mod) trackExclusion(mod as ModuleResult<unknown>, excludedSignals);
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

// ============================================================================
// V3.0 6-Pillar Client-Facing Health Score (ADR-020)
// ============================================================================

const V3_BASE_WEIGHTS: Record<V3PillarKey, { label: string; weight: number }> = {
  speedAndMobile: { label: "Website Speed & Mobile Experience", weight: 20 },
  uxAndConversion: { label: "UX, Interface & Conversion Readiness", weight: 20 },
  searchAndMultiPageSeo: { label: "Search Visibility & Multi-Page SEO", weight: 20 },
  onlineActivityBrandSocial: { label: "Online Activity, Brand & Social Footprint", weight: 15 },
  authorityAndCompetitive: { label: "Authority & Competitive Standing", weight: 10 },
  securityEmailAiReadiness: { label: "Security, Email Deliverability & AI Readiness", weight: 15 },
};

export interface V3HealthScoreInput {
  modules: Stage1Modules;
  brandReputation?: ModuleResult<BrandReputationData>;
  prospectGoogleRank?: number | null;
  prospectBingRank?: number | null;
  pageGapCount?: number | null;
}

function scoreUxAndConversion(modules: Stage1Modules): {
  included: boolean;
  score: number | null;
  reasons: string[];
} {
  const ux = modules.uxCroBrand;
  if (!ux || ux.status !== "ok" || !ux.data) {
    return {
      included: false,
      score: null,
      reasons: [`Excluded: UX/CRO audit unavailable (${ux?.status ?? "skipped"})`],
    };
  }

  const { croAudit: cro, accessibility: a11y } = ux.data;
  const reasons: string[] = [];
  let score = 100;

  if (!cro.hasAboveFoldCtaDesktop) {
    score -= 15;
    reasons.push("Missing clear above-the-fold CTA on desktop (-15)");
  }
  if (!cro.hasAboveFoldCtaMobile) {
    score -= 15;
    reasons.push("Missing clear above-the-fold CTA on mobile (-15)");
  }
  if (!cro.hasClickToCall && !cro.hasWhatsAppWidget && !cro.hasLeadOrContactForm) {
    score -= 20;
    reasons.push("No click-to-call, WhatsApp, or lead form detected (-20)");
  } else if (!cro.hasWhatsAppWidget && !cro.hasClickToCall) {
    score -= 8;
    reasons.push("No direct phone or WhatsApp quick-contact link (-8)");
  }
  if (!cro.hasTrustSignals) {
    score -= 10;
    reasons.push("No visible trust signals, reviews, or badges (-10)");
  }
  if (cro.mobileHorizontalOverflow) {
    score -= 15;
    reasons.push("Mobile horizontal overflow detected at 390px (-15)");
  }
  if (cro.smallTapTargetsCount > 3) {
    score -= 8;
    reasons.push(`${cro.smallTapTargetsCount} cramped mobile tap targets (-8)`);
  }
  if (cro.brokenImagesCount > 0) {
    score -= 12;
    reasons.push(`${cro.brokenImagesCount} broken visible image(s) (-12)`);
  }
  if (a11y.criticalCount > 0) {
    const pen = Math.min(15, a11y.criticalCount * 5);
    score -= pen;
    reasons.push(`${a11y.criticalCount} critical WCAG accessibility violation(s) (-${pen})`);
  } else if (a11y.seriousCount > 2) {
    score -= 6;
    reasons.push(`${a11y.seriousCount} serious WCAG usability issues (-6)`);
  }

  if (reasons.length === 0) {
    reasons.push("Strong above-the-fold CTAs, mobile layout, and conversion readiness");
  }

  return { included: true, score: clamp100(score), reasons };
}

function scoreSearchAndMultiPageSeo(input: V3HealthScoreInput): {
  included: boolean;
  score: number | null;
  activeBaseWeight: number;
  reasons: string[];
} {
  const baseOnPage = scoreOnPageTechnicalSeo(input.modules);
  const crawl = input.modules.multiPageCrawl;
  const reasons: string[] = [...baseOnPage.reasons];

  let totalSubScore = 0;
  let subWeight = 0;

  if (baseOnPage.included && baseOnPage.score !== null) {
    totalSubScore += baseOnPage.score * 0.5;
    subWeight += 0.5;
  }

  if (crawl && crawl.status === "ok" && crawl.data) {
    const s = crawl.data.summary;
    let crawlScore = 100;
    if (s.brokenPagesCount > 0) {
      const pen = Math.min(35, s.brokenPagesCount * 15);
      crawlScore -= pen;
      reasons.push(`${s.brokenPagesCount} broken page(s) in multi-page crawl (-${pen})`);
    }
    if (s.thinContentPages.length > 0) {
      const pen = Math.min(20, s.thinContentPages.length * 7);
      crawlScore -= pen;
      reasons.push(`${s.thinContentPages.length} thin content page(s) < 250 words (-${pen})`);
    }
    if (s.duplicateTitleGroups.length > 0) {
      crawlScore -= 10;
      reasons.push(`${s.duplicateTitleGroups.length} duplicate title group(s) (-10)`);
    }
    if (s.totalImgsMissingAlt > 3) {
      crawlScore -= 10;
      reasons.push(`${s.totalImgsMissingAlt} images missing alt text (-10)`);
    }
    if (s.missingOgShareCardPagesCount > 0) {
      crawlScore -= 5;
      reasons.push(`${s.missingOgShareCardPagesCount} page(s) missing Open Graph share card (-5)`);
    }
    totalSubScore += clamp100(crawlScore) * 0.3;
    subWeight += 0.3;
  }

  if (input.prospectGoogleRank !== undefined) {
    let rankScore = 25;
    if (input.prospectGoogleRank !== null) {
      if (input.prospectGoogleRank <= 3) rankScore = 100;
      else if (input.prospectGoogleRank <= 10) rankScore = 75;
      else if (input.prospectGoogleRank <= 20) rankScore = 50;
      reasons.push(`Google target keyword rank #${input.prospectGoogleRank}`);
    } else {
      reasons.push("Not ranking in Google Top 20 for target keyword");
    }
    totalSubScore += rankScore * 0.2;
    subWeight += 0.2;
  }

  if (subWeight === 0) {
    return {
      included: false,
      score: null,
      activeBaseWeight: 0,
      reasons: ["Excluded: On-page, crawl, and SERP signals unavailable"],
    };
  }

  return {
    included: true,
    score: clamp100(totalSubScore / subWeight),
    activeBaseWeight: Number((V3_BASE_WEIGHTS.searchAndMultiPageSeo.weight * subWeight).toFixed(2)),
    reasons,
  };
}

function scoreOnlineActivityBrandSocial(input: V3HealthScoreInput): {
  included: boolean;
  score: number | null;
  activeBaseWeight: number;
  reasons: string[];
} {
  const brand = input.brandReputation;
  const social = input.modules.socialActivity;
  const wayback = input.modules.waybackHistory;
  const ads = input.modules.paidAdSignals;
  const reasons: string[] = [];

  let weighted = 0;
  let subWeight = 0;

  if (social && social.status === "ok" && social.data) {
    let sScore = Math.min(100, 35 + social.data.activeChannelsCount * 15);
    if (social.data.brokenSocialLinks.length > 0) {
      sScore -= 25;
      reasons.push(`${social.data.brokenSocialLinks.length} broken social footer link(s)`);
    } else {
      reasons.push(`${social.data.activeChannelsCount} active social channel(s)`);
    }
    weighted += clamp100(sScore) * 0.35;
    subWeight += 0.35;
  }

  if (brand && brand.status === "ok" && brand.data) {
    let bScore = 40;
    if (brand.data.brandSerpOwnership.holdsRank1) bScore += 25;
    if (brand.data.prospectGbp.found) bScore += 15;
    if ((brand.data.prospectGbp.reviewCount ?? 0) >= 10) bScore += 20;
    else if ((brand.data.prospectGbp.reviewCount ?? 0) > 0) bScore += 10;
    reasons.push(
      brand.data.prospectGbp.found
        ? `GBP found (${brand.data.prospectGbp.rating ?? "N/A"}★, ${brand.data.prospectGbp.reviewCount ?? 0} reviews)`
        : "No Google Business Profile / Knowledge Panel found on Brand SERP",
    );
    weighted += clamp100(bScore) * 0.35;
    subWeight += 0.35;
  }

  if (wayback && wayback.status === "ok" && wayback.data) {
    const c12 = wayback.data.capturesLast12Months;
    const wScore = c12 >= 6 ? 90 : c12 >= 2 ? 70 : 45;
    reasons.push(`Wayback activity: ${c12} captures in last 12 months`);
    weighted += wScore * 0.15;
    subWeight += 0.15;
  }

  if (ads && ads.status === "ok" && ads.data) {
    const aScore = ads.data.adSpendLeakWarning ? 35 : 85;
    if (ads.data.adSpendLeakWarning) {
      reasons.push("Ad spend leak warning: paid pixels active on slow/low-CTA page");
    }
    weighted += aScore * 0.15;
    subWeight += 0.15;
  }

  if (subWeight === 0) {
    return {
      included: false,
      score: null,
      activeBaseWeight: 0,
      reasons: ["Excluded: Brand, social, and activity signals unavailable"],
    };
  }

  return {
    included: true,
    score: clamp100(weighted / subWeight),
    activeBaseWeight: Number((V3_BASE_WEIGHTS.onlineActivityBrandSocial.weight * subWeight).toFixed(2)),
    reasons,
  };
}

export function computeV3HealthScore(input: V3HealthScoreInput): V3HealthScoreBreakdown {
  const excludedSignals: ExcludedSignal[] = [];
  for (const mod of Object.values(input.modules)) {
    if (mod) trackExclusion(mod as ModuleResult<unknown>, excludedSignals);
  }
  if (input.brandReputation) {
    trackExclusion(input.brandReputation as ModuleResult<unknown>, excludedSignals);
  }

  const speedRes = scoreSpeedAndCwv(input.modules);
  const uxRes = scoreUxAndConversion(input.modules);
  const seoRes = scoreSearchAndMultiPageSeo(input);
  const activityRes = scoreOnlineActivityBrandSocial(input);
  const authBase = scoreAuthorityAndFreshness(input.modules);
  const secBase = scoreSecurityAndEmail(input.modules);
  const aiBase = scoreAiSearchReadiness(input.modules);

  // Combine Security & Email + AI Readiness into 15% pillar proportionally
  let secAiIncluded = false;
  let secAiScore: number | null = null;
  let secAiWeight = 0;
  const secAiReasons: string[] = [];
  const secRatio = secBase.activeBaseWeight / BASE_WEIGHTS.securityAndEmail.weight;
  const aiRatio = aiBase.activeBaseWeight / BASE_WEIGHTS.aiSearchReadiness.weight;
  if (secBase.included && secBase.score !== null && aiBase.included && aiBase.score !== null) {
    secAiIncluded = true;
    const combinedRatio = secRatio * 0.6 + aiRatio * 0.4;
    secAiScore =
      combinedRatio > 0
        ? clamp100((secBase.score * secRatio * 0.6 + aiBase.score * aiRatio * 0.4) / combinedRatio)
        : 0;
    secAiWeight = Number((V3_BASE_WEIGHTS.securityEmailAiReadiness.weight * combinedRatio).toFixed(2));
    secAiReasons.push(...secBase.reasons, ...aiBase.reasons);
  } else if (secBase.included && secBase.score !== null) {
    secAiIncluded = true;
    secAiScore = secBase.score;
    secAiWeight = Number((V3_BASE_WEIGHTS.securityEmailAiReadiness.weight * (secRatio * 0.6)).toFixed(2));
    secAiReasons.push(...secBase.reasons);
  } else if (aiBase.included && aiBase.score !== null) {
    secAiIncluded = true;
    secAiScore = aiBase.score;
    secAiWeight = Number((V3_BASE_WEIGHTS.securityEmailAiReadiness.weight * (aiRatio * 0.4)).toFixed(2));
    secAiReasons.push(...aiBase.reasons);
  } else {
    secAiReasons.push("Excluded: Security, DNS, and AI readiness signals unavailable");
  }

  const rawPillars: Record<
    V3PillarKey,
    { included: boolean; score: number | null; activeBaseWeight?: number; reasons: string[] }
  > = {
    speedAndMobile: speedRes,
    uxAndConversion: uxRes,
    searchAndMultiPageSeo: seoRes,
    onlineActivityBrandSocial: activityRes,
    authorityAndCompetitive: {
      included: authBase.included,
      score: authBase.score,
      activeBaseWeight: Number(
        (
          (authBase.activeBaseWeight / BASE_WEIGHTS.authorityAndFreshness.weight) *
          V3_BASE_WEIGHTS.authorityAndCompetitive.weight
        ).toFixed(2),
      ),
      reasons: authBase.reasons,
    },
    securityEmailAiReadiness: {
      included: secAiIncluded,
      score: secAiScore,
      activeBaseWeight: Number(secAiWeight.toFixed(2)),
      reasons: secAiReasons,
    },
  };

  let availableWeight = 0;
  for (const [key, res] of Object.entries(rawPillars) as Array<
    [V3PillarKey, { included: boolean; score: number | null; activeBaseWeight?: number; reasons: string[] }]
  >) {
    if (res.included && res.score !== null) {
      availableWeight += res.activeBaseWeight ?? V3_BASE_WEIGHTS[key].weight;
    }
  }

  const pillarScores = {} as Record<V3PillarKey, V3PillarScore>;
  let weightedSum = 0;

  for (const [key, res] of Object.entries(rawPillars) as Array<
    [V3PillarKey, { included: boolean; score: number | null; activeBaseWeight?: number; reasons: string[] }]
  >) {
    const baseWeight = V3_BASE_WEIGHTS[key].weight;
    const contrib = res.activeBaseWeight ?? baseWeight;
    const effectiveWeight =
      res.included && availableWeight > 0
        ? Number(((contrib / availableWeight) * 100).toFixed(1))
        : 0;

    if (res.included && res.score !== null && availableWeight > 0) {
      weightedSum += res.score * (contrib / availableWeight);
    }

    pillarScores[key] = {
      key,
      label: V3_BASE_WEIGHTS[key].label,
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
