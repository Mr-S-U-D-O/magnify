import type { ActionableFix, CompiledReportNarrative } from "./types.js";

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
  /[$R]\s*\d[\d,]*/i,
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
