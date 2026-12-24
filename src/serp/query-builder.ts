import { z } from "zod";
import { classifyLocalTrade } from "../constants/sa-geo-taxonomy.js";
import { getDefaultPrompt } from "../prompts/default-prompts.js";
import type {
  BrowserReconData,
  BrowserReconNavLink,
  LocationResolutionResult,
  MultiZoneEvidenceBag,
  NormalizedTarget,
} from "../types/audit.js";
import { callGeminiJson } from "../utils/gemini-client.js";
import type {
  AdaptiveQueryLadder,
  BusinessScope,
  ResolvedBusinessScope,
  TargetQueryInfo,
} from "./types.js";

export const COUNTRY_NAMES: Record<string, string> = {
  za: "South Africa",
  us: "USA",
  uk: "UK",
  gb: "UK",
  au: "Australia",
  ca: "Canada",
  nz: "New Zealand",
  ie: "Ireland",
  sg: "Singapore",
  ae: "UAE",
  de: "Germany",
  nl: "Netherlands",
  fr: "France",
  in: "India",
  es: "Spain",
  it: "Italy",
  pt: "Portugal",
  br: "Brazil",
  mx: "Mexico",
  ke: "Kenya",
  ng: "Nigeria",
  my: "Malaysia",
  ph: "Philippines",
  ch: "Switzerland",
  at: "Austria",
  be: "Belgium",
  se: "Sweden",
  no: "Norway",
  dk: "Denmark",
  pl: "Poland",
};

const MARKETING_FLUFF_PATTERNS: RegExp[] = [
  /\bpremium\s+brands?\b/gi,
  /\bluxury\s+brands?\b/gi,
  /\bbest\b/gi,
  /\btop\b/gi,
  /\bquality\b/gi,
  /\bleading\b/gi,
  /\baffordable\b/gi,
  /\btrusted\b/gi,
  /\bprofessional\b/gi,
  /\bnumber\s*one\b/gi,
  /\b#1\b/gi,
  /\bbrands?\b/gi,
];

const BOILERPLATE_NAV_OR_GENERIC_RE =
  /^(?:home|home\s+page|about|about\s+us|our\s+story|our\s+team|team|contact|contact\s+us|get\s+in\s+touch|reach\s+us|blog|news|articles|faq|faqs|login|log\s+in|sign\s+in|sign\s+up|register|account|my\s+account|cart|basket|checkout|privacy|privacy\s+policy|terms|terms\s+(?:of\s+service|and\s+conditions)|careers|jobs|menu|shop|store|all|view\s+all|more|learn\s+more|read\s+more|search|services|products|solutions|portfolio|gallery|testimonials|reviews|pricing|book\s+now|get\s+a\s+quote|request\s+a\s+quote|free\s+quote|welcome|official\s+site|index)$/i;

function cleanPhrase(raw: string): string {
  return raw
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–|:,.•]+|[\s\-–|:,.•]+$/g, "")
    .trim();
}

export function stripMarketingFluff(raw: string): string {
  let out = raw;
  for (const re of MARKETING_FLUFF_PATTERNS) {
    out = out.replace(re, " ");
  }
  return cleanPhrase(out);
}

/**
 * Resolves `businessScope` ("local" vs "national_ecommerce") from explicit user flag
 * or Stage 1 browserRecon signals (Shopify/WooCommerce/Product schema/shop nav links).
 */
export function resolveBusinessScope(params: {
  requestedScope?: BusinessScope;
  browserRecon?: BrowserReconData | null;
  city?: string;
}): ResolvedBusinessScope {
  const req = params.requestedScope ?? "auto";
  if (req === "local" || req === "national_ecommerce") {
    return req;
  }

  const br = params.browserRecon;
  if (br) {
    const ecomCms = br.cmsAndStack.some((s) => /shopify|woocommerce/i.test(s));
    const hasCartOrCheckoutNav = br.navLinks.some((n) =>
      /\b(cart|checkout|add[-_ ]to[-_ ]cart|basket)\b/i.test(`${n.label} ${n.path}`),
    );
    if (ecomCms || (hasCartOrCheckoutNav && !params.city?.trim())) {
      return "national_ecommerce";
    }
    const hasStrongStoreSchema = br.schemaTypes.some((t) => /^(product|onlinestore|store)$/i.test(t));
    if (hasStrongStoreSchema && hasCartOrCheckoutNav && !params.city?.trim()) {
      return "national_ecommerce";
    }
  }

  return "local";
}

