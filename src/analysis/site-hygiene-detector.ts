import { classifyLocalTrade } from "../constants/sa-geo-taxonomy.js";
import type {
  BrowserReconData,
  DiscoveryDiagnostic,
  JsonLdAddressCandidate,
  MultiPageCrawlData,
  MultiZoneEvidenceBag,
  NormalizedTarget,
} from "../types/audit.js";

const AGENCY_CREDIT_LINE_RE =
  /(?:designed|developed|powered|built|created|website|seo|hosted|maintained)\s+by\b[^\n.|]{0,120}/gi;

const PLACEHOLDER_RE =
  /\b(?:lorem\s+ipsum|just\s+another\s+wordpress\s+site|elementor|starter\s+template|your\s+company|company\s+name|sample\s+page|123\s+main\s+st(?:reet)?|example\.com)\b|\(555\)/i;

const FOREIGN_GEO_RE =
  /\b(?:new\s+york|los\s+angeles|san\s+francisco|chicago|miami|london|manchester|sydney|melbourne|toronto|united\s+states|usa|united\s+kingdom|australia|canada)\b/i;

const FOREIGN_COUNTRY_CODES = new Set(["US", "USA", "GB", "UK", "AU", "CA", "NZ"]);

export function quarantineAgencyCredits(rawText: string): {
  cleanedText: string;
  quarantinedAgencyCredits: string[];
} {
  if (!rawText) return { cleanedText: "", quarantinedAgencyCredits: [] };
  const credits: string[] = [];
  const cleanedText = rawText.replace(AGENCY_CREDIT_LINE_RE, (match) => {
    const trimmed = match.trim();
    if (trimmed) credits.push(trimmed);
    return " ";
  });
  return {
    cleanedText: cleanedText.replace(/\s+/g, " ").trim(),
    quarantinedAgencyCredits: Array.from(new Set(credits)),
  };
}

function stripHtmlToPlainText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function parseJsonLdAddress(
  rawObj: Record<string, unknown>,
  isSouthAfricanSite: boolean,
): JsonLdAddressCandidate {
  const str = (k: string) => (typeof rawObj[k] === "string" ? rawObj[k].trim() : undefined);
  const streetAddress = str("streetAddress");
  const addressLocality = str("addressLocality");
  const addressRegion = str("addressRegion");
  const postalCode = str("postalCode");
  const addressCountry = str("addressCountry");
  const rawText = [streetAddress, addressLocality, addressRegion, postalCode, addressCountry]
    .filter(Boolean)
    .join(", ");

  let poisoned = false;
  let poisonReason: string | undefined;

  if (PLACEHOLDER_RE.test(rawText)) {
    poisoned = true;
    poisonReason = "Contains unedited template placeholder text";
  } else if (isSouthAfricanSite) {
    const upperCountry = addressCountry?.toUpperCase() ?? "";
    if (FOREIGN_COUNTRY_CODES.has(upperCountry) || FOREIGN_GEO_RE.test(rawText)) {
      poisoned = true;
      poisonReason = `Foreign template address (${rawText}) on a South African business site`;
    }
  }

  return {
    rawText,
    streetAddress,
    addressLocality,
    addressRegion,
    postalCode,
    addressCountry,
    poisoned,
    poisonReason,
  };
}

