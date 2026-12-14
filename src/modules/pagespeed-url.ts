import type { PsiStrategyResult, SpeedCulprit } from "../types/audit.js";

export interface PsiAuditItem {
  url?: string;
  wastedBytes?: number;
  wastedMs?: number;
}

export interface PsiAudit {
  id?: string;
  title?: string;
  score?: number | null;
  numericValue?: number;
  displayValue?: string;
  details?: {
    overallSavingsMs?: number;
    overallSavingsBytes?: number;
    items?: PsiAuditItem[];
  };
}

export interface PsiResponseJson {
  lighthouseResult?: {
    categories?: {
      performance?: { score?: number | null };
      seo?: { score?: number | null };
      accessibility?: { score?: number | null };
      "best-practices"?: { score?: number | null };
    };
    audits?: Record<string, PsiAudit>;
  };
}

const LEAN_FIELDS_PROJECTION =
  "lighthouseResult.categories(performance,seo,accessibility,best-practices)," +
  "lighthouseResult.audits(largest-contentful-paint,cumulative-layout-shift,total-blocking-time,first-contentful-paint)";

/**
 * Builds the Google PageSpeed Insights v5 URL. When `leanFieldsProjection` is true
 * (used on Cloudflare Workers Free), projects only categories & 4 core vitals so
 * responses shrink from ~1MB to <15KB.
 */
export function buildPageSpeedApiUrl(
  targetUrl: string,
  strategy: "mobile" | "desktop",
  options: { apiKey?: string; leanFieldsProjection?: boolean } = {},
): string {
  const params = new URLSearchParams({
    url: targetUrl,
    strategy,
  });
  for (const cat of ["performance", "seo", "accessibility", "best-practices"]) {
    params.append("category", cat);
  }
  if (options.apiKey) {
    params.set("key", options.apiKey);
  }
  if (options.leanFieldsProjection) {
    params.set("fields", LEAN_FIELDS_PROJECTION);
  }
  return `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${params.toString()}`;
}

function toScore100(raw: number | null | undefined): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  return Math.round(raw * 100);
}

export function parsePsiStrategy(
  strategy: "mobile" | "desktop",
  json: PsiResponseJson,
): PsiStrategyResult {
  const cats = json.lighthouseResult?.categories;
  const audits = json.lighthouseResult?.audits ?? {};

  const culprits: SpeedCulprit[] = [];
  for (const [auditId, audit] of Object.entries(audits)) {
    if (
      typeof audit.score !== "number" ||
      audit.score >= 0.9 ||
      (!audit.details?.overallSavingsMs && !audit.details?.overallSavingsBytes)
    ) {
      continue;
    }
    const items = audit.details?.items ?? [];
    const topItem = items[0];
    culprits.push({
      auditId,
      title: audit.title ?? auditId,
      topAsset: topItem?.url ?? null,
      overallSavingsMs:
        typeof audit.details?.overallSavingsMs === "number"
          ? Math.round(audit.details.overallSavingsMs)
          : null,
      wastedBytes:
        typeof topItem?.wastedBytes === "number"
          ? Math.round(topItem.wastedBytes)
          : typeof audit.details?.overallSavingsBytes === "number"
            ? Math.round(audit.details.overallSavingsBytes)
            : null,
    });
  }

  culprits.sort((a, b) => {
    const msDiff = (b.overallSavingsMs ?? 0) - (a.overallSavingsMs ?? 0);
    if (msDiff !== 0) return msDiff;
    return (b.wastedBytes ?? 0) - (a.wastedBytes ?? 0);
  });

  const lcp = audits["largest-contentful-paint"];
  const cls = audits["cumulative-layout-shift"];
  const tbt = audits["total-blocking-time"];
  const fcp = audits["first-contentful-paint"];

  return {
    strategy,
    scores: {
      performance: toScore100(cats?.performance?.score),
      seo: toScore100(cats?.seo?.score),
      accessibility: toScore100(cats?.accessibility?.score),
      bestPractices: toScore100(cats?.["best-practices"]?.score),
    },
    vitals: {
      lcpMs: typeof lcp?.numericValue === "number" ? Math.round(lcp.numericValue) : null,
      lcpDisplay: lcp?.displayValue ?? null,
      cls: typeof cls?.numericValue === "number" ? Number(cls.numericValue.toFixed(3)) : null,
      tbtMs: typeof tbt?.numericValue === "number" ? Math.round(tbt.numericValue) : null,
      fcpMs: typeof fcp?.numericValue === "number" ? Math.round(fcp.numericValue) : null,
    },
    topCulprits: culprits.slice(0, 5),
  };
}
