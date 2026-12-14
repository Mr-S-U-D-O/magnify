import { lintAndCleanClientCopy } from "./client-copy-linter.js";
export { lintAndCleanClientCopy };

import type {
  ActionableFix,
  ClientDualNarrative,
  ClientFixCard,
  CompiledReportNarrative,
} from "./types.js";

const CHAR_LIMITS = {
  headline: 78,
  executiveVerdict: 250,
  biggestCompetitiveGap: 165,
  quickSummaryBullet: 95,
  fixEffort: 20,
  fixTitle: 68,
  fixVerifiedEvidence: 155,
  fixBusinessImpact: 135,
  fixStep: 125,
  fixSnippet: 190,
} as const;

const HALLUCINATED_METRIC_PATTERNS: RegExp[] = [
  /\b\d[\d,]*\s+(monthly\s+)?(searches|visitors|clicks|backlinks)\b/i,
  /[$R£€]\s*\d[\d,]*/i,
  /\b\d+(?:\.\d+)?%\s+(?:more|increase|lift|boost|higher|conversion|traffic|leads|revenue)\b/i,
];

/**
 * Truncates text cleanly at a word boundary without exceeding `maxLen`.
 */
export function truncateAtWordBoundary(text: string, maxLen: number): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxLen) return cleaned;
  const slice = cleaned.slice(0, Math.max(1, maxLen - 1));
  const lastSpace = slice.lastIndexOf(" ");
  if (lastSpace > maxLen * 0.55) {
    return `${slice.slice(0, lastSpace).trim()}…`;
  }
  return `${slice.trim()}…`;
}

export function containsHallucinatedMetric(text: string): boolean {
  return HALLUCINATED_METRIC_PATTERNS.some((re) => re.test(text));
}

function enforceFixLimits(fix: ActionableFix): ActionableFix {
  return {
    ...fix,
    effort: truncateAtWordBoundary(fix.effort, CHAR_LIMITS.fixEffort),
    title: truncateAtWordBoundary(fix.title, CHAR_LIMITS.fixTitle),
    verifiedEvidence: truncateAtWordBoundary(fix.verifiedEvidence, CHAR_LIMITS.fixVerifiedEvidence),
    businessImpact: truncateAtWordBoundary(fix.businessImpact, CHAR_LIMITS.fixBusinessImpact),
    steps: fix.steps.slice(0, 3).map((s) => truncateAtWordBoundary(s, CHAR_LIMITS.fixStep)),
    ...(fix.copyPasteSnippet
      ? { copyPasteSnippet: fix.copyPasteSnippet.slice(0, CHAR_LIMITS.fixSnippet) }
      : {}),
  };
}

/**
 * Enforces hard character budgets for 2-page PDF safety and replaces any fix
 * containing hallucinated search volume, backlink, or revenue figures with
 * the corresponding deterministic fallback fix.
 */
export function applyTextGuardAndAntiHallucination(
  candidate: CompiledReportNarrative,
  fallback: CompiledReportNarrative,
): { narrative: CompiledReportNarrative; warnings: string[] } {
  const warnings: string[] = [];

  let headline = truncateAtWordBoundary(candidate.headline, CHAR_LIMITS.headline);
  if (containsHallucinatedMetric(headline)) {
    warnings.push("Replaced Gemini headline due to unverified metric claim.");
    headline = truncateAtWordBoundary(fallback.headline, CHAR_LIMITS.headline);
  }

  let executiveVerdict = truncateAtWordBoundary(
    candidate.executiveVerdict,
    CHAR_LIMITS.executiveVerdict,
  );
  if (containsHallucinatedMetric(executiveVerdict)) {
    warnings.push("Replaced Gemini executiveVerdict due to unverified metric claim.");
    executiveVerdict = truncateAtWordBoundary(
      fallback.executiveVerdict,
      CHAR_LIMITS.executiveVerdict,
    );
  }

  let biggestCompetitiveGap = truncateAtWordBoundary(
    candidate.biggestCompetitiveGap,
    CHAR_LIMITS.biggestCompetitiveGap,
  );
  if (containsHallucinatedMetric(biggestCompetitiveGap)) {
    warnings.push("Replaced Gemini biggestCompetitiveGap due to unverified metric claim.");
    biggestCompetitiveGap = truncateAtWordBoundary(
      fallback.biggestCompetitiveGap,
      CHAR_LIMITS.biggestCompetitiveGap,
    );
  }

  const quickSummaryBullets = candidate.quickSummaryBullets.slice(0, 3).map((b, idx) => {
    const fb = fallback.quickSummaryBullets[idx] ?? fallback.quickSummaryBullets[0]!;
    if (containsHallucinatedMetric(b)) {
      warnings.push(`Replaced quickSummaryBullet[${idx}] due to unverified metric claim.`);
      return truncateAtWordBoundary(fb, CHAR_LIMITS.quickSummaryBullet);
    }
    return truncateAtWordBoundary(b, CHAR_LIMITS.quickSummaryBullet);
  });

  const priorityFixes = candidate.priorityFixes.slice(0, 4).map((fix, idx) => {
    const fbFix = fallback.priorityFixes[idx] ?? fallback.priorityFixes[0]!;
    const combined = `${fix.title} ${fix.verifiedEvidence} ${fix.businessImpact} ${fix.steps.join(" ")}`;
    if (containsHallucinatedMetric(combined)) {
      warnings.push(`Replaced priorityFixes[${idx}] ("${fix.title}") due to unverified metric claim.`);
      return enforceFixLimits(fbFix);
    }
    return enforceFixLimits(fix);
  });

  const priorityOrder: Record<ActionableFix["priority"], number> = {
    CRITICAL: 0,
    HIGH: 1,
    QUICK_WIN: 2,
  };
  priorityFixes.sort((a, b) => priorityOrder[a.priority] - priorityOrder[b.priority]);

  return {
    narrative: {
      source: candidate.source,
      ...(candidate.modelUsed ? { modelUsed: candidate.modelUsed } : {}),
      headline,
      executiveVerdict,
      biggestCompetitiveGap,
      priorityFixes,
      quickSummaryBullets,
    },
    warnings,
  };
}

