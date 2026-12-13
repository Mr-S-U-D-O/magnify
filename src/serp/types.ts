import type { ModuleResult } from "../types/audit.js";

export interface SerpOrganicEntry {
  position: number;
  title: string;
  url: string;
  domain: string;
  snippet?: string;
}

export interface SerpLocalPackEntry {
  position: number;
  title: string;
  domain?: string;
  rating?: number;
  reviews?: number;
}

export interface SerpSearchResponse {
  engine: "google" | "bing";
  query: string;
  country: string;
  location?: string;
  organic: SerpOrganicEntry[];
  localPack: SerpLocalPackEntry[];
}

export interface SerpSearchParams {
  engine: "google" | "bing";
  query: string;
  country: string;
  location?: string;
  bypassCache?: boolean;
}

export interface SerpProvider {
  readonly name: string;
  search(params: SerpSearchParams): Promise<ModuleResult<SerpSearchResponse>>;
}

export interface TargetQueryInfo {
  query: string;
  country: string;
  city?: string;
  source: "user" | "inferred_heuristic";
  confidence: "high" | "medium" | "low";
  rationale: string;
}

export interface CompetitorCandidate {
  domain: string;
  sampleUrl: string;
  googleRank: number | null;
  bingRank: number | null;
  selectionSource: "serp" | "manual";
}

export interface FilteredOutDomain {
  domain: string;
  googleRank: number | null;
  bingRank: number | null;
  reason: string;
}

export interface CompetitorSelectionResult {
  prospectRanks: {
    googleRank: number | null;
    googleRankingUrl: string | null;
    bingRank: number | null;
    bingRankingUrl: string | null;
    googleLocalPackMentioned: boolean;
  };
  selectedCompetitors: CompetitorCandidate[];
  backupCandidates: CompetitorCandidate[];
  filteredOut: FilteredOutDomain[];
}