/**
 * Splits comma-separated user keywords, strips marketing fluff ("premium brand", "best", etc.),
 * and returns up to 2 clean search terms ordered with the most concrete product/service term first.
 */
export function sanitizeKeywordTerms(rawKeyword: string): string[] {
  const parts = rawKeyword
    .split(/[,;|]+/)
    .map((p) => stripMarketingFluff(p))
    .filter((p) => p.length >= 2);

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const p of parts) {
    const lower = p.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      unique.push(p);
    }
  }

  // Prefer multi-word concrete product/service terms (e.g. "body lotion") before broad single-word category ("cosmetics")
  unique.sort((a, b) => {
    const wordsA = a.split(/\s+/).length;
    const wordsB = b.split(/\s+/).length;
    return wordsB - wordsA;
  });

  return unique.slice(0, 2);
}

function stripBrandTokens(phrase: string, registrableDomain: string): string {
  const stem = (registrableDomain.split(".")[0] ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const cleanedInput = cleanPhrase(
    phrase.replace(/^(?:welcome\s+to|home\s+of|official\s+site\s+(?:of|for))\s+/i, ""),
  );
  if (!stem) return cleanedInput;

  const words = cleanedInput.split(/\s+/).filter(Boolean);
  let startIdx = 0;
  let acc = "";
  for (let i = 0; i < words.length - 1; i++) {
    const w = words[i]!.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!w) break;
    if (stem.startsWith(acc + w)) {
      acc += w;
      startIdx = i + 1;
    } else {
      break;
    }
  }

  // Also trim trailing brand tokens (e.g. "Plumbing Services by Acme")
  let endIdx = words.length;
  if (endIdx - startIdx > 1) {
    const lastWord = words[endIdx - 1]!.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (lastWord && (lastWord === stem || (lastWord.length >= 4 && stem.includes(lastWord)))) {
      endIdx -= 1;
      if (endIdx - startIdx > 1 && /^(by|at|from|-)$/i.test(words[endIdx - 1]!)) {
        endIdx -= 1;
      }
    }
  }

  const remainder = words.slice(startIdx, endIdx).join(" ");
  if (remainder.length >= 4 && (startIdx > 0 || endIdx < words.length)) {
    return cleanPhrase(remainder.replace(/\b(south africa|home|welcome|official)\b/gi, ""));
  }
  return cleanedInput;
}

function isBrandOnlySegment(segment: string, registrableDomain: string): boolean {
  const stem = (registrableDomain.split(".")[0] ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const stripped = segment
    .replace(/^(?:welcome\s+to|home\s+of|official\s+site\s+(?:of|for))\s+/i, "")
    .replace(/\b(?:pty|ltd|inc|llc|corp|group|co|home|welcome|official|site|website)\b/gi, " ")
    .trim();
  const compact = stripped.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!compact) return true;
  if (!stem) return false;
  return compact === stem || stem.includes(compact) || compact.includes(stem);
}

function isValidInferredPhrase(phrase: string, registrableDomain: string): boolean {
  const cleaned = cleanPhrase(phrase);
  if (cleaned.length < 4 || cleaned.length > 55) return false;
  if (!/[a-zA-Z]{3,}/.test(cleaned)) return false;
  if (BOILERPLATE_NAV_OR_GENERIC_RE.test(cleaned)) return false;
  if (isBrandOnlySegment(cleaned, registrableDomain)) return false;
  const wordCount = cleaned.split(/\s+/).length;
  if (wordCount > 6) return false;
  return true;
}

function extractNavServicePhrases(
  navLinks: BrowserReconNavLink[],
  registrableDomain: string,
): string[] {
  const rawPhrases: string[] = [];
  for (const link of navLinks) {
    const label = cleanPhrase(link.label);
    if (!label || BOILERPLATE_NAV_OR_GENERIC_RE.test(label)) continue;
    if (/^\d+$/.test(label)) continue;
    const candidate = stripBrandTokens(stripMarketingFluff(label), registrableDomain);
    if (isValidInferredPhrase(candidate, registrableDomain)) {
      rawPhrases.push(candidate);
    }
  }

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const p of rawPhrases) {
    const k = p.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      unique.push(p);
    }
  }

  // Prefer concrete 2–4 word phrases over single words
  unique.sort((a, b) => {
    const wa = a.split(/\s+/).length;
    const wb = b.split(/\s+/).length;
    const scoreA = wa >= 2 && wa <= 4 ? 0 : 1;
    const scoreB = wb >= 2 && wb <= 4 ? 0 : 1;
    return scoreA - scoreB;
  });

  return unique.slice(0, 2);
}

