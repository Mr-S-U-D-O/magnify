export interface FixPackInput {
  domain: string;
  origin: string;
  businessName: string;
  phone?: string | null;
  city?: string | null;
  socialLinks?: string[];
  commercialPaths?: string[];
  primaryOfferingSummary?: string | null;
  recommendedDmarcRecord?: string | null;
}

export interface QuickWinFixPack {
  dmarcHost: string;
  dmarcRecord: string;
  jsonLdSnippet: string;
  llmsTxt: string;
  metaTagsSnippet: string;
}

export function buildQuickWinFixPack(input: FixPackInput): QuickWinFixPack {
  const cleanName = input.businessName.trim() || input.domain;
  const dmarcHost = `_dmarc.${input.domain}`;
  const dmarcRecord =
    input.recommendedDmarcRecord?.trim() ||
    `v=DMARC1; p=none; rua=mailto:dmarc@${input.domain}; adkim=r; aspf=r`;

  const schemaType = input.city ? "LocalBusiness" : "Organization";
  const schemaObj: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": schemaType,
    name: cleanName,
    url: input.origin,
    ...(input.phone ? { telephone: input.phone } : {}),
    ...(input.city ? { areaServed: input.city } : {}),
    ...(input.socialLinks && input.socialLinks.length > 0 ? { sameAs: input.socialLinks.slice(0, 6) } : {}),
  };
  const safeJson = JSON.stringify(schemaObj, null, 2).replace(/<\//g, "<\\/");
  const jsonLdSnippet = `<script type="application/ld+json">\n${safeJson}\n</script>`;

  const paths = (input.commercialPaths ?? ["/", "/services", "/about", "/contact"]).slice(0, 8);
  const llmsLines = [
    `# ${cleanName}`,
    `> ${input.primaryOfferingSummary?.trim() || `${cleanName} (${input.domain})`}`,
    "",
    "## Key Pages",
    ...paths.map((p) => {
      const normalized = p.startsWith("/") ? p : `/${p}`;
      return `- ${input.origin.replace(/\/+$/, "")}${normalized}`;
    }),
  ];
  const llmsTxt = llmsLines.join("\n");

  const titleText = `${cleanName}${input.city ? ` | ${input.city}` : ""}`.slice(0, 60);
  const descText = (
    input.primaryOfferingSummary?.trim() ||
    `${cleanName} — fast quotes, clear pricing, and direct contact${input.city ? ` in ${input.city}` : ""}.`
  ).slice(0, 155);
  const metaTagsSnippet = `<title>${titleText}</title>\n<meta name="description" content="${descText.replace(/"/g, "&quot;")}" />`;

  return {
    dmarcHost,
    dmarcRecord,
    jsonLdSnippet,
    llmsTxt,
    metaTagsSnippet,
  };
}
