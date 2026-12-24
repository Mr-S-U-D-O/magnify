import type { CompetitorCandidate, SerpProvider, SerpSearchResponse } from "../serp/types.js";
import type { BrandReputationData, ModuleResult, NormalizedTarget } from "../types/audit.js";
import { TTL_48H_MS } from "../utils/cache.js";
import { makeModuleResult, runWithCacheAndIsolation } from "../utils/http.js";

const SOURCE = "brandReputation";

const REVIEW_PLATFORMS: Array<{ pattern: RegExp; name: string }> = [
  { pattern: /hellopeter\.com/i, name: "HelloPeter" },
  { pattern: /trustpilot\.com/i, name: "Trustpilot" },
  { pattern: /google\.com\/maps|maps\.google/i, name: "Google Maps" },
  { pattern: /yelp\.com/i, name: "Yelp" },
  { pattern: /tripadvisor\./i, name: "TripAdvisor" },
  { pattern: /clutch\.co/i, name: "Clutch" },
  { pattern: /snupit\.co\.za/i, name: "Snupit" },
];

const FACEBOOK_REVIEWS_RE = /facebook\.com\/.*\/reviews\b|\b\d+(?:\.\d+)?\s*(?:\/\s*5|stars?|reviews?)\b/i;

function hasNormalizedBrandMatch(candidateTitle: string, brandName: string): boolean {
  const normalize = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 2);
  const brandTokens = normalize(brandName);
  if (brandTokens.length === 0) return false;
  const titleTokens = new Set(normalize(candidateTitle));
  if (brandTokens.length === 1) {
    // Require exact whole-token match and >= 4 chars for single-word brand names
    return brandTokens[0]!.length >= 4 && titleTokens.has(brandTokens[0]!);
  }
  const matched = brandTokens.filter((t) => titleTokens.has(t)).length;
  return matched >= Math.ceil(brandTokens.length * 0.7);
}

const SOCIAL_DOMAIN_RE =
  /(instagram\.com|facebook\.com|linkedin\.com|tiktok\.com|youtube\.com|twitter\.com|x\.com)\//i;

export interface BrandReputationOptions {
  bypassCache?: boolean;
  businessName: string;
  city?: string;
  country: string;
  serpProvider: SerpProvider;
  commercialGoogleSerp?: SerpSearchResponse | null;
  selectedCompetitors?: CompetitorCandidate[];
  sitemapUrlCount?: number | null;
  skipIndexQuery?: boolean;
  preFetchedBrandSerp?: ModuleResult<SerpSearchResponse> | SerpSearchResponse | null;
}