function stripLocationTail(phrase: string, city?: string, countryLabel?: string): string {
  let out = phrase;
  if (city) {
    const primaryCity = city.split(",")[0]?.trim();
    if (primaryCity) {
      const escapedCity = primaryCity.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      out = out.replace(new RegExp(`\\s+(?:in|across|throughout|around|serving)\\s+${escapedCity}\\b.*$`, "i"), "");
    }
  }
  if (countryLabel) {
    const escapedCountry = countryLabel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`\\s+(?:in|across|throughout|serving)\\s+${escapedCountry}\\b.*$`, "i"), "");
  }
  out = out.replace(/\s+(?:in|across|throughout|serving)\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?$/g, "");
  return cleanPhrase(out);
}

function extractMetaDescriptionPhrases(
  metaDescription: string | null,
  registrableDomain: string,
  city?: string,
  countryLabel?: string,
): string[] {
  if (!metaDescription) return [];
  const clauses = metaDescription
    .split(/[.!?;|•–—]+/)
    .map(cleanPhrase)
    .filter((c) => c.length >= 4);

  const candidates: string[] = [];
  for (const clause of clauses) {
    let body = clause;
    for (let pass = 0; pass < 2; pass++) {
      body = body.replace(
        /^(?:we\s+(?:are|offer|provide|supply|deliver|install|speciali[sz]e\s+in)|speciali[sz]ing\s+in|discover|explore|shop|buy|order|get|find|your\s+(?:local|trusted|premier)?)\s+/i,
        "",
      );
    }
    body = stripLocationTail(body, city, countryLabel);

    const subParts = body
      .split(/\s*(?:,|&|\band\b)\s*/i)
      .map((part) => stripBrandTokens(stripMarketingFluff(stripLocationTail(part, city, countryLabel)), registrableDomain))
      .filter((part) => isValidInferredPhrase(part, registrableDomain));

    if (subParts.length > 0) {
      candidates.push(...subParts);
    } else {
      const whole = stripBrandTokens(stripMarketingFluff(body), registrableDomain);
      if (isValidInferredPhrase(whole, registrableDomain)) {
        candidates.push(whole);
      }
    }
  }

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    const k = c.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      unique.push(c);
    }
  }
  return unique.slice(0, 2);
}

/**
 * Deterministically resolves `businessScope`, `primaryQuery`, and `queriesUsed[]`
 * from user flags or Stage 1 browserRecon heuristics.
 */
