/**
 * Edge-safe RFC 4180 CSV parser & lead-intake normalizer.
 * Zero `node:*` imports so Cloudflare Workers and Node.js share identical CSV parsing.
 */
import type { BusinessScope } from "../serp/types.js";
import { normalizeTargetUrl } from "./url.js";

export interface NormalizedCsvLeadRow {
  rowNumber: number;
  url: string;
  registrableDomain: string;
  normalizedUrl: string;
  keyword?: string;
  city?: string;
  country: string;
  businessScope: BusinessScope;
  companyName?: string;
  contactName?: string;
  contactEmail?: string;
  contactTitle?: string;
  industryVertical?: string;
  sourceUrl?: string;
}

export interface CsvRowDiagnostic {
  rowNumber: number;
  rawUrl?: string;
  reason: string;
}

export interface ParsedLeadsCsvResult {
  hasHeader: boolean;
  headers: string[];
  rows: NormalizedCsvLeadRow[];
  invalidRows: CsvRowDiagnostic[];
  truncated: boolean;
}

const URL_HEADERS = ["url", "website", "site", "domain", "web"];
const KEYWORD_HEADERS = ["keyword", "target_keyword", "category", "type", "service", "niche"];
const CITY_HEADERS = ["city", "suburb", "town", "location"];
const COUNTRY_HEADERS = ["country"];
const SCOPE_HEADERS = ["scope", "businessscope", "business_scope"];
const COMPANY_HEADERS = ["company_name", "company", "business"];
const CONTACT_NAME_HEADERS = ["contact_name", "name", "contact"];
const CONTACT_EMAIL_HEADERS = ["contact_email", "email"];
const CONTACT_TITLE_HEADERS = ["contact_title", "title", "role"];
const VERTICAL_HEADERS = ["industry_vertical", "vertical", "industry"];
const SOURCE_URL_HEADERS = ["source_url"];

const SIMPLE_EMAIL_RE =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

function sanitizeCsvCell(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  // Neutralize leading spreadsheet formula injection characters
  if (/^[=+\-@\t\r]/.test(trimmed)) {
    return trimmed.replace(/^[=+\-@\t\r]+/, "").trim() || undefined;
  }
  return trimmed;
}

/**
 * Pure-JS RFC 4180 CSV tokenizer supporting BOM stripping, quoted fields,
 * escaped `""`, embedded newlines in quotes, and CRLF/LF line endings.
 */
