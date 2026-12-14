export const ALLOWED_OUTREACH_VARIABLES = new Set([
  "first_name",
  "company_name",
  "domain",
  "health_score",
  "archetype_label",
  "top_finding_1",
  "top_finding_evidence",
  "top_competitor",
  "mobile_lcp",
  "missing_pages_count",
  "dmarc_status",
  "revenue_leak_summary",
  "quick_win_fix",
  "lead_magnet_url",
  "booking_link",
  "unsubscribe_url",
] as const);

export type OutreachVariableName =
  | "first_name"
  | "company_name"
  | "domain"
  | "health_score"
  | "archetype_label"
  | "top_finding_1"
  | "top_finding_evidence"
  | "top_competitor"
  | "mobile_lcp"
  | "missing_pages_count"
  | "dmarc_status"
  | "revenue_leak_summary"
  | "quick_win_fix"
  | "lead_magnet_url"
  | "booking_link"
  | "unsubscribe_url";

export interface OutreachVariableContext {
  first_name?: string | null;
  company_name?: string | null;
  domain: string;
  health_score?: number | string | null;
  archetype_label?: string | null;
  top_finding_1?: string | null;
  top_finding_evidence?: string | null;
  top_competitor?: string | null;
  mobile_lcp?: string | null;
  missing_pages_count?: number | string | null;
  dmarc_status?: string | null;
  revenue_leak_summary?: string | null;
  quick_win_fix?: string | null;
  lead_magnet_url?: string | null;
  booking_link?: string | null;
  unsubscribe_url?: string | null;
}

const IF_BLOCK_RE = /\{\{#if\s+([a-zA-Z0-9_]+)\s*\}\}([\s\S]*?)\{\{\/if\}\}/g;
const TOKEN_RE = /\{\{\s*([a-zA-Z0-9_]+)(?:\s*\|\s*default\s*:\s*"([^"]*)")?\s*\}\}/g;

function isPresent(val: unknown): boolean {
  if (val === null || val === undefined) return false;
  return String(val).trim().length > 0;
}

export function extractTemplateVariables(template: string): string[] {
  const vars = new Set<string>();
  const ifRe = new RegExp(IF_BLOCK_RE.source, "g");
  let m: RegExpExecArray | null;
  while ((m = ifRe.exec(template)) !== null) {
    if (m[1]) vars.add(m[1]);
  }
  const tokRe = new RegExp(TOKEN_RE.source, "g");
  while ((m = tokRe.exec(template)) !== null) {
    if (m[1]) vars.add(m[1]);
  }
  return Array.from(vars);
}

export function renderMustacheTemplate(
  template: string,
  context: OutreachVariableContext,
): {
  output: string;
  unresolvedVariables: string[];
  unknownVariables: string[];
} {
  const unresolvedVariables = new Set<string>();
  const unknownVariables = new Set<string>();
  const ctxMap = context as unknown as Record<string, unknown>;

  // 1. Evaluate {{#if var}}...{{/if}} blocks first
  let working = template.replace(IF_BLOCK_RE, (_full, varName: string, inner: string) => {
    if (!ALLOWED_OUTREACH_VARIABLES.has(varName as OutreachVariableName)) {
      unknownVariables.add(varName);
      return "";
    }
    return isPresent(ctxMap[varName]) ? inner : "";
  });

  // 2. Replace {{var}} and {{var | default:"..."}}
  working = working.replace(
    TOKEN_RE,
    (_full, varName: string, defaultVal: string | undefined) => {
      if (!ALLOWED_OUTREACH_VARIABLES.has(varName as OutreachVariableName)) {
        unknownVariables.add(varName);
        return "";
      }
      const raw = ctxMap[varName];
      if (isPresent(raw)) {
        return String(raw).trim();
      }
      if (defaultVal !== undefined) {
        return defaultVal;
      }
      unresolvedVariables.add(varName);
      return `{{${varName}}}`;
    },
  );

  // Collapse any double spaces introduced by omitted conditional blocks
  working = working.replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();

  return {
    output: working,
    unresolvedVariables: Array.from(unresolvedVariables),
    unknownVariables: Array.from(unknownVariables),
  };
}
