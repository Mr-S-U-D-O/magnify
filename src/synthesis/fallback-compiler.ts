import type { DecisionOpportunity, V3PillarKey } from "../types/audit.js";
import { applyDualTextGuardAndAntiHallucination, truncateAtWordBoundary } from "./text-guard.js";
import type {
  ActionableFix,
  ClientDualNarrative,
  ClientFixCard,
  CompiledReportNarrative,
  VerifiedEvidenceBundle,
} from "./types.js";

/**
 * Builds a strictly evidence-backed, Zod-compliant narrative deterministically
 * without any LLM call (used for `--no-ai` or when Gemini is unavailable/rate-limited).
 */
export function buildDeterministicNarrative(
  bundle: VerifiedEvidenceBundle,
): CompiledReportNarrative {
  const { healthScore, verifiedFacts } = bundle;
  const speed = verifiedFacts.speed;
  const sec = verifiedFacts.securityAndEmail;
  const ai = verifiedFacts.onPageAndAi;
  const serp = verifiedFacts.serpAndCompetitors;

  const headline = truncateAtWordBoundary(
    `${bundle.prospectDomain}: ${healthScore.overallScore}/100 Visibility & Technical Audit`,
    78,
  );

  const mobScoreStr =
    speed?.mobilePerformance !== null && speed?.mobilePerformance !== undefined
      ? `Mobile speed is ${speed.mobilePerformance}/100`
      : "Technical & search signals were audited";
  const dmarcStr =
    sec.dmarcStatus && sec.dmarcStatus !== "enforced"
      ? `DMARC email protection is ${sec.dmarcStatus}`
      : "Core email DNS is configured";
  const rankStr =
    serp.googleRank !== null
      ? `ranking #${serp.googleRank} on Google`
      : `outside Google Top 20 for "${bundle.targetQuery}"`;

  const executiveVerdict = truncateAtWordBoundary(
    `${bundle.prospectDomain} scored ${healthScore.overallScore}/100 (${healthScore.confidence} confidence). ${mobScoreStr}, ${dmarcStr.toLowerCase()}, and the site is currently ${rankStr}.`,
    250,
  );

  const topGap = serp.missingMoneyPages[0];
  const biggestCompetitiveGap = topGap
    ? truncateAtWordBoundary(
        `Competitors capture intent with dedicated "${topGap.topicLabel}" pages (${topGap.competitorExamples[0]?.domain}${topGap.competitorExamples[0]?.path}) that ${bundle.prospectDomain} lacks.`,
        165,
      )
    : truncateAtWordBoundary(
        `Top local competitors hold stronger technical or page-level signals for "${bundle.targetQuery}".`,
        165,
      );

  const fixes: ActionableFix[] = [];

  // Fix 1: DMARC / Email Security (if missing or monitoring_only)
  if (sec.dmarcStatus && sec.dmarcStatus !== "enforced" && sec.recommendedDmarcRecord) {
    fixes.push({
      id: "fix-dmarc",
      priority: "CRITICAL",
      effort: "15 mins",
      category: "Security & Email",
      title: "Publish an Enforced DMARC DNS Record",
      verifiedEvidence: `DNS check shows DMARC is ${sec.dmarcStatus} (SPF=${sec.spfStatus ?? "unknown"}, host=${sec.emailHost ?? "DNS"}).`,
      businessImpact: "Prevents domain spoofing and improves inbox deliverability for quote replies.",
      steps: [
        "Open your domain DNS zone editor (cPanel, Cloudflare, or registrar).",
        "Add a new TXT record with Host/Name set to _dmarc and paste the snippet below.",
        "Wait 30 minutes and verify propagation via a DNS TXT lookup.",
      ],
      copyPasteSnippet: sec.recommendedDmarcRecord.slice(0, 190),
    });
  }

  // Fix 2: Mobile Speed Culprit (if PSI available and < 90 or has culprits)
  if (speed && Array.isArray(speed.topCulprits) && speed.topCulprits.length > 0) {
    const c = speed.topCulprits[0]!;
    const savingsParts = [
      c.savingsFormatted ? `~${c.savingsFormatted}` : null,
      c.wastedFormatted ? `${c.wastedFormatted}` : null,
    ].filter(Boolean);
    const savingsStr = savingsParts.length > 0 ? ` (${savingsParts.join(", ")} wasted)` : "";
    const assetHint = c.topAsset ? ` on ${c.topAsset}` : "";
    fixes.push({
      id: "fix-speed",
      priority: (speed.mobilePerformance ?? 100) < 75 ? "CRITICAL" : "HIGH",
      effort: "1–2 hours",
      category: "Speed",
      title: truncateAtWordBoundary(`Resolve Top Speed Bottleneck: ${c.title}`, 68),
      verifiedEvidence: `Mobile PSI scored ${speed.mobilePerformance ?? "N/A"}/100 (LCP ${speed.mobileLcpDisplay ?? "N/A"}); ${c.title}${assetHint}${savingsStr}.`,
      businessImpact: "Faster mobile first load reduces bounce rates from paid and organic visitors.",
      steps: [
        "Audit the flagged asset in your CMS/theme or asset pipeline.",
        "Compress images to WebP/AVIF or defer non-critical render-blocking scripts.",
        "Re-run PageSpeed Insights to confirm LCP drops toward <= 2.5s.",
      ],
    });
  }

  // Fix 3: Missing Money Pages (if Page-Gap Diff found gaps)
  if (serp.missingMoneyPages.length > 0) {
    const top2 = serp.missingMoneyPages.slice(0, 2);
    const examples = top2
      .map((g) => `${g.competitorExamples[0]?.domain}${g.competitorExamples[0]?.path}`)
      .join(", ");
    fixes.push({
      id: "fix-pages",
      priority: "HIGH",
      effort: "Half day",
      category: "SEO & Pages",
      title: truncateAtWordBoundary(
        `Build Dedicated ${top2.map((g) => g.topicLabel).join(" & ")} Pages`,
        68,
      ),
      verifiedEvidence: `Competitors rank with pages ${bundle.prospectDomain} lacks: ${examples}.`,
      businessImpact: "Captures high-intent local searches that currently land on competitor sites.",
      steps: [
        `Create a dedicated, indexable page for ${top2[0]!.topicLabel} with a unique H1 and local proof.`,
        "Link the new page from your primary navigation menu and XML sitemap.",
        "Add clear call-to-action buttons (phone/WhatsApp/quote form) above the fold.",
      ],
    });
  }

  // Fix 4: Security Headers (MDN grade D/F or missing HSTS/CSP)
  if (sec.mdnGrade && ["D+", "D", "D-", "F"].includes(sec.mdnGrade)) {
    fixes.push({
      id: "fix-headers",
      priority: "HIGH",
      effort: "30 mins",
      category: "Security & Email",
      title: "Add Missing HTTP Security Headers (HSTS & CSP)",
      verifiedEvidence: `MDN Observatory graded ${bundle.prospectDomain} ${sec.mdnGrade} (${sec.mdnFailedTests ?? 0} failed checks; missing ${sec.missingSecurityHeaders.join(", ") || "security headers"}).`,
      businessImpact: "Protects visitors from clickjacking and script injection while boosting trust.",
      steps: [
        "Open your web server config (.htaccess, Nginx, or Cloudflare Transform Rules).",
        "Enable Strict-Transport-Security and X-Frame-Options: SAMEORIGIN headers.",
        "Add a baseline Content-Security-Policy-Report-Only header and test pages.",
      ],
      copyPasteSnippet: "Strict-Transport-Security: max-age=31536000; includeSubDomains",
    });
  }

  // Fix 5 (if still < 4): AI Search Readiness (llms.txt / LocalBusiness schema)
  if (fixes.length < 4 && (ai.hasLlmsTxt === false || ai.hasLocalOrOrgSchema === false)) {
    const missingItems = [
      ai.hasLocalOrOrgSchema === false ? "LocalBusiness JSON-LD" : null,
      ai.hasLlmsTxt === false ? "/llms.txt" : null,
    ]
      .filter(Boolean)
      .join(" and ");
    fixes.push({
      id: "fix-ai",
      priority: "QUICK_WIN",
      effort: "20 mins",
      category: "AI Visibility",
      title: `Add ${missingItems || "AI Search Signals"} for AI Engines`,
      verifiedEvidence: `AI Readiness check: entity schema=${ai.hasLocalOrOrgSchema ?? "unknown"}, /llms.txt=${ai.hasLlmsTxt ?? "unknown"}.`,
      businessImpact: "Helps AI search assistants accurately cite your business services and area.",
      steps: [
        "Publish a plain-text /llms.txt file at the root summarizing services and service areas.",
        "Ensure LocalBusiness JSON-LD includes name, telephone, address, and areaServed.",
        "Keep GPTBot, OAI-SearchBot, and PerplexityBot allowed in robots.txt.",
      ],
    });
  }

  // Pad to strictly 4 fixes if needed
  const fallbackPad: ActionableFix = {
    id: "fix-onpage",
    priority: "QUICK_WIN",
    effort: "30 mins",
    category: "Technical",
    title: "Tighten Title, Meta Description & Sitemap Freshness",
    verifiedEvidence: `Title=${ai.titleLength ?? "N/A"} chars, Meta=${ai.metaDescriptionLength ?? "N/A"} chars, Sitemap=${ai.totalUrlsSampled ?? 0} URLs.`,
    businessImpact: "Improves search snippet click-through rate and crawl recency.",
    steps: [
      "Keep <title> between 45–60 chars with primary service + city.",
      "Keep meta description 120–155 chars with a clear value proposition.",
      "Ensure XML sitemap updates automatically whenever pages are edited.",
    ],
  };

  while (fixes.length < 4) {
    fixes.push({ ...fallbackPad, id: `fix-pad-${fixes.length + 1}` });
  }

  const quickSummaryBullets = [
    truncateAtWordBoundary(
      `Overall Health: ${healthScore.overallScore}/100 (${healthScore.confidence} confidence across ${healthScore.availableWeightPercent}% signals).`,
      95,
    ),
    truncateAtWordBoundary(
      speed?.mobilePerformance !== null && speed?.mobilePerformance !== undefined
        ? `Mobile Speed: ${speed.mobilePerformance}/100 (LCP ${speed.mobileLcpDisplay ?? "N/A"}) vs. top competitors.`
        : `Security & Email: MDN Grade ${sec.mdnGrade ?? "N/A"}, DMARC ${sec.dmarcStatus ?? "N/A"}.`,
      95,
    ),
    truncateAtWordBoundary(
      serp.missingMoneyPages.length > 0
        ? `Page Gaps: ${serp.missingMoneyPages.length} commercial service/location pages found on competitors.`
        : `Search Visibility: ${rankStr} for "${bundle.targetQuery}".`,
      95,
    ),
  ];

  return {
    source: "deterministic_fallback",
    headline,
    executiveVerdict,
    biggestCompetitiveGap,
    priorityFixes: fixes.slice(0, 4),
    quickSummaryBullets,
  };
}

