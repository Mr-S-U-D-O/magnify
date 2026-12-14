import type { BrowserReconData, NormalizedTarget } from "../types/audit.js";
import type {
  BusinessScope,
  ResolvedBusinessScope,
  TargetQueryInfo,
} from "./types.js";

const COUNTRY_NAMES: Record<string, string> = {
  za: "South Africa",
  us: "USA",
  uk: "UK",
  au: "Australia",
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

function cleanPhrase(raw: string): string {
  return raw
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–|:,.]+|[\s\-–|:,.]+$/g, "")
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
    const hasProductSchema = br.schemaTypes.some((t) => /product|store|offer/i.test(t));
    const hasCartOrShopNav = br.navLinks.some((n) =>
      /\b(shop|store|cart|checkout|products|skincare|cosmetics|collection)\b/i.test(
        `${n.label} ${n.path}`,
      ),
    );
    if (ecomCms || hasProductSchema || hasCartOrShopNav) {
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
    // Local scope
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
      const segments = br.title.split(/\s*[|\-–—]\s*/).map(cleanPhrase).filter(Boolean);
      if (segments.length > 0) {
        titleCandidate = stripMarketingFluff(segments[0]!);
      }
    }

    const h1Candidate = br.h1[0] ? stripMarketingFluff(br.h1[0]) : "";
    const bestPhrase =
      titleCandidate && titleCandidate.length >= 4 && titleCandidate.length <= 55
        ? titleCandidate
        : h1Candidate && h1Candidate.length >= 4 && h1Candidate.length <= 55
          ? h1Candidate
          : "";

    if (bestPhrase) {
      const primaryQuery = formatForScope(bestPhrase);
      return {
        query: primaryQuery,
        primaryQuery,
        queriesUsed: [primaryQuery],
        businessScope,
        requestedScope,
        country,
        city,
        source: "inferred_heuristic",
        confidence: "medium",
        rationale: `Inferred from ${titleCandidate ? "<title>" : "<h1>"} (${businessScope})`,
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
