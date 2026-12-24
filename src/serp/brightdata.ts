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

const SOURCE = "serpBrightData";
const GOOGLE_TIMEOUT_MS = 25_000;
const BING_TIMEOUT_MS = 35_000;
const RETRY_BACKOFF_MS = 1500;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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
  address?: string;
  category?: string;
  type?: string;
  rating?: number;
  reviews_cnt?: number;
  reviews?: number;
}

interface BrightDataKnowledge {
  title?: string;
  name?: string;
  subtitle?: string;
  type?: string;
  description?: string;
  rating?: number;
  reviews_cnt?: number;
  reviews?: number;
  website?: string;
  site?: string;
  phone?: string;
  address?: string;
  hours?: string;
  social_profiles?: Array<{ link?: string; url?: string } | string>;
}

interface BrightDataPaaItem {
  question?: string;
  answer?: string;
  snippet?: string;
}

interface BrightDataRelatedItem {
  text?: string;
  query?: string;
}

interface BrightDataPaidItem {
  rank?: number;
  title?: string;
  link?: string;
  url?: string;
  display_link?: string;
  description?: string;
}

interface BrightDataPayload {
  organic?: BrightDataOrganicItem[];
  snack_pack?: BrightDataLocalItem[];
  local_pack?: BrightDataLocalItem[];
  knowledge?: BrightDataKnowledge;
  people_also_ask?: BrightDataPaaItem[];
  related?: Array<BrightDataRelatedItem | string>;
  paid?: BrightDataPaidItem[];
  ads?: BrightDataPaidItem[];
  general?: { results_cnt?: number };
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
      website: site,
      address: item.address,
      category: item.category ?? item.type,
      rating: typeof item.rating === "number" ? item.rating : undefined,
      reviews:
        typeof item.reviews_cnt === "number"
          ? item.reviews_cnt
          : typeof item.reviews === "number"
            ? item.reviews
            : undefined,
    };
  });

  let knowledgeGraph: SerpKnowledgeGraph | undefined;
  if (raw.knowledge && (raw.knowledge.title || raw.knowledge.name || raw.knowledge.website || raw.knowledge.description)) {
    const kg = raw.knowledge;
    const socialProfiles: string[] = [];
    for (const sp of kg.social_profiles ?? []) {
      const link = typeof sp === "string" ? sp : (sp.link ?? sp.url);
      if (link) socialProfiles.push(link);
    }
    knowledgeGraph = {
      title: kg.title ?? kg.name,
      type: kg.type ?? kg.subtitle,
      description: kg.description,
      rating: typeof kg.rating === "number" ? kg.rating : undefined,
      reviewCount:
        typeof kg.reviews_cnt === "number"
          ? kg.reviews_cnt
          : typeof kg.reviews === "number"
            ? kg.reviews
            : undefined,
      website: kg.website ?? kg.site,
      phone: kg.phone,
      address: kg.address,
      hours: kg.hours,
      ...(socialProfiles.length > 0 ? { socialProfiles } : {}),
    };
  }

  const peopleAlsoAsk: SerpPeopleAlsoAskItem[] = [];
  for (const item of raw.people_also_ask ?? []) {
    if (item.question?.trim()) {
      peopleAlsoAsk.push({
        question: item.question.trim(),
        snippet: (item.answer ?? item.snippet)?.trim() || undefined,
      });
      if (peopleAlsoAsk.length >= 8) break;
    }
  }

  const relatedSearches: string[] = [];
  for (const item of raw.related ?? []) {
    const q = typeof item === "string" ? item : (item.text ?? item.query);
    if (q?.trim()) {
      relatedSearches.push(q.trim());
      if (relatedSearches.length >= 8) break;
    }
  }

  const rawPaid = raw.paid ?? raw.ads ?? [];
  const paidAds: SerpPaidAdEntry[] = [];
  for (let i = 0; i < rawPaid.length; i++) {
    const ad = rawPaid[i]!;
    const link = ad.link ?? ad.url ?? ad.display_link ?? "";
    const domain = link.includes(".") ? extractDomain(link.startsWith("http") ? link : `https://${link}`) : "";
    if (!ad.title && !domain) continue;
    paidAds.push({
      position: typeof ad.rank === "number" ? ad.rank : i + 1,
      title: ad.title ?? domain,
      domain,
      displayUrl: ad.display_link ?? ad.link ?? ad.url,
      description: ad.description,
    });
  }

  const estimatedTotalResults =
    typeof raw.general?.results_cnt === "number" ? raw.general.results_cnt : null;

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
    ...(estimatedTotalResults !== null ? { estimatedTotalResults } : {}),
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
        let lastStatus: number | undefined;
        let lastReason = `Bright Data SERP (${params.engine}) failed`;

        for (let attempt = 0; attempt <= 1; attempt++) {
          await recordApiUsage("brightDataSerp", 1).catch(() => {});
          try {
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
            lastStatus = res.status;

            if ((res.status === 429 || res.status >= 500) && attempt === 0) {
              await sleep(RETRY_BACKOFF_MS);
              continue;
            }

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
          } catch (err) {
            lastReason = err instanceof Error ? err.message : String(err);
            if (attempt === 0) {
              await sleep(RETRY_BACKOFF_MS);
              continue;
            }
          }
        }

        return makeModuleResult<SerpSearchResponse>(SOURCE, "error", null, startedAtMs, {
          httpStatus: lastStatus,
          reason: lastReason,
        });
      },
    );
  }
}
