import type { ModuleResult } from "../types/audit.js";

export type BusinessScope = "local" | "national_ecommerce" | "auto";
export type ResolvedBusinessScope = "local" | "national_ecommerce";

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
  website?: string;
  address?: string;
  category?: string;
  rating?: number;
  reviews?: number;
}

export type SerpLocalPackItem = SerpLocalPackEntry;

export interface SerpKnowledgeGraph {
  title?: string;
  type?: string;
  description?: string;
  rating?: number;
  reviewCount?: number;
  website?: string;
  phone?: string;
  address?: string;
  hours?: string;
  socialProfiles?: string[];
}

export interface SerpPeopleAlsoAskItem {
  question: string;
  snippet?: string;
}

export interface SerpPaidAdEntry {
  position: number;
  title: string;
  domain: string;
  displayUrl?: string;
  description?: string;
}

export interface SerpSearchResponse {
  engine: "google" | "bing";
  query: string;
  country: string;
  location?: string;
  organic: SerpOrganicEntry[];
  localPack: SerpLocalPackEntry[];
  knowledgeGraph?: SerpKnowledgeGraph;
  peopleAlsoAsk?: SerpPeopleAlsoAskItem[];
  relatedSearches?: string[];
  paidAds?: SerpPaidAdEntry[];
  estimatedTotalResults?: number | null;
}

export interface SerpSearchParams {
  engine: "google" | "bing";
  query: string;
  country: string;
  location?: string;
  bypassCache?: boolean;
}

export type SerpSearchOptions = SerpSearchParams;

export interface SerpProvider {
  readonly name: string;
  search(params: SerpSearchParams): Promise<ModuleResult<SerpSearchResponse>>;
  searchPlaces?(
    query: string,
    opts?: { gl?: string; location?: string; bypassCache?: boolean },
  ): Promise<SerpLocalPackItem[]>;
}

export interface AdaptiveQueryLadder {
  suburbSpecific: string;
  suburbCategory: string;
  metroSpecific: string;
  mapsQuery: string;
}

export interface TargetQueryInfo {
  query: string;
  primaryQuery: string;
  queriesUsed: string[];
  queryLadder?: AdaptiveQueryLadder;
  tradeCategory?: string;
  businessScope: ResolvedBusinessScope;
  requestedScope: BusinessScope;
  country: string;
  city?: string;
  source: "user" | "gemini_evidence" | "inferred_taxonomy" | "inferred_heuristic";
  confidence: "high" | "medium" | "low";
  rationale: string;
}

export type CompetitorClassification =
  | "direct_competitor"
  | "indirect_competitor"
  | "directory_or_aggregator"
  | "agency_or_vendor"
  | "editorial_or_news"
  | "unrelated";

export interface CompetitorCandidate {
  domain: string;
  sampleUrl: string;
  googleRank: number | null;
  bingRank: number | null;
  selectionSource: "serp" | "manual";
  source?: "local_pack" | "paid_ad" | "organic";
  gbpRating?: number | null;
  gbpReviews?: number | null;
  geoTier?: "suburb" | "metro";
  benchmarkLabel?: string | null;
  commercialThreatScore?: number;
  winningDimensions?: string[];
  relevanceScore?: number;
  classification?: CompetitorClassification;
  relevanceReason?: string;
}

export interface SerpCandidateLogEntry {
  domain: string;
  sampleUrl: string;
  title: string;
  googleRank: number | null;
  bingRank: number | null;
  classification: CompetitorClassification;
  relevanceScore: number;
  reason: string;
  decision: "selected" | "backup" | "rejected";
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
  serpCandidatesLog?: SerpCandidateLogEntry[];
  reviewWarning?: string;
}