const INTERNAL_JARGON_PATTERNS: RegExp[] = [
  /\bbrowserRecon\b/i,
  /\bStage\s+[1-4]\b/i,
  /\bPage-Gap\s+Diff\b/i,
  /\bCrUX\s+404\b/i,
  /\bOpen\s+PageRank\s+decimal\b/i,
  /\bSERP\s+API\b/i,
];

export function containsInternalJargon(text: string): boolean {
  return INTERNAL_JARGON_PATTERNS.some((re) => re.test(text));
}

function enforceClientFixLimits(fix: ClientFixCard): ClientFixCard {
  const cleanTitle = lintAndCleanClientCopy(fix.title, { allowTrailingPeriod: false }).cleaned;
  const cleanFound = lintAndCleanClientCopy(fix.whatWeFound, { allowTrailingPeriod: true }).cleaned;
  const cleanWhy = lintAndCleanClientCopy(fix.whyItMatters, { allowTrailingPeriod: true }).cleaned;
  return {
    ...fix,
    effort: truncateAtWordBoundary(lintAndCleanClientCopy(fix.effort, { allowTrailingPeriod: false }).cleaned, 20),
    title: truncateAtWordBoundary(cleanTitle, 66),
    whatWeFound: truncateAtWordBoundary(cleanFound, 150),
    whyItMatters: truncateAtWordBoundary(cleanWhy, 130),
    steps: fix.steps
      .slice(0, 3)
      .map((s) => truncateAtWordBoundary(lintAndCleanClientCopy(s, { allowTrailingPeriod: true }).cleaned, 118)),
    ...(fix.copyPasteSnippet
      ? { copyPasteSnippet: fix.copyPasteSnippet.slice(0, 180) }
      : {}),
  };
}

