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
  display_link?: string;
  displayed_link?: string;
  clean_url?: string;
  source_url?: string;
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

function isGoogleGotoOrRedirect(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    const host = u.hostname.toLowerCase();
    return (
      (host === "google.com" || host.endsWith(".google.com") || host === "google.co.za") &&
      (u.pathname.startsWith("/goto") || u.pathname.startsWith("/url"))
    );
  } catch {
    return false;
  }
}

function recoverBrightDataOrganicUrl(item: BrightDataOrganicItem): {
  url: string;
  unrecoverableGoto: boolean;
} {
  const rawUrl = (item.link ?? item.url ?? "").trim();
  if (!rawUrl || !isGoogleGotoOrRedirect(rawUrl)) {
    return { url: rawUrl, unrecoverableGoto: false };
  }

  try {
    const u = new URL(rawUrl);
    const qUrl = u.searchParams.get("q") ?? u.searchParams.get("url");
    if (qUrl && /^https?:\/\//i.test(qUrl) && !isGoogleGotoOrRedirect(qUrl)) {
      return { url: qUrl, unrecoverableGoto: false };
    }
  } catch {
    // ignore malformed URL
  }

  for (const cand of [item.clean_url, item.source_url, item.display_link, item.displayed_link]) {
    const c = cand?.trim();
    if (!c) continue;
    const withScheme = /^https?:\/\//i.test(c) ? c : `https://${c.replace(/^\/+/, "")}`;
    const dom = extractDomain(withScheme);
    if (dom && !dom.startsWith("google.") && !isGoogleGotoOrRedirect(withScheme)) {
      return { url: withScheme, unrecoverableGoto: false };
    }
  }

  const snippetUrl = item.description?.match(/https?:\/\/[^\s"'<>)]+/i)?.[0];
  if (snippetUrl && !isGoogleGotoOrRedirect(snippetUrl)) {
    return { url: snippetUrl, unrecoverableGoto: false };
  }

  return { url: rawUrl, unrecoverableGoto: true };
}

export function normalizeBrightDataResponse(
  raw: BrightDataPayload,
  params: SerpSearchParams,
): SerpSearchResponse & { unrecoverableGotoCount?: number } {
  const organic: SerpOrganicEntry[] = [];
  let unrecoverableGotoCount = 0;
  for (let i = 0; i < (raw.organic ?? []).length; i++) {
    const item = raw.organic![i]!;
    const recovered = recoverBrightDataOrganicUrl(item);
    const url = recovered.url;
    const domain = extractDomain(url);
    if (!url || !domain) continue;
    if (recovered.unrecoverableGoto || domain === "google.com" || domain === "google.co.za") {
      unrecoverableGotoCount += 1;
    }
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
    ...(unrecoverableGotoCount > 0 ? { unrecoverableGotoCount } : {}),
  };
}

export class BrightDataSerpProvider implements SerpProvider {
  readonly name = "brightdata";
  private readonly fetchFn?: typeof fetch;

  constructor(options?: { fetchFn?: typeof fetch }) {
    this.fetchFn = options?.fetchFn;
  }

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
            const reqInit: RequestInit = {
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
            };
            const res = this.fetchFn
              ? await this.fetchFn("https://api.brightdata.com/request", reqInit)
              : await fetchWithTimeout("https://api.brightdata.com/request", reqInit, timeoutMs);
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
            const gotoCount = normalized.unrecoverableGotoCount ?? 0;
            if (
              params.engine === "google" &&
              normalized.organic.length >= 4 &&
              gotoCount / normalized.organic.length > 0.5
            ) {
              return makeModuleResult<SerpSearchResponse>(SOURCE, "error", null, startedAtMs, {
                httpStatus: 200,
                reason: "Bright Data returned obfuscated google.com/goto links",
              });
            }

            const { unrecoverableGotoCount: _ignored, ...cleanResp } = normalized;
            return makeModuleResult<SerpSearchResponse>(SOURCE, "ok", cleanResp, startedAtMs, {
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
