import { parse } from "tldts";
import { isExcludedCompetitorDomain } from "../constants/directory-blocklist.js";
import type { RawSerpCandidateForVerification } from "./competitor-verifier.js";
import type {
  CompetitorCandidate,
  CompetitorSelectionResult,
  FilteredOutDomain,
  SerpSearchResponse,
} from "./types.js";

function toRegistrableDomain(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return "";
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const host = new URL(withScheme).hostname.toLowerCase();
    return parse(host).domain ?? host;
  } catch {
    return parse(trimmed).domain ?? trimmed;
  }
}

const SERP_DIRECTORY_PATTERNS: RegExp[] = [
  /\b(top|best)\s+\d+\b/i,
  /\bcompare\s+\d*\s*(?:free\s+)?quotes?\b/i,
  /\bget\s+\d+\s*(?:free\s+)?quotes?\b/i,
  /\bfree\s+quotes?\s+from\s+vetted\b/i,
  /\bquotes?\s+near\s+me\b/i,
  /\bfind\s+(?:a\s+local|trusted|local|verified)\s+(?:pros|professionals|tradesmen|contractors)\b/i,
  /\bbusiness\s+directory\b/i,
  /\byellow\s+pages\b/i,
];

export function isSerpDirectoryHeuristic(title?: string, snippet?: string): boolean {
  const combined = `${title ?? ""} ${snippet ?? ""}`.trim();
  if (!combined) return false;
  return SERP_DIRECTORY_PATTERNS.some((re) => re.test(combined));
}

export interface PreparedSerpPool {
  prospectRanks: CompetitorSelectionResult["prospectRanks"];
  candidatesForVerification: RawSerpCandidateForVerification[];
  filteredOut: FilteredOutDomain[];
  directoryRatio: number;
  manualSelected?: CompetitorCandidate[];
}

/**
 * Locates prospect ranks across Google + Bing SERP arrays, harvests candidates from
 * Local Pack, Paid Ads, and Organic results, deduplicates by eTLD+1, applies the
 * directory blocklist + SERP directory heuristics, computes `directoryRatio`, and
 * prepares up to 12 candidates (local_pack -> paid_ad -> organic) for verification.
 */
