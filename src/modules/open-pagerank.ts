import type {
  AuthorityTrend,
  ModuleResult,
  NormalizedTarget,
  OpenPageRankData,
} from "../types/audit.js";
import { getCached, setCached, TTL_72H_MS } from "../utils/cache.js";
import { signRunnerPayload } from "../utils/hmac.js";
import { fetchWithTimeout, makeModuleResult, runWithCacheAndIsolation } from "../utils/http.js";
import { recordApiUsage } from "../utils/usage-tracker.js";

const SOURCE = "openPageRank";
const CACHE_SOURCE = "open-pagerank";
const TIMEOUT_MS = 12_000;
const BULK_ENDPOINT = "https://openpagerank.keywordseverywhere.com/v1/domains/bulk";

export interface OpenPageRankHistoryEntry {
  date?: string;
  open_page_rank?: number | null;
  estimated?: boolean;
}

export interface OpenPageRankBulkRow {
  domain?: string;
  found?: boolean;
  open_page_rank?: number | null;
  rank?: number | string | null;
  referring_domains?: number | null;
  history?: OpenPageRankHistoryEntry[];
}

export interface OpenPageRankBulkResponse {
  as_of?: string | null;
  results?: OpenPageRankBulkRow[];
  data?: {
    as_of?: string | null;
    results?: OpenPageRankBulkRow[];
  };
}

/**
 * Computes deterministic 12-month authority trend from history[] entries.
 */
export function computeAuthorityTrend(
  history: OpenPageRankHistoryEntry[] | undefined,
): { authorityTrend: AuthorityTrend; delta12m: number | null } {
  if (!Array.isArray(history) || history.length < 2) {
    return { authorityTrend: "unknown", delta12m: null };
  }

  const valid = history
    .filter(
      (h): h is { date: string; open_page_rank: number; estimated?: boolean } =>
        typeof h.date === "string" &&
        typeof h.open_page_rank === "number" &&
        Number.isFinite(h.open_page_rank),
    )
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date));

  if (valid.length < 2) {
    return { authorityTrend: "unknown", delta12m: null };
  }

  const latest = valid[valid.length - 1]!;
  const latestMs = Date.parse(latest.date);
  const targetPriorMs = latestMs - 365 * 24 * 60 * 60 * 1000;

  // Pick the entry closest to 12 months prior (must be at least ~90 days older to be meaningful)
  let prior: (typeof valid)[number] | null = null;
  let bestDiff = Infinity;
  for (const item of valid) {
    const ms = Date.parse(item.date);
    if (latestMs - ms < 90 * 24 * 60 * 60 * 1000) continue;
    const diff = Math.abs(ms - targetPriorMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      prior = item;
    }
  }

  if (!prior) {
    return { authorityTrend: "unknown", delta12m: null };
  }

  const delta12m = Number((latest.open_page_rank - prior.open_page_rank).toFixed(2));
  let authorityTrend: AuthorityTrend = "stable";
  if (delta12m >= 0.25) authorityTrend = "rising";
  else if (delta12m <= -0.25) authorityTrend = "declining";

  return { authorityTrend, delta12m };
}

function isDynamicIpRunner(): boolean {
  return (
    process.env["GITHUB_ACTIONS"] === "true" ||
    process.env["CLOUDFLARE_WORKERS"] === "1" ||
    process.env["MAGNIFY_DYNAMIC_IP"] === "1"
  );
}

export type FetchOpenPageRankBulkResult =
  | { status: "skipped"; reason: string }
  | { status: "error"; httpStatus?: number; reason: string }
  | {
      status: "ok";
      entries: OpenPageRankData[];
      notFoundDomains: string[];
    };

/**
 * Batch-capable Keywords Everywhere Open Page Rank v1 fetcher (`/v1/domains/bulk`),
 * with per-domain 72h atomic JSON caching so cached domains are not re-queried.
 */
