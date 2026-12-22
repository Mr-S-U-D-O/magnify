import type {
  CruxData,
  CruxMetric,
  CruxTrend,
  ModuleResult,
  NormalizedTarget,
  VitalRating,
} from "../types/audit.js";
import { TTL_48H_MS } from "../utils/cache.js";
import { fetchWithTimeout, makeModuleResult, runWithCacheAndIsolation } from "../utils/http.js";

const SOURCE = "crux";
const TIMEOUT_MS = 15_000;

interface CruxMetricPayload {
  percentiles?: { p75?: number | string };
  histogram?: Array<{ density?: number }>;
}

interface CruxRecordResponse {
  record?: {
    metrics?: {
      largest_contentful_paint?: CruxMetricPayload;
      interaction_to_next_paint?: CruxMetricPayload;
      cumulative_layout_shift?: CruxMetricPayload;
    };
  };
}

interface CruxHistoryResponse {
  record?: {
    metrics?: {
      largest_contentful_paint?: {
        percentilesTimeseries?: { p75s?: Array<number | null> };
      };
    };
  };
}

function rateLcp(ms: number | null): VitalRating {
  if (ms === null) return "unknown";
  if (ms <= 2500) return "good";
  if (ms <= 4000) return "needs-improvement";
  return "poor";
}

function rateInp(ms: number | null): VitalRating {
  if (ms === null) return "unknown";
  if (ms <= 200) return "good";
  if (ms <= 500) return "needs-improvement";
  return "poor";
}

function rateCls(cls: number | null): VitalRating {
  if (cls === null) return "unknown";
  if (cls <= 0.1) return "good";
  if (cls <= 0.25) return "needs-improvement";
  return "poor";
}

function toNumberOrNull(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function computeTrend(p75s: Array<number | null> | undefined): CruxTrend {
  if (!p75s) return "unknown";
  const valid = p75s.filter((n): n is number => typeof n === "number" && Number.isFinite(n));
  if (valid.length < 4) return "unknown";
  const first = valid[0]!;
  const last = valid[valid.length - 1]!;
  if (first === 0) return "unknown";
  const deltaRatio = (last - first) / first;
  if (deltaRatio <= -0.1) return "improving";
  if (deltaRatio >= 0.1) return "degrading";
  return "stable";
}

export async function runCrux(
  target: NormalizedTarget,
  options: { bypassCache?: boolean } = {},
): Promise<ModuleResult<CruxData>> {
  return runWithCacheAndIsolation<CruxData>(
    SOURCE,
    target.origin,
    TTL_48H_MS,
    Boolean(options.bypassCache),
    async (startedAtMs) => {
      const apiKey = process.env["GOOGLE_PAGESPEED_API_KEY"]?.trim();
      if (!apiKey) {
        return makeModuleResult<CruxData>(SOURCE, "skipped", null, startedAtMs, {
          reason: "GOOGLE_PAGESPEED_API_KEY unset in .env",
        });
      }

      const body = JSON.stringify({
        origin: target.origin,
        formFactor: "PHONE",
      });

      const recordUrl = `https://chromeuxreport.googleapis.com/v1/records:queryRecord?key=${encodeURIComponent(apiKey)}`;
      const historyUrl = `https://chromeuxreport.googleapis.com/v1/records:queryHistoryRecord?key=${encodeURIComponent(apiKey)}`;

      const [recordSettled, histSettled] = await Promise.allSettled([
        fetchWithTimeout(
          recordUrl,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
          },
          TIMEOUT_MS,
        ),
        fetchWithTimeout(
          historyUrl,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
          },
          TIMEOUT_MS,
        ),
      ]);

      if (recordSettled.status === "rejected") {
        throw recordSettled.reason;
      }
      const recordRes = recordSettled.value;

      if (recordRes.status === 404) {
        return makeModuleResult<CruxData>(SOURCE, "insufficient_data", null, startedAtMs, {
          httpStatus: 404,
          reason: "Origin has insufficient real-user Chrome traffic for CrUX",
        });
      }

      if (!recordRes.ok) {
        return makeModuleResult<CruxData>(SOURCE, "error", null, startedAtMs, {
          httpStatus: recordRes.status,
          reason: `CrUX queryRecord returned HTTP ${recordRes.status}`,
        });
      }

      const recordJson = (await recordRes.json()) as CruxRecordResponse;
      const metrics = recordJson.record?.metrics;

      const lcpVal = toNumberOrNull(metrics?.largest_contentful_paint?.percentiles?.p75);
      const inpVal = toNumberOrNull(metrics?.interaction_to_next_paint?.percentiles?.p75);
      const clsVal = toNumberOrNull(metrics?.cumulative_layout_shift?.percentiles?.p75);

      const lcp: CruxMetric = { p75: lcpVal, rating: rateLcp(lcpVal) };
      const inp: CruxMetric = { p75: inpVal, rating: rateInp(inpVal) };
      const cls: CruxMetric = { p75: clsVal, rating: rateCls(clsVal) };

      let trend6Months: CruxTrend = "unknown";
      if (histSettled.status === "fulfilled" && histSettled.value.ok) {
        try {
          const histJson = (await histSettled.value.json()) as CruxHistoryResponse;
          trend6Months = computeTrend(
            histJson.record?.metrics?.largest_contentful_paint?.percentilesTimeseries?.p75s,
          );
        } catch {
          trend6Months = "unknown";
        }
      }

      return makeModuleResult<CruxData>(
        SOURCE,
        "ok",
        {
          formFactor: "PHONE",
          origin: target.origin,
          lcp,
          inp,
          cls,
          trend6Months,
        },
        startedAtMs,
        { httpStatus: 200 },
      );
    },
  );
}