export function prepareSerpCandidatePool(params: {
  prospectDomain: string;
  googleSerps: SerpSearchResponse[];
  bingSerps: SerpSearchResponse[];
  regions?: string[];
  manualCompetitors?: string[];
  geoTier?: "suburb" | "metro";
  serpGeoTiers?: Array<"suburb" | "metro">;
}): PreparedSerpPool {
  const regions = params.regions ?? ["global", "za"];
  const prospectDomain = toRegistrableDomain(params.prospectDomain);
  const defaultGeoTier = params.geoTier ?? "suburb";

  const googleMap = new Map<string, { rank: number; url: string }>();
  for (const serp of params.googleSerps) {
    for (const entry of serp.organic ?? []) {
      const dom = toRegistrableDomain(entry.domain || entry.url);
      if (dom && !googleMap.has(dom)) {
        googleMap.set(dom, { rank: entry.position, url: entry.url });
      }
    }
  }

  const bingMap = new Map<string, { rank: number; url: string }>();
  for (const serp of params.bingSerps) {
    for (const entry of serp.organic ?? []) {
      const dom = toRegistrableDomain(entry.domain || entry.url);
      if (dom && !bingMap.has(dom)) {
        bingMap.set(dom, { rank: entry.position, url: entry.url });
      }
    }
  }

  const prospectGoogle = googleMap.get(prospectDomain) ?? null;
  const prospectBing = bingMap.get(prospectDomain) ?? null;

  const prospectStem = prospectDomain.split(".")[0] ?? prospectDomain;
  const googleLocalPackMentioned = params.googleSerps.some((serp) =>
    (serp.localPack ?? []).some((lp) => {
      const lpDom = lp.domain || lp.website ? toRegistrableDomain(lp.domain ?? lp.website ?? "") : "";
      if (lpDom && lpDom === prospectDomain) return true;
      return lp.title.toLowerCase().includes(prospectStem);
    }),
  );

  const prospectRanks = {
    googleRank: prospectGoogle?.rank ?? null,
    googleRankingUrl: prospectGoogle?.url ?? null,
    bingRank: prospectBing?.rank ?? null,
    bingRankingUrl: prospectBing?.url ?? null,
    googleLocalPackMentioned,
  };

  if (params.manualCompetitors && params.manualCompetitors.length > 0) {
    const seen = new Set<string>();
    const manualSelected: CompetitorCandidate[] = [];
    for (const raw of params.manualCompetitors) {
      const dom = toRegistrableDomain(raw);
      if (!dom || dom === prospectDomain || seen.has(dom)) continue;
      seen.add(dom);
      const g = googleMap.get(dom);
      const b = bingMap.get(dom);
      manualSelected.push({
        domain: dom,
        sampleUrl: g?.url ?? b?.url ?? `https://${dom}`,
        googleRank: g?.rank ?? null,
        bingRank: b?.rank ?? null,
        selectionSource: "manual",
      });
      if (manualSelected.length >= 3) break;
    }

    return {
      prospectRanks,
      candidatesForVerification: [],
      filteredOut: [],
      directoryRatio: 0,
      manualSelected,
    };
  }

  const orderedCandidates: Array<{
    domain: string;
    sampleUrl: string;
    title: string;
    snippet: string;
    source: "local_pack" | "paid_ad" | "organic";
    gbpRating: number | null;
    gbpReviews: number | null;
    geoTier: "suburb" | "metro";
    localPackRank: number | null;
  }> = [];
  const seenDomains = new Set<string>();

  // 1. Harvest Local Pack websites first
  params.googleSerps.forEach((serp, serpIdx) => {
    const tier = params.serpGeoTiers?.[serpIdx] ?? defaultGeoTier;
    for (const lp of serp.localPack ?? []) {
      const rawSite = lp.website || lp.domain || "";
      const dom = rawSite ? toRegistrableDomain(rawSite) : "";
      if (!dom || seenDomains.has(dom) || dom === prospectDomain) continue;
      if (isExcludedCompetitorDomain(dom, regions).excluded) continue;
      seenDomains.add(dom);
      const sampleUrl = rawSite.startsWith("http") ? rawSite : `https://${dom}`;
      orderedCandidates.push({
        domain: dom,
        sampleUrl,
        title: lp.title || dom,
        snippet: [lp.category, lp.address].filter(Boolean).join(" · "),
        source: "local_pack",
        gbpRating: typeof lp.rating === "number" ? lp.rating : null,
        gbpReviews: typeof lp.reviews === "number" ? lp.reviews : null,
        geoTier: tier,
        localPackRank: lp.position,
      });
    }
  });

  // 2. Harvest Paid Ads second
  params.googleSerps.forEach((serp, serpIdx) => {
    const tier = params.serpGeoTiers?.[serpIdx] ?? defaultGeoTier;
    for (const ad of serp.paidAds ?? []) {
      const rawSite = ad.domain || ad.displayUrl || "";
      const dom = rawSite ? toRegistrableDomain(rawSite) : "";
      if (!dom || seenDomains.has(dom)) continue;
      seenDomains.add(dom);
      const sampleUrl = rawSite.startsWith("http") ? rawSite : `https://${dom}`;
      orderedCandidates.push({
        domain: dom,
        sampleUrl,
        title: ad.title || dom,
        snippet: ad.description ?? "",
        source: "paid_ad",
        gbpRating: null,
        gbpReviews: null,
        geoTier: tier,
        localPackRank: null,
      });
    }
  });

  // 3. Harvest Google Organic third (and compute directoryRatio across organic results)
  let totalOrganicCount = 0;
  let blockedOrganicCount = 0;

  params.googleSerps.forEach((serp, serpIdx) => {
    const tier = params.serpGeoTiers?.[serpIdx] ?? defaultGeoTier;
    for (const entry of serp.organic ?? []) {
      const dom = toRegistrableDomain(entry.domain || entry.url);
      if (!dom) continue;
      if (dom !== prospectDomain) {
        totalOrganicCount += 1;
        const dirBlock = isExcludedCompetitorDomain(dom, regions);
        if (dirBlock.excluded || isSerpDirectoryHeuristic(entry.title, entry.snippet)) {
          blockedOrganicCount += 1;
        }
      }
      if (seenDomains.has(dom)) continue;
      seenDomains.add(dom);
      orderedCandidates.push({
        domain: dom,
        sampleUrl: entry.url,
        title: entry.title ?? dom,
        snippet: entry.snippet ?? "",
        source: "organic",
        gbpRating: null,
        gbpReviews: null,
        geoTier: tier,
        localPackRank: null,
      });
    }
  });

  // 4. Harvest Bing Organic if present
  for (const serp of params.bingSerps) {
    for (const entry of serp.organic ?? []) {
      const dom = toRegistrableDomain(entry.domain || entry.url);
      if (!dom || seenDomains.has(dom)) continue;
      seenDomains.add(dom);
      orderedCandidates.push({
        domain: dom,
        sampleUrl: entry.url,
        title: entry.title ?? dom,
        snippet: entry.snippet ?? "",
        source: "organic",
        gbpRating: null,
        gbpReviews: null,
        geoTier: defaultGeoTier,
        localPackRank: null,
      });
    }
  }

  const directoryRatio =
    totalOrganicCount > 0 ? Number((blockedOrganicCount / totalOrganicCount).toFixed(2)) : 0;

  const candidatesForVerification: RawSerpCandidateForVerification[] = [];
  const filteredOut: FilteredOutDomain[] = [];

  for (const cand of orderedCandidates) {
    const g = googleMap.get(cand.domain);
    const b = bingMap.get(cand.domain);

    if (cand.domain === prospectDomain) continue;

    const exclusion = isExcludedCompetitorDomain(cand.domain, regions);
    if (exclusion.excluded) {
      filteredOut.push({
        domain: cand.domain,
        googleRank: g?.rank ?? cand.localPackRank,
        bingRank: b?.rank ?? null,
        reason: exclusion.reason ?? "Excluded directory/aggregator",
      });
      continue;
    }

    if (isSerpDirectoryHeuristic(cand.title, cand.snippet)) {
      filteredOut.push({
        domain: cand.domain,
        googleRank: g?.rank ?? cand.localPackRank,
        bingRank: b?.rank ?? null,
        reason: "serp_directory_heuristic",
      });
      continue;
    }

    candidatesForVerification.push({
      domain: cand.domain,
      sampleUrl: cand.sampleUrl,
      title: cand.title,
      snippet: cand.snippet,
      googleRank: g?.rank ?? cand.localPackRank,
      bingRank: b?.rank ?? null,
      source: cand.source,
      gbpRating: cand.gbpRating,
      gbpReviews: cand.gbpReviews,
      geoTier: cand.geoTier,
    });

    if (candidatesForVerification.length >= 12) break;
  }

  return {
    prospectRanks,
    candidatesForVerification,
    filteredOut,
    directoryRatio,
  };
}