const PILLAR_PLAIN_LABELS: Record<V3PillarKey, string> = {
  speedAndMobile: "Mobile Speed",
  uxAndConversion: "UX & Conversion",
  searchAndMultiPageSeo: "Search & SEO",
  onlineActivityBrandSocial: "Brand & Social",
  authorityAndCompetitive: "Site Authority",
  securityEmailAiReadiness: "Security & AI",
};

function buildConcreteFixSteps(opp: DecisionOpportunity): string[] {
  const id = opp.id.toLowerCase();
  if (id.includes("missing-money-pages")) {
    return [
      "Create dedicated service and area landing pages for the missing commercial topics found on competitors.",
      "Include a clear H1 with your trade and service area, local project proof, and a direct quote or WhatsApp CTA above the fold.",
      "Submit the updated XML sitemap in Google Search Console and link the new pages from your main navigation.",
    ];
  }
  if (id.includes("gbp") || id.includes("reviews")) {
    return [
      "Claim or verify your Google Business Profile with your exact trading name, primary trade category, and local service area.",
      "Send a direct Google review link via WhatsApp or SMS to your last 10–15 completed customers.",
      "Upload fresh project photos and weekly updates to strengthen Google Maps pack visibility.",
    ];
  }
  if (id.includes("social")) {
    return [
      "Link your active Facebook, Instagram, or LinkedIn profiles clearly in your website header and footer.",
      "Publish 2–3 recent local job photos or before-and-after posts per week showing your service area.",
      "Pin your direct phone and WhatsApp booking details on each profile so visitors can enquire immediately.",
    ];
  }
  if (id.includes("ai-readiness") || id.includes("llms")) {
    return [
      "Publish the ready-to-use llms.txt file below at your domain root so AI search engines index your core services accurately.",
      "Add LocalBusiness JSON-LD schema with your business name, phone number, address, and service suburbs.",
      "Add a concise FAQ block answering common customer pricing, turnaround, and area questions.",
    ];
  }
  if (id.includes("speed") || id.includes("lcp")) {
    return [
      "Compress hero and gallery images to WebP/AVIF and set explicit width/height attributes to prevent layout shift.",
      "Defer non-critical third-party scripts and enable page caching and CDN compression on your host.",
      "Test your homepage in PageSpeed Insights to confirm mobile LCP drops under 2.5s.",
    ];
  }
  if (id.includes("onpage") || id.includes("h1") || id.includes("meta")) {
    return [
      "Add a single clear H1 headline on the homepage stating your core trade and local service area.",
      "Write unique meta titles (50–60 chars) and meta descriptions (140–155 chars) for every commercial page.",
      "Add descriptive alt text to all service and project images.",
    ];
  }
  if (id.includes("dmarc") || id.includes("spf")) {
    return [
      "Publish the SPF and DMARC TXT records below in your domain DNS zone.",
      "Start with p=quarantine (or p=none with a reporting address) and monitor outgoing mail alignment for 7 days.",
      "Verify your domain passes SPF, DKIM, and DMARC checks before sending quote follow-ups.",
    ];
  }
  if (id.includes("cta") || id.includes("whatsapp") || id.includes("call")) {
    return [
      "Place a high-contrast quote or booking button above the fold on both mobile and desktop.",
      "Convert plain-text phone numbers into clickable tel: and WhatsApp wa.me links.",
      "Test the enquiry path on a mobile phone to confirm a visitor can reach you in one tap.",
    ];
  }
  return [
    `Update the affected setting (${truncateAtWordBoundary(opp.evidence, 72)}).`,
    opp.copyPasteSnippet
      ? "Apply the ready-to-use configuration snippet below to your site or DNS settings."
      : `Complete the configuration change (${opp.estimatedTime}).`,
    "Check the live page or DNS validator to confirm the issue is resolved.",
  ];
}

