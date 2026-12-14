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
import { recordApiUsage } from "../utils/usage-tracker.js";

import {
  buildPageSpeedApiUrl,
  parsePsiStrategy,
  type PsiResponseJson,
} from "./pagespeed-url.js";
export { buildPageSpeedApiUrl };

const SOURCE = "pagespeed";
const TIMEOUT_MS = 45_000;
const psiLimiter = pLimit(2);

async function fetchStrategy(
  targetUrl: string,
  strategy: "mobile" | "desktop",
  apiKey?: string,
): Promise<{ status: number; data?: PsiStrategyResult; errorMessage?: string }> {
  const endpoint = buildPageSpeedApiUrl(targetUrl, strategy, { apiKey });
  await recordApiUsage("pageSpeedCalls", 1).catch(() => {});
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
