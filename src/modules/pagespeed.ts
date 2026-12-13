import pLimit from "p-limit";
import type {
  ModuleResult,
  NormalizedTarget,
  PageSpeedData,
  PsiStrategyResult,
  SpeedCulprit,
} from "../types/audit.js";
import { TTL_48H_MS } from "../utils/cache.js";
import { fetchWithTimeout, makeModuleResult, runWithCacheAndIsolation } from "../utils/http.js";

const SOURCE = "pagespeed";
const TIMEOUT_MS = 45_000;
const psiLimiter = pLimit(2);

interface PsiAuditItem {
  url?: string;
  wastedBytes?: number;
  wastedMs?: number;
}

interface PsiAudit {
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

interface PsiResponseJson {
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

function toScore100(raw: number | null | undefined): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  return Math.round(raw * 100);
}

function parsePsiStrategy(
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
      !audit.details?.overallSavingsMs && !audit.details?.overallSavingsBytes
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

async function fetchStrategy(
  targetUrl: string,
  strategy: "mobile" | "desktop",
  apiKey?: string,
): Promise<{ status: number; data?: PsiStrategyResult; errorMessage?: string }> {
  const params = new URLSearchParams({
    url: targetUrl,
    strategy,
  });
  for (const cat of ["performance", "seo", "accessibility", "best-practices"]) {
    params.append("category", cat);
  }
  if (apiKey) {
    params.set("key", apiKey);
  }

  const endpoint = `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${params.toString()}`;
  const res = await psiLimiter(() => fetchWithTimeout(endpoint, {}, TIMEOUT_MS));
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    return {
      status: res.status,
      errorMessage: `PSI ${strategy} returned HTTP ${res.status}: ${body.slice(0, 180)}`,
    };
  }
  const json = (await res.json()) as PsiResponseJson;
  return { status: res.status, data: parsePsiStrategy(strategy, json) };
}

export async function runPageSpeed(
  target: NormalizedTarget,
  options: { bypassCache?: boolean; strategies?: Array<"mobile" | "desktop"> } = {},
): Promise<ModuleResult<PageSpeedData>> {
  const strategies = options.strategies ?? ["mobile", "desktop"];
  const cacheKey = `${target.normalizedUrl}::${strategies.join(",")}`;

  return runWithCacheAndIsolation<PageSpeedData>(
    SOURCE,
    cacheKey,
    TTL_48H_MS,
    Boolean(options.bypassCache),
    async (startedAtMs) => {
      const apiKey = process.env["GOOGLE_PAGESPEED_API_KEY"]?.trim();
      const keylessWarning = apiKey
        ? undefined
        : "GOOGLE_PAGESPEED_API_KEY unset — attempted keyless request.";

      const results = await Promise.all(
        strategies.map((s) => fetchStrategy(target.normalizedUrl, s, apiKey)),
      );

      const rateLimited = results.find((r) => r.status === 429);
      if (rateLimited && !apiKey) {
        return makeModuleResult<PageSpeedData>(SOURCE, "skipped", null, startedAtMs, {
          httpStatus: 429,
          reason: "Set GOOGLE_PAGESPEED_API_KEY in .env (keyless PSI rate-limited 429)",
        });
      }

      const mobile = results.find((r) => r.data?.strategy === "mobile")?.data ?? null;
      const desktop = results.find((r) => r.data?.strategy === "desktop")?.data ?? null;

      if (!mobile && !desktop) {
        const firstErr = results.find((r) => r.errorMessage);
        return makeModuleResult<PageSpeedData>(SOURCE, "error", null, startedAtMs, {
          httpStatus: firstErr?.status,
          reason: firstErr?.errorMessage ?? "PageSpeed Insights failed for all strategies",
        });
      }

      return makeModuleResult<PageSpeedData>(
        SOURCE,
        "ok",
        {
          mobile,
          desktop,
          ...(keylessWarning ? { keylessWarning } : {}),
        },
        startedAtMs,
        { httpStatus: 200 },
      );
    },
  );
}
