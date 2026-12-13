import { parse } from "tldts";
import { isExcludedCompetitorDomain } from "../constants/directory-blocklist.js";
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

/**
 * Locates the prospect's Google/Bing ranks and selects Top 3 real competitors
 * plus 3 backup candidates (#4–#6), filtering out directories/social/marketplaces.
 */
export function selectCompetitorsFromSerp(params: {
  prospectDomain: string;
  googleSerp: SerpSearchResponse | null;
  bingSerp: SerpSearchResponse | null;
  regions?: string[];
  manualCompetitors?: string[];
}): CompetitorSelectionResult {
  const regions = params.regions ?? ["global", "za"];
  const prospectDomain = toRegistrableDomain(params.prospectDomain);

  // Build rank lookup maps across Google & Bing
  const googleMap = new Map<string, { rank: number; url: string }>();
  for (const entry of params.googleSerp?.organic ?? []) {
    const dom = toRegistrableDomain(entry.domain || entry.url);
    if (dom && !googleMap.has(dom)) {
      googleMap.set(dom, { rank: entry.position, url: entry.url });
    }
  }

  const bingMap = new Map<string, { rank: number; url: string }>();
  for (const entry of params.bingSerp?.organic ?? []) {
    const dom = toRegistrableDomain(entry.domain || entry.url);
    if (dom && !bingMap.has(dom)) {
      bingMap.set(dom, { rank: entry.position, url: entry.url });
    }
  }

  const prospectGoogle = googleMap.get(prospectDomain) ?? null;
  const prospectBing = bingMap.get(prospectDomain) ?? null;

  const prospectStem = prospectDomain.split(".")[0] ?? prospectDomain;
  const googleLocalPackMentioned = (params.googleSerp?.localPack ?? []).some((lp) => {
    const lpDom = lp.domain ? toRegistrableDomain(lp.domain) : "";
    if (lpDom && lpDom === prospectDomain) return true;
    return lp.title.toLowerCase().includes(prospectStem);
  });

  const prospectRanks = {
    googleRank: prospectGoogle?.rank ?? null,
    googleRankingUrl: prospectGoogle?.url ?? null,
    bingRank: prospectBing?.rank ?? null,
    bingRankingUrl: prospectBing?.url ?? null,
    googleLocalPackMentioned,
  };

  // Manual override mode
  if (params.manualCompetitors && params.manualCompetitors.length > 0) {
    const seen = new Set<string>();
    const selectedCompetitors: CompetitorCandidate[] = [];
    for (const raw of params.manualCompetitors) {
      const dom = toRegistrableDomain(raw);
      if (!dom || dom === prospectDomain || seen.has(dom)) continue;
      seen.add(dom);
      const g = googleMap.get(dom);
      const b = bingMap.get(dom);
      selectedCompetitors.push({
        domain: dom,
        sampleUrl: g?.url ?? b?.url ?? `https://${dom}`,
        googleRank: g?.rank ?? null,
        bingRank: b?.rank ?? null,
        selectionSource: "manual",
      });
      if (selectedCompetitors.length >= 3) break;
    }

    return {
      prospectRanks,
      selectedCompetitors,
      backupCandidates: [],
      filteredOut: [],
    };
  }

  // Organic SERP selection: Google first, then supplement from Bing
  const orderedCandidates: Array<{
    domain: string;
    sampleUrl: string;
    title?: string;
    snippet?: string;
  }> = [];
  const seenDomains = new Set<string>();

  for (const entry of params.googleSerp?.organic ?? []) {
    const dom = toRegistrableDomain(entry.domain || entry.url);
    if (!dom || seenDomains.has(dom)) continue;
    seenDomains.add(dom);
    orderedCandidates.push({
      domain: dom,
      sampleUrl: entry.url,
      title: entry.title,
      snippet: entry.snippet,
    });
  }

  for (const entry of params.bingSerp?.organic ?? []) {
    const dom = toRegistrableDomain(entry.domain || entry.url);
    if (!dom || seenDomains.has(dom)) continue;
    seenDomains.add(dom);
    orderedCandidates.push({
      domain: dom,
      sampleUrl: entry.url,
      title: entry.title,
      snippet: entry.snippet,
    });
  }

  const validCandidates: CompetitorCandidate[] = [];
  const filteredOut: FilteredOutDomain[] = [];

  for (const cand of orderedCandidates) {
    const g = googleMap.get(cand.domain);
    const b = bingMap.get(cand.domain);

    if (cand.domain === prospectDomain) {
      continue;
    }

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

    validCandidates.push({
      domain: cand.domain,
      sampleUrl: cand.sampleUrl,
      googleRank: g?.rank ?? null,
      bingRank: b?.rank ?? null,
      selectionSource: "serp",
    });

    if (validCandidates.length >= 6) break;
  }

  return {
    prospectRanks,
    selectedCompetitors: validCandidates.slice(0, 3),
    backupCandidates: validCandidates.slice(3, 6),
    filteredOut,
  };
}