function opportunityToClientFixCard(opp: DecisionOpportunity): ClientFixCard {
  const priority: ClientFixCard["priority"] =
    opp.impactScore >= 9
      ? "CRITICAL"
      : opp.quadrant === "quick_win"
        ? "QUICK_WIN"
        : "HIGH";

  const steps = buildConcreteFixSteps(opp);

  return {
    id: opp.id,
    priority,
    roadmapPhase: opp.roadmapPhase,
    pillarLabel: PILLAR_PLAIN_LABELS[opp.pillar] ?? "Website Growth",
    effort: opp.estimatedTime,
    impactScore: opp.impactScore,
    effortScore: opp.effortScore,
    title: opp.title,
    whatWeFound: opp.evidence,
    whyItMatters: opp.painConsequence ?? opp.clientImpact,
    whyItHurts: opp.painConsequence ?? opp.clientImpact,
    whatFixingMeans: opp.fixOutcome,
    steps,
    ...(opp.copyPasteSnippet ? { copyPasteSnippet: opp.copyPasteSnippet } : {}),
  };
}

export function buildDeterministicDualNarrative(
  bundle: VerifiedEvidenceBundle,
): ClientDualNarrative {
  const v3 = bundle.v3;
  const clientName = v3?.clientDisplayName ?? bundle.prospectDomain;
  const score = v3?.v3HealthScore?.overallScore ?? bundle.healthScore.overallScore;
  const archetype = v3?.decisionEngine?.archetype;
  const speed = bundle.verifiedFacts.speed;
  const sec = bundle.verifiedFacts.securityAndEmail;
  const serp = bundle.verifiedFacts.serpAndCompetitors;
  const cro = v3?.croAudit;
  const brandRep = v3?.brandReputation;
  const social = v3?.socialActivity;
  const crawl = v3?.multiPageSummary;
  const wb = v3?.waybackHistory;

  const comp1 = serp.competitorMatrix.find((r) => r.role === "competitor");
  const opps = v3?.decisionEngine?.opportunities ?? [];

  let roadmapFixes: ClientFixCard[] = opps.map(opportunityToClientFixCard);
  if (roadmapFixes.length < 3) {
    const legacy = buildDeterministicNarrative(bundle);
    for (const f of legacy.priorityFixes) {
      if (roadmapFixes.length >= 6) break;
      if (roadmapFixes.some((r) => r.id === f.id)) continue;
      roadmapFixes.push({
        id: f.id,
        priority: f.priority,
        roadmapPhase: f.priority === "QUICK_WIN" ? "days_1_30" : "days_31_60",
        pillarLabel: f.category,
        effort: f.effort,
        impactScore: f.priority === "CRITICAL" ? 9 : 7,
        effortScore: f.priority === "QUICK_WIN" ? 3 : 6,
        title: f.title,
        whatWeFound: f.verifiedEvidence,
        whyItMatters: f.businessImpact,
        steps: f.steps.length >= 2 ? f.steps : [f.steps[0] ?? "Apply this fix.", "Verify live."],
        ...(f.copyPasteSnippet ? { copyPasteSnippet: f.copyPasteSnippet } : {}),
      });
    }
  }

  const topThreeFixes = [
    ...roadmapFixes.filter((f) => opps.find((o) => o.id === f.id)?.commercialTier === 1),
    ...roadmapFixes.filter((f) => opps.find((o) => o.id === f.id)?.commercialTier !== 1),
  ].slice(0, 3);

  const brandSnapshot =
    v3?.brandProfile?.taglineOrDescription ||
    v3?.brandProfile?.primaryOfferingSummary ||
    `${clientName} (${bundle.prospectDomain}) competes for "${bundle.targetQuery}" in ${bundle.country.toUpperCase()}.`;

  const coverHeadline = `${clientName} (${bundle.prospectDomain}): ${score}/100 & ${serp.missingMoneyPages.length > 0 ? `${serp.missingMoneyPages.length} missing pages` : archetype?.label ?? "key conversion gaps"}`;

  const rankPhrase =
    serp.googleRank !== null
      ? `ranks #${serp.googleRank} on Google`
      : `is currently outside the Google Top 20`;

  const executiveVerdict = `Your website scores ${score}/100 overall and ${rankPhrase} for "${bundle.targetQuery}". ${archetype?.primaryBottleneck ? `Your biggest opportunity is resolving ${archetype.primaryBottleneck.toLowerCase()}.` : "Focused fixes below will lift visibility and conversions."}`;

  const comp1RankStr = comp1?.googleRank !== null && comp1?.googleRank !== undefined ? `#${comp1.googleRank}` : "unranked";
  const comp1Metrics: string[] = [];
  if (comp1 && comp1.mobilePerformance.value !== null && !/skipped|n\/a/i.test(comp1.mobilePerformance.display)) {
    comp1Metrics.push(`${comp1.mobilePerformance.display} mobile speed`);
  }
  if (comp1 && comp1.openPageRank.value !== null && !/skipped|n\/a/i.test(comp1.openPageRank.display)) {
    comp1Metrics.push(`${comp1.openPageRank.display} authority`);
  }
  const comp1MetricsStr = comp1Metrics.length > 0 ? ` (${comp1Metrics.join(", ")})` : "";
  const competitorTakeaway = comp1
    ? `${comp1.domain} ranks ${comp1RankStr} on Google${comp1MetricsStr} while ${serp.missingMoneyPages.length > 0 ? `capturing ${serp.missingMoneyPages.length} service/product topics your site lacks.` : "competing for the same buyer searches."}`
    : `Competitors are actively capturing buyer searches for "${bundle.targetQuery}".`;

  const dossierBridgeTeaser = `We also mapped ${serp.missingMoneyPages.length > 0 ? `${serp.missingMoneyPages.length} missing service pages` : "your page-by-page crawl"}${brandRep?.peopleAlsoAsk.length ? `, ${brandRep.peopleAlsoAsk.length} buyer Google questions` : ""}, and a 90-day fix sequence for ${clientName}.`;

  const keyTakeaways: string[] = [
    archetype
      ? `${archetype.label}: ${truncateAtWordBoundary(archetype.primaryBottleneck, 72)}`
      : `Overall digital health score: ${score}/100 across 6 client-facing pillars.`,
    speed?.mobilePerformance !== null && speed?.mobilePerformance !== undefined
      ? `Mobile speed is ${speed.mobilePerformance}/100 (${speed.mobileLcpDisplay ?? "N/A"} load time vs 2.5s target).`
      : `Email authentication: DMARC is ${sec.dmarcStatus ?? "not verified"} and browser security is Grade ${sec.mdnGrade ?? "N/A"}.`,
    serp.missingMoneyPages.length > 0
      ? `${serp.missingMoneyPages.length} high-intent commercial pages found on competitors are missing from your site.`
      : `${social ? `${social.activeChannelsCount} active social channels` : "Social & brand footprint"} and ${brandRep?.prospectGbp.found ? `${brandRep.prospectGbp.reviewCount ?? 0} Google reviews` : "brand search visibility"} measured.`,
  ];

  const uxTeardownNarrative = cro
    ? `Your desktop site ${cro.hasAboveFoldCtaDesktop ? "shows" : "lacks"} an immediate action button and ${cro.hasWhatsAppWidget || cro.hasClickToCall ? "offers direct WhatsApp/phone contact" : "lacks quick-tap WhatsApp or phone links"}. Automated usability checks found ${v3?.accessibilityViolations ?? 0} accessibility issue(s).`
    : `We inspected your live desktop and mobile experience to evaluate above-the-fold clarity, contact pathways, and mobile usability.`;

  const speedNarrative =
    speed?.mobilePerformance !== null && speed?.mobilePerformance !== undefined
      ? `Your mobile site scores ${speed.mobilePerformance}/100 with a ${speed.mobileLcpDisplay ?? "N/A"} main-content load time (Google's fast benchmark is 2.5s).${comp1 ? ` Top rival ${comp1.domain} loads in ${comp1.mobileLcp.display}.` : ""}`
      : `Live mobile speed telemetry was unavailable for this run; speed bottlenecks should be checked directly in PageSpeed Insights.`;

  const onlineActivityNarrative = `${brandRep?.prospectGbp.found ? `Your Google Business Profile shows ${brandRep.prospectGbp.rating ?? "N/A"}/5 rating across ${brandRep.prospectGbp.reviewCount ?? 0} reviews.` : "No Google Business Profile panel appeared on your brand search."} ${social ? `${social.activeChannelsCount} social channel(s) were detected.` : ""} ${wb ? `Archive history spans back to ${wb.firstArchivedYear ?? "recent months"}.` : ""}`.trim();

  const competitorShowdownNarrative = comp1
    ? `Side-by-side against ${comp1.domain} (Google ${comp1RankStr}): your site ${serp.googleRank ? `ranks #${serp.googleRank}` : "is unranked in the Top 20"} for "${bundle.targetQuery}".`
    : `Comparing your search footprint, site authority, and technical readiness against top local/industry rivals.`;

  const technicalAndAiNarrative = `${crawl ? `Across ${crawl.pagesAudited} crawled commercial pages, ${crawl.brokenPagesCount} broken link(s) and ${crawl.totalImgsMissingAlt} missing image descriptions were found. ` : ""}Email protection (DMARC) is ${sec.dmarcStatus ?? "N/A"} and browser security is Grade ${sec.mdnGrade ?? "N/A"}.`;

  const buyerDemandNarrative =
    serp.missingMoneyPages.length > 0
      ? `Competitors rank with ${serp.missingMoneyPages.length} dedicated commercial pages your website is missing. ${brandRep?.peopleAlsoAsk.length ? `Plus, buyers are actively asking Google ${brandRep.peopleAlsoAsk.length} specific questions you can answer.` : ""}`
      : `Expanding dedicated service, FAQ, and buyer-question pages helps capture high-intent Google and AI search traffic.`;

  const roadmapIntro = `Your prioritized 30-60-90 day action plan sequences quick conversion and security wins in Month 1 before tackling larger speed and content expansions.`;

  const raw: ClientDualNarrative = {
    source: "deterministic_fallback",
    brief: {
      coverHeadline,
      brandSnapshot,
      executiveVerdict,
      competitorTakeaway,
      topThreeFixes,
      dossierBridgeTeaser,
    },
    dossier: {
      executiveSummary: `${brandSnapshot} ${executiveVerdict}`,
      keyTakeaways,
      uxTeardownNarrative,
      speedNarrative,
      onlineActivityNarrative,
      competitorShowdownNarrative,
      technicalAndAiNarrative,
      buyerDemandNarrative,
      roadmapIntro,
      roadmapFixes,
    },
  };

  return applyDualTextGuardAndAntiHallucination(raw, raw).narrative;
}
