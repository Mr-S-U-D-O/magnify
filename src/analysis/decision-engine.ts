import { hasEntitySchema } from "../constants/schema-types.js";
import { buildLlmsTxt } from "../lead-magnet/fix-pack.js";
import { resolveEffectiveSpeedProfile } from "./speed-waterfall.js";
import type { PageGapDiffResult } from "./page-gap-diff.js";
import type {
  BrandReputationData,
  DecisionEngineResult,
  DecisionOpportunity,
  DecisionQuadrant,
  DiscoveryDiagnostic,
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
  discoveryDiagnostics?: DiscoveryDiagnostic[];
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
  const effectiveSpeed = resolveEffectiveSpeedProfile(input.modules);
  const psiMob = effectiveSpeed.effectiveScore;
  const mobLcpSec = effectiveSpeed.mobileLcpSeconds;
  const br = input.modules.browserRecon.status === "ok" ? input.modules.browserRecon.data : null;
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
  const crawl =
    input.modules.multiPageCrawl?.status === "ok"
      ? input.modules.multiPageCrawl.data
      : null;

  const weakCta = cro ? !cro.hasAboveFoldCtaMobile || !cro.hasAboveFoldCtaDesktop : false;
  const hasPaidPixels = (ads?.adPixels.length ?? 0) > 0;
  const isFastSite =
    (psiMob !== null && psiMob >= 80) || (mobLcpSec !== null && mobLcpSec <= 2.5);
  const slowMobile =
    !isFastSite && ((psiMob !== null && psiMob < 60) || (mobLcpSec !== null && mobLcpSec >= 4.0));

  if (hasPaidPixels && (ads?.adSpendLeakWarning || slowMobile || weakCta || (br?.h1Count ?? 1) === 0)) {
    return {
      id: "paying_for_clicks_leaky_site",
      label: "Paying for Clicks on a Leaky Site",
      summary: isFastSite
        ? "Active ad tracking pixels show you are investing in traffic, but missing above-the-fold conversion paths or weak page structure are leaking potential leads before they enquire."
        : "Active ad tracking pixels show you are investing in traffic, but slow mobile load times or missing above-the-fold conversion paths are leaking potential leads before they enquire.",
      primaryBottleneck: isFastSite
        ? "Above-the-fold conversion friction & page structure"
        : "Landing page speed & above-the-fold conversion friction",
    };
  }

  const speedScore = input.v3HealthScore.pillarScores.speedAndMobile.score ?? psiMob ?? 0;
  const uxScore = input.v3HealthScore.pillarScores.uxAndConversion.score ?? 0;
  const unranked = input.prospectGoogleRank === null || (input.prospectGoogleRank ?? 99) > 10;
  const gapsCount = input.pageGapDiff?.gaps.length ?? 0;
  const hasCriticalDiscoveryGap = (input.discoveryDiagnostics ?? []).some(
    (d) => d.severity === "critical" || d.code === "MISSING_GBP_PROFILE" || d.code === "WHATSAPP_TEXT_ONLY",
  );
  const genuinelyFastMobile =
    (psiMob !== null ? psiMob >= 65 : speedScore >= 65) &&
    (mobLcpSec === null || mobLcpSec < 4.0);

  if (genuinelyFastMobile && uxScore >= 65 && unranked && (gapsCount > 0 || (input.competitorCount ?? 0) > 0)) {
    return {
      id: "invisible_on_search_solid_site",
      label: "Invisible on Search Despite a Solid Site",
      summary:
        "Your website experience is solid once visitors arrive, but weak Google rankings and missing commercial service pages mean local buyers are finding your competitors first.",
      primaryBottleneck: "Search visibility & missing high-intent commercial pages",
    };
  }

  const stagnantWayback = wayback ? wayback.capturesLast12Months <= 1 : false;
  if (slowMobile || (unranked && gapsCount >= 3)) {
    return {
      id: "outpaced_by_faster_rivals",
      label: isFastSite ? "Outpaced in Local Search Coverage" : "Outpaced by Faster, More Active Rivals",
      summary: isFastSite
        ? "Missing commercial service pages and local search signals are allowing active competitors to capture top Google positions and buyer enquiries."
        : "Slow mobile load times or missing service pages are allowing faster, more active local competitors to capture top Google positions and buyer enquiries.",
      primaryBottleneck: isFastSite
        ? "Local search visibility & missing high-intent service pages"
        : "Mobile speed & missing high-intent service pages",
    };
  }

  const hasBrokenOnPageSeo = Boolean(
    br && br.h1Count === 0 && crawl && crawl.summary.thinContentPages.length >= 2,
  );
  const hasTier1Leak =
    slowMobile ||
    weakCta ||
    hasCriticalDiscoveryGap ||
    hasBrokenOnPageSeo ||
    (unranked && gapsCount > 0);

  const dmarcMissing = dns?.dmarcStatus === "missing";
  const poorMdn = mdn && (mdn.grade.startsWith("D") || mdn.grade === "F");
  const noTrust = cro ? !cro.hasTrustSignals : false;

  if (!hasTier1Leak && dmarcMissing && (poorMdn || noTrust)) {
    return {
      id: "trust_and_deliverability_risk",
      label: "Trust & Email Deliverability Risk",
      summary:
        "Your core speed and search basics are healthy, but missing email authentication and weak on-page trust signals put outgoing quotes at risk of landing in spam.",
      primaryBottleneck: "Email authentication & brand trust signals",
    };
  }

  if (hasTier1Leak || (!isFastSite && psiMob !== null && psiMob < 65) || (stagnantWayback && unranked)) {
    return {
      id: "outpaced_by_faster_rivals",
      label: isFastSite ? "Outpaced in Local Search Coverage" : "Outpaced by Faster, More Active Rivals",
      summary: isFastSite
        ? "Limited service-page coverage and conversion gaps are allowing active local competitors to capture top Google positions and buyer enquiries."
        : "Slow mobile performance or limited service-page coverage are allowing faster local competitors to capture top Google positions and buyer enquiries.",
      primaryBottleneck: isFastSite
        ? "Local search visibility & conversion friction"
        : "Mobile speed & local search visibility",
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

  // 0. Site Hygiene & Discovery Diagnostics (critical / high)
  for (const diag of input.discoveryDiagnostics ?? []) {
    if (diag.severity !== "critical" && diag.severity !== "high") continue;
    rawOpps.push({
      id: `opp-diag-${diag.code.toLowerCase()}`,
      pillar: diag.code === "WHATSAPP_TEXT_ONLY" ? "uxAndConversion" : "searchAndMultiPageSeo",
      title: diag.clientTitle,
      evidence: diag.verifiedEvidence,
      clientImpact: diag.businessImpact,
      painConsequence: diag.businessImpact,
      fixOutcome: diag.recommendedFix,
      commercialTier: 1,
      impactScore: diag.severity === "critical" ? 9 : 8,
      effortScore: 2,
      estimatedTime: "30 mins",
    });
  }

  // 1. Ad Spend Leak / Above-the-Fold CTA
  if (ads?.adSpendLeakWarning && ads.adSpendLeakReason) {
    rawOpps.push({
      id: "opp-ad-spend-leak",
      pillar: "uxAndConversion",
      title: "Plug Paid Ad Spend Leak Above the Fold",
      evidence: ads.adSpendLeakReason,
      clientImpact: "Stops paid clicks from bouncing before seeing your main offer or call-to-action.",
      painConsequence:
        "Buyers clicking your paid ads on mobile hit a slow or unclear landing page and bounce to a competitor before requesting a quote.",
      fixOutcome:
        "Turning existing paid clicks into a fast load and clear quote button captures more leads without raising your ad budget.",
      commercialTier: 1,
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
      painConsequence:
        "Mobile visitors who cannot immediately see how to request a quote within 3 seconds leave for the next local business on Google.",
      fixOutcome:
        "A clear above-the-fold Get Quote / WhatsApp button turns more first-time visitors into direct enquiries.",
      commercialTier: 1,
      impactScore: 9,
      effortScore: 2,
      estimatedTime: "1–2 hours",
    });
  }

  // 2. Mobile Speed / LCP (3-tier waterfall: CrUX -> PageSpeed Lab -> Playwright Live)
  const effectiveSpeed = resolveEffectiveSpeedProfile(input.modules);
  const mobPerf = effectiveSpeed.effectiveScore;
  const effLcpSec = effectiveSpeed.mobileLcpSeconds;
  const topBottleneck = effectiveSpeed.bottlenecks[0];
  if (
    effectiveSpeed.source !== "unavailable" &&
    ((effLcpSec !== null && effLcpSec >= 3.5) || (mobPerf !== null && mobPerf < 60))
  ) {
    rawOpps.push({
      id: "opp-mobile-speed",
      pillar: "speedAndMobile",
      title: `Speed Up Mobile Load Time (Currently ${effectiveSpeed.mobileLcpDisplay})`,
      evidence: topBottleneck
        ? `${effectiveSpeed.sourceLabel}: ${effectiveSpeed.mobileLcpDisplay} mobile load. Bottleneck: ${topBottleneck.title}${topBottleneck.asset ? ` (${topBottleneck.asset})` : ""}.`
        : `${effectiveSpeed.sourceLabel}: ${effectiveSpeed.mobileLcpDisplay} mobile load vs. Google's 2.5s target.`,
      clientImpact: "Faster mobile loads cut ad and search bounce rates and improve local rankings.",
      painConsequence: `Real mobile visitors wait ${effectiveSpeed.mobileLcpDisplay} to see your main content — impatient buyers hit Back and call a faster local rival.`,
      fixOutcome:
        "Compressing heavy hero media and trimming render-blocking scripts brings mobile loads closer to Google's 2.5s benchmark and keeps buyers on the page.",
      commercialTier: 1,
      impactScore: effLcpSec !== null && effLcpSec >= 5.0 ? 9 : 8,
      effortScore: 5,
      estimatedTime: "1–2 days",
    });
  }

  // 3. DMARC Email Deliverability (Tier 3 IT Hygiene — capped at Impact 5 when Tier-1 leaks exist)
  if (dns && (dns.dmarcStatus === "missing" || dns.dmarcStatus === "monitoring_only")) {
    const isMonitoring = dns.dmarcStatus === "monitoring_only";
    const defaultValue = isMonitoring
      ? `v=DMARC1; p=quarantine; pct=25; rua=mailto:dmarc@${input.target.registrableDomain}; adkim=r; aspf=r`
      : `v=DMARC1; p=none; rua=mailto:dmarc@${input.target.registrableDomain}; adkim=r; aspf=r`;
    rawOpps.push({
      id: "opp-dmarc",
      pillar: "securityEmailAiReadiness",
      title: isMonitoring
        ? "Upgrade Email Protection (DMARC) to Quarantine"
        : "Add Email Domain Protection (DMARC) for Quote Deliverability",
      evidence: isMonitoring
        ? `DMARC on ${input.target.registrableDomain} is monitoring-only (p=none) on ${dns.emailHost}.`
        : `DMARC TXT record is missing on ${input.target.registrableDomain} (Email host: ${dns.emailHost}).`,
      clientImpact: "Helps keep client quotes, invoices, and email replies out of spam folders.",
      painConsequence:
        "Without a DMARC DNS record, Gmail and Outlook may treat outgoing quotes or spoofed emails with lower trust.",
      fixOutcome:
        "Adding one DNS TXT record takes 15 minutes and protects your domain's email reputation.",
      commercialTier: 3,
      impactScore: isMonitoring ? 5 : 5,
      effortScore: 2,
      estimatedTime: "15 minutes",
      copyPasteSnippet: dns.recommendedDmarcRecord ?? defaultValue,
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
      painConsequence:
        "Mobile visitors who want a fast quote have to copy-paste your number manually instead of tapping once to message or call.",
      fixOutcome:
        "Adding a 1-tap WhatsApp and Call button turns more mobile visits into immediate quote conversations.",
      commercialTier: 1,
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
      painConsequence:
        "Homeowners searching for these specific services on Google see your local competitors' dedicated pages first while your site is invisible.",
      fixOutcome:
        "Publishing dedicated service pages puts your business in front of ready-to-book local buyers searching for those exact jobs.",
      commercialTier: 1,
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
  const entitySchemaPresent = hasEntitySchema(br?.schemaTypes);
  const blockedAiBots = sm?.aiBotPolicy.allBlockedCount ?? 0;
  if ((sm && (!sm.hasLlmsTxt || blockedAiBots > 0)) || !entitySchemaPresent) {
    const llmsPaths = br?.navLinks.map((n) => n.path).filter(Boolean) ?? [];
    rawOpps.push({
      id: "opp-ai-readiness",
      pillar: "securityEmailAiReadiness",
      title:
        blockedAiBots > 0
          ? "Unblock AI Search Crawlers & Add Entity Schema / llms.txt"
          : "Add Entity Schema & llms.txt for ChatGPT, Perplexity & Google AI",
      evidence: `Entity Schema: ${entitySchemaPresent ? "Present" : "Missing"}, llms.txt: ${sm?.hasLlmsTxt ? "Present" : "Missing"}${blockedAiBots > 0 ? `, AI bots blocked: ${blockedAiBots}` : ""}.`,
      clientImpact: "Helps AI search engines accurately cite and recommend your business.",
      impactScore: blockedAiBots > 0 ? 7 : 6,
      effortScore: 3,
      estimatedTime: "1–2 hours",
      copyPasteSnippet: buildLlmsTxt({
        domain: input.target.registrableDomain,
        origin: input.target.origin,
        businessName: ux?.brandProfile.businessName ?? input.target.registrableDomain,
        primaryOfferingSummary: ux?.brandProfile.primaryOfferingSummary ?? null,
        commercialPaths: llmsPaths,
      }),
    });
  }

  // 9b. Mobile UX / Broken Images / On-Page Technical Hygiene
  if (ux && (ux.croAudit.mobileHorizontalOverflow || ux.croAudit.smallTapTargetsCount > 2 || ux.croAudit.brokenImagesCount > 0)) {
    const uxIssues: string[] = [];
    if (ux.croAudit.mobileHorizontalOverflow) uxIssues.push("mobile horizontal overflow");
    if (ux.croAudit.smallTapTargetsCount > 2) uxIssues.push(`${ux.croAudit.smallTapTargetsCount} cramped tap targets`);
    if (ux.croAudit.brokenImagesCount > 0) uxIssues.push(`${ux.croAudit.brokenImagesCount} broken image(s)`);
    rawOpps.push({
      id: "opp-mobile-ux-fixes",
      pillar: "uxAndConversion",
      title: "Fix Mobile Layout Overflow, Tap Targets & Broken Images",
      evidence: `Detected ${uxIssues.join(", ")} on mobile viewport.`,
      clientImpact: "Eliminates mobile friction that causes visitors to abandon before calling or submitting a form.",
      impactScore: 7,
      effortScore: 3,
      estimatedTime: "1–3 hours",
    });
  }

  if (br && (br.h1Count !== 1 || !br.hasViewportMeta || br.titleLength < 30 || br.titleLength > 60 || br.metaDescriptionLength < 70 || br.metaDescriptionLength > 160)) {
    const seoIssues: string[] = [];
    if (br.h1Count !== 1) seoIssues.push(`H1 count: ${br.h1Count}`);
    if (!br.hasViewportMeta) seoIssues.push("missing viewport meta");
    if (br.titleLength < 30 || br.titleLength > 60) seoIssues.push(`title ${br.titleLength} chars`);
    if (br.metaDescriptionLength < 70 || br.metaDescriptionLength > 160) seoIssues.push(`meta ${br.metaDescriptionLength} chars`);
    rawOpps.push({
      id: "opp-onpage-basics",
      pillar: "searchAndMultiPageSeo",
      title: "Fix Homepage H1, Title Tag & Meta Description Basics",
      evidence: `Homepage on-page gaps: ${seoIssues.join(", ")}.`,
      clientImpact: "Gives Google clear topical signals and improves search snippet click-through rates.",
      impactScore: 6,
      effortScore: 2,
      estimatedTime: "30–60 minutes",
    });
  }

  if (sm && !sm.sitemapFound) {
    rawOpps.push({
      id: "opp-xml-sitemap",
      pillar: "searchAndMultiPageSeo",
      title: "Publish & Submit XML Sitemap for Faster Google Indexing",
      evidence: "No /sitemap.xml found in robots.txt or standard sitemap paths.",
      clientImpact: "Helps Google discover and index new service and location pages quickly.",
      impactScore: 6,
      effortScore: 2,
      estimatedTime: "30 minutes",
    });
  }

  // 10. Security Headers (Browser Security — Tier 3)
  if (mdn && (mdn.grade.startsWith("D") || mdn.grade === "F")) {
    rawOpps.push({
      id: "opp-security-headers",
      pillar: "securityEmailAiReadiness",
      title: `Harden Browser Security Headers (Currently Grade ${mdn.grade})`,
      evidence: `Browser security check scored ${mdn.grade} with ${mdn.testsFailed} missing header checks.`,
      clientImpact: "Protects visitors against clickjacking and browser warnings.",
      commercialTier: 3,
      impactScore: 5,
      effortScore: 3,
      estimatedTime: "1–2 hours",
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

  const hasTier1 = rawOpps.some((o) => o.commercialTier === 1);
  const normalizedOpps = rawOpps.map((item) => {
    const tier = item.commercialTier ?? 2;
    const adjustedImpact =
      tier === 3
        ? hasTier1
          ? Math.min(5, item.impactScore)
          : Math.max(7, item.impactScore)
        : item.impactScore;
    return {
      ...item,
      commercialTier: tier,
      impactScore: adjustedImpact,
      painConsequence: item.painConsequence ?? item.clientImpact,
      fixOutcome:
        item.fixOutcome ??
        "Resolving this strengthens local buyer trust and turns more website visits into direct enquiries.",
    };
  });

  // Sort strictly by commercialTier ASC (Tier 1 -> Tier 2 -> Tier 3), then impactScore DESC, effortScore ASC
  const sorted = normalizedOpps
    .sort(
      (a, b) =>
        a.commercialTier - b.commercialTier ||
        b.impactScore - a.impactScore ||
        a.effortScore - b.effortScore,
    )
    .slice(0, 8);

  const opportunities: DecisionOpportunity[] = sorted.map((item) => {
    const quadrant = classifyQuadrant(item.impactScore, item.effortScore);
    const roadmapPhase =
      item.id === "opp-dmarc" ? "days_1_30" : assignRoadmapPhase(quadrant, item.impactScore);
    return {
      ...item,
      quadrant,
      roadmapPhase,
    };
  });

  // Observable Leak Chain & Primary Outreach Hook (strictly Tier-1 when available)
  const leakAds = input.modules.paidAdSignals?.status === "ok" ? input.modules.paidAdSignals.data : null;
  const mobLcpDisplay = effectiveSpeed.mobileLcpDisplay !== "N/A" ? effectiveSpeed.mobileLcpDisplay : null;
  let observableLeakChain: string | undefined;
  if (
    leakAds &&
    leakAds.adPixels.length > 0 &&
    (leakAds.adSpendLeakWarning || (effectiveSpeed.effectiveScore ?? 100) < 60)
  ) {
    const ctaGap = ux && !ux.croAudit.hasAboveFoldCtaMobile ? " with no visible CTA above the fold" : "";
    observableLeakChain = `Running ${leakAds.adPixels.slice(0, 2).join(" + ")} while mobile takes ${mobLcpDisplay ?? "too long"} to load${ctaGap}.`;
  } else if (opportunities[0]) {
    observableLeakChain = opportunities[0].painConsequence ?? opportunities[0].evidence;
  }

  const tier1Lead = opportunities.find((o) => o.commercialTier === 1) ?? opportunities[0];
  const primaryOutreachHook =
    observableLeakChain ?? tier1Lead?.painConsequence ?? tier1Lead?.evidence ?? archetype.summary;

  return {
    archetype,
    opportunities,
    primaryOutreachHook,
    ...(observableLeakChain ? { observableLeakChain } : {}),
  };
}
