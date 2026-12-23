/**
 * Zero-dependency text guard patterns shared by synthesis text-guard and Worker-safe outreach writer.
 */

export const HALLUCINATED_METRIC_PATTERNS: RegExp[] = [
  /\b\d[\d,]*(?:\.\d+)?[kKmM]?\s+(?:monthly\s+)?(?:searches|google\s+searches|visitors|impressions|sessions|backlinks)\b/i,
  /(?:^|[\s(])(?:[$£€]\s*\d[\d,]*(?:\.\d+)?[kKmM]?|R\s*\d[\d,]*(?:\.\d+)?[kKmM]?|\b(?:USD|ZAR|EUR|GBP)\s*\d[\d,]*(?:\.\d+)?[kKmM]?|\b\d[\d,]*(?:\.\d+)?[kKmM]?\s+(?:rand|rands|dollars|pounds|euros)\b)/,
  /\b(?:\d+(?:\.\d+)?%\s+(?:uplift|(?:conversion|traffic|revenue|lead)\s+(?:boost|increase|lift|gain)|increase\s+in\s+(?:leads|revenue|conversions|traffic)|more\s+(?:leads|revenue|conversions|traffic))|\d+(?:\.\d+)?x\s+more\s+(?:leads|revenue|conversions|traffic|sales))\b/i,
];

export const INTERNAL_JARGON_PATTERNS: RegExp[] = [
  /\bbrowserRecon\b/,
  /\buxCroBrand\b/,
  /\bmultiPageCrawl\b/,
  /\bsitemapAiReadiness\b/,
  /\bpageGapDiff\b/,
  /\bAudit\s+Stage\s+[1-4]\b/i,
  /\bStage\s+[1-4]\s+(?:recon|audit|synthesis|pipeline|benchmark)\b/i,
  /\bPage-Gap\s+Diff\b/i,
  /\bCrUX\s+404\b/i,
  /\bOpen\s+PageRank\b/i,
  /\bMDN\s+Observatory\b/i,
  /\bSERP\s+API\b/i,
];

export function containsHallucinatedMetric(text: string): boolean {
  return HALLUCINATED_METRIC_PATTERNS.some((re) => re.test(text));
}

export function containsInternalJargon(text: string): boolean {
  return INTERNAL_JARGON_PATTERNS.some((re) => re.test(text));
}