export function buildTargetQuery(params: {
  target: NormalizedTarget;
  browserRecon?: BrowserReconData | null;
  keyword?: string;
  city?: string;
  country?: string;
  businessScope?: BusinessScope;
}): TargetQueryInfo {
  const country = (params.country ?? "za").trim().toLowerCase() || "za";
  const countryLabel = COUNTRY_NAMES[country] ?? country.toUpperCase();
  const city = params.city?.trim() || undefined;
  const rawKeyword = params.keyword?.trim() || undefined;
  const requestedScope: BusinessScope = params.businessScope ?? "auto";
  const businessScope = resolveBusinessScope({
    requestedScope,
    browserRecon: params.browserRecon,
    city,
  });

  const formatForScope = (term: string): string => {
    if (businessScope === "national_ecommerce") {
      return term.toLowerCase().includes(countryLabel.toLowerCase())
        ? term
        : `${term} ${countryLabel}`;
    }
    if (city) {
      const primaryCity = city.split(",")[0]?.trim() || city;
      return term.toLowerCase().includes(primaryCity.toLowerCase())
        ? term
        : `${term} ${primaryCity}`;
    }
    return term;
  };

  if (rawKeyword) {
    const cleanTerms = sanitizeKeywordTerms(rawKeyword);
    const effectiveTerms = cleanTerms.length > 0 ? cleanTerms : [cleanPhrase(rawKeyword)];
    const queriesUsed = effectiveTerms.map(formatForScope);
    const primaryQuery = queriesUsed[0]!;

    return {
      query: primaryQuery,
      primaryQuery,
      queriesUsed,
      businessScope,
      requestedScope,
      country,
      city,
      source: "user",
      confidence: "high",
      rationale: `User-supplied keyword (${businessScope}, ${queriesUsed.length} clean ${queriesUsed.length === 1 ? "query" : "queries"})`,
    };
  }

  const br = params.browserRecon;
  if (br) {
    let titleCandidate = "";
    if (br.title) {
      const segments = br.title
        .split(/\s*[|\-–—:]\s*/)
        .map(cleanPhrase)
        .filter((s) => s.length >= 3 && !BOILERPLATE_NAV_OR_GENERIC_RE.test(s));
      const nonBrandSeg = segments.find((s) => !isBrandOnlySegment(s, params.target.registrableDomain));
      if (nonBrandSeg) {
        const cleaned = stripBrandTokens(stripMarketingFluff(nonBrandSeg), params.target.registrableDomain);
        if (isValidInferredPhrase(cleaned, params.target.registrableDomain)) {
          titleCandidate = cleaned;
        }
      }
    }

    let h1Candidate = "";
    if (br.h1[0]) {
      const cleaned = stripBrandTokens(stripMarketingFluff(br.h1[0]), params.target.registrableDomain);
      if (isValidInferredPhrase(cleaned, params.target.registrableDomain)) {
        h1Candidate = cleaned;
      }
    }

    const navCandidates = extractNavServicePhrases(br.navLinks ?? [], params.target.registrableDomain);
    const metaCandidates = extractMetaDescriptionPhrases(
      br.metaDescription,
      params.target.registrableDomain,
      city,
      countryLabel,
    );

    const orderedCandidates: Array<{ phrase: string; source: string }> = [];
    if (titleCandidate) orderedCandidates.push({ phrase: titleCandidate, source: "<title>" });
    if (h1Candidate) orderedCandidates.push({ phrase: h1Candidate, source: "<h1>" });
    for (const p of navCandidates) orderedCandidates.push({ phrase: p, source: "navLinks" });
    for (const p of metaCandidates) orderedCandidates.push({ phrase: p, source: "metaDescription" });

    const queriesUsed: string[] = [];
    const seenFormatted = new Set<string>();
    const sourcesUsed: string[] = [];

    for (const item of orderedCandidates) {
      const formatted = formatForScope(item.phrase);
      const key = formatted.toLowerCase();
      if (!seenFormatted.has(key)) {
        seenFormatted.add(key);
        queriesUsed.push(formatted);
        if (!sourcesUsed.includes(item.source)) sourcesUsed.push(item.source);
        if (queriesUsed.length >= 2) break;
      }
    }

    if (queriesUsed.length > 0) {
      return {
        query: queriesUsed[0]!,
        primaryQuery: queriesUsed[0]!,
        queriesUsed,
        businessScope,
        requestedScope,
        country,
        city,
        source: "inferred_heuristic",
        confidence: "medium",
        rationale: `Inferred from ${sourcesUsed.join(" + ")} (${businessScope})`,
      };
    }
  }

  const stem = params.target.registrableDomain.split(".")[0] ?? params.target.registrableDomain;
  const primaryQuery = formatForScope(stem);
  return {
    query: primaryQuery,
    primaryQuery,
    queriesUsed: [primaryQuery],
    businessScope,
    requestedScope,
    country,
    city,
    source: "inferred_heuristic",
    confidence: "low",
    rationale: `Fallback to domain stem (${businessScope})`,
  };
}

const GENERIC_NON_BRAND_WORDS = new Set([
  "the", "and", "for", "with", "pro", "sa", "za", "south", "africa", "co", "pty", "ltd",
  "inc", "llc", "corp", "group", "services", "service", "solutions", "contractors", "contractor",
  "company", "home", "welcome", "roof", "roofing", "plumbing", "plumber", "electrical", "electrician",
  "solar", "security", "cleaning", "cleaners", "painting", "painters", "building", "builders",
  "renovation", "renovations", "maintenance", "repairs", "repair", "waterproofing", "paving",
  "landscaping", "tree", "felling", "pest", "control", "aircon", "hvac", "gate", "motors",
  "fencing", "pool", "pools", "glass", "aluminium", "tiling", "flooring", "carpentry",
  "johannesburg", "pretoria", "cape", "town", "durban", "boksburg", "benoni", "sandton",
  "centurion", "randburg", "midrand", "roodepoort", "kempton", "park", "edenvale", "alberton",
]);

