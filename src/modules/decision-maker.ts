import { z } from "zod";
import { findSaGeoMentions } from "../constants/sa-geo-taxonomy.js";
import type { SerpProvider } from "../serp/types.js";
import type { DecisionMakerProfile } from "../types/audit.js";
import { callGeminiJson } from "../utils/gemini-client.js";
import type { DiscoveredContact } from "./contact-parser.js";

const SA_PARTICLE_SURNAMES =
  "(?:van\\s+der|van\\s+den|van\\s+de|van|du|de|le|la|mac|mc|o')";

const NAME_CAPTURE_RE = new RegExp(
  `([A-Z][a-zA-Z'-]{1,20}(?:\\s+[A-Z][a-zA-Z'-]{1,20})?\\s+(?:${SA_PARTICLE_SURNAMES}\\s+)?[A-Z][a-zA-Z'-]{1,24})`,
);
const NAME_AT_START_RE = new RegExp(`^${NAME_CAPTURE_RE.source}(?:\\s*\\(([^)]{2,45})\\))?`);

const NOISE_PERSON_WORDS = new Set([
  "roofing",
  "plumbing",
  "electrical",
  "solar",
  "security",
  "cleaning",
  "quality",
  "workmanship",
  "satisfaction",
  "prestige",
  "services",
  "service",
  "solutions",
  "contractors",
  "contractor",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
  "pty",
  "ltd",
  "inc",
  "llc",
  "contact",
  "team",
  "our",
  "meet",
  "about",
  "storageworx",
  "cedar",
  "avenue",
  "street",
  "road",
  "south",
  "africa",
  "gauteng",
  "western",
  "cape",
  "kwazulu",
  "natal",
  "eastern",
  "free",
  "state",
  "limpopo",
  "mpumalanga",
  "north",
  "west",
  "great",
  "job",
  "client",
  "customer",
  "review",
  "testimonial",
  "information",
  "officer",
  "deputy",
  "managing",
  "director",
  "owner",
  "founder",
  "general",
  "manager",
  "ceo",
  "welcome",
  "company",
  "home",
  "page",
  "privacy",
  "policy",
  "popia",
  "paia",
]);

const TESTIMONIAL_BLOCK_HTML_RE =
  /<(?:blockquote|section|div|article)\b[^>]*(?:testimonial|review|what-people-say|client-feedback|hellopeter)[^>]*>[\s\S]*?<\/(?:blockquote|section|div|article)>/gi;

const BLOCKQUOTE_HTML_RE = /<blockquote\b[^>]*>[\s\S]*?<\/blockquote>/gi;

const AGENCY_CREDIT_RE =
  /(?:designed|developed|powered|built|created|website|seo|hosted|maintained)\s+by\b[^\n.|<]{0,140}/gi;

