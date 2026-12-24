import { findSaGeoMentions } from "../constants/sa-geo-taxonomy.js";
import type { CompetitorBenchmarkBundle } from "../orchestrator/competitor-benchmark.js";
import type { Stage1AuditReport } from "../types/audit.js";

export type PageGapCategory = "service" | "location" | "trust_conversion" | "content";

export interface CompetitorPageExample {
  domain: string;
  path: string;
  navLabel?: string;
  source: "nav" | "sitemap";
}

export interface PageGapItem {
  topicLabel: string;
  category: PageGapCategory;
  priority: "high" | "medium";
  foundInCompetitorCount: number;
  appearsInCompetitorNav: boolean;
  competitorExamples: CompetitorPageExample[];
}

export interface PageGapDiffResult {
  status: "ok" | "insufficient_data";
  reason?: string;
  gaps: PageGapItem[];
}

const BOILERPLATE_PREFIXES = [
  "/privacy",
  "/terms",
  "/cookie",
  "/disclaimer",
  "/sitemap",
  "/locations.kml",
  "/contact",
  "/about",
  "/cart",
  "/checkout",
  "/my-account",
  "/login",
  "/register",
  "/search",
  "/wp-",
  "/feed",
  "/rss",
  "/author/",
  "/tag/",
  "/category/",
  "/page/",
  "/thank-you",
  "/thanks",
  "/thankyou",
  "/hello-world",
  "/sample-page",
  "/sample",
  "/uncategorized",
  "/coming-soon",
  "/maintenance",
  "/404",
];

const BOILERPLATE_SEGMENTS = new Set([
  "thank-you",
  "thanks",
  "thankyou",
  "hello-world",
  "sample-page",
  "sample",
  "uncategorized",
  "test",
  "demo",
  "coming-soon",
  "maintenance",
  "privacy",
  "privacy-policy",
  "terms",
  "terms-and-conditions",
  "cookie",
  "cookies",
  "disclaimer",
  "sitemap",
  "locations.kml",
  "feed",
  "rss",
  "wp-admin",
  "wp-login",
  "cart",
  "checkout",
  "my-account",
  "login",
  "register",
  "search",
  "author",
  "tag",
  "category",
  "404",
  "index",
  "service",
  "services",
  "home",
  "page",
  "post",
  "blog",
  "news",
  "contact",
  "about",
  "about-us",
]);

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "in",
  "on",
  "at",
  "to",
  "of",
  "our",
  "your",
  "with",
  "services",
  "service",
  "home",
  "page",
  "index",
  "html",
  "php",
  "co",
  "za",
  "com",
]);

const TRUST_KEYWORDS = new Set([
  "pricing",
  "price",
  "quote",
  "quotes",
  "faq",
  "faqs",
  "case",
  "project",
  "projects",
  "review",
  "reviews",
  "testimonial",
  "testimonials",
  "warranty",
  "guarantee",
  "financing",
  "portfolio",
  "gallery",
]);

const REGIONAL_LOCATION_HINTS: Record<string, string[]> = {
  za: [
    "johannesburg", "roodepoort", "sandton", "randburg", "pretoria", "centurion",
    "midrand", "fourways", "bryanston", "cape", "durban", "gauteng", "krugersdorp",
    "bedfordview", "benoni", "boksburg", "kempton", "germiston", "alberton", "soweto",
  ],
  uk: [
    "london", "manchester", "birmingham", "leeds", "glasgow", "liverpool",
    "bristol", "edinburgh", "sheffield", "cardiff", "surrey", "kent", "essex",
  ],
  us: [
    "austin", "dallas", "houston", "miami", "chicago", "phoenix", "seattle",
    "denver", "atlanta", "boston", "brooklyn", "manhattan", "california", "texas",
  ],
  au: [
    "sydney", "melbourne", "brisbane", "perth", "adelaide", "canberra", "goldcoast",
  ],
};

function getLocationHintsForCountry(country?: string): Set<string> {
  const base = new Set(["area", "areas", "location", "locations", "suburb", "suburbs", "city", "near"]);
  const code = country?.trim().toLowerCase();
  if (code && REGIONAL_LOCATION_HINTS[code]) {
    for (const h of REGIONAL_LOCATION_HINTS[code]) base.add(h);
  } else {
    for (const list of Object.values(REGIONAL_LOCATION_HINTS)) {
      for (const h of list) base.add(h);
    }
  }
  return base;
}