export async function fetchOpenPageRank(
  domains: string[],
  options: {
    bypassCache?: boolean;
    cacheDir?: string;
    relayUrl?: string;
    relaySecret?: string;
    fetchFn?: typeof fetch;
  } = {},
): Promise<FetchOpenPageRankBulkResult> {
  const apiKey = process.env["OPEN_PAGERANK_API_KEY"]?.trim().replace(/^["']|["']$/g, "");
  if (!apiKey) {
    return { status: "skipped", reason: "OPEN_PAGERANK_API_KEY unset in .env" };
  }

  const uniqueDomains = Array.from(
    new Set(domains.map((d) => d.trim().toLowerCase()).filter(Boolean)),
  ).slice(0, 100);

  if (uniqueDomains.length === 0) {
    return { status: "ok", entries: [], notFoundDomains: [] };
  }

  const cachedEntries: OpenPageRankData[] = [];
  const notFoundDomains: string[] = [];
  const toFetch: string[] = [];

  for (const dom of uniqueDomains) {
    const cached = await getCached<ModuleResult<OpenPageRankData>>(
      CACHE_SOURCE,
      dom,
      TTL_72H_MS,
      { bypassCache: Boolean(options.bypassCache), cacheDir: options.cacheDir },
    );
    if (cached) {
      if (cached.status === "ok" && cached.data) {
        cachedEntries.push(cached.data);
      } else if (cached.status === "insufficient_data") {
        notFoundDomains.push(dom);
      }
    } else {
      toFetch.push(dom);
    }
  }

  if (toFetch.length === 0) {
    return { status: "ok", entries: cachedEntries, notFoundDomains };
  }

  const doFetch = options.fetchFn ?? fetch;
  const res = options.fetchFn
    ? await doFetch(BULK_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          domains: toFetch,
          include_history: true,
        }),
      })
    : await fetchWithTimeout(
        BULK_ENDPOINT,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            domains: toFetch,
            include_history: true,
          }),
        },
        TIMEOUT_MS,
      );

  let json: OpenPageRankBulkResponse | null = null;

  if ((res.status === 403 || res.status === 429) && (options.relayUrl || process.env["MAGNIFY_CONTROL_PLANE_URL"]) && (options.relaySecret || process.env["RUNNER_CALLBACK_SECRET"])) {
    const baseUrl = (options.relayUrl ?? process.env["MAGNIFY_CONTROL_PLANE_URL"] ?? "").trim().replace(/\/+$/, "");
    const secret = (options.relaySecret ?? process.env["RUNNER_CALLBACK_SECRET"] ?? "").trim();
    if (baseUrl && secret) {
      const relayPath = "/api/internal/relay/open-pagerank";
      const relayUrl = `${baseUrl}${relayPath}`;
      const bodyStr = JSON.stringify({ domains: toFetch.slice(0, 10) });
      const bodyBytes = new TextEncoder().encode(bodyStr);
      const ts = Math.floor(Date.now() / 1000);
      const sig = await signRunnerPayload(secret, ts, "POST", relayPath, bodyBytes);
      const relayRes = options.fetchFn
        ? await doFetch(relayUrl, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-magnify-timestamp": String(ts),
              "x-magnify-signature": sig,
            },
            body: bodyStr,
          })
        : await fetchWithTimeout(
            relayUrl,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-magnify-timestamp": String(ts),
                "x-magnify-signature": sig,
              },
              body: bodyStr,
            },
            TIMEOUT_MS,
          );
      if (relayRes.ok) {
        const relayJson = (await relayRes.json()) as {
          provider?: "keywordseverywhere" | "domcop";
          payload?: OpenPageRankBulkResponse & {
            response?: Array<{
              domain?: string;
              status_code?: number;
              page_rank_decimal?: number | null;
              rank?: string | number | null;
            }>;
          };
        };
        if (relayJson.provider === "domcop" && Array.isArray(relayJson.payload?.response)) {
          json = {
            results: relayJson.payload.response.map((r) => ({
              domain: r.domain,
              found: typeof r.page_rank_decimal === "number" && r.status_code === 200,
              open_page_rank: r.page_rank_decimal ?? null,
              rank: r.rank ?? null,
            })),
          };
        } else if (relayJson.payload) {
          json = relayJson.payload;
        }
      }
    }
  }

  if (!json) {
    if (res.status === 401) {
      return {
        status: "error",
        httpStatus: 401,
        reason:
          "Open Page Rank 401: Invalid key — use an opr_live_... key from Keywords Everywhere Open Page Rank tab",
      };
    }
    if (res.status === 403) {
      if (isDynamicIpRunner()) {
        return {
          status: "skipped",
          reason:
            "Open Page Rank 403 (IP mismatch) skipped on dynamic-IP cloud runner",
        };
      }
      return {
        status: "error",
        httpStatus: 403,
        reason:
          "Open Page Rank 403 (IP mismatch): Your current public IPv4 does not match the IP saved in Keywords Everywhere -> Open Page Rank",
      };
    }
    if (res.status === 429) {
      return {
        status: "error",
        httpStatus: 429,
        reason: "Open Page Rank 429: Rate limit or monthly quota reached",
      };
    }
    if (!res.ok) {
      return {
        status: "error",
        httpStatus: res.status,
        reason: `Open Page Rank returned HTTP ${res.status}`,
      };
    }
    json = (await res.json()) as OpenPageRankBulkResponse;
  }
  const rows = json.data?.results ?? json.results ?? [];
  const asOf = json.data?.as_of ?? json.as_of ?? null;

  const freshEntries: OpenPageRankData[] = [];
  await recordApiUsage("openPageRankDomains", rows.length || toFetch.length).catch(() => {});
  const seenReturned = new Set<string>();

  for (const row of rows) {
    const dom = (row.domain ?? "").trim().toLowerCase();
    if (!dom) continue;
    seenReturned.add(dom);

    if (row.found === false || row.open_page_rank === null || row.open_page_rank === undefined) {
      notFoundDomains.push(dom);
      const nodataRes = makeModuleResult<OpenPageRankData>(
        SOURCE,
        "insufficient_data",
        null,
        Date.now(),
        { httpStatus: 200, reason: "Domain not found in Open Page Rank graph" },
      );
      await setCached(CACHE_SOURCE, dom, nodataRes, { cacheDir: options.cacheDir }).catch(() => {});
      continue;
    }

    const parsedGlobal =
      typeof row.rank === "number"
        ? row.rank
        : typeof row.rank === "string" && /^\d+$/.test(row.rank)
          ? Number(row.rank)
          : null;

    const { authorityTrend, delta12m } = computeAuthorityTrend(row.history);

    const entry: OpenPageRankData = {
      domain: dom,
      pageRankDecimal: Number(row.open_page_rank.toFixed(2)),
      pageRankInteger: Math.round(row.open_page_rank),
      globalRank: parsedGlobal,
      referringDomains:
        typeof row.referring_domains === "number" ? row.referring_domains : null,
      authorityTrend,
      delta12m,
      asOf,
    };

    freshEntries.push(entry);
    const okRes = makeModuleResult<OpenPageRankData>(SOURCE, "ok", entry, Date.now(), {
      httpStatus: 200,
    });
    await setCached(CACHE_SOURCE, dom, okRes, { cacheDir: options.cacheDir }).catch(() => {});
  }

  // Handle any requested domain omitted by the API response
  for (const dom of toFetch) {
    if (!seenReturned.has(dom)) {
      notFoundDomains.push(dom);
    }
  }

  return {
    status: "ok",
    entries: [...cachedEntries, ...freshEntries],
    notFoundDomains,
  };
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
      const res = await fetchOpenPageRank([target.registrableDomain], {
        bypassCache: Boolean(options.bypassCache),
      });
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
          { httpStatus: 200, reason: "Domain not found in Open Page Rank graph" },
        );
      }

      return makeModuleResult<OpenPageRankData>(SOURCE, "ok", match, startedAtMs, {
        httpStatus: 200,
      });
    },
  );
}
