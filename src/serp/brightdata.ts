import { parse } from "tldts";
import type { ModuleResult } from "../types/audit.js";
import { TTL_48H_MS } from "../utils/cache.js";
import { fetchWithTimeout, makeModuleResult, runWithCacheAndIsolation } from "../utils/http.js";
import type {
  SerpLocalPackEntry,
  SerpOrganicEntry,
  SerpProvider,
  SerpSearchParams,
  SerpSearchResponse,
} from "./types.js";

const SOURCE = "serpBrightData";
const GOOGLE_TIMEOUT_MS = 25_000;
const BING_TIMEOUT_MS = 35_000;

interface BrightDataOrganicItem {
  rank?: number;
  global_rank?: number;
  title?: string;
  link?: string;
  url?: string;
  description?: string;
}

interface BrightDataLocalItem {
  rank?: number;
  title?: string;
  name?: string;
  website?: string;
  link?: string;
  rating?: number;
  reviews_cnt?: number;
  reviews?: number;
}

interface BrightDataPayload {
  organic?: BrightDataOrganicItem[];
  snack_pack?: BrightDataLocalItem[];
  local_pack?: BrightDataLocalItem[];
}

function extractDomain(urlStr: string): string {
  try {
    const hostname = new URL(urlStr).hostname.toLowerCase();
    return parse(hostname).domain ?? hostname;
  } catch {
    return "";
  }
}

export function normalizeBrightDataResponse(
  raw: BrightDataPayload,
  params: SerpSearchParams,
): SerpSearchResponse {
  const organic: SerpOrganicEntry[] = [];
  for (let i = 0; i < (raw.organic ?? []).length; i++) {
    const item = raw.organic![i]!;
    const url = item.link ?? item.url ?? "";
    const domain = extractDomain(url);
    if (!url || !domain) continue;
    organic.push({
      position: typeof item.rank === "number" ? item.rank : i + 1,
      title: item.title ?? domain,
      url,
      domain,
      snippet: item.description,
    });
  }

  const rawLocal = raw.snack_pack ?? raw.local_pack ?? [];
  const localPack: SerpLocalPackEntry[] = rawLocal.map((item, idx) => {
    const site = item.website ?? item.link;
    return {
      position: typeof item.rank === "number" ? item.rank : idx + 1,
      title: item.title ?? item.name ?? "",
      domain: site ? extractDomain(site) : undefined,
      rating: typeof item.rating === "number" ? item.rating : undefined,
      reviews:
        typeof item.reviews_cnt === "number"
          ? item.reviews_cnt
          : typeof item.reviews === "number"
            ? item.reviews
            : undefined,
    };
  });

  return {
    engine: params.engine,
    query: params.query,
    country: params.country,
    location: params.location,
    organic,
    localPack,
  };
}

export class BrightDataSerpProvider implements SerpProvider {
  readonly name = "brightdata";

  async search(params: SerpSearchParams): Promise<ModuleResult<SerpSearchResponse>> {
    const cacheKey = `${this.name}::${params.engine}::${params.country}::${params.location ?? ""}::${params.query}`;

    return runWithCacheAndIsolation<SerpSearchResponse>(
      SOURCE,
      cacheKey,
      TTL_48H_MS,
      Boolean(params.bypassCache),
      async (startedAtMs) => {
        const apiKey = process.env["BRIGHTDATA_API_KEY"]?.trim();
        const zone = process.env["BRIGHTDATA_SERP_ZONE"]?.trim();
        if (!apiKey || !zone) {
          return makeModuleResult<SerpSearchResponse>(SOURCE, "skipped", null, startedAtMs, {
            reason: "BRIGHTDATA_API_KEY or BRIGHTDATA_SERP_ZONE unset in .env",
          });
        }

        const qWithLoc = params.location ? `${params.query} ${params.location}` : params.query;
        const targetUrl =
          params.engine === "google"
            ? `https://www.google.com/search?q=${encodeURIComponent(qWithLoc)}&gl=${encodeURIComponent(params.country)}&num=20&brd_json=1`
            : `https://www.bing.com/search?q=${encodeURIComponent(qWithLoc)}&cc=${encodeURIComponent(params.country)}&count=20&brd_json=1`;

        const timeoutMs = params.engine === "bing" ? BING_TIMEOUT_MS : GOOGLE_TIMEOUT_MS;
        const res = await fetchWithTimeout(
          "https://api.brightdata.com/request",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${apiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              zone,
              url: targetUrl,
              format: "raw",
            }),
          },
          timeoutMs,
        );

        if (!res.ok) {
          return makeModuleResult<SerpSearchResponse>(SOURCE, "error", null, startedAtMs, {
            httpStatus: res.status,
            reason: `Bright Data SERP (${params.engine}) returned HTTP ${res.status}`,
          });
        }

        const raw = (await res.json()) as BrightDataPayload;
        const normalized = normalizeBrightDataResponse(raw, params);

        return makeModuleResult<SerpSearchResponse>(SOURCE, "ok", normalized, startedAtMs, {
          httpStatus: 200,
        });
      },
    );
  }
}