export function stripTestimonialAndAgencyNoise(htmlOrText: string): string {
  if (!htmlOrText) return "";
  return htmlOrText
    .replace(TESTIMONIAL_BLOCK_HTML_RE, " ")
    .replace(BLOCKQUOTE_HTML_RE, " ")
    .replace(AGENCY_CREDIT_RE, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export function validatePersonName(
  candidateName: string,
  sourceText: string,
  businessName?: string,
): { valid: boolean; fullName: string; firstName: string } {
  const cleaned = candidateName.replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length < 4 || cleaned.length > 60) {
    return { valid: false, fullName: "", firstName: "" };
  }

  const tokens = cleaned.split(/\s+/);
  if (tokens.length < 2 || tokens.length > 5) {
    return { valid: false, fullName: "", firstName: "" };
  }

  // Reject SA suburbs/cities/provinces
  if (findSaGeoMentions(cleaned).length > 0) {
    return { valid: false, fullName: "", firstName: "" };
  }

  const lowerTokens = tokens.map((t) => t.toLowerCase().replace(/[^a-z']/g, ""));
  if (lowerTokens.some((t) => NOISE_PERSON_WORDS.has(t))) {
    return { valid: false, fullName: "", firstName: "" };
  }

  if (businessName) {
    const bizWords = new Set(
      businessName
        .toLowerCase()
        .replace(/[^a-z\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 4),
    );
    if (lowerTokens.every((t) => bizWords.has(t))) {
      return { valid: false, fullName: "", firstName: "" };
    }
  }

  // Verbatim Grounding Guard
  if (!sourceText.toLowerCase().includes(cleaned.toLowerCase())) {
    return { valid: false, fullName: "", firstName: "" };
  }

  return {
    valid: true,
    fullName: cleaned,
    firstName: tokens[0]!,
  };
}

function getRoleAuthorityScore(roleTitle: string | null): number {
  if (!roleTitle) return 1;
  const r = roleTitle.toLowerCase();
  if (
    /\b(?:owner|founder|co-founder|managing\s+director|md|ceo|director|partner|managing\s+member|principal)\b/.test(
      r,
    )
  ) {
    return 4;
  }
  if (/\b(?:general\s+manager|operations\s+manager|information\s+officer)\b/.test(r)) {
    return 3;
  }
  if (/\b(?:sales\s+manager|branch\s+manager|manager)\b/.test(r)) {
    return 2;
  }
  return 1;
}

const TeamGeminiSchema = z.object({
  fullName: z.string().min(3).max(60).nullable(),
  roleTitle: z.string().min(2).max(60).nullable(),
  evidenceQuote: z.string().min(3).max(160).nullable(),
});

interface WeightedPersonCandidate {
  profile: DecisionMakerProfile;
  weight: number;
  authority: number;
}

/**
 * Extracts a grounded on-site decision maker across 5 weighted channels.
 */
export async function extractOnSiteDecisionMaker(params: {
  pages: Array<{ url: string; html: string; bucket?: string }>;
  teamSectionText?: string;
  contactSectionText?: string;
  jsonLdPersons?: Array<{ name: string; jobTitle: string | null }>;
  jsonLdPoisoned?: boolean;
  contacts: DiscoveredContact[];
  businessName?: string;
  geminiApiKey?: string;
  geminiModel?: string;
}): Promise<DecisionMakerProfile | null> {
  const candidates: WeightedPersonCandidate[] = [];
  const cleanPages = params.pages.map((p) => ({
    url: p.url,
    bucket: p.bucket ?? "",
    text: stripTestimonialAndAgencyNoise(p.html),
  }));
  const allCleanText = [
    params.teamSectionText ?? "",
    params.contactSectionText ?? "",
    ...cleanPages.map((p) => p.text),
  ].join(" ");

  // Channel 1: SA POPIA / PAIA Information Officer (+45)
  for (const pg of cleanPages) {
    if (!/(?:popia|paia|privacy|legal)/i.test(pg.url) && pg.bucket !== "popia") continue;
    const prefixRe = /(?:Deputy\s+Information\s+Officer|Information\s+Officer|Responsible\s+Party)\s*[:\-–]\s*/i;
    const pm = prefixRe.exec(pg.text);
    if (pm) {
      const rest = pg.text.slice(pm.index + pm[0].length);
      const nm = rest.match(NAME_AT_START_RE);
      if (nm?.[1]) {
        const check = validatePersonName(nm[1], pg.text, params.businessName);
        if (check.valid) {
          const roleTitle = nm[2]?.trim() || "Information Officer";
          candidates.push({
            weight: 45,
            authority: getRoleAuthorityScore(roleTitle),
            profile: {
              fullName: check.fullName,
              firstName: check.firstName,
              roleTitle,
              confidence: "high",
              source: "popia_officer",
              evidenceQuote: `${pm[0]}${nm[0]}`.slice(0, 140),
              sourceUrl: pg.url,
              linkedinUrl: null,
            },
          });
        }
      }
    }
  }

  // Channel 2: Clean JSON-LD Person (+40, skipped if JSON-LD poisoned)
  if (!params.jsonLdPoisoned && params.jsonLdPersons?.length) {
    for (const p of params.jsonLdPersons) {
      const check = validatePersonName(p.name, p.name, params.businessName);
      if (check.valid) {
        candidates.push({
          weight: 40,
          authority: getRoleAuthorityScore(p.jobTitle),
          profile: {
            fullName: check.fullName,
            firstName: check.firstName,
            roleTitle: p.jobTitle,
            confidence: "high",
            source: "jsonld_person",
            evidenceQuote: `${check.fullName}${p.jobTitle ? ` (${p.jobTitle})` : ""}`,
            sourceUrl: params.pages[0]?.url ?? "",
            linkedinUrl: null,
          },
        });
      }
    }
  }

  // Channel 3: Team / About sections (+35)
  const teamSources: Array<{ url: string; text: string }> = [];
  if (params.teamSectionText) {
    teamSources.push({ url: params.pages[0]?.url ?? "", text: params.teamSectionText });
  }
  for (const pg of cleanPages) {
    if (/(?:team|leadership|management|directors|about|who-we-are|people)/i.test(pg.url) || pg.bucket === "team" || pg.bucket === "about") {
      teamSources.push({ url: pg.url, text: pg.text });
    }
  }

  for (const ts of teamSources) {
    const prefixRe = /(?:Founded\s+by|Owner|Founder|Managing\s+Director|Director|CEO|MD)\s*[:\-–]?\s*/gi;
    let pm: RegExpExecArray | null;
    while ((pm = prefixRe.exec(ts.text)) !== null) {
      const rest = ts.text.slice(pm.index + pm[0].length);
      const nm = rest.match(NAME_AT_START_RE);
      if (!nm?.[1]) continue;
      const role = /founded\s+by/i.test(pm[0]) ? "Founder" : pm[0].replace(/[:\-–\s]+$/, "").trim();
      const check = validatePersonName(nm[1], ts.text, params.businessName);
      if (check.valid) {
        candidates.push({
          weight: 35,
          authority: getRoleAuthorityScore(role),
          profile: {
            fullName: check.fullName,
            firstName: check.firstName,
            roleTitle: role,
            confidence: "high",
            source: "site_team_about",
            evidenceQuote: `${pm[0]}${nm[0]}`.slice(0, 140),
            sourceUrl: ts.url,
            linkedinUrl: null,
          },
        });
      }
    }

    const suffixRe = new RegExp(
      `${NAME_CAPTURE_RE.source}\\s*[\\-–|,]\\s*(Owner|Founder|Co-Founder|Managing\\s+Director|Director|CEO|General\\s+Manager|Operations\\s+Manager)`,
    );
    const sm = ts.text.match(suffixRe);
    if (sm?.[1]) {
      const role = sm[2]?.trim() || "Director";
      const check = validatePersonName(sm[1], ts.text, params.businessName);
      if (check.valid) {
        candidates.push({
          weight: 35,
          authority: getRoleAuthorityScore(role),
          profile: {
            fullName: check.fullName,
            firstName: check.firstName,
            roleTitle: role,
            confidence: "high",
            source: "site_team_about",
            evidenceQuote: sm[0].slice(0, 140),
            sourceUrl: ts.url,
            linkedinUrl: null,
          },
        });
      }
    }
  }

  // Optional 1-call Gemini Team extractor when regex found nothing in teamSources
  if (
    candidates.length === 0 &&
    teamSources.length > 0 &&
    params.geminiApiKey?.trim()
  ) {
    const combinedTeam = teamSources.map((t) => t.text).join(" ").slice(0, 3000);
    const aiRes = await callGeminiJson({
      apiKey: params.geminiApiKey.trim(),
      model: params.geminiModel,
      temperature: 0.0,
      maxOutputTokens: 200,
      systemInstruction:
        "Extract ONLY a real owner, founder, or director's full name verbatim from the company's Team/About text. Ignore customer testimonials. Return JSON {fullName, roleTitle, evidenceQuote}.",
      prompt: combinedTeam,
      schema: TeamGeminiSchema,
    });
    if (aiRes.ok && aiRes.data.fullName) {
      const check = validatePersonName(aiRes.data.fullName, combinedTeam, params.businessName);
      if (check.valid) {
        candidates.push({
          weight: 35,
          authority: getRoleAuthorityScore(aiRes.data.roleTitle),
          profile: {
            fullName: check.fullName,
            firstName: check.firstName,
            roleTitle: aiRes.data.roleTitle,
            confidence: "medium",
            source: "site_team_about",
            evidenceQuote: aiRes.data.evidenceQuote ?? check.fullName,
            sourceUrl: teamSources[0]!.url,
            linkedinUrl: null,
          },
        });
      }
    }
  }

  // Channel 4: Personal email prefix recovery (+30)
  for (const c of params.contacts) {
    if (c.emailType !== "named_personal") continue;
    const local = (c.email.split("@")[0] ?? "").toLowerCase();
    const parts = local.split(/[._-]+/).filter((p) => p.length >= 2);
    if (parts.length >= 2) {
      const candidateFull = parts
        .map((p) => p[0]!.toUpperCase() + p.slice(1))
        .join(" ");
      const check = validatePersonName(candidateFull, allCleanText, params.businessName);
      if (check.valid) {
        candidates.push({
          weight: 30,
          authority: getRoleAuthorityScore(c.roleTitle),
          profile: {
            fullName: check.fullName,
            firstName: check.firstName,
            roleTitle: c.roleTitle,
            confidence: "medium",
            source: "personal_email",
            evidenceQuote: `${c.email} (${check.fullName})`,
            sourceUrl: c.sourceUrl,
            linkedinUrl: null,
          },
        });
      }
    }
  }

  // Channel 5: Contact section attribution (+20)
  const contactSourceText = params.contactSectionText ?? "";
  if (contactSourceText) {
    const attrPrefixRe = /(?:Speak\s+to|Ask\s+for|Contact|Manager)\s*[:\-–]?\s*/i;
    const am = attrPrefixRe.exec(contactSourceText);
    if (am) {
      const rest = contactSourceText.slice(am.index + am[0].length);
      const nm = rest.match(NAME_AT_START_RE);
      if (nm?.[1]) {
        const check = validatePersonName(nm[1], contactSourceText, params.businessName);
        if (check.valid) {
          candidates.push({
            weight: 20,
            authority: 1,
            profile: {
              fullName: check.fullName,
              firstName: check.firstName,
              roleTitle: null,
              confidence: "low",
              source: "contact_attribution",
              evidenceQuote: `${am[0]}${nm[0]}`.slice(0, 140),
              sourceUrl: params.pages[0]?.url ?? "",
              linkedinUrl: null,
            },
          });
        }
      }
    }
  }

  if (candidates.length === 0) return null;

  candidates.sort(
    (a, b) => b.weight - a.weight || b.authority - a.authority,
  );
  return candidates[0]!.profile;
}

const FORMER_ROLE_RE = /\b(?:former|ex-|previous|past)\b/i;
const FOREIGN_LINKEDIN_RE =
  /\b(?:united\s+states|usa|texas|dallas|california|new\s+york|london|united\s+kingdom|uk|australia|sydney|melbourne|canada|toronto)\b/i;
const SA_GEO_CONFIRM_RE =
  /\b(?:south\s+africa|gauteng|western\s+cape|kwazulu|eastern\s+cape|free\s+state|limpopo|mpumalanga|johannesburg|pretoria|cape\s+town|durban|boksburg|sandton|centurion|randburg|roodepoort|midrand|bloemfontein|gqeberha)\b/i;

/**
 * Conditional 1-credit LinkedIn SERP fallback.
 * Runs ONLY when on-site decision-maker extraction returned null or low confidence.
 */
export async function enrichDecisionMakerFromSerp(params: {
  existingDecisionMaker: DecisionMakerProfile | null;
  serpProvider: SerpProvider | null | undefined;
  cleanBusinessName: string;
  registrableDomain: string;
  metro?: string;
  country?: string;
  bypassCache?: boolean;
}): Promise<DecisionMakerProfile | null> {
  if (
    params.existingDecisionMaker &&
    params.existingDecisionMaker.confidence !== "low"
  ) {
    return params.existingDecisionMaker;
  }

  if (!params.serpProvider) {
    return params.existingDecisionMaker;
  }

  const geoTerm = params.metro?.trim() || "South Africa";
  const query = `site:linkedin.com/in ("${params.cleanBusinessName}" OR "${params.registrableDomain}") ("owner" OR "founder" OR "director" OR "managing director" OR "member") "${geoTerm}"`;

  const res = await params.serpProvider
    .search({
      engine: "google",
      query,
      country: params.country ?? "za",
      bypassCache: params.bypassCache,
    })
    .catch(() => null);

  if (!res || res.status !== "ok" || !res.data) {
    return params.existingDecisionMaker;
  }

  const bizNorm = params.cleanBusinessName.toLowerCase().trim();
  const domNorm = params.registrableDomain.toLowerCase().trim();

  for (const entry of res.data.organic ?? []) {
    if (!/linkedin\.com\/in\//i.test(entry.url)) continue;
    const combined = `${entry.title} ${entry.snippet ?? ""}`;

    // Guard 1: Active role (reject Former / Ex- / Previous / Past)
    if (FORMER_ROLE_RE.test(combined)) continue;

    // Guard 2: Exact business name OR registrableDomain match
    const lowerCombined = combined.toLowerCase();
    if (!lowerCombined.includes(bizNorm) && !lowerCombined.includes(domNorm)) continue;

    // Guard 3: South Africa / metro geo confirmation (reject US/UK/AU lookalikes)
    if (FOREIGN_LINKEDIN_RE.test(combined) && !SA_GEO_CONFIRM_RE.test(combined)) continue;
    if (!SA_GEO_CONFIRM_RE.test(combined) && (!params.metro || !lowerCombined.includes(params.metro.toLowerCase()))) {
      continue;
    }

    // Guard 4: Extract clean LinkedIn title prefix "<Full Name> - <Role> ... | LinkedIn"
    const titleNoSuffix = entry.title.replace(/\s*\|\s*LinkedIn.*$/i, "").trim();
    const parts = titleNoSuffix.split(/\s+[-–—]\s+/);
    const rawName = parts[0]?.trim() ?? "";
    const roleTitle = parts[1]?.trim() || null;

    const check = validatePersonName(rawName, titleNoSuffix, params.cleanBusinessName);
    if (!check.valid) continue;

    return {
      fullName: check.fullName,
      firstName: check.firstName,
      roleTitle,
      confidence: "medium",
      source: "linkedin_serp",
      evidenceQuote: entry.title.slice(0, 140),
      sourceUrl: entry.url,
      linkedinUrl: entry.url,
    };
  }

  return params.existingDecisionMaker;
}