export function parseCsvRows(csvText: string): string[][] {
  const input = csvText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\n") {
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

function parseBusinessScope(raw?: string): BusinessScope {
  const lower = (raw ?? "").trim().toLowerCase();
  if (lower === "local" || lower === "national_ecommerce" || lower === "auto") {
    return lower;
  }
  if (lower === "ecommerce" || lower === "national") return "national_ecommerce";
  return "auto";
}

function normalizeHeader(h: string): string {
  return h.toLowerCase().trim().replace(/[\s-]+/g, "_");
}

/**
 * Parses either headered CSV (audit intake or CRM columns) or headerless
 * positional CSV (`url, keyword, city, scope`), validating URLs via `normalizeTargetUrl`.
 */
export function parseLeadsCsv(
  csvText: string,
  options: { defaultCountry?: string; maxRows?: number } = {},
): ParsedLeadsCsvResult {
  const defaultCountry = (options.defaultCountry ?? "za").trim().toLowerCase() || "za";
  const maxRows = options.maxRows ?? 500;

  const rawRows = parseCsvRows(csvText);
  if (rawRows.length === 0) {
    return { hasHeader: false, headers: [], rows: [], invalidRows: [], truncated: false };
  }

  const firstNormalized = rawRows[0]!.map(normalizeHeader);
  const allKnownHeaders = new Set([
    ...URL_HEADERS,
    ...KEYWORD_HEADERS,
    ...CITY_HEADERS,
    ...COUNTRY_HEADERS,
    ...SCOPE_HEADERS,
    ...COMPANY_HEADERS,
    ...CONTACT_NAME_HEADERS,
    ...CONTACT_EMAIL_HEADERS,
    ...CONTACT_TITLE_HEADERS,
    ...VERTICAL_HEADERS,
    ...SOURCE_URL_HEADERS,
  ]);
  const hasExplicitUrlHeader = firstNormalized.some((h) => URL_HEADERS.includes(h));
  const knownHeaderCount = firstNormalized.filter((h) => allKnownHeaders.has(h)).length;
  const hasHeader = hasExplicitUrlHeader || knownHeaderCount >= 2;

  const idxOf = (aliases: string[]): number =>
    firstNormalized.findIndex((h) => aliases.includes(h));

  const primaryUrlIdx = hasHeader ? idxOf(URL_HEADERS) : 0;
  const srcIdx = hasHeader ? idxOf(SOURCE_URL_HEADERS) : -1;
  const urlIdx = primaryUrlIdx >= 0 ? primaryUrlIdx : srcIdx;
  const kwIdx = hasHeader ? idxOf(KEYWORD_HEADERS) : 1;
  const cityIdx = hasHeader ? idxOf(CITY_HEADERS) : 2;
  const scopeIdx = hasHeader ? idxOf(SCOPE_HEADERS) : 3;
  const countryIdx = hasHeader ? idxOf(COUNTRY_HEADERS) : -1;
  const compIdx = hasHeader ? idxOf(COMPANY_HEADERS) : -1;
  const cnameIdx = hasHeader ? idxOf(CONTACT_NAME_HEADERS) : -1;
  const cemailIdx = hasHeader ? idxOf(CONTACT_EMAIL_HEADERS) : -1;
  const ctitleIdx = hasHeader ? idxOf(CONTACT_TITLE_HEADERS) : -1;
  const vertIdx = hasHeader ? idxOf(VERTICAL_HEADERS) : -1;

  if (hasHeader && urlIdx < 0) {
    return {
      hasHeader: true,
      headers: firstNormalized,
      rows: [],
      invalidRows: [
        {
          rowNumber: 1,
          reason: "CSV header must include a url, website, domain, or source_url column.",
        },
      ],
      truncated: false,
    };
  }

  const startRow = hasHeader ? 1 : 0;
  const rows: NormalizedCsvLeadRow[] = [];
  const invalidRows: CsvRowDiagnostic[] = [];
  let truncated = false;

  const cell = (cols: string[], idx: number): string | undefined => {
    if (idx < 0 || idx >= cols.length) return undefined;
    const val = cols[idx]?.trim();
    return val ? val : undefined;
  };

  for (let i = startRow; i < rawRows.length; i++) {
    const cols = rawRows[i]!;
    const rowNumber = i + 1;
    const rawUrl = cell(cols, urlIdx) ?? cell(cols, srcIdx);

    if (!rawUrl) {
      invalidRows.push({ rowNumber, reason: "Missing URL or domain" });
      continue;
    }

    if (!hasHeader && URL_HEADERS.includes(rawUrl.toLowerCase())) {
      continue;
    }

    let normalizedUrl: string;
    let registrableDomain: string;
    try {
      const target = normalizeTargetUrl(rawUrl);
      normalizedUrl = target.normalizedUrl;
      registrableDomain = target.registrableDomain;
    } catch (err) {
      invalidRows.push({
        rowNumber,
        rawUrl,
        reason: err instanceof Error ? err.message : "Invalid or unsafe URL",
      });
      continue;
    }

    if (rows.length >= maxRows) {
      truncated = true;
      break;
    }

    const positionalFourth = !hasHeader ? cell(cols, 3) : undefined;
    const rawEmail =
      (cell(cols, cemailIdx) ??
        (positionalFourth && positionalFourth.includes("@") ? positionalFourth : undefined))
        ?.toLowerCase();
    let contactEmail: string | undefined;
    if (rawEmail) {
      if (!/^[=+\-@\t\r]/.test(rawEmail) && SIMPLE_EMAIL_RE.test(rawEmail)) {
        contactEmail = rawEmail;
      } else {
        invalidRows.push({
          rowNumber,
          rawUrl,
          reason: `Ignored invalid contact email "${rawEmail}"`,
        });
      }
    }

    const keyword = sanitizeCsvCell(cell(cols, kwIdx));
    const city = sanitizeCsvCell(cell(cols, cityIdx));
    const country = sanitizeCsvCell(cell(cols, countryIdx))?.toLowerCase() ?? defaultCountry;
    const scopeRaw =
      !hasHeader && positionalFourth && positionalFourth.includes("@")
        ? undefined
        : cell(cols, scopeIdx);
    const businessScope = parseBusinessScope(scopeRaw);
    const companyName = sanitizeCsvCell(cell(cols, compIdx));
    const contactName = sanitizeCsvCell(cell(cols, cnameIdx));
    const contactTitle = sanitizeCsvCell(cell(cols, ctitleIdx));
    const industryVertical = sanitizeCsvCell(cell(cols, vertIdx));
    const sourceUrl = cell(cols, srcIdx);

    rows.push({
      rowNumber,
      url: rawUrl,
      registrableDomain,
      normalizedUrl,
      ...(keyword ? { keyword } : {}),
      ...(city ? { city } : {}),
      country,
      businessScope,
      ...(companyName ? { companyName } : {}),
      ...(contactName ? { contactName } : {}),
      ...(contactEmail ? { contactEmail } : {}),
      ...(contactTitle ? { contactTitle } : {}),
      ...(industryVertical ? { industryVertical } : {}),
      ...(sourceUrl ? { sourceUrl } : {}),
    });
  }

  return {
    hasHeader,
    headers: hasHeader ? firstNormalized : [],
    rows,
    invalidRows,
    truncated,
  };
}
