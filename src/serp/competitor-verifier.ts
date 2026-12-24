import { z } from "zod";
import { DEFAULT_PROMPTS } from "../prompts/default-prompts.js";
import { loadPromptFile } from "../prompts/prompt-loader.js";
import type { BrowserReconData } from "../types/audit.js";
import { getCached, setCached, TTL_48H_MS } from "../utils/cache.js";
import { callGeminiJson } from "../utils/gemini-client.js";
import { recordApiUsage } from "../utils/usage-tracker.js";
import type {
  CompetitorClassification,
  ResolvedBusinessScope,
  SerpCandidateLogEntry,
} from "./types.js";

const CACHE_SOURCE = "serp-verifier";
const TIMEOUT_MS = 18_000;

export interface RawSerpCandidateForVerification {
  domain: string;
  sampleUrl: string;
  title: string;
  snippet: string;
  googleRank: number | null;
  bingRank: number | null;
  source?: "local_pack" | "paid_ad" | "organic";
  gbpRating?: number | null;
  gbpReviews?: number | null;
  geoTier?: "suburb" | "metro";
}

export interface ProspectVerificationProfile {
  domain: string;
  title: string | null;
  metaDescription: string | null;
  h1: string | null;
  cmsAndStack: string[];
  schemaTypes: string[];
  navLabels: string[];
  businessScope: ResolvedBusinessScope;
  targetQuery: string;
  city?: string;
  country?: string;
}

export type SameGeographyTier = "exact_suburb" | "same_metro" | "wrong_region";

export interface VerifiedCandidateEvaluation {
  domain: string;
  classification: CompetitorClassification;
  sameService: boolean;
  sameGeography: SameGeographyTier;
  standaloneBusiness: boolean;
  relevanceScore: number;
  reason: string;
}

const VerifierResponseSchema = z.object({
  evaluations: z.array(
    z.object({
      domain: z.string().min(1),
      classification: z.enum([
        "direct_competitor",
        "indirect_competitor",
        "directory_or_aggregator",
        "agency_or_vendor",
        "editorial_or_news",
        "unrelated",
      ]),
      sameService: z.boolean().optional(),
      sameGeography: z.enum(["exact_suburb", "same_metro", "wrong_region"]).optional(),
      standaloneBusiness: z.boolean().optional(),
      relevanceScore: z.number().min(0).max(100),
      reason: z.string().min(1),
    }),
  ),
});

const REJECT_CLASSIFICATIONS = new Set<CompetitorClassification>([
  "directory_or_aggregator",
  "agency_or_vendor",
  "editorial_or_news",
  "unrelated",
]);

const DIRECTORY_CUES = [
  "contact details",
  "phone number",
  "business directory",
  "yellow pages",
  "find local",
  "compare quotes",
  "reviews and ratings",
  "listings in",
];

const AGENCY_CUES = [
  "marketing agency",
  "digital agency",
  "web design",
  "seo agency",
  "branding agency",
  "creative agency",
  "advertising agency",
  "software development",
];

const EDITORIAL_CUES = [
  "news",
  "magazine",
  "wikipedia",
  "how to",
  "top 10",
  "best 10",
  "blog",
  "article",
];

function normalizeDomainKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/^www\./, "")
    .replace(/\.+$/, "");
}

export function buildProspectProfile(params: {
  domain: string;
  browserRecon?: BrowserReconData | null;
  businessScope: ResolvedBusinessScope;
  targetQuery: string;
  city?: string;
  country?: string;
}): ProspectVerificationProfile {
  const br = params.browserRecon;
  return {
    domain: params.domain,
    title: br?.title ?? null,
    metaDescription: br?.metaDescription ?? null,
    h1: br?.h1[0] ?? null,
    cmsAndStack: br?.cmsAndStack ?? [],
    schemaTypes: br?.schemaTypes ?? [],
    navLabels: (br?.navLinks ?? []).slice(0, 10).map((n) => n.label),
    businessScope: params.businessScope,
    targetQuery: params.targetQuery,
    ...(params.city ? { city: params.city } : {}),
    ...(params.country ? { country: params.country } : {}),
  };
}