export async function runBrandReputationRecon(
  target: NormalizedTarget,
  options: BrandReputationOptions,
): Promise<ModuleResult<BrandReputationData>> {
  const cleanName = options.businessName.trim() || target.registrableDomain;
  const locationHint = options.city?.trim() || (options.country.toLowerCase() === "za" ? "South Africa" : options.country.toUpperCase());
  const brandQuery = `"${cleanName}" ${locationHint}`.trim();

  const cacheKey = `${target.registrableDomain}::${brandQuery}::${options.country}`;

  return runWithCacheAndIsolation<BrandReputationData>(
    SOURCE,
    cacheKey,
    TTL_48H_MS,
    Boolean(options.bypassCache),
    async (startedAtMs) => {
      const preFetchedNormalized: ModuleResult<SerpSearchResponse> | null =
        options.preFetchedBrandSerp
          ? "status" in options.preFetchedBrandSerp
            ? options.preFetchedBrandSerp
            : makeModuleResult<SerpSearchResponse>(
                "serp",
                "ok",
                options.preFetchedBrandSerp,
                startedAtMs,
              )
          : null;

      const [brandSerpRes, siteRes] = await Promise.all([
        preFetchedNormalized
          ? Promise.resolve(preFetchedNormalized)
          : options.serpProvider.search({
              engine: "google",
              query: brandQuery,
              country: options.country,
              location: options.city,
              bypassCache: options.bypassCache,
            }),
        options.skipIndexQuery
          ? Promise.resolve(null)
          : options.serpProvider
              .search({
                engine: "google",
                query: `site:${target.registrableDomain}`,
                country: options.country,
                bypassCache: options.bypassCache,
              })
              .catch(() => null),
      ]);

      if (brandSerpRes.status !== "ok" || !brandSerpRes.data) {
        return makeModuleResult<BrandReputationData>(
          SOURCE,
          brandSerpRes.status === "skipped" ? "skipped" : "insufficient_data",
          null,
          startedAtMs,
          { reason: brandSerpRes.reason ?? "Brand SERP lookup unavailable" },
        );
      }

      const brandSerp = brandSerpRes.data;
      const kg = brandSerp.knowledgeGraph;
      const commercialLocal = options.commercialGoogleSerp?.localPack ?? [];

      // Cross-check prospect in commercial localPack
      const prospectLocalMatch = commercialLocal.find(
        (lp) =>
          (lp.domain && lp.domain === target.registrableDomain) ||
          hasNormalizedBrandMatch(lp.title, cleanName),
      );

      const prospectRating = kg?.rating ?? prospectLocalMatch?.rating ?? null;
      const prospectReviews = kg?.reviewCount ?? prospectLocalMatch?.reviews ?? null;

      const prospectGbp = {
        found: Boolean(kg || prospectLocalMatch),
        title: kg?.title ?? prospectLocalMatch?.title ?? null,
        rating: prospectRating,
        reviewCount: prospectReviews,
        address: kg?.address ?? null,
        phone: kg?.phone ?? null,
        category: kg?.type ?? null,
        hasKnowledgePanel: Boolean(kg),
      };

      // Competitor Reviews comparison from commercial localPack
      const competitorReviews = (options.selectedCompetitors ?? []).map((comp) => {
        const match = commercialLocal.find((lp) => lp.domain === comp.domain);
        return {
          domain: comp.domain,
          title: match?.title ?? comp.domain,
          rating: match?.rating ?? null,
          reviewCount: match?.reviews ?? null,
        };
      });

      // Third-party review sites & discovered social URLs from Brand SERP
      const thirdPartyReviewSites: Array<{ platform: string; url: string; title: string }> = [];
      const seenPlatforms = new Set<string>();
      const discoveredSocialUrls = new Set<string>(kg?.socialProfiles ?? []);

      for (const entry of brandSerp.organic) {
        for (const rp of REVIEW_PLATFORMS) {
          if (rp.pattern.test(entry.url) && !seenPlatforms.has(rp.name)) {
            seenPlatforms.add(rp.name);
            thirdPartyReviewSites.push({
              platform: rp.name,
              url: entry.url,
              title: entry.title,
            });
          }
        }
        if (
          /facebook\.com/i.test(entry.url) &&
          !seenPlatforms.has("Facebook") &&
          FACEBOOK_REVIEWS_RE.test(`${entry.url} ${entry.title} ${entry.snippet}`)
        ) {
          seenPlatforms.add("Facebook");
          thirdPartyReviewSites.push({
            platform: "Facebook",
            url: entry.url,
            title: entry.title,
          });
        }
        if (SOCIAL_DOMAIN_RE.test(entry.url)) {
          discoveredSocialUrls.add(entry.url);
        }
      }

      // Brand SERP Ownership
      const prospectEntry = brandSerp.organic.find((o) => o.domain === target.registrableDomain);
      const competitorsBiddingOnBrand = (brandSerp.paidAds ?? [])
        .filter((ad) => ad.domain && ad.domain !== target.registrableDomain)
        .map((ad) => ad.domain);

      // Optional site:domain index coverage check
      let indexedPagesEstimate: number | null = null;
      let indexStatus: BrandReputationData["indexCoverage"]["status"] = "unknown";
      const sitemapUrlCount = options.sitemapUrlCount ?? null;

      if (siteRes && siteRes.status === "ok" && siteRes.data) {
        indexedPagesEstimate = siteRes.data.estimatedTotalResults ?? null;
        if (indexedPagesEstimate !== null) {
          if (sitemapUrlCount && sitemapUrlCount > 0) {
            if (indexedPagesEstimate < Math.max(1, Math.floor(sitemapUrlCount * 0.4))) {
              indexStatus = "under_indexed";
            } else if (indexedPagesEstimate > Math.max(50, sitemapUrlCount * 3)) {
              indexStatus = "index_bloat_risk";
            } else {
              indexStatus = "healthy";
            }
          } else {
            indexStatus = indexedPagesEstimate > 0 ? "healthy" : "under_indexed";
          }
        }
      }

      const data: BrandReputationData = {
        brandQuery,
        prospectGbp,
        competitorReviews,
        thirdPartyReviewSites,
        brandSerpOwnership: {
          holdsRank1: prospectEntry?.position === 1,
          prospectRank: prospectEntry?.position ?? null,
          competitorsBiddingOnBrand: Array.from(new Set(competitorsBiddingOnBrand)),
        },
        indexCoverage: {
          indexedPagesEstimate,
          sitemapUrlCount,
          status: indexStatus,
        },
        peopleAlsoAsk: options.commercialGoogleSerp?.peopleAlsoAsk ?? [],
        relatedSearches: options.commercialGoogleSerp?.relatedSearches ?? [],
        discoveredSocialUrls: Array.from(discoveredSocialUrls),
      };

      return makeModuleResult<BrandReputationData>(SOURCE, "ok", data, startedAtMs);
    },
  );
}
