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
  /\bcompare\s+\d*\s*quotes?\b/i,
  /\bfind\s+(trusted|local|verified)\s+(pros|professionals|tradesmen)\b/i,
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
  manualSelected?: CompetitorCandidate[];
}

/**
 * Locates prospect ranks across Google + Bing SERP arrays, deduplicates by eTLD+1,
 * applies the directory blocklist + SERP directory heuristics, and prepares up to 15
 * candidates for AI/deterministic relevance verification.
 */
export function prepareSerpCandidatePool(params: {
  prospectDomain: string;
  googleSerps: SerpSearchResponse[];
  bingSerps: SerpSearchResponse[];
  regions?: string[];
  manualCompetitors?: string[];
}): PreparedSerpPool {
  const regions = params.regions ?? ["global", "za"];
  const prospectDomain = toRegistrableDomain(params.prospectDomain);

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
      const lpDom = lp.domain ? toRegistrableDomain(lp.domain) : "";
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
      manualSelected,
    };
  }

  const orderedCandidates: Array<{
    domain: string;
    sampleUrl: string;
    title: string;
    snippet: string;
  }> = [];
  const seenDomains = new Set<string>();

  for (const serp of params.googleSerps) {
    for (const entry of serp.organic ?? []) {
      const dom = toRegistrableDomain(entry.domain || entry.url);
      if (!dom || seenDomains.has(dom)) continue;
      seenDomains.add(dom);
      orderedCandidates.push({
        domain: dom,
        sampleUrl: entry.url,
        title: entry.title ?? dom,
        snippet: entry.snippet ?? "",
      });
    }
  }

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
      });
    }
  }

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
        googleRank: g?.rank ?? null,
        bingRank: b?.rank ?? null,
        reason: exclusion.reason ?? "Excluded directory/aggregator",
      });
      continue;
    }

    if (isSerpDirectoryHeuristic(cand.title, cand.snippet)) {
      filteredOut.push({
        domain: cand.domain,
        googleRank: g?.rank ?? null,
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
      googleRank: g?.rank ?? null,
      bingRank: b?.rank ?? null,
    });

    if (candidatesForVerification.length >= 15) break;
  }

  return {
    prospectRanks,
    candidatesForVerification,
    filteredOut,
  };
}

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
  }));

  return {
    prospectRanks: pool.prospectRanks,
    selectedCompetitors: valid.slice(0, 3),
    backupCandidates: valid.slice(3, 6),
    filteredOut: pool.filteredOut,
  };
}