export const extractCompetitorCandidates = prepareSerpCandidatePool;

/**
 * Backward-compatible synchronous selector (used in unit tests without AI verifier).
 */
export function selectCompetitorsFromSerp(params: {
  prospectDomain: string;
  googleSerp: SerpSearchResponse | null;
  bingSerp: SerpSearchResponse | null;
  regions?: string[];
  manualCompetitors?: string[];
}): CompetitorSelectionResult {
  const pool = prepareSerpCandidatePool({
    prospectDomain: params.prospectDomain,
    googleSerps: params.googleSerp ? [params.googleSerp] : [],
    bingSerps: params.bingSerp ? [params.bingSerp] : [],
    regions: params.regions,
    manualCompetitors: params.manualCompetitors,
  });

  if (pool.manualSelected) {
    return {
      prospectRanks: pool.prospectRanks,
      selectedCompetitors: pool.manualSelected,
      backupCandidates: [],
      filteredOut: [],
    };
  }

  const valid: CompetitorCandidate[] = pool.candidatesForVerification.slice(0, 6).map((c) => ({
    domain: c.domain,
    sampleUrl: c.sampleUrl,
    googleRank: c.googleRank,
    bingRank: c.bingRank,
    selectionSource: "serp",
    source: c.source,
    gbpRating: c.gbpRating,
    gbpReviews: c.gbpReviews,
    geoTier: c.geoTier,
  }));

  return {
    prospectRanks: pool.prospectRanks,
    selectedCompetitors: valid.slice(0, 3),
    backupCandidates: valid.slice(3, 6),
    filteredOut: pool.filteredOut,
  };
}