const SERVICE_HINTS = new Set([
  "repair",
  "install",
  "installation",
  "maintenance",
  "emergency",
  "commercial",
  "residential",
  "industrial",
  "replacement",
  "inspection",
  "cleaning",
  "detection",
  "leak",
  "geyser",
  "drain",
  "solar",
  "backup",
  "inverter",
  "battery",
  "plumbing",
  "electrical",
  "roofing",
  "certificate",
  "coc",
  "blocked",
  "burst",
  "unblocking",
]);

const MARKETPLACE_UTILITY_PREFIXES = [
  "/categories",
  "/how-it-works",
  "/become-a-",
  "/guides",
  "/glossary",
  "/where-we-operate",
  "/register",
  "/join",
];

const GENERIC_NAV_LABELS = new Set(["home", "services", "more", "view all", "learn more", "click here"]);

export function isBoilerplatePath(rawPath: string): boolean {
  const lower = rawPath.toLowerCase().split("?")[0]?.split("#")[0] ?? "";
  if (lower === "/" || lower === "") return true;
  if (BOILERPLATE_PREFIXES.some((p) => lower.startsWith(p))) return true;
  const segs = lower.split("/").filter(Boolean);
  if (segs.length === 1 && BOILERPLATE_SEGMENTS.has(segs[0]!)) return true;
  if (segs.some((s) => BOILERPLATE_SEGMENTS.has(s) && s !== "service" && s !== "services" && s !== "blog" && s !== "news" && s !== "page")) {
    return true;
  }
  if (MARKETPLACE_UTILITY_PREFIXES.some((p) => lower === p || lower.startsWith(`${p}/`) || lower.startsWith(p))) {
    return true;
  }
  if (/^\/\d{4}(\/\d{2})?(\/|$)/.test(lower)) return true; // Date archive e.g. /2022/04/
  if (/^\/\d+\/?$/.test(lower)) return true; // Pure numeric ID
  if (/\.(pdf|jpg|jpeg|png|gif|webp|svg|xml|kml)$/i.test(lower)) return true;
  // Blog / listicle patterns
  if (/\b\d+-(reasons|tips|ways|signs|things)\b/i.test(lower)) return true;
  if (/\bhow-to-\b/i.test(lower)) return true;
  const lastSeg = lower.split("/").filter(Boolean).pop() ?? "";
  if (lastSeg.split("-").filter(Boolean).length > 6) return true;
  return false;
}

