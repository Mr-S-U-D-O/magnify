import type { ModuleResult, NormalizedTarget, TrancoData } from "../types/audit.js";
import { TTL_72H_MS } from "../utils/cache.js";
import { fetchWithTimeout, makeModuleResult, runWithCacheAndIsolation } from "../utils/http.js";

const SOURCE = "tranco";
const TIMEOUT_MS = 10_000;

interface TrancoResponse {
  ranks?: Array<{ date?: string; rank?: number }>;
}

export async function runTranco(
  target: NormalizedTarget,
  options: { bypassCache?: boolean } = {},
): Promise<ModuleResult<TrancoData>> {
  return runWithCacheAndIsolation<TrancoData>(
    SOURCE,
    target.registrableDomain,
    TTL_72H_MS,
    Boolean(options.bypassCache),
    async (startedAtMs) => {
      const url = `https://tranco-list.eu/api/ranks/domain/${encodeURIComponent(
        target.registrableDomain,
      )}`;
      const res = await fetchWithTimeout(
        url,
        { headers: { Accept: "application/json" } },
        TIMEOUT_MS,
      );

      if (!res.ok) {
        return makeModuleResult<TrancoData>(SOURCE, "error", null, startedAtMs, {
          httpStatus: res.status,
          reason: `Tranco API returned HTTP ${res.status}`,
        });
      }

      const json = (await res.json()) as TrancoResponse;
      const ranks = (json.ranks ?? []).filter(
        (r): r is { date: string; rank: number } => typeof r.rank === "number",
      );

      if (ranks.length === 0) {
        return makeModuleResult<TrancoData>(SOURCE, "insufficient_data", null, startedAtMs, {
          httpStatus: 200,
          reason: "Unranked outside global top 1M",
        });
      }

      const latest = ranks[0]!;
      const oldest = ranks[ranks.length - 1]!;
      let trend: "up" | "down" | "flat" = "flat";
      if (ranks.length >= 2) {
        // Lower numeric rank is better (e.g., 500 -> 300 = "up")
        if (latest.rank < oldest.rank * 0.95) trend = "up";
        else if (latest.rank > oldest.rank * 1.05) trend = "down";
      }

      return makeModuleResult<TrancoData>(
        SOURCE,
        "ok",
        {
          rank: latest.rank,
          latestDate: latest.date ?? null,
          trend,
        },
        startedAtMs,
        { httpStatus: 200 },
      );
    },
  );
}
