export interface FixPackInput {
  domain: string;
  origin: string;
  businessName: string;
  phone?: string | null;
  city?: string | null;
  country?: string | null;
  socialLinks?: string[];
  commercialPaths?: string[];
  primaryOfferingSummary?: string | null;
  recommendedDmarcRecord?: string | null;
  existingDmarcRecord?: string | null;
  dmarcStatus?: string | null;
  currentTitle?: string | null;
  currentMetaDescription?: string | null;
}

export interface QuickWinFixPack {
  dmarcHost: string;
  dmarcRecord: string;
  jsonLdSnippet: string;
  llmsTxt: string;
  metaTagsSnippet: string;
  metaDiagnosis?: string;
}

function cleanOptionalText(val: string | null | undefined): string | null {
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  if (!trimmed || trimmed === "undefined" || trimmed === "null") return null;
  return trimmed;
}

function safeOrigin(rawOrigin: string, cleanDomain: string): string {
  try {
    const parsed = new URL(rawOrigin);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.origin;
    }
  } catch {
    // fallback below
  }
  return `https://${cleanDomain}`;
}

function safeHttpUrls(urls: string[] | undefined): string[] {
  if (!Array.isArray(urls)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of urls) {
    const cleaned = cleanOptionalText(raw);
    if (!cleaned) continue;
    try {
      const parsed = new URL(cleaned);
      if ((parsed.protocol === "http:" || parsed.protocol === "https:") && !seen.has(parsed.href)) {
        seen.add(parsed.href);
        out.push(parsed.href);
      }
    } catch {
      // ignore invalid URLs
    }
    if (out.length >= 6) break;
  }
  return out;
}

