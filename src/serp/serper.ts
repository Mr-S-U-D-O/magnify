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

const SOURCE = "serpSerper";
const TIMEOUT_MS = 15_000;

interface SerperOrganicItem {
  position?: number;
  title?: string;
  link?: string;
  snippet?: string;
}

interface SerperPlaceItem {
  position?: number;
  title?: string;
  website?: string;
  rating?: number;
  ratingCount?: number;
}

interface SerperPayload {
  organic?: SerperOrganicItem[];
  places?: SerperPlaceItem[];
}

function extractDomain(urlStr: string): string {
  try {
    const hostname = new URL(urlStr).hostname.toLowerCase();
    return parse(hostname).domain ?? hostname;
  } catch {
    return "";
  }
}

export function normalizeSerperResponse(
  raw: SerperPayload,
  params: SerpSearchParams,
): SerpSearchResponse {
  const organic: SerpOrganicEntry[] = [];
  for (let i = 0; i < (raw.organic ?? []).length; i++) {
    const item = raw.organic![i]!;
    const url = item.link ?? "";
    const domain = extractDomain(url);
    if (!url || !domain) continue;
    organic.push({
      position: typeof item.position === "number" ? item.position : i + 1,
      title: item.title ?? domain,
      url,
      domain,
      snippet: item.snippet,
    });
  }

  const localPack: SerpLocalPackEntry[] = (raw.places ?? []).map((p, idx) => ({
    position: typeof p.position === "number" ? p.position : idx + 1,
    title: p.title ?? "",
    domain: p.website ? extractDomain(p.website) : undefined,
    rating: typeof p.rating === "number" ? p.rating : undefined,
    reviews: typeof p.ratingCount === "number" ? p.ratingCount : undefined,
  }));

  return {
    engine: params.engine,
    query: params.query,
    country: params.country,
    location: params.location,
    organic,
    localPack,
  };
}

export class SerperSerpProvider implements SerpProvider {
  readonly name = "serper";

  async search(params: SerpSearchParams): Promise<ModuleResult<SerpSearchResponse>> {
    const startedAtMs = Date.now();
    if (params.engine === "bing") {
      return makeModuleResult<SerpSearchResponse>(SOURCE, "skipped", null, startedAtMs, {
        reason: "Serper.dev is Google-only (Bing skipped)",
      });
    }

    const cacheKey = `${this.name}::${params.engine}::${params.country}::${params.location ?? ""}::${params.query}`;

    return runWithCacheAndIsolation<SerpSearchResponse>(
      SOURCE,
      cacheKey,
      TTL_48H_MS,
      Boolean(params.bypassCache),
      async (innerStartedAt) => {
        const apiKey = process.env["SERPER_API_KEY"]?.trim();
        if (!apiKey) {
          return makeModuleResult<SerpSearchResponse>(SOURCE, "skipped", null, innerStartedAt, {
            reason: "SERPER_API_KEY unset in .env",
          });
        }

        const res = await fetchWithTimeout(
          "https://google.serper.dev/search",
          {
            method: "POST",
            headers: {
              "X-API-KEY": apiKey,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              q: params.query,
              gl: params.country,
              ...(params.location ? { location: params.location } : {}),
              num: 20,
            }),
          },
          TIMEOUT_MS,
        );

        if (!res.ok) {
          return makeModuleResult<SerpSearchResponse>(SOURCE, "error", null, innerStartedAt, {
            httpStatus: res.status,
            reason: `Serper.dev returned HTTP ${res.status}`,
          });
        }

        const raw = (await res.json()) as SerperPayload;
        const normalized = normalizeSerperResponse(raw, params);

        return makeModuleResult<SerpSearchResponse>(SOURCE, "ok", normalized, innerStartedAt, {
          httpStatus: 200,
        });
      },
    );
  }
}
