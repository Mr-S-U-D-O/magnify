import type { ModuleResult, Stage1Modules, V3HealthScoreBreakdown } from "../types/audit.js";

export interface AuditDeltaSnapshot {
  v3HealthScore: V3HealthScoreBreakdown;
  modules: Stage1Modules;
  googleRank?: number | null;
}

export interface AuditDeltaSummary {
  healthScoreDelta: number;
  mobileLcpDeltaMs: number | null;
  dmarcChanged: string | null;
  googleRankDelta: number | null;
  newlyBrokenLinksCount: number;
  summaryPoints: string[];
}

function getBrokenLinksSet(modules: Stage1Modules): Set<string> {
  const set = new Set<string>();
  const crawl = modules.multiPageCrawl?.status === "ok" ? modules.multiPageCrawl.data : null;
  for (const p of crawl?.pagesCrawled ?? []) {
    if (p.statusCode >= 400 || p.statusCode === 0) set.add(p.path);
  }
  const social = modules.socialActivity?.status === "ok" ? modules.socialActivity.data : null;
  for (const b of social?.brokenSocialLinks ?? []) set.add(b);
  return set;
}

/**
 * Computes measurable deltas between a fresh re-audit and the previous snapshot
 * for 30-90 day nurture outreach ("Since we last checked...").
 */
export function computeAuditDelta(
  current: AuditDeltaSnapshot,
  previous: AuditDeltaSnapshot,
): AuditDeltaSummary {
  const healthScoreDelta =
    current.v3HealthScore.overallScore - previous.v3HealthScore.overallScore;

  const currLcp =
    current.modules.pagespeed.status === "ok"
      ? current.modules.pagespeed.data?.mobile?.vitals.lcpMs ?? null
      : null;
  const prevLcp =
    previous.modules.pagespeed.status === "ok"
      ? previous.modules.pagespeed.data?.mobile?.vitals.lcpMs ?? null
      : null;
  const mobileLcpDeltaMs = currLcp !== null && prevLcp !== null ? currLcp - prevLcp : null;

  const currDmarc =
    current.modules.dnsHygiene.status === "ok" ? current.modules.dnsHygiene.data?.dmarcStatus : null;
  const prevDmarc =
    previous.modules.dnsHygiene.status === "ok" ? previous.modules.dnsHygiene.data?.dmarcStatus : null;
  const dmarcChanged =
    currDmarc && prevDmarc && currDmarc !== prevDmarc ? `${prevDmarc} -> ${currDmarc}` : null;

  const googleRankDelta =
    current.googleRank !== null &&
    current.googleRank !== undefined &&
    previous.googleRank !== null &&
    previous.googleRank !== undefined
      ? previous.googleRank - current.googleRank // positive = improved rank
      : null;

  const prevBroken = getBrokenLinksSet(previous.modules);
  const currBroken = getBrokenLinksSet(current.modules);
  let newlyBrokenLinksCount = 0;
  for (const item of currBroken) {
    if (!prevBroken.has(item)) newlyBrokenLinksCount += 1;
  }

  const summaryPoints: string[] = [];
  if (healthScoreDelta !== 0) {
    summaryPoints.push(
      `Health score ${healthScoreDelta > 0 ? "improved" : "dropped"} by ${Math.abs(healthScoreDelta)} pts`,
    );
  }
  if (mobileLcpDeltaMs !== null && Math.abs(mobileLcpDeltaMs) >= 300) {
    summaryPoints.push(
      `Mobile LCP ${mobileLcpDeltaMs < 0 ? "sped up" : "slowed"} by ${(Math.abs(mobileLcpDeltaMs) / 1000).toFixed(1)}s`,
    );
  }
  if (dmarcChanged) summaryPoints.push(`DMARC changed (${dmarcChanged})`);
  if (newlyBrokenLinksCount > 0) summaryPoints.push(`${newlyBrokenLinksCount} newly broken link(s)`);

  return {
    healthScoreDelta,
    mobileLcpDeltaMs,
    dmarcChanged,
    googleRankDelta,
    newlyBrokenLinksCount,
    summaryPoints,
  };
}

/**
 * Summary-friendly delta calculator for DB-backed re-audits where only the prior
 * `AuditRecord`'s `v3HealthScore` and `evidenceSummaryJson` are stored.
 */
export function computeAuditDeltaFromSummary(
  current: {
    v3HealthScore: number;
    mobileLcpMs: number | null;
    dmarcStatus: string | null;
    googleRank?: number | null;
  },
  previous: {
    v3HealthScore: number | null;
    evidenceSummaryJson: string | null;
  },
): AuditDeltaSummary | null {
  if (previous.v3HealthScore === null && !previous.evidenceSummaryJson) {
    return null;
  }

  let prevSummary: Record<string, unknown> = {};
  if (previous.evidenceSummaryJson) {
    try {
      prevSummary = JSON.parse(previous.evidenceSummaryJson) as Record<string, unknown>;
    } catch {
      prevSummary = {};
    }
  }

  const prevScore = previous.v3HealthScore ?? current.v3HealthScore;
  const healthScoreDelta = current.v3HealthScore - prevScore;

  const prevLcpSec =
    typeof prevSummary["mobileLcpSeconds"] === "number"
      ? (prevSummary["mobileLcpSeconds"] as number)
      : null;
  const prevLcpMs = prevLcpSec !== null ? Math.round(prevLcpSec * 1000) : null;
  const mobileLcpDeltaMs =
    current.mobileLcpMs !== null && prevLcpMs !== null ? current.mobileLcpMs - prevLcpMs : null;

  const prevDmarc =
    typeof prevSummary["dmarcStatus"] === "string" ? (prevSummary["dmarcStatus"] as string) : null;
  const dmarcChanged =
    current.dmarcStatus && prevDmarc && current.dmarcStatus !== prevDmarc
      ? `${prevDmarc} -> ${current.dmarcStatus}`
      : null;

  const prevRank =
    typeof prevSummary["googleRank"] === "number" ? (prevSummary["googleRank"] as number) : null;
  const googleRankDelta =
    current.googleRank !== null && current.googleRank !== undefined && prevRank !== null
      ? prevRank - current.googleRank
      : null;

  const summaryPoints: string[] = [];
  if (healthScoreDelta !== 0) {
    summaryPoints.push(
      `Health score ${healthScoreDelta > 0 ? "improved" : "dropped"} by ${Math.abs(healthScoreDelta)} pts`,
    );
  }
  if (mobileLcpDeltaMs !== null && Math.abs(mobileLcpDeltaMs) >= 300) {
    summaryPoints.push(
      `Mobile LCP ${mobileLcpDeltaMs < 0 ? "sped up" : "slowed"} by ${(Math.abs(mobileLcpDeltaMs) / 1000).toFixed(1)}s`,
    );
  }
  if (dmarcChanged) summaryPoints.push(`DMARC changed (${dmarcChanged})`);

  return {
    healthScoreDelta,
    mobileLcpDeltaMs,
    dmarcChanged,
    googleRankDelta,
    newlyBrokenLinksCount: 0,
    summaryPoints,
  };
}