function escapeXmlText(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtmlAttr(raw: string): string {
  return escapeXmlText(raw).replace(/"/g, "&quot;");
}

function diagnoseTitleAndMeta(
  currentTitle: string | null,
  currentMeta: string | null,
): string {
  const issues: string[] = [];
  if (!currentTitle) {
    issues.push("Homepage title tag is missing");
  } else if (currentTitle.length < 30) {
    issues.push(`Homepage title is short (${currentTitle.length} chars vs 50–60 target)`);
  } else if (currentTitle.length > 60) {
    issues.push(`Homepage title truncates in Google (${currentTitle.length} chars vs 60 max)`);
  }

  if (!currentMeta) {
    issues.push("Meta description is missing");
  } else if (currentMeta.length < 70) {
    issues.push(`Meta description is brief (${currentMeta.length} chars vs 120–160 target)`);
  } else if (currentMeta.length > 160) {
    issues.push(`Meta description truncates in search snippets (${currentMeta.length} chars vs 160 max)`);
  }

  if (issues.length === 0) {
    return "Homepage title and meta description lengths sit within Google's recommended display range";
  }
  return issues.join("; ");
}

function sanitizeLlmsLine(raw: string): string {
  return raw.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

export function buildLlmsTxt(params: {
  domain: string;
  origin: string;
  businessName: string;
  primaryOfferingSummary?: string | null;
  commercialPaths?: string[];
}): string {
  const cleanDomain = cleanOptionalText(params.domain) ?? "example.com";
  const cleanName = sanitizeLlmsLine(cleanOptionalText(params.businessName) ?? cleanDomain);
  const cleanSummary = cleanOptionalText(params.primaryOfferingSummary);
  const cleanOrigin = safeOrigin(params.origin, cleanDomain).replace(/\/+$/, "");

  const rawPaths = Array.isArray(params.commercialPaths)
    ? params.commercialPaths
        .map((p) => cleanOptionalText(p))
        .filter((p): p is string => Boolean(p))
        .map((p) => sanitizeLlmsLine(p.startsWith("/") ? p : `/${p}`))
    : [];
  const dedupedPaths = Array.from(new Set(rawPaths)).slice(0, 8);
  const paths = dedupedPaths.length > 0 ? dedupedPaths : ["/", "/services", "/about", "/contact"];

  const summaryLine = sanitizeLlmsLine(cleanSummary || `${cleanName} (${cleanDomain})`);
  return [
    `# ${cleanName}`,
    `> ${summaryLine}`,
    "",
    "## Key Pages",
    ...paths.map((p) => `- ${cleanOrigin}${p}`),
  ].join("\n");
}

export function buildQuickWinFixPack(input: FixPackInput): QuickWinFixPack {
  const cleanDomain = cleanOptionalText(input.domain) ?? "example.com";
  const cleanName = cleanOptionalText(input.businessName) ?? cleanDomain;
  const cleanPhone = cleanOptionalText(input.phone);
  const cleanCity = cleanOptionalText(input.city);
  const cleanCountry = (cleanOptionalText(input.country) ?? "ZA").toUpperCase();
  const cleanSummary = cleanOptionalText(input.primaryOfferingSummary);
  const cleanOrigin = safeOrigin(input.origin, cleanDomain);
  const cleanSocials = safeHttpUrls(input.socialLinks);
  const currentTitle = cleanOptionalText(input.currentTitle);
  const currentMeta = cleanOptionalText(input.currentMetaDescription);

  const isDmarcEnforced = input.dmarcStatus === "enforced";
  const dmarcHost = isDmarcEnforced ? "" : `_dmarc.${cleanDomain}`;
  const recDmarc = cleanOptionalText(input.recommendedDmarcRecord);
  const existingDmarc = cleanOptionalText(input.existingDmarcRecord);
  const dmarcRecord = isDmarcEnforced
    ? ""
    : recDmarc ||
      (existingDmarc && /v=DMARC1/i.test(existingDmarc) ? existingDmarc : null) ||
      (input.dmarcStatus === "monitoring_only"
        ? `v=DMARC1; p=quarantine; pct=25; rua=mailto:dmarc@${cleanDomain}; adkim=r; aspf=r`
        : `v=DMARC1; p=none; rua=mailto:dmarc@${cleanDomain}; adkim=r; aspf=r`);

  const schemaType = cleanCity ? "LocalBusiness" : "Organization";
  const schemaObj: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": schemaType,
    name: cleanName,
    url: cleanOrigin,
    ...(cleanSummary ? { description: cleanSummary } : {}),
    ...(cleanPhone ? { telephone: cleanPhone } : {}),
    ...(cleanCity
      ? {
          address: {
            "@type": "PostalAddress",
            addressLocality: cleanCity,
            addressCountry: cleanCountry,
          },
          areaServed: cleanCity,
        }
      : {}),
    ...(cleanSocials.length > 0 ? { sameAs: cleanSocials } : {}),
  };
  const safeJson = JSON.stringify(schemaObj, null, 2).replace(/<\//g, "<\\/");
  const jsonLdSnippet = `<script type="application/ld+json">\n${safeJson}\n</script>`;

  const llmsTxt = buildLlmsTxt({
    domain: cleanDomain,
    origin: cleanOrigin,
    businessName: cleanName,
    primaryOfferingSummary: cleanSummary,
    commercialPaths: input.commercialPaths,
  });

  const titleText = (
    currentTitle && currentTitle.length >= 30 && currentTitle.length <= 60
      ? currentTitle
      : `${cleanName}${cleanCity ? ` | ${cleanCity}` : ""}`
  ).slice(0, 60);

  const descCandidate =
    currentMeta && currentMeta.length >= 70 && currentMeta.length <= 160
      ? currentMeta
      : cleanSummary ||
        `${cleanName}${cleanCity ? ` in ${cleanCity}` : ""} — [add your primary service & area].`;
  const descText = descCandidate.slice(0, 160);

  const metaTagsSnippet = `<title>${escapeXmlText(titleText)}</title>\n<meta name="description" content="${escapeHtmlAttr(descText)}" />`;
  const metaDiagnosis = diagnoseTitleAndMeta(currentTitle, currentMeta);

  return {
    dmarcHost,
    dmarcRecord,
    jsonLdSnippet,
    llmsTxt,
    metaTagsSnippet,
    metaDiagnosis,
  };
}