export function analyzeSiteHygieneAndBuildEvidenceBag(params: {
  target: NormalizedTarget;
  browserRecon: BrowserReconData | null;
  multiPageCrawl: MultiPageCrawlData | null;
  phones: string[];
  capturedPages?: Array<{ url: string; html: string }>;
}): {
  evidenceBag: MultiZoneEvidenceBag;
  discoveryDiagnostics: DiscoveryDiagnostic[];
} {
  const { target, browserRecon, multiPageCrawl, phones, capturedPages = [] } = params;
  const diagnostics: DiscoveryDiagnostic[] = [];
  const allQuarantined: string[] = [];

  const isSaSite =
    target.registrableDomain.endsWith(".za") ||
    phones.some((p) => p.replace(/\s+/g, "").startsWith("+27"));

  // Extract & quarantine /contact and /about page text
  const contactSegments: string[] = [];
  for (const pg of capturedPages) {
    const lowerUrl = pg.url.toLowerCase();
    if (/\/(contact|about|locations|areas|find-us|reach-us)/.test(lowerUrl)) {
      const plain = stripHtmlToPlainText(pg.html);
      const q = quarantineAgencyCredits(plain);
      allQuarantined.push(...q.quarantinedAgencyCredits);
      if (q.cleanedText) contactSegments.push(q.cleanedText.slice(0, 1500));
    }
  }

  const rawBody = browserRecon?.mainBodyExcerpt ?? "";
  const bodyQ = quarantineAgencyCredits(rawBody);
  allQuarantined.push(...bodyQ.quarantinedAgencyCredits);

  const commercialSlugs = Array.from(
    new Set([
      ...(multiPageCrawl?.pagesCrawled.map((p) => p.path) ?? []),
      ...(browserRecon?.navLinks.map((n) => n.path) ?? []),
    ]),
  ).filter((p) => p && p !== "/");

  const pageTitles = Array.from(
    new Set([
      ...(browserRecon?.title ? [browserRecon.title] : []),
      ...(multiPageCrawl?.pagesCrawled.map((p) => p.title).filter((t): t is string => Boolean(t)) ??
        []),
    ]),
  );

  const jsonLdAddresses = (browserRecon?.jsonLdRawAddresses ?? []).map((raw) =>
    parseJsonLdAddress(raw, isSaSite),
  );

  const poisonedSchemas = jsonLdAddresses.filter((a) => a.poisoned);
  if (poisonedSchemas.length > 0) {
    diagnostics.push({
      code: "TEMPLATE_JSONLD_POISON",
      severity: "critical",
      clientTitle: "Unedited template address in Google schema",
      verifiedEvidence: `JSON-LD structured data lists "${poisonedSchemas[0]!.rawText}" (${poisonedSchemas[0]!.poisonReason}).`,
      businessImpact:
        "Google may read the wrong city or country from your hidden schema code, suppressing local map and search rankings.",
      recommendedFix:
        "Replace the template PostalAddress JSON-LD with your real South African street address, suburb, and 4-digit postal code.",
    });
  }

  const metaCheckText = [
    browserRecon?.title ?? "",
    browserRecon?.metaDescription ?? "",
    ...(browserRecon?.h1 ?? []),
  ].join(" ");
  if (PLACEHOLDER_RE.test(metaCheckText)) {
    diagnostics.push({
      code: "TEMPLATE_META_PLACEHOLDER",
      severity: "high",
      clientTitle: "Placeholder template text in page title or headings",
      verifiedEvidence: `Homepage title/meta/H1 contains unedited template text: "${metaCheckText.slice(0, 120)}".`,
      businessImpact:
        "Visitors and search engines see generic template copy instead of your actual service and area.",
      recommendedFix:
        "Update the homepage title tag, meta description, and H1 heading to state your core trade and service area.",
    });
  }

  const addressTexts = (browserRecon?.addressTexts ?? []).map((a) => {
    const q = quarantineAgencyCredits(a);
    allQuarantined.push(...q.quarantinedAgencyCredits);
    return q.cleanedText;
  }).filter(Boolean);

  const hasStreetOrPostal =
    addressTexts.length > 0 ||
    jsonLdAddresses.some((a) => !a.poisoned && Boolean(a.postalCode || a.streetAddress)) ||
    /\b\d{4}\b/.test(contactSegments.join(" "));

  if (browserRecon && !hasStreetOrPostal) {
    diagnostics.push({
      code: "MISSING_ADDRESS_ELEMENT",
      severity: "medium",
      clientTitle: "No structured street or postal address found on site",
      verifiedEvidence:
        "Neither an HTML <address> block nor a 4-digit South African postal code was detected on the homepage or contact page.",
      businessImpact:
        "Local buyers and Google rely on visible suburb + postal code signals to confirm you operate nearby.",
      recommendedFix:
        "Add your suburb, city, and 4-digit postal code inside a semantic <address> element on your contact page and footer.",
    });
  }

  const bodyWords = bodyQ.cleanedText.split(/\s+/).filter(Boolean).length;
  const h1Count = browserRecon?.h1Count ?? 0;
  const tradeCheck = classifyLocalTrade({
    headingsAndNav: [
      browserRecon?.title ?? "",
      ...(browserRecon?.h1 ?? []),
      ...(browserRecon?.h2Texts ?? []),
    ],
    bodyText: bodyQ.cleanedText.slice(0, 400),
  });

  if (browserRecon && h1Count === 0 && (bodyWords < 40 || !tradeCheck.trade)) {
    diagnostics.push({
      code: "VAGUE_HOMEPAGE_OFFER",
      severity: "high",
      clientTitle: "Homepage has zero H1 headings and unclear service copy",
      verifiedEvidence: `Homepage reports H1 count = 0 and ${bodyWords} body words without a clear primary trade headline.`,
      businessImpact:
        "Google cannot tell what core service you sell from your main headline, costing high-intent local rankings.",
      recommendedFix:
        "Add one clear <h1> above the fold naming your primary trade and metro (e.g. 'Roof Repairs & Waterproofing in Johannesburg').",
    });
  }

  const evidenceBag: MultiZoneEvidenceBag = {
    zone1CommercialSlugs: commercialSlugs.slice(0, 20),
    zone1PageTitles: pageTitles.slice(0, 12),
    zone2H2Texts: (browserRecon?.h2Texts ?? []).slice(0, 25),
    zone2H3Texts: (browserRecon?.h3Texts ?? []).slice(0, 20),
    zone2NavLabels: (browserRecon?.navLinks ?? []).map((n) => n.label).filter(Boolean).slice(0, 25),
    zone3AddressTexts: addressTexts,
    zone3MapsEmbedUrls: (browserRecon?.mapsEmbedUrls ?? []).slice(0, 5),
    zone3ContactPageText: contactSegments.join(" ").slice(0, 2500),
    zone3Phones: phones,
    zone4ImageClues: (browserRecon?.imageClues ?? []).slice(0, 25),
    zone5GbpCategory: null,
    zone5GbpAddress: null,
    zone6MainBodyExcerpt: bodyQ.cleanedText.slice(0, 2000),
    jsonLdAddresses,
    quarantinedAgencyCredits: Array.from(new Set(allQuarantined)),
  };

  return { evidenceBag, discoveryDiagnostics: diagnostics };
}