const RETAILER_WHOLESALER_CUES = [
  "builders.co.za",
  "builders warehouse",
  "leroy merlin",
  "leroymerlin",
  "makro",
  "cashbuild",
  "chamberlains",
  "takealot",
];

function inferSameGeography(
  prospect: ProspectVerificationProfile,
  cand: RawSerpCandidateForVerification,
  text: string,
): SameGeographyTier {
  const city = prospect.city?.toLowerCase().trim() ?? "";
  if (city) {
    const suburbPart = city.split(",")[0]?.trim();
    const metroPart = city.split(",")[1]?.trim();
    if (suburbPart && suburbPart.length >= 3 && text.includes(suburbPart)) {
      return "exact_suburb";
    }
    if (metroPart && metroPart.length >= 3 && text.includes(metroPart)) {
      return "same_metro";
    }
  }
  return cand.geoTier === "metro" ? "same_metro" : "exact_suburb";
}

/**
 * Deterministic fallback classifier when `--no-ai` is set or Gemini is unavailable.
 */
export function evaluateCandidateDeterministically(
  prospect: ProspectVerificationProfile,
  cand: RawSerpCandidateForVerification,
): VerifiedCandidateEvaluation {
  const text = `${cand.domain} ${cand.title} ${cand.snippet}`.toLowerCase();
  const sameGeography = inferSameGeography(prospect, cand, text);

  if (DIRECTORY_CUES.some((cue) => text.includes(cue))) {
    return {
      domain: cand.domain,
      classification: "directory_or_aggregator",
      sameService: false,
      sameGeography,
      standaloneBusiness: false,
      relevanceScore: 10,
      reason: "Directory/listing cues detected in SERP title or snippet",
    };
  }

  if (RETAILER_WHOLESALER_CUES.some((cue) => text.includes(cue))) {
    return {
      domain: cand.domain,
      classification: "indirect_competitor",
      sameService: false,
      sameGeography,
      standaloneBusiness: true,
      relevanceScore: 25,
      reason: "Hardware retailer/wholesaler — not a hands-on local service contractor",
    };
  }

  if (
    AGENCY_CUES.some((cue) => text.includes(cue)) &&
    !/agency|marketing|web|seo/i.test(prospect.targetQuery)
  ) {
    return {
      domain: cand.domain,
      classification: "agency_or_vendor",
      sameService: false,
      sameGeography,
      standaloneBusiness: true,
      relevanceScore: 15,
      reason: "Marketing/web agency — not a direct product/service competitor",
    };
  }

  if (EDITORIAL_CUES.some((cue) => text.includes(cue)) && cand.googleRank === null) {
    return {
      domain: cand.domain,
      classification: "editorial_or_news",
      sameService: false,
      sameGeography,
      standaloneBusiness: false,
      relevanceScore: 25,
      reason: "Editorial/news article rather than a commercial competitor",
    };
  }

  // Token overlap between candidate text and prospect query + title + h1 (excluding brand stem words)
  const stop = new Set([
    "the",
    "and",
    "for",
    "with",
    "south",
    "africa",
    "johannesburg",
    "sandton",
    "cape",
    "town",
    "gauteng",
  ]);
  const domainStem = (prospect.domain.split(".")[0] ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const prospectTokens = `${prospect.targetQuery} ${prospect.title ?? ""} ${prospect.h1 ?? ""}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(/\s+/)
    .filter(
      (w) =>
        w.length >= 3 &&
        !stop.has(w) &&
        !(domainStem && domainStem.startsWith(w) && w.length >= 3 && w !== prospect.targetQuery.toLowerCase()),
    );

  const uniqueProspectTokens = Array.from(new Set(prospectTokens));
  let hits = 0;
  for (const tok of uniqueProspectTokens) {
    if (text.includes(tok)) hits += 1;
  }

  const overlapRatio = uniqueProspectTokens.length > 0 ? hits / Math.min(4, uniqueProspectTokens.length) : 0;
  let score = Math.round(overlapRatio * 75) + (cand.googleRank !== null ? 20 : 0);
  if (sameGeography === "exact_suburb") {
    score += 10;
  } else if (sameGeography === "same_metro") {
    score += 5;
  }
  if (prospect.country?.toLowerCase() === "za" && cand.domain.toLowerCase().endsWith(".co.za")) {
    score += 5;
  }
  score = Math.max(10, Math.min(95, score));

  if (score >= 70) {
    return {
      domain: cand.domain,
      classification: "direct_competitor",
      sameService: true,
      sameGeography,
      standaloneBusiness: true,
      relevanceScore: score,
      reason: "Strong topical overlap with prospect's core offering",
    };
  }
  if (score >= 55) {
    return {
      domain: cand.domain,
      classification: "indirect_competitor",
      sameService: true,
      sameGeography,
      standaloneBusiness: true,
      relevanceScore: score,
      reason: "Partial topical overlap with prospect's offering",
    };
  }

  return {
    domain: cand.domain,
    classification: "unrelated",
    sameService: false,
    sameGeography,
    standaloneBusiness: true,
    relevanceScore: score,
    reason: "Low topical relevance to prospect's core product/service",
  };
}

/**
 * Verifies up to 12 SERP candidates via Gemini (`gemini-3.5-flash-lite`, 48h cache)
 * or deterministic fallback, returning ranked kept candidates (Deep Bench of up to 6)
 * + full audit log + honesty warning.
 */
export async function verifySerpCompetitors(params: {
  prospect: ProspectVerificationProfile;
  candidates: RawSerpCandidateForVerification[];
  noAi?: boolean;
  bypassCache?: boolean;
  cacheDir?: string;
  apiKey?: string;
  model?: string;
  fetchFn?: typeof fetch;
}): Promise<{
  kept: Array<RawSerpCandidateForVerification & VerifiedCandidateEvaluation>;
  verifiedBench: Array<RawSerpCandidateForVerification & VerifiedCandidateEvaluation>;
  log: SerpCandidateLogEntry[];
  reviewWarning?: string;
}> {
  const slice = params.candidates.slice(0, 12);
  if (slice.length === 0) {
    return {
      kept: [],
      verifiedBench: [],
      log: [],
      reviewWarning: "No organic SERP candidates returned for verification.",
    };
  }

  const submittedDomainByKey = new Map<string, string>();
  for (const cand of slice) {
    const key = normalizeDomainKey(cand.domain);
    if (key && !submittedDomainByKey.has(key)) {
      submittedDomainByKey.set(key, cand.domain);
    }
  }

  const rawKey =
    "apiKey" in params
      ? params.apiKey
      : typeof process !== "undefined"
        ? process.env?.["GEMINI_API_KEY"]
        : undefined;
  const apiKey = (rawKey ?? "").trim().replace(/^["']|["']$/g, "");
  const evalMap = new Map<string, VerifiedCandidateEvaluation>();

  const cacheKey = JSON.stringify({
    prospect: params.prospect.domain,
    query: params.prospect.targetQuery,
    scope: params.prospect.businessScope,
    city: params.prospect.city ?? "",
    country: params.prospect.country ?? "",
    domains: slice.map((c) => c.domain),
  });

  const acceptGroundedEvaluations = (
    items: Array<z.infer<typeof VerifierResponseSchema>["evaluations"][number]>,
  ): VerifiedCandidateEvaluation[] => {
    const accepted: VerifiedCandidateEvaluation[] = [];
    for (const ev of items) {
      const canonicalDomain = submittedDomainByKey.get(normalizeDomainKey(ev.domain));
      if (!canonicalDomain) {
        // Strictly reject AI evaluations for domains outside the submitted candidate pool
        continue;
      }
      const isComp = !REJECT_CLASSIFICATIONS.has(ev.classification);
      const grounded: VerifiedCandidateEvaluation = {
        domain: canonicalDomain,
        classification: ev.classification,
        sameService: ev.sameService ?? isComp,
        sameGeography: ev.sameGeography ?? "same_metro",
        standaloneBusiness: ev.standaloneBusiness ?? isComp,
        relevanceScore: Math.round(ev.relevanceScore),
        reason: ev.reason.slice(0, 110),
      };
      evalMap.set(canonicalDomain.toLowerCase(), grounded);
      accepted.push(grounded);
    }
    return accepted;
  };

  if (!params.noAi && apiKey) {
    const cached = await getCached<VerifiedCandidateEvaluation[]>(
      CACHE_SOURCE,
      cacheKey,
      TTL_48H_MS,
      { bypassCache: Boolean(params.bypassCache), cacheDir: params.cacheDir },
    );
    if (cached && cached.length > 0) {
      acceptGroundedEvaluations(cached);
    } else {
      const systemInstruction =
        loadPromptFile("02-competitor-verifier.txt") ??
        DEFAULT_PROMPTS["02-competitor-verifier.txt"];

      const res = await callGeminiJson({
        apiKey,
        model: params.model,
        systemInstruction,
        prompt: JSON.stringify({
          prospect: params.prospect,
          candidates: slice,
        }),
        schema: VerifierResponseSchema,
        temperature: 0.1,
        timeoutMs: TIMEOUT_MS,
        fetchFn: params.fetchFn,
        onUsage: () => recordApiUsage("geminiCalls", 1).then(() => undefined),
      });

      if (res.ok) {
        const grounded = acceptGroundedEvaluations(res.data.evaluations);
        if (grounded.length > 0) {
          await setCached(CACHE_SOURCE, cacheKey, grounded, {
            cacheDir: params.cacheDir,
          }).catch(() => {});
        }
      }
    }
  }

  const merged = slice.map((cand) => {
    const aiEval = evalMap.get(cand.domain.toLowerCase());
    const ev = aiEval ?? evaluateCandidateDeterministically(params.prospect, cand);
    const localPackBonus =
      cand.source === "local_pack" &&
      ev.sameService &&
      ev.standaloneBusiness &&
      ev.sameGeography !== "wrong_region"
        ? 10
        : 0;
    return {
      ...cand,
      ...ev,
      relevanceScore: Math.min(100, ev.relevanceScore + localPackBonus),
    };
  });

  // Strict Honesty Gate: reject non-competitors, wrong region, non-standalone, or relevanceScore < 55
  const surviving = merged.filter(
    (m) =>
      !REJECT_CLASSIFICATIONS.has(m.classification) &&
      m.sameService &&
      m.standaloneBusiness &&
      m.sameGeography !== "wrong_region" &&
      m.relevanceScore >= 55,
  );

  // Rank: direct_competitor > indirect_competitor, then relevanceScore DESC, then Google rank
  surviving.sort((a, b) => {
    if (a.classification !== b.classification) {
      return a.classification === "direct_competitor" ? -1 : 1;
    }
    if (b.relevanceScore !== a.relevanceScore) {
      return b.relevanceScore - a.relevanceScore;
    }
    const aRank = a.googleRank ?? 99;
    const bRank = b.googleRank ?? 99;
    return aRank - bRank;
  });

  const verifiedBench = surviving.slice(0, 6);
  const selectedDomains = new Set(verifiedBench.slice(0, 3).map((s) => s.domain));
  const backupDomains = new Set(verifiedBench.slice(3, 6).map((s) => s.domain));

  const log: SerpCandidateLogEntry[] = merged.map((m) => ({
    domain: m.domain,
    sampleUrl: m.sampleUrl,
    title: m.title,
    googleRank: m.googleRank,
    bingRank: m.bingRank,
    classification: m.classification,
    relevanceScore: m.relevanceScore,
    reason: m.reason.slice(0, 110),
    decision: selectedDomains.has(m.domain)
      ? "selected"
      : backupDomains.has(m.domain)
        ? "backup"
        : "rejected",
  }));

  const reviewWarning =
    surviving.length < 3
      ? `Only ${surviving.length} verified direct competitor(s) found for "${params.prospect.targetQuery}" — consider refining the keyword or adding manual competitors.`
      : undefined;

  return {
    kept: surviving,
    verifiedBench,
    log,
    ...(reviewWarning ? { reviewWarning } : {}),
  };
}
