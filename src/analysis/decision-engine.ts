import type { PageGapDiffResult } from "./page-gap-diff.js";
import type {
  BrandReputationData,
  DecisionEngineResult,
  DecisionOpportunity,
  DecisionQuadrant,
  IndustryVertical,
  ModuleResult,
  NormalizedTarget,
  RoadmapPhase,
  Stage1Modules,
  StrategicArchetype,
  V3HealthScoreBreakdown,
} from "../types/audit.js";

export interface DecisionEngineInput {
  target: NormalizedTarget;
  modules: Stage1Modules;
  v3HealthScore: V3HealthScoreBreakdown;
  brandReputation?: ModuleResult<BrandReputationData>;
  pageGapDiff?: PageGapDiffResult | null;
  prospectGoogleRank?: number | null;
  competitorCount?: number;
  vertical?: IndustryVertical;
}

export function classifyQuadrant(impactScore: number, effortScore: number): DecisionQuadrant {
  if (impactScore >= 6 && effortScore <= 5) return "quick_win";
  if (impactScore >= 6 && effortScore > 5) return "major_project";
  if (impactScore < 6 && effortScore <= 5) return "fill_in";
  return "long_term";
}

export function assignRoadmapPhase(quadrant: DecisionQuadrant, impactScore: number): RoadmapPhase {
  if (quadrant === "quick_win") return "days_1_30";
  if (quadrant === "major_project" && impactScore >= 8) return "days_31_60";
  if (quadrant === "fill_in") return "days_31_60";
  return "days_61_90";
}

export function detectStrategicArchetype(input: DecisionEngineInput): StrategicArchetype {
  const psiMob =
    input.modules.pagespeed.status === "ok"
      ? input.modules.pagespeed.data?.mobile?.scores.performance ?? null
      : null;
  const mobLcpMs =
    input.modules.pagespeed.status === "ok"
      ? input.modules.pagespeed.data?.mobile?.vitals.lcpMs ?? null
      : null;
  const mobLcpSec = mobLcpMs !== null ? mobLcpMs / 1000 : null;
  const cro =
    input.modules.uxCroBrand?.status === "ok"
      ? input.modules.uxCroBrand.data?.croAudit ?? null
      : null;
  const ads =
    input.modules.paidAdSignals?.status === "ok"
      ? input.modules.paidAdSignals.data ?? null
      : null;
  const dns =
    input.modules.dnsHygiene.status === "ok" ? input.modules.dnsHygiene.data : null;
  const mdn =
    input.modules.mdnObservatory.status === "ok" ? input.modules.mdnObservatory.data : null;
  const wayback =
    input.modules.waybackHistory?.status === "ok"
      ? input.modules.waybackHistory.data
      : null;

  const weakCta = cro ? !cro.hasAboveFoldCtaMobile || !cro.hasAboveFoldCtaDesktop : false;
  const hasPaidPixels = (ads?.adPixels.length ?? 0) > 0;

  if (hasPaidPixels && ((psiMob !== null && psiMob < 60) || weakCta || ads?.adSpendLeakWarning)) {
    return {
      id: "paying_for_clicks_leaky_site",
      label: "Paying for Clicks on a Leaky Site",
      summary:
        "Active ad tracking pixels show you are investing in traffic, but slow mobile load times or missing above-the-fold CTAs are leaking potential leads before they convert.",
      primaryBottleneck: "Landing page speed & above-the-fold conversion friction",
    };
  }

  const speedScore = input.v3HealthScore.pillarScores.speedAndMobile.score ?? 0;
  const uxScore = input.v3HealthScore.pillarScores.uxAndConversion.score ?? 0;
  const unranked = input.prospectGoogleRank === null || (input.prospectGoogleRank ?? 99) > 10;
  const gapsCount = input.pageGapDiff?.gaps.length ?? 0;
  const genuinelyFastMobile =
    (psiMob !== null ? psiMob >= 65 : speedScore >= 65) &&
    (mobLcpSec === null || mobLcpSec <= 4.0);

  if (genuinelyFastMobile && uxScore >= 65 && unranked && (gapsCount > 0 || (input.competitorCount ?? 0) > 0)) {
    return {
      id: "invisible_on_search_solid_site",
      label: "Invisible on Search Despite a Solid Site",
      summary:
        "Your website experience is solid once visitors arrive, but weak Google rankings and missing commercial service/product pages mean buyers are finding your competitors first.",
      primaryBottleneck: "Search visibility & missing high-intent commercial pages",
    };
  }

  const stagnantWayback = wayback ? wayback.capturesLast12Months <= 1 : false;
  if ((psiMob !== null && psiMob < 60) || (mobLcpSec !== null && mobLcpSec > 5.0)) {
    return {
      id: "outpaced_by_faster_rivals",
      label: "Outpaced by Faster, More Active Rivals",
      summary:
        "Slow mobile performance or limited recent site updates are allowing faster, more active competitors to capture top Google positions and buyer attention.",
      primaryBottleneck: "Mobile speed & ongoing site/content freshness",
    };
  }

  const dmarcMissing = dns?.dmarcStatus === "missing";
  const poorMdn = mdn && (mdn.grade.startsWith("D") || mdn.grade === "F");
  const noTrust = cro ? !cro.hasTrustSignals : false;

  if (dmarcMissing && (poorMdn || noTrust)) {
    return {
      id: "trust_and_deliverability_risk",
      label: "Trust & Email Deliverability Risk",
      summary:
        "Missing DMARC email protection and weak on-page trust signals put your quotes/invoices at risk of landing in spam and reduce buyer confidence.",
      primaryBottleneck: "Email authentication (DMARC) & browser/brand trust signals",
    };
  }

  if ((psiMob !== null && psiMob < 65) || (stagnantWayback && unranked)) {
    return {
      id: "outpaced_by_faster_rivals",
      label: "Outpaced by Faster, More Active Rivals",
      summary:
        "Slow mobile performance or limited recent site updates are allowing faster, more active competitors to capture top Google positions and buyer attention.",
      primaryBottleneck: "Mobile speed & ongoing site/content freshness",
    };
  }

  return {
    id: "growth_optimization_ready",
    label: "Growth Optimization Ready",
    summary:
      "Your core digital foundation is healthy. The highest-ROI next step is scaling into missing buyer-intent pages, Google People-Also-Ask content, and AI search visibility.",
    primaryBottleneck: "Content expansion & AI search capture",
  };
}