export function applyDualTextGuardAndAntiHallucination(
  candidate: ClientDualNarrative,
  fallback: ClientDualNarrative,
): { narrative: ClientDualNarrative; warnings: string[] } {
  const warnings: string[] = [];

  const guardStr = (
    field: string,
    val: string,
    fbVal: string,
    maxLen: number,
    allowTrailingPeriod = true,
  ): string => {
    const linted = lintAndCleanClientCopy(val, { allowTrailingPeriod });
    if (linted.slopHits.length > 0) {
      warnings.push(`Cleaned AI slop in dual.${field}: ${linted.slopHits.join(", ")}`);
    }
    const clamped = truncateAtWordBoundary(linted.cleaned, maxLen);
    if (containsHallucinatedMetric(clamped) || containsInternalJargon(clamped)) {
      warnings.push(`Replaced dual.${field} due to unverified metric or internal jargon.`);
      return truncateAtWordBoundary(
        lintAndCleanClientCopy(fbVal, { allowTrailingPeriod }).cleaned,
        maxLen,
      );
    }
    return clamped;
  };

  const guardFix = (label: string, fix: ClientFixCard, fbFix: ClientFixCard): ClientFixCard => {
    const rawCombined = `${fix.title} ${fix.whatWeFound} ${fix.whyItMatters} ${fix.steps.join(" ")}`;
    const preLint = lintAndCleanClientCopy(rawCombined, { allowTrailingPeriod: true });
    if (preLint.slopHits.length > 0) {
      warnings.push(`Cleaned AI slop in ${label}: ${preLint.slopHits.join(", ")}`);
    }
    const cleaned = enforceClientFixLimits(fix);
    const cleanedCombined = `${cleaned.title} ${cleaned.whatWeFound} ${cleaned.whyItMatters} ${cleaned.steps.join(" ")}`;
    if (containsHallucinatedMetric(cleanedCombined) || containsInternalJargon(cleanedCombined)) {
      warnings.push(`Replaced ${label} ("${fix.title}") due to unverified metric or internal jargon.`);
      return enforceClientFixLimits(fbFix);
    }
    return cleaned;
  };

  const phaseOrder: Record<ClientFixCard["roadmapPhase"], number> = {
    days_1_30: 0,
    days_31_60: 1,
    days_61_90: 2,
  };

  const topThreeFixes = candidate.brief.topThreeFixes
    .slice(0, 3)
    .map((f, i) => guardFix(`brief.topThreeFixes[${i}]`, f, fallback.brief.topThreeFixes[i] ?? fallback.brief.topThreeFixes[0]!));

  const roadmapFixes = candidate.dossier.roadmapFixes
    .slice(0, 8)
    .map((f, i) => guardFix(`dossier.roadmapFixes[${i}]`, f, fallback.dossier.roadmapFixes[i] ?? fallback.dossier.roadmapFixes[0]!))
    .sort((a, b) => phaseOrder[a.roadmapPhase] - phaseOrder[b.roadmapPhase]);

  return {
    narrative: {
      source: candidate.source,
      ...(candidate.modelUsed ? { modelUsed: candidate.modelUsed } : {}),
      brief: {
        coverHeadline: guardStr("brief.coverHeadline", candidate.brief.coverHeadline, fallback.brief.coverHeadline, 96, false),
        brandSnapshot: guardStr("brief.brandSnapshot", candidate.brief.brandSnapshot, fallback.brief.brandSnapshot, 220, true),
        executiveVerdict: guardStr("brief.executiveVerdict", candidate.brief.executiveVerdict, fallback.brief.executiveVerdict, 245, true),
        competitorTakeaway: guardStr("brief.competitorTakeaway", candidate.brief.competitorTakeaway, fallback.brief.competitorTakeaway, 160, true),
        topThreeFixes,
        dossierBridgeTeaser: guardStr("brief.dossierBridgeTeaser", candidate.brief.dossierBridgeTeaser, fallback.brief.dossierBridgeTeaser, 210, true),
      },
      dossier: {
        executiveSummary: guardStr("dossier.executiveSummary", candidate.dossier.executiveSummary, fallback.dossier.executiveSummary, 360),
        keyTakeaways: candidate.dossier.keyTakeaways
          .slice(0, 3)
          .map((k, i) => guardStr(`dossier.keyTakeaways[${i}]`, k, fallback.dossier.keyTakeaways[i] ?? fallback.dossier.keyTakeaways[0]!, 115)),
        uxTeardownNarrative: guardStr("dossier.uxTeardownNarrative", candidate.dossier.uxTeardownNarrative, fallback.dossier.uxTeardownNarrative, 230),
        speedNarrative: guardStr("dossier.speedNarrative", candidate.dossier.speedNarrative, fallback.dossier.speedNarrative, 220),
        onlineActivityNarrative: guardStr("dossier.onlineActivityNarrative", candidate.dossier.onlineActivityNarrative, fallback.dossier.onlineActivityNarrative, 230),
        competitorShowdownNarrative: guardStr("dossier.competitorShowdownNarrative", candidate.dossier.competitorShowdownNarrative, fallback.dossier.competitorShowdownNarrative, 220),
        technicalAndAiNarrative: guardStr("dossier.technicalAndAiNarrative", candidate.dossier.technicalAndAiNarrative, fallback.dossier.technicalAndAiNarrative, 220),
        buyerDemandNarrative: guardStr("dossier.buyerDemandNarrative", candidate.dossier.buyerDemandNarrative, fallback.dossier.buyerDemandNarrative, 220),
        roadmapIntro: guardStr("dossier.roadmapIntro", candidate.dossier.roadmapIntro, fallback.dossier.roadmapIntro, 190),
        roadmapFixes,
      },
    },
    warnings,
  };
}
