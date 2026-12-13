import type {
  ModuleResult,
  NormalizedTarget,
  OpenPageRankData,
} from "../types/audit.js";
import { TTL_72H_MS } from "../utils/cache.js";
import { fetchWithTimeout, makeModuleResult, runWithCacheAndIsolation } from "../utils/http.js";

const SOURCE = "openPageRank";
const TIMEOUT_MS = 10_000;

interface OpenPageRankEntry {
  status_code?: number;
  domain?: string;
  page_rank_integer?: number;
  page_rank_decimal?: number;
  rank?: string | number | null;
}

interface OpenPageRankApiResponse {
  status_code?: number;
  response?: OpenPageRankEntry[];
}

/**
 * Batch-capable Open PageRank fetcher (ready for Phase 2 competitor batching).
 */
export async function fetchOpenPageRank(
  domains: string[],
): Promise<
  | { status: "skipped"; reason: string }
  | { status: "error"; httpStatus?: number; reason: string }
  | { status: "ok"; entries: OpenPageRankData[] }
> {
  const apiKey = process.env["OPEN_PAGERANK_API_KEY"]?.trim().replace(/^["']|["']$/g, "");
  if (!apiKey) {
    return { status: "skipped", reason: "OPEN_PAGERANK_API_KEY unset in .env" };
  }

  const uniqueDomains = Array.from(new Set(domains.map((d) => d.trim().toLowerCase()).filter(Boolean)));
  if (uniqueDomains.length === 0) {
    return { status: "ok", entries: [] };
  }

  const params = new URLSearchParams();
  for (const d of uniqueDomains) {
    params.append("domains[]", d);
  }

  const url = `https://openpagerank.com/api/v1.0/getPageRank?${params.toString()}`;
  const res = await fetchWithTimeout(
    url,
    { headers: { "API-OPR": apiKey, Accept: "application/json" } },
    TIMEOUT_MS,
  );

  if (!res.ok) {
    return {
      status: "error",
      httpStatus: res.status,
      reason: `Open PageRank returned HTTP ${res.status}`,
    };
  }

  const json = (await res.json()) as OpenPageRankApiResponse;
  const entries: OpenPageRankData[] = (json.response ?? []).map((item) => {
    const parsedGlobal =
      typeof item.rank === "number"
        ? item.rank
        : typeof item.rank === "string" && /^\d+$/.test(item.rank)
          ? Number(item.rank)
          : null;

    return {
      domain: item.domain ?? "",
      pageRankDecimal:
        typeof item.page_rank_decimal === "number" ? item.page_rank_decimal : 0,
      pageRankInteger:
        typeof item.page_rank_integer === "number" ? item.page_rank_integer : 0,
      globalRank: parsedGlobal,
    };
  });

  return { status: "ok", entries };
}

export async function runOpenPageRank(
  target: NormalizedTarget,
  options: { bypassCache?: boolean } = {},
): Promise<ModuleResult<OpenPageRankData>> {
  return runWithCacheAndIsolation<OpenPageRankData>(
    SOURCE,
    target.registrableDomain,
    TTL_72H_MS,
    Boolean(options.bypassCache),
    async (startedAtMs) => {
      const res = await fetchOpenPageRank([target.registrableDomain]);
      if (res.status === "skipped") {
        return makeModuleResult<OpenPageRankData>(SOURCE, "skipped", null, startedAtMs, {
          reason: res.reason,
        });
      }
      if (res.status === "error") {
        return makeModuleResult<OpenPageRankData>(SOURCE, "error", null, startedAtMs, {
          httpStatus: res.httpStatus,
          reason: res.reason,
        });
      }

      const match = res.entries[0];
      if (!match) {
        return makeModuleResult<OpenPageRankData>(
          SOURCE,
          "insufficient_data",
          null,
          startedAtMs,
          { reason: "No Open PageRank entry returned for domain" },
        );
      }

      return makeModuleResult<OpenPageRankData>(SOURCE, "ok", match, startedAtMs, {
        httpStatus: 200,
      });
    },
  );
}