function singularize(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith("ies") && word.length > 4) return `${word.slice(0, -3)}y`;
  if (word.endsWith("tions")) return word.slice(0, -1);
  if (word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

export function tokenizeText(raw: string): string[] {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (!cleaned) return [];
  const tokens: string[] = [];
  for (const part of cleaned.split(/\s+/)) {
    if (!part || part.length < 2 || STOP_WORDS.has(part)) continue;
    tokens.push(singularize(part));
  }
  if (tokens.length === 0 && /\bservices?\b/.test(cleaned)) {
    return ["service"];
  }
  return Array.from(new Set(tokens));
}

function classifyTopic(tokens: string[], pathStr: string, locationHints: Set<string>): PageGapCategory {
  if (tokens.some((t) => TRUST_KEYWORDS.has(t))) return "trust_conversion";
  if (
    tokens.some((t) => locationHints.has(t)) ||
    /\/(areas|locations|suburbs|cities)\//i.test(pathStr)
  ) {
    return "location";
  }
  if (
    tokens.some((t) => SERVICE_HINTS.has(t)) ||
    /\/(services|solutions|repairs)\//i.test(pathStr)
  ) {
    return "service";
  }
  // Short commercial-style slugs (1–4 words) without blog prefixes are likely service pages
  if (!/\/(blog|news|article|post|guide)\//i.test(pathStr) && tokens.length <= 4) {
    return "service";
  }
  return "content";
}

function toTitleCase(tokens: string[]): string {
  return tokens
    .slice(0, 5)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function tokenOverlapRatio(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setB = new Set(b);
  let matches = 0;
  for (const t of a) {
    if (setB.has(t)) matches += 1;
  }
  return matches / Math.min(a.length, b.length);
}

function jaccardSimilarity(a: string[], b: string[]): { jaccard: number; shared: number } {
  if (a.length === 0 || b.length === 0) return { jaccard: 0, shared: 0 };
  const setA = new Set(a);
  const setB = new Set(b);
  let shared = 0;
  for (const t of setA) {
    if (setB.has(t)) shared += 1;
  }
  const union = setA.size + setB.size - shared;
  return { jaccard: union > 0 ? shared / union : 0, shared };
}

function shouldClusterTopics(a: string[], b: string[]): boolean {
  const normA = [...a].sort().join(" ");
  const normB = [...b].sort().join(" ");
  if (normA === normB) return true;
  const { jaccard, shared } = jaccardSimilarity(a, b);
  return jaccard >= 0.55 && shared >= 2;
}

function buildCleanTopicLabel(navLabel: string | undefined, pathStr: string, tokens: string[]): string {
  if (navLabel) {
    const cleaned = navLabel.replace(/\s+/g, " ").trim();
    if (cleaned.length >= 2 && cleaned.length <= 40 && !GENERIC_NAV_LABELS.has(cleaned.toLowerCase())) {
      return cleaned;
    }
  }
  const lastSeg = pathStr.split("/").filter(Boolean).pop() ?? "";
  const segTokens = tokenizeText(lastSeg);
  return toTitleCase(segTokens.length > 0 ? segTokens : tokens);
}

const CATEGORY_RANK: Record<PageGapCategory, number> = {
  service: 4,
  location: 3,
  trust_conversion: 2,
  content: 1,
};

/**
 * Compares prospect nav + sitemap paths against benchmarked competitors
 * to surface the Top 8 missing commercial ("money") pages.
 */
export function computePageGapDiff(
  prospectReport: Stage1AuditReport,
  competitors: CompetitorBenchmarkBundle[],
  options: {
    country?: string;
    prospectLocation?: { suburb?: string | null; metro?: string | null };
  } = {},
): PageGapDiffResult {
  const locationHints = getLocationHintsForCountry(options.country);
  const prospectBr = prospectReport.modules.browserRecon;
  const prospectSm = prospectReport.modules.sitemapAiReadiness;

  const prospectNav = prospectBr.status === "ok" && prospectBr.data ? prospectBr.data.navLinks : [];
  const prospectPaths =
    prospectSm.status === "ok" && prospectSm.data ? prospectSm.data.internalPaths : [];

  // Accuracy Guardrail: never claim prospect is missing every page when both DOM and sitemap failed
  if (prospectBr.status !== "ok" && prospectPaths.length === 0) {
    return {
      status: "insufficient_data",
      reason: `Prospect DOM (${prospectBr.status}) and sitemap (0 URLs) unavailable — Page-Gap Diff skipped to prevent false positives`,
      gaps: [],
    };
  }

  const usableCompetitors = competitors.filter((c) => !c.isLikelyMarketplace);
  if (usableCompetitors.length === 0) {
    return {
      status: "insufficient_data",
      reason: "No non-marketplace competitors benchmarked for Page-Gap Diff",
      gaps: [],
    };
  }

  // Build prospect coverage token sets
  const prospectTokenSets: string[][] = [];
  if (prospectBr.status === "ok" && prospectBr.data) {
    if (prospectBr.data.title) prospectTokenSets.push(tokenizeText(prospectBr.data.title));
    for (const h of prospectBr.data.h1) prospectTokenSets.push(tokenizeText(h));
    for (const n of prospectNav) {
      prospectTokenSets.push(tokenizeText(`${n.label} ${n.path}`));
    }
  }
  for (const p of prospectPaths) {
    if (!isBoilerplatePath(p)) {
      prospectTokenSets.push(tokenizeText(p));
    }
  }

  const isCoveredByProspect = (candidateTokens: string[]): boolean => {
    if (candidateTokens.length === 0) return true;
    return prospectTokenSets.some((pTokens) => {
      if (pTokens.length === 0) return false;
      const setP = new Set(pTokens);
      let hits = 0;
      for (const t of candidateTokens) {
        if (setP.has(t)) hits += 1;
      }
      if (candidateTokens.length >= 2) {
        return hits / candidateTokens.length >= 0.6;
      }
      return hits >= 1 && jaccardSimilarity(candidateTokens, pTokens).jaccard >= 0.5;
    });
  };

  interface Cluster {
    tokens: string[];
    topicLabel: string;
    category: PageGapCategory;
    domains: Set<string>;
    appearsInNav: boolean;
    examples: CompetitorPageExample[];
  }

  const clusters: Cluster[] = [];

  for (const comp of usableCompetitors) {
    const domain = comp.candidate.domain;
    const compNav =
      comp.browserRecon.status === "ok" && comp.browserRecon.data
        ? comp.browserRecon.data.navLinks
        : [];
    const compPaths =
      comp.sitemapAiReadiness.status === "ok" && comp.sitemapAiReadiness.data
        ? comp.sitemapAiReadiness.data.internalPaths
        : [];

    const seenForComp = new Set<string>();

    const candidateEntries: Array<{
      path: string;
      navLabel?: string;
      source: "nav" | "sitemap";
    }> = [];

    for (const n of compNav) {
      candidateEntries.push({ path: n.path, navLabel: n.label, source: "nav" });
    }
    for (const p of compPaths) {
      candidateEntries.push({ path: p, source: "sitemap" });
    }

    for (const entry of candidateEntries) {
      if (isBoilerplatePath(entry.path)) continue;
      if (seenForComp.has(entry.path)) continue;
      seenForComp.add(entry.path);

      const tokens = tokenizeText(entry.navLabel ? `${entry.navLabel} ${entry.path}` : entry.path);
      if (tokens.length === 0) continue;
      if (isCoveredByProspect(tokens)) continue;

      const label = buildCleanTopicLabel(entry.navLabel, entry.path, tokens);
      const category = classifyTopic(tokens, entry.path, locationHints);

      // Cluster against existing gaps across competitors (tightened threshold)
      const existing = clusters.find((c) => shouldClusterTopics(tokens, c.tokens));
      if (existing) {
        existing.domains.add(domain);
        if (entry.source === "nav") existing.appearsInNav = true;
        if (existing.examples.length < 4 && !existing.examples.some((e) => e.domain === domain)) {
          existing.examples.push({
            domain,
            path: entry.path,
            ...(entry.navLabel ? { navLabel: entry.navLabel } : {}),
            source: entry.source,
          });
        }
      } else {
        clusters.push({
          tokens,
          topicLabel: label,
          category,
          domains: new Set([domain]),
          appearsInNav: entry.source === "nav",
          examples: [
            {
              domain,
              path: entry.path,
              ...(entry.navLabel ? { navLabel: entry.navLabel } : {}),
              source: entry.source,
            },
          ],
        });
      }
    }
  }

  const filteredClusters = clusters.filter((c) => {
    if (c.domains.size >= 2) return true;
    const loc = options.prospectLocation;
    if (!loc?.suburb && !loc?.metro) return true;
    const combinedText = `${c.topicLabel} ${c.examples.map((e) => e.path.replace(/[-_/]+/g, " ")).join(" ")}`;
    const mentions = findSaGeoMentions(combinedText);
    if (mentions.length === 0) return true;
    const targetSuburb = loc.suburb?.trim().toLowerCase();
    const targetMetro = loc.metro?.trim().toLowerCase();
    if (targetSuburb) {
      return mentions.some((m) => m.suburb.toLowerCase() === targetSuburb);
    }
    return mentions.some((m) => m.metro.toLowerCase() === targetMetro);
  });

  filteredClusters.sort((a, b) => {
    const countDiff = b.domains.size - a.domains.size;
    if (countDiff !== 0) return countDiff;
    if (a.appearsInNav !== b.appearsInNav) return a.appearsInNav ? -1 : 1;
    return CATEGORY_RANK[b.category] - CATEGORY_RANK[a.category];
  });

  const gaps: PageGapItem[] = filteredClusters.slice(0, 8).map((c) => ({
    topicLabel: c.topicLabel,
    category: c.category,
    priority: c.domains.size >= 2 || (c.appearsInNav && c.category !== "content") ? "high" : "medium",
    foundInCompetitorCount: c.domains.size,
    appearsInCompetitorNav: c.appearsInNav,
    competitorExamples: c.examples,
  }));

  return {
    status: "ok",
    gaps,
  };
}
