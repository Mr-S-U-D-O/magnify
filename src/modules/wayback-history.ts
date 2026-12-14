import type {
  ModuleResult,
  NormalizedTarget,
  WaybackHistoryData,
  WaybackMonthlyPoint,
} from "../types/audit.js";
import { TTL_72H_MS } from "../utils/cache.js";
import { fetchWithTimeout, makeModuleResult, runWithCacheAndIsolation } from "../utils/http.js";

const SOURCE = "waybackHistory";
export const WAYBACK_TIMEOUT_MS = 8_000;

export function parseWaybackCdxRows(
  rows: unknown,
  now: Date = new Date(),
): WaybackHistoryData | null {
  if (!Array.isArray(rows) || rows.length <= 1) {
    return null;
  }

  // rows[0] is ALWAYS the header row: ["timestamp", "statuscode", "length"]
  const dataRows = rows.slice(1);
  const byMonth = new Map<string, { captures: number; bytesSum: number }>();
  let firstYear: number | null = null;
  let latestTimestamp = "";

  for (const row of dataRows) {
    if (!Array.isArray(row) || row.length < 3) continue;
    const ts = String(row[0] ?? "").trim();
    const len = Number(row[2] ?? 0);
    if (!/^\d{8,14}$/.test(ts)) continue;

    const year = Number(ts.slice(0, 4));
    const monthKey = `${ts.slice(0, 4)}-${ts.slice(4, 6)}`;

    if (firstYear === null || year < firstYear) firstYear = year;
    if (ts > latestTimestamp) latestTimestamp = ts;

    const prev = byMonth.get(monthKey) ?? { captures: 0, bytesSum: 0 };
    byMonth.set(monthKey, {
      captures: prev.captures + 1,
      bytesSum: prev.bytesSum + (Number.isFinite(len) && len > 0 ? len : 0),
    });
  }

  if (byMonth.size === 0) return null;

  const monthlyTimeline: WaybackMonthlyPoint[] = Array.from(byMonth.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([month, agg]) => ({
      month,
      captures: agg.captures,
      avgBytes: Math.round(agg.bytesSum / agg.captures),
    }));

  // Count captures in last 12 months
  const cutoffDate = new Date(now.getTime());
  cutoffDate.setUTCFullYear(cutoffDate.getUTCFullYear() - 1);
  const cutoffMonth = `${cutoffDate.getUTCFullYear()}-${String(cutoffDate.getUTCMonth() + 1).padStart(2, "0")}`;

  const capturesLast12Months = monthlyTimeline
    .filter((pt) => pt.month >= cutoffMonth)
    .reduce((sum, pt) => sum + pt.captures, 0);

  // Detect largest >35% byte-length jump between consecutive monthly snapshots
  let estimatedLastMajorChangeDate: string | null = null;
  let maxPctJump = 0;
  for (let i = 1; i < monthlyTimeline.length; i++) {
    const prev = monthlyTimeline[i - 1]!;
    const curr = monthlyTimeline[i]!;
    if (prev.avgBytes <= 0 || curr.avgBytes <= 0) continue;
    const pctChange = Math.abs(curr.avgBytes - prev.avgBytes) / prev.avgBytes;
    if (pctChange > 0.35 && pctChange >= maxPctJump) {
      maxPctJump = pctChange;
      estimatedLastMajorChangeDate = curr.month;
    }
  }

  const latestSnapshotDate = latestTimestamp
    ? `${latestTimestamp.slice(0, 4)}-${latestTimestamp.slice(4, 6)}-${latestTimestamp.slice(6, 8)}`
    : null;

  return {
    firstArchivedYear: firstYear,
    latestSnapshotDate,
    totalMonthlyCaptures: monthlyTimeline.length,
    capturesLast12Months,
    estimatedLastMajorChangeDate,
    monthlyTimeline,
  };
}

export async function runWaybackHistory(
  target: NormalizedTarget,
  options: { bypassCache?: boolean } = {},
): Promise<ModuleResult<WaybackHistoryData>> {
  return runWithCacheAndIsolation<WaybackHistoryData>(
    SOURCE,
    target.registrableDomain,
    TTL_72H_MS,
    Boolean(options.bypassCache),
    async (startedAtMs) => {
      const url = `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(target.registrableDomain)}&output=json&fl=timestamp,statuscode,length&filter=statuscode:200&collapse=timestamp:6&limit=36`;

      const res = await fetchWithTimeout(
        url,
        {
          headers: {
            Accept: "application/json",
            "User-Agent": "MagnifyAuditBot/3.0",
          },
        },
        WAYBACK_TIMEOUT_MS,
      );

      if (!res.ok) {
        return makeModuleResult<WaybackHistoryData>(
          SOURCE,
          res.status === 429 ? "blocked" : "error",
          null,
          startedAtMs,
          { httpStatus: res.status, reason: `Wayback CDX returned HTTP ${res.status}` },
        );
      }

      const rows = (await res.json()) as unknown;
      const parsed = parseWaybackCdxRows(rows);
      if (!parsed) {
        return makeModuleResult<WaybackHistoryData>(
          SOURCE,
          "insufficient_data",
          null,
          startedAtMs,
          { reason: "No Wayback Machine archive snapshots found for this domain" },
        );
      }

      return makeModuleResult<WaybackHistoryData>(SOURCE, "ok", parsed, startedAtMs, {
        httpStatus: res.status,
      });
    },
  );
}