export function runDecisionEngine(input: DecisionEngineInput): DecisionEngineResult {
  const archetype = detectStrategicArchetype(input);
  const rawOpps: Array<Omit<DecisionOpportunity, "quadrant" | "roadmapPhase">> = [];

  const psi = input.modules.pagespeed.status === "ok" ? input.modules.pagespeed.data : null;
  const br = input.modules.browserRecon.status === "ok" ? input.modules.browserRecon.data : null;
  const dns = input.modules.dnsHygiene.status === "ok" ? input.modules.dnsHygiene.data : null;
  const mdn = input.modules.mdnObservatory.status === "ok" ? input.modules.mdnObservatory.data : null;
  const sm = input.modules.sitemapAiReadiness.status === "ok" ? input.modules.sitemapAiReadiness.data : null;
  const ux = input.modules.uxCroBrand?.status === "ok" ? input.modules.uxCroBrand.data : null;
  const crawl = input.modules.multiPageCrawl?.status === "ok" ? input.modules.multiPageCrawl.data : null;
  const social = input.modules.socialActivity?.status === "ok" ? input.modules.socialActivity.data : null;
  const brand = input.brandReputation?.status === "ok" ? input.brandReputation.data : null;
  const ads = input.modules.paidAdSignals?.status === "ok" ? input.modules.paidAdSignals.data : null;

  // 1. Ad Spend Leak / Above-the-Fold CTA
  if (ads?.adSpendLeakWarning && ads.adSpendLeakReason) {
    rawOpps.push({
      id: "opp-ad-spend-leak",
      pillar: "uxAndConversion",
      title: "Plug Paid Ad Spend Leak Above the Fold",
      evidence: ads.adSpendLeakReason,
      clientImpact: "Stops paid clicks from bouncing before seeing your main offer or call-to-action.",
      impactScore: 10,
      effortScore: 3,
      estimatedTime: "2–4 hours",
    });
  } else if (ux && (!ux.croAudit.hasAboveFoldCtaMobile || !ux.croAudit.hasAboveFoldCtaDesktop)) {
    rawOpps.push({
      id: "opp-above-fold-cta",
      pillar: "uxAndConversion",
      title: "Add Clear Above-the-Fold Primary CTA Button",
      evidence: `Desktop CTA: ${ux.croAudit.hasAboveFoldCtaDesktop ? "Found" : "Missing"}, Mobile CTA: ${ux.croAudit.hasAboveFoldCtaMobile ? "Found" : "Missing"}.`,
      clientImpact: "Gives first-time visitors an immediate next step (Get Quote / Shop / Book) without scrolling.",
      impactScore: 9,
      effortScore: 2,
      estimatedTime: "1–2 hours",
    });
  }

  // 2. Mobile Speed / LCP
  const mobPerf = psi?.mobile?.scores.performance ?? null;
  const topCulprit = psi?.mobile?.topCulprits[0];
  if (mobPerf !== null && mobPerf < 75) {
    rawOpps.push({
      id: "opp-mobile-speed",
      pillar: "speedAndMobile",
      title: `Accelerate Mobile Page Load (Currently ${mobPerf}/100)`,
      evidence: topCulprit
        ? `Mobile LCP: ${psi?.mobile?.vitals.lcpDisplay ?? "N/A"}. Top bottleneck: ${topCulprit.title}${topCulprit.topAsset ? ` (${topCulprit.topAsset})` : ""}.`
        : `Mobile Performance Score is ${mobPerf}/100 (LCP: ${psi?.mobile?.vitals.lcpDisplay ?? "N/A"}).`,
      clientImpact: "Faster mobile loads cut ad/search bounce rates and improve Google rankings.",
      impactScore: mobPerf < 50 ? 9 : 8,
      effortScore: 6,
      estimatedTime: "1–2 days",
    });
  }

  // 3. DMARC Email Deliverability
  if (dns && dns.dmarcStatus === "missing") {
    rawOpps.push({
      id: "opp-dmarc",
      pillar: "securityEmailAiReadiness",
      title: "Add DMARC Email Protection to Stop Spoofing & Spam Placement",
      evidence: `DMARC record is missing on ${input.target.registrableDomain} (Email host: ${dns.emailHost}).`,
      clientImpact: "Protects your client quotes, invoices, and replies from landing in spam folders.",
      impactScore: 8,
      effortScore: 2,
      estimatedTime: "15 minutes",
      copyPasteSnippet: dns.recommendedDmarcRecord
        ? `_dmarc.${input.target.registrableDomain} TXT "${dns.recommendedDmarcRecord}"`
        : `_dmarc.${input.target.registrableDomain} TXT "v=DMARC1; p=none; rua=mailto:admin@${input.target.registrableDomain}"`,
    });
  }

  // 4. WhatsApp / Click-to-Call
  if (ux && !ux.croAudit.hasWhatsAppWidget && !ux.croAudit.hasClickToCall) {
    rawOpps.push({
      id: "opp-quick-contact",
      pillar: "uxAndConversion",
      title: "Add 1-Tap Click-to-Call & WhatsApp Lead Button",
      evidence: "No tel: click-to-call link or WhatsApp widget detected on the homepage.",
      clientImpact: "Captures high-intent mobile buyers who prefer instant messaging or calling over long forms.",
      impactScore: 8,
      effortScore: 2,
      estimatedTime: "30 minutes",
    });
  }

  // 5. Missing Money Pages (Page-Gap Diff)
  if (input.pageGapDiff && input.pageGapDiff.gaps.length > 0) {
    const topGaps = input.pageGapDiff.gaps.slice(0, 4).map((g) => g.topicLabel).join(", ");
    rawOpps.push({
      id: "opp-missing-money-pages",
      pillar: "searchAndMultiPageSeo",
      title: `Create ${input.pageGapDiff.gaps.length} Missing Commercial Pages Competitors Rank For`,
      evidence: `Top competitor page gaps: ${topGaps}.`,
      clientImpact: "Expands your Google keyword footprint to capture buyers searching for specific services/products.",
      impactScore: 9,
      effortScore: 7,
      estimatedTime: "1–2 weeks",
    });
  }

  // 6. Multi-Page Crawl Issues (Broken 404s, Thin Content, Missing Alts)
  if (crawl && (crawl.summary.brokenPagesCount > 0 || crawl.summary.thinContentPages.length > 0 || crawl.summary.totalImgsMissingAlt > 5)) {
    const parts: string[] = [];
    if (crawl.summary.brokenPagesCount > 0) parts.push(`${crawl.summary.brokenPagesCount} broken page(s)`);
    if (crawl.summary.thinContentPages.length > 0) parts.push(`${crawl.summary.thinContentPages.length} thin page(s) <250 words`);
    if (crawl.summary.totalImgsMissingAlt > 5) parts.push(`${crawl.summary.totalImgsMissingAlt} images missing alt tags`);
    rawOpps.push({
      id: "opp-multipage-seo-cleanup",
      pillar: "searchAndMultiPageSeo",
      title: "Fix Commercial Page Content & Image Alt Gaps",
      evidence: `Across ${crawl.summary.pagesAudited} audited pages: ${parts.join(", ")}.`,
      clientImpact: "Improves Google crawl quality, image search visibility, and page relevance.",
      impactScore: 7,
      effortScore: 4,
      estimatedTime: "3–5 hours",
    });
  }

  // 7. Social Links / Broken Footer Socials
  if (social && (social.brokenSocialLinks.length > 0 || social.missingCoreChannels.length >= 2)) {
    rawOpps.push({
      id: "opp-social-footprint",
      pillar: "onlineActivityBrandSocial",
      title:
        social.brokenSocialLinks.length > 0
          ? "Fix Broken Social Links & Connect Missing Brand Channels"
          : "Strengthen Social Channel Presence & Website Linking",
      evidence:
        social.brokenSocialLinks.length > 0
          ? `Broken social links: ${social.brokenSocialLinks.join(", ")}.`
          : `Active channels: ${social.activeChannelsCount}. Missing core channels: ${social.missingCoreChannels.join(", ")}.`,
      clientImpact: "Builds buyer trust when prospects verify your brand on Instagram, Facebook, or LinkedIn.",
      impactScore: 6,
      effortScore: 3,
      estimatedTime: "1–2 hours",
    });
  }

  // 8. GBP Reviews / Buyer Questions (PAA)
  if (brand && (!brand.prospectGbp.found || (brand.prospectGbp.reviewCount ?? 0) < 15)) {
    rawOpps.push({
      id: "opp-gbp-reviews",
      pillar: "onlineActivityBrandSocial",
      title: "Grow Google Business Profile Reviews & Brand Panel Visibility",
      evidence: brand.prospectGbp.found
        ? `GBP currently shows ${brand.prospectGbp.reviewCount ?? 0} reviews (${brand.prospectGbp.rating ?? "N/A"}★).`
        : "No Google Business Profile / Knowledge Panel surfaced on Brand SERP.",
      clientImpact: "Higher Google review counts directly lift Local Pack clicks and buyer trust.",
      impactScore: 8,
      effortScore: 6,
      estimatedTime: "Ongoing (2–4 weeks)",
    });
  }

  // 9. AI Search Readiness & Entity Schema
  const hasEntitySchema =
    br?.schemaTypes.some((t) =>
      ["LocalBusiness", "Organization", "ProfessionalService", "Store"].includes(t),
    ) ?? false;
  if ((sm && !sm.hasLlmsTxt) || !hasEntitySchema) {
    rawOpps.push({
      id: "opp-ai-readiness",
      pillar: "securityEmailAiReadiness",
      title: "Add Entity Schema & llms.txt for ChatGPT, Perplexity & Google AI",
      evidence: `Entity Schema: ${hasEntitySchema ? "Present" : "Missing"}, llms.txt: ${sm?.hasLlmsTxt ? "Present" : "Missing"}.`,
      clientImpact: "Helps AI search engines accurately cite and recommend your business.",
      impactScore: 6,
      effortScore: 3,
      estimatedTime: "1–2 hours",
      copyPasteSnippet: `# ${input.target.registrableDomain} llms.txt\n> ${ux?.brandProfile.businessName ?? input.target.registrableDomain}\n\n## Core Pages\n- ${input.target.origin}/`,
    });
  }

  // 10. Security Headers (MDN Observatory)
  if (mdn && (mdn.grade.startsWith("D") || mdn.grade === "F")) {
    rawOpps.push({
      id: "opp-security-headers",
      pillar: "securityEmailAiReadiness",
      title: `Harden Browser Security Headers (Observatory Grade ${mdn.grade})`,
      evidence: `${mdn.testsFailed} security header checks failed (${mdn.failedHeaders.slice(0, 3).join(", ")}).`,
      clientImpact: "Protects visitors from clickjacking/XSS and boosts browser trust signals.",
      impactScore: 5,
      effortScore: 5,
      estimatedTime: "2–3 hours",
    });
  }

  // 11. Critical WCAG Accessibility Violations (@axe-core/playwright)
  if (ux && (ux.accessibility.criticalCount > 0 || ux.accessibility.seriousCount >= 3)) {
    rawOpps.push({
      id: "opp-accessibility",
      pillar: "uxAndConversion",
      title: "Fix Critical Accessibility & Form Contrast Barriers",
      evidence: `${ux.accessibility.criticalCount} critical and ${ux.accessibility.seriousCount} serious WCAG 2.1 AA violations detected.`,
      clientImpact: "Removes usability blockers for mobile buyers and reduces compliance risk.",
      impactScore: input.vertical === "clinic_hospitality" ? 8 : 6,
      effortScore: 4,
      estimatedTime: "2–4 hours",
    });
  }

  // 12. Multi-Page Crawl Hygiene (Duplicate Titles/Metas & Missing OG Cards)
  if (
    crawl &&
    (crawl.summary.duplicateTitleGroups.length > 0 ||
      crawl.summary.missingOgShareCardPagesCount > 2)
  ) {
    rawOpps.push({
      id: "opp-crawl-hygiene",
      pillar: "searchAndMultiPageSeo",
      title: "Fix Duplicate Page Titles & Missing Social Share Cards",
      evidence: `${crawl.summary.duplicateTitleGroups.length} duplicate title group(s) and ${crawl.summary.missingOgShareCardPagesCount} page(s) missing Open Graph tags.`,
      clientImpact: "Improves click-through rates from Google Search and social/WhatsApp link previews.",
      impactScore: input.vertical === "ecommerce_dtc" ? 7 : 6,
      effortScore: 3,
      estimatedTime: "1–2 hours",
    });
  }

  // 13. Domain Expiry Risk (RDAP < 60 days)
  const rdap = input.modules.rdap.status === "ok" ? input.modules.rdap.data : null;
  if (rdap?.expiresAt) {
    const daysLeft = Math.round((Date.parse(rdap.expiresAt) - Date.now()) / 86_400_000);
    if (Number.isFinite(daysLeft) && daysLeft >= 0 && daysLeft <= 60) {
      rawOpps.push({
        id: "opp-domain-expiry",
        pillar: "securityEmailAiReadiness",
        title: `Renew Domain Registration Expiring in ${daysLeft} Days`,
        evidence: `RDAP shows ${input.target.registrableDomain} expires on ${rdap.expiresAt.slice(0, 10)}.`,
        clientImpact: "Prevents catastrophic site and business email outage.",
        impactScore: 9,
        effortScore: 1,
        estimatedTime: "15 mins",
      });
    }
  }

  // Sort by impactScore desc, then effortScore asc, and cap at 8
  const sorted = rawOpps
    .sort((a, b) => b.impactScore - a.impactScore || a.effortScore - b.effortScore)
    .slice(0, 8);

  const opportunities: DecisionOpportunity[] = sorted.map((item) => {
    const quadrant = classifyQuadrant(item.impactScore, item.effortScore);
    const roadmapPhase = assignRoadmapPhase(quadrant, item.impactScore);
    return {
      ...item,
      quadrant,
      roadmapPhase,
    };
  });

  // Observable Leak Chain & Primary Outreach Hook (zero invented revenue figures)
  const leakPsi = input.modules.pagespeed.status === "ok" ? input.modules.pagespeed.data : null;
  const leakAds = input.modules.paidAdSignals?.status === "ok" ? input.modules.paidAdSignals.data : null;
  const mobLcp = leakPsi?.mobile?.vitals.lcpDisplay;
  let observableLeakChain: string | undefined;
  if (
    leakAds &&
    leakAds.adPixels.length > 0 &&
    (leakAds.adSpendLeakWarning || (leakPsi?.mobile?.scores.performance ?? 100) < 60)
  ) {
    const ctaGap = ux && !ux.croAudit.hasAboveFoldCtaMobile ? " and no visible CTA above the fold" : "";
    observableLeakChain = `Running ${leakAds.adPixels.slice(0, 2).join(" + ")} while mobile loads in ${mobLcp ?? "slow time"}${ctaGap}.`;
  } else if (opportunities[0]) {
    observableLeakChain = opportunities[0].evidence;
  }

  const primaryOutreachHook =
    observableLeakChain ?? opportunities[0]?.evidence ?? archetype.summary;

  return {
    archetype,
    opportunities,
    primaryOutreachHook,
    ...(observableLeakChain ? { observableLeakChain } : {}),
  };
}