const GENERIC_ONLY_QUERY_RE = /^(?:home|welcome|services?|company|solutions?|contact|about|south africa)$/i;

export function validateBuyerIntentQuery(params: {
  query: string;
  businessName?: string;
  domain: string;
  fallbackQuery: string;
  locationLabel?: string;
}): { valid: boolean; cleanedQuery: string; rejectionReason?: string } {
  const raw = params.query.replace(/\s+/g, " ").trim();
  if (!raw || raw.length < 4) {
    return { valid: false, cleanedQuery: params.fallbackQuery, rejectionReason: "Query too short or empty" };
  }

  const lower = raw.toLowerCase();
  const domainLower = params.domain.toLowerCase();
  const domainStem = (domainLower.split(".")[0] ?? "").replace(/[^a-z0-9]/g, "");

  if (lower.includes(domainLower) || (domainStem.length >= 4 && lower.replace(/[^a-z0-9]/g, "").includes(domainStem))) {
    return { valid: false, cleanedQuery: params.fallbackQuery, rejectionReason: "Query contains domain stem" };
  }

  const normQuery = lower.replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  if (params.businessName) {
    const normBiz = params.businessName
      .toLowerCase()
      .replace(/\b(?:pty|ltd|inc|llc|co)\b/g, " ")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (normBiz.length >= 4 && (normQuery === normBiz || normQuery.startsWith(`${normBiz} `) || normQuery.includes(` ${normBiz}`))) {
      return { valid: false, cleanedQuery: params.fallbackQuery, rejectionReason: "Query contains business name" };
    }

    const bizTokens = normBiz.split(/\s+/).filter((t) => t.length >= 3 && !GENERIC_NON_BRAND_WORDS.has(t));
    const qTokens = new Set(normQuery.split(/\s+/));
    for (const bt of bizTokens) {
      if (qTokens.has(bt)) {
        return { valid: false, cleanedQuery: params.fallbackQuery, rejectionReason: `Query contains brand token "${bt}"` };
      }
    }
  }

  // Strip location label and check if meaningful trade words remain
  let withoutLoc = normQuery;
  if (params.locationLabel) {
    for (const part of params.locationLabel.toLowerCase().split(/[,\s]+/)) {
      if (part.length >= 3) {
        withoutLoc = withoutLoc.replace(new RegExp(`\\b${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi"), " ");
      }
    }
  }
  withoutLoc = withoutLoc.replace(/\b(?:near|in|at|the|and|co|pty|ltd)\b/gi, " ").replace(/\s+/g, " ").trim();
  if (!withoutLoc || GENERIC_ONLY_QUERY_RE.test(withoutLoc) || withoutLoc.length < 3) {
    return { valid: false, cleanedQuery: params.fallbackQuery, rejectionReason: "Query lacks concrete buyer-intent service terms" };
  }

  return { valid: true, cleanedQuery: raw.slice(0, 75) };
}

const AdaptiveQueryResponseSchema = z.object({
  primaryService: z.string().min(2).max(60),
  tradeCategory: z.string().min(2).max(60),
  suburbSpecific: z.string().min(3).max(80),
  suburbCategory: z.string().min(3).max(80),
  metroSpecific: z.string().min(3).max(80),
  mapsQuery: z.string().min(3).max(80),
  rationale: z.string().min(2).max(200).optional(),
});

function appendLocationIfMissing(term: string, location: string): string {
  const cleanTerm = term.trim();
  const cleanLoc = location.trim();
  if (!cleanLoc) return cleanTerm;
  const primaryLoc = cleanLoc.split(",")[0]?.trim() || cleanLoc;
  return cleanTerm.toLowerCase().includes(primaryLoc.toLowerCase())
    ? cleanTerm
    : `${cleanTerm} ${primaryLoc}`;
}

/**
 * Evidence-first adaptive query ladder builder (Pass 1A).
 * Combines 6-Zone Evidence Bag + LocationResolutionResult + Gemini (when available)
 * + 45-trade offline taxonomy fallback + strict anti-brand validation.
 */
export async function buildAdaptiveQueryLadder(params: {
  target: NormalizedTarget;
  evidenceBag: MultiZoneEvidenceBag;
  location: LocationResolutionResult;
  browserRecon?: BrowserReconData | null;
  businessName?: string;
  keyword?: string;
  businessScope?: BusinessScope;
  country?: string;
  geminiApiKey?: string;
  geminiModel?: string;
}): Promise<TargetQueryInfo> {
  const country = (params.country ?? params.location.country ?? "za").trim().toLowerCase() || "za";
  const requestedScope: BusinessScope = params.businessScope ?? "auto";
  const primaryCity = params.location.suburb ?? params.location.metro ?? params.location.city;
  const metro = params.location.metro ?? params.location.city;
  const businessScope = resolveBusinessScope({
    requestedScope,
    browserRecon: params.browserRecon,
    city: primaryCity,
  });

  const rawKeyword = params.keyword?.trim();
  if (rawKeyword) {
    const cleanTerms = sanitizeKeywordTerms(rawKeyword);
    const primaryTerm = cleanTerms[0] ?? cleanPhrase(rawKeyword);
    const secondaryTerm = cleanTerms[1] ?? primaryTerm;
    const ladder: AdaptiveQueryLadder = {
      suburbSpecific: appendLocationIfMissing(primaryTerm, primaryCity),
      suburbCategory: appendLocationIfMissing(secondaryTerm, primaryCity),
      metroSpecific: appendLocationIfMissing(primaryTerm, metro),
      mapsQuery: `${primaryTerm} near ${primaryCity}`.trim(),
    };
    const queriesUsed = Array.from(
      new Set([ladder.suburbSpecific, ladder.suburbCategory, ladder.metroSpecific]),
    ).slice(0, 3);
    return {
      query: ladder.suburbSpecific,
      primaryQuery: ladder.suburbSpecific,
      queriesUsed,
      queryLadder: ladder,
      tradeCategory: primaryTerm,
      businessScope,
      requestedScope,
      country,
      city: params.location.city,
      source: "user",
      confidence: "high",
      rationale: `User-supplied keyword anchored to resolved location (${params.location.city})`,
    };
  }

  // Deterministic 45-trade offline taxonomy baseline
  const domainStem = (params.target.registrableDomain.split(".")[0] ?? "").replace(/[^a-z0-9]/gi, "");
  const taxonomy = classifyLocalTrade({
    gbpCategory: params.evidenceBag.zone5GbpCategory,
    commercialSlugs: params.evidenceBag.zone1CommercialSlugs,
    headingsAndNav: [
      ...params.evidenceBag.zone1PageTitles,
      ...params.evidenceBag.zone2H2Texts,
      ...params.evidenceBag.zone2H3Texts,
      ...params.evidenceBag.zone2NavLabels,
    ],
    imageClues: params.evidenceBag.zone4ImageClues,
    domainStem,
    bodyText: params.evidenceBag.zone6MainBodyExcerpt,
  });
  const specificTerm = taxonomy.trade?.specific ?? "local contractor";
  const categoryTerm = taxonomy.trade?.category ?? "local service contractor";
  const fallbackLadder: AdaptiveQueryLadder = {
    suburbSpecific: appendLocationIfMissing(specificTerm, primaryCity),
    suburbCategory: appendLocationIfMissing(categoryTerm, primaryCity),
    metroSpecific: appendLocationIfMissing(specificTerm, metro),
    mapsQuery: `${categoryTerm} near ${primaryCity}`,
  };

  let chosenLadder: AdaptiveQueryLadder = fallbackLadder;
  let tradeCategory = categoryTerm;
  let source: TargetQueryInfo["source"] = "inferred_taxonomy";
  let confidence: TargetQueryInfo["confidence"] =
    taxonomy.score >= 8 ? "high" : taxonomy.score >= 4 ? "medium" : "low";
  let rationale = `Offline SA trade taxonomy (${taxonomy.trade?.label ?? "general"}, score ${taxonomy.score})`;

  const apiKey = params.geminiApiKey?.trim();
  if (apiKey) {
    const systemInstruction = getDefaultPrompt("01-query-builder.txt") ?? undefined;
    const prompt = JSON.stringify({
      domain: params.target.registrableDomain,
      businessName: params.businessName ?? params.target.registrableDomain,
      resolvedLocation: {
        suburb: params.location.suburb,
        metro,
        province: params.location.province,
      },
      evidenceBag: {
        zone1PageTitles: params.evidenceBag.zone1PageTitles.slice(0, 8),
        zone1CommercialSlugs: params.evidenceBag.zone1CommercialSlugs.slice(0, 12),
        zone2H2Texts: params.evidenceBag.zone2H2Texts.slice(0, 8),
        zone2H3Texts: params.evidenceBag.zone2H3Texts.slice(0, 8),
        zone2NavLabels: params.evidenceBag.zone2NavLabels.slice(0, 12),
        zone3AddressTexts: params.evidenceBag.zone3AddressTexts.slice(0, 4),
        zone4ImageClues: params.evidenceBag.zone4ImageClues.slice(0, 8),
        zone5GbpCategory: params.evidenceBag.zone5GbpCategory,
        zone5GbpAddress: params.evidenceBag.zone5GbpAddress,
        zone6MainBodyExcerpt: params.evidenceBag.zone6MainBodyExcerpt.slice(0, 700),
      },
    });

    const aiRes = await callGeminiJson({
      apiKey,
      model: params.geminiModel,
      systemInstruction,
      prompt,
      schema: AdaptiveQueryResponseSchema,
      temperature: 0.1,
      maxOutputTokens: 350,
    });

    if (aiRes.ok) {
      const v1 = validateBuyerIntentQuery({
        query: aiRes.data.suburbSpecific,
        businessName: params.businessName,
        domain: params.target.registrableDomain,
        fallbackQuery: fallbackLadder.suburbSpecific,
        locationLabel: `${primaryCity} ${metro}`,
      });
      const v2 = validateBuyerIntentQuery({
        query: aiRes.data.suburbCategory,
        businessName: params.businessName,
        domain: params.target.registrableDomain,
        fallbackQuery: fallbackLadder.suburbCategory,
        locationLabel: `${primaryCity} ${metro}`,
      });
      const v3 = validateBuyerIntentQuery({
        query: aiRes.data.metroSpecific,
        businessName: params.businessName,
        domain: params.target.registrableDomain,
        fallbackQuery: fallbackLadder.metroSpecific,
        locationLabel: `${primaryCity} ${metro}`,
      });
      const v4 = validateBuyerIntentQuery({
        query: aiRes.data.mapsQuery,
        businessName: params.businessName,
        domain: params.target.registrableDomain,
        fallbackQuery: fallbackLadder.mapsQuery,
        locationLabel: `${primaryCity} ${metro}`,
      });

      if (v1.valid || v2.valid || v3.valid) {
        chosenLadder = {
          suburbSpecific: v1.cleanedQuery,
          suburbCategory: v2.cleanedQuery,
          metroSpecific: v3.cleanedQuery,
          mapsQuery: v4.cleanedQuery,
        };
        tradeCategory = aiRes.data.tradeCategory;
        source = "gemini_evidence";
        confidence = "high";
        rationale = aiRes.data.rationale ?? `Gemini 6-zone evidence synthesis (${tradeCategory})`;
      }
    }
  } else {
    // Validate fallback ladder as well so brand stems can never leak
    chosenLadder = {
      suburbSpecific: validateBuyerIntentQuery({
        query: fallbackLadder.suburbSpecific,
        businessName: params.businessName,
        domain: params.target.registrableDomain,
        fallbackQuery: fallbackLadder.suburbSpecific,
        locationLabel: `${primaryCity} ${metro}`,
      }).cleanedQuery,
      suburbCategory: validateBuyerIntentQuery({
        query: fallbackLadder.suburbCategory,
        businessName: params.businessName,
        domain: params.target.registrableDomain,
        fallbackQuery: fallbackLadder.suburbCategory,
        locationLabel: `${primaryCity} ${metro}`,
      }).cleanedQuery,
      metroSpecific: validateBuyerIntentQuery({
        query: fallbackLadder.metroSpecific,
        businessName: params.businessName,
        domain: params.target.registrableDomain,
        fallbackQuery: fallbackLadder.metroSpecific,
        locationLabel: `${primaryCity} ${metro}`,
      }).cleanedQuery,
      mapsQuery: fallbackLadder.mapsQuery,
    };
  }

  const queriesUsed = Array.from(
    new Set([chosenLadder.suburbSpecific, chosenLadder.suburbCategory, chosenLadder.metroSpecific]),
  ).slice(0, 3);

  return {
    query: chosenLadder.suburbSpecific,
    primaryQuery: chosenLadder.suburbSpecific,
    queriesUsed,
    queryLadder: chosenLadder,
    tradeCategory,
    businessScope,
    requestedScope,
    country,
    city: params.location.city,
    source,
    confidence,
    rationale,
  };
}
