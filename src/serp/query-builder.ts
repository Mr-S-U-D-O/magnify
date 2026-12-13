import type { BrowserReconData, NormalizedTarget } from "../types/audit.js";
import type { TargetQueryInfo } from "./types.js";

function cleanPhrase(raw: string): string {
  return raw
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–|:]+|[\s\-–|:]+$/g, "")
    .trim();
}

/**
 * Deterministically resolves the target search query from user flags
 * or falls back to Stage 1 browserRecon heuristics (<title>, H1).
 */
export function buildTargetQuery(params: {
  target: NormalizedTarget;
  browserRecon?: BrowserReconData | null;
  keyword?: string;
  city?: string;
  country?: string;
}): TargetQueryInfo {
  const country = (params.country ?? "za").trim().toLowerCase() || "za";
  const city = params.city?.trim() || undefined;
  const keyword = params.keyword?.trim() || undefined;

  if (keyword && city) {
    return {
      query: `${keyword} ${city}`,
      country,
      city,
      source: "user",
      confidence: "high",
      rationale: "User-supplied --keyword and --city",
    };
  }

  if (keyword) {
    return {
      query: keyword,
      country,
      city,
      source: "user",
      confidence: "high",
      rationale: "User-supplied --keyword",
    };
  }

  const br = params.browserRecon;
  if (br) {
    // Strip trailing brand name after |, -, – from <title>
    let titleCandidate = "";
    if (br.title) {
      const segments = br.title.split(/\s*[|\-–—]\s*/).map(cleanPhrase).filter(Boolean);
      if (segments.length > 0) {
        titleCandidate = segments[0]!;
      }
    }

    const h1Candidate = br.h1[0] ? cleanPhrase(br.h1[0]) : "";
    const bestPhrase =
      titleCandidate && titleCandidate.length >= 4 && titleCandidate.length <= 60
        ? titleCandidate
        : h1Candidate && h1Candidate.length >= 4 && h1Candidate.length <= 60
          ? h1Candidate
          : "";

    if (bestPhrase) {
      const hasCityAlready =
        city && bestPhrase.toLowerCase().includes(city.toLowerCase());
      const combined = city && !hasCityAlready ? `${bestPhrase} ${city}` : bestPhrase;
      return {
        query: combined,
        country,
        city,
        source: "inferred_heuristic",
        confidence: "medium",
        rationale: `Inferred from ${titleCandidate ? "<title>" : "<h1>"}${city ? " + --city" : ""}`,
      };
    }
  }

  // Last-resort fallback: registrable domain stem
  const stem = params.target.registrableDomain.split(".")[0] ?? params.target.registrableDomain;
  return {
    query: city ? `${stem} ${city}` : stem,
    country,
    city,
    source: "inferred_heuristic",
    confidence: "low",
    rationale: "Fallback to domain stem (no keyword or clear title/H1 found)",
  };
}
