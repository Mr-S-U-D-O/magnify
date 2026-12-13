import { truncateAtWordBoundary } from "./text-guard.js";
import type {
  ActionableFix,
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
  if (speed && speed.topCulprits.length > 0) {
    const c = speed.topCulprits[0]!;
    const savingsStr = c.overallSavingsMs ? ` (~${c.overallSavingsMs}ms potential savings)` : "";
    const assetHint = c.topAsset ? ` on ${c.topAsset.split("/").pop()?.slice(0, 45)}` : "";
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
