import { parse } from "tldts";
import type { ModuleResult } from "../types/audit.js";
import { TTL_48H_MS } from "../utils/cache.js";
import { fetchWithTimeout, makeModuleResult, runWithCacheAndIsolation } from "../utils/http.js";
import { recordApiUsage } from "../utils/usage-tracker.js";
import type {
  SerpKnowledgeGraph,
  SerpLocalPackEntry,
  SerpOrganicEntry,
  SerpPaidAdEntry,
  SerpPeopleAlsoAskItem,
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

interface SerperKnowledgeGraph {
  title?: string;
  type?: string;
  description?: string;
  rating?: number;
  ratingCount?: number;
  website?: string;
  phone?: string;
  address?: string;
  hours?: string;
  attributes?: Record<string, unknown>;
}

interface SerperPaaItem {
  question?: string;
  snippet?: string;
}

interface SerperRelatedItem {
  query?: string;
}

interface SerperAdItem {
  position?: number;
  title?: string;
  link?: string;
  displayLink?: string;
  snippet?: string;
  description?: string;
}

interface SerperPayload {
  organic?: SerperOrganicItem[];
  places?: SerperPlaceItem[];
  knowledgeGraph?: SerperKnowledgeGraph;
  peopleAlsoAsk?: SerperPaaItem[];
  relatedSearches?: Array<SerperRelatedItem | string>;
  ads?: SerperAdItem[];
  searchInformation?: { totalResults?: string | number };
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

  let knowledgeGraph: SerpKnowledgeGraph | undefined;
  if (raw.knowledgeGraph && (raw.knowledgeGraph.title || raw.knowledgeGraph.website || raw.knowledgeGraph.description)) {
    const kg = raw.knowledgeGraph;
    knowledgeGraph = {
      title: kg.title,
      type: kg.type,
      description: kg.description,
      rating: typeof kg.rating === "number" ? kg.rating : undefined,
      reviewCount: typeof kg.ratingCount === "number" ? kg.ratingCount : undefined,
      website: kg.website,
      phone: kg.phone,
      address: kg.address,
      hours: kg.hours,
    };
  }

  const peopleAlsoAsk: SerpPeopleAlsoAskItem[] = [];
  for (const item of raw.peopleAlsoAsk ?? []) {
    if (item.question?.trim()) {
      peopleAlsoAsk.push({
        question: item.question.trim(),
        snippet: item.snippet?.trim() || undefined,
      });
      if (peopleAlsoAsk.length >= 8) break;
    }
  }

  const relatedSearches: string[] = [];
  for (const item of raw.relatedSearches ?? []) {
    const q = typeof item === "string" ? item : item.query;
    if (q?.trim()) {
      relatedSearches.push(q.trim());
      if (relatedSearches.length >= 8) break;
    }
  }

  const paidAds: SerpPaidAdEntry[] = [];
  for (let i = 0; i < (raw.ads ?? []).length; i++) {
    const ad = raw.ads![i]!;
    const link = ad.link ?? ad.displayLink ?? "";
    const domain = link.includes(".") ? extractDomain(link.startsWith("http") ? link : `https://${link}`) : "";
    if (!ad.title && !domain) continue;
    paidAds.push({
      position: typeof ad.position === "number" ? ad.position : i + 1,
      title: ad.title ?? domain,
      domain,
      displayUrl: ad.displayLink ?? ad.link,
      description: ad.description ?? ad.snippet,
    });
  }

  const rawTotal = raw.searchInformation?.totalResults;
  const parsedTotal =
    typeof rawTotal === "number"
      ? rawTotal
      : typeof rawTotal === "string" && /^\d+$/.test(rawTotal.replace(/,/g, ""))
        ? Number(rawTotal.replace(/,/g, ""))
        : null;

  return {
    engine: params.engine,
    query: params.query,
    country: params.country,
    location: params.location,
    organic,
    localPack,
    ...(knowledgeGraph ? { knowledgeGraph } : {}),
    ...(peopleAlsoAsk.length > 0 ? { peopleAlsoAsk } : {}),
    ...(relatedSearches.length > 0 ? { relatedSearches } : {}),
    ...(paidAds.length > 0 ? { paidAds } : {}),
    ...(parsedTotal !== null ? { estimatedTotalResults: parsedTotal } : {}),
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

        await recordApiUsage("serperSerp", 1).catch(() => {});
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
