import type {
  MdnObservatoryData,
  ModuleResult,
  NormalizedTarget,
} from "../types/audit.js";
import { TTL_72H_MS } from "../utils/cache.js";
import { fetchWithTimeout, makeModuleResult, runWithCacheAndIsolation } from "../utils/http.js";

const SOURCE = "mdnObservatory";
const TIMEOUT_MS = 15_000;

export function deriveMissingSecurityHeaders(headers: Record<string, string>): string[] {
  const normalized: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    normalized[k.toLowerCase()] = v;
  }

  const missing: string[] = [];
  const csp = normalized["content-security-policy"] ?? "";
  if (!csp) missing.push("content-security-policy");
  if (!normalized["strict-transport-security"]) missing.push("strict-transport-security");
  if ((normalized["x-content-type-options"] ?? "").toLowerCase() !== "nosniff") {
    missing.push("x-content-type-options");
  }
  const hasFrameAncestors = /frame-ancestors\b/i.test(csp);
  if (!normalized["x-frame-options"] && !hasFrameAncestors) {
    missing.push("x-frame-options");
  }
  if (!normalized["referrer-policy"]) missing.push("referrer-policy");
  return missing;
}

async function fetchTargetHeadersFallback(targetUrl: string): Promise<string[]> {
  try {
    const res = await fetchWithTimeout(
      targetUrl,
      { method: "HEAD", redirect: "follow" },
      6_000,
    );
    const headersObj: Record<string, string> = {};
    res.headers.forEach((value, key) => {
      headersObj[key.toLowerCase()] = value;
    });
    return deriveMissingSecurityHeaders(headersObj);
  } catch {
    return [];
  }
}

interface MdnScanResponse {
  grade?: string | null;
  score?: number | null;
  tests_passed?: number;
  tests_failed?: number;
  tests_quantity?: number;
  error?: string;
}

export async function runMdnObservatory(
  target: NormalizedTarget,
  options: { bypassCache?: boolean } = {},
): Promise<ModuleResult<MdnObservatoryData>> {
  return runWithCacheAndIsolation<MdnObservatoryData>(
    SOURCE,
    target.hostname,
    TTL_72H_MS,
    Boolean(options.bypassCache),
    async (startedAtMs) => {
      const url = `https://observatory-api.mdn.mozilla.net/api/v2/scan?host=${encodeURIComponent(
        target.hostname,
      )}`;
      const res = await fetchWithTimeout(
        url,
        {
          method: "POST",
          headers: { Accept: "application/json" },
        },
        TIMEOUT_MS,
      );

      if (res.status === 429) {
        return makeModuleResult<MdnObservatoryData>(SOURCE, "blocked", null, startedAtMs, {
          httpStatus: 429,
          reason: "MDN Observatory rate-limited (429)",
        });
      }

      if (!res.ok) {
        return makeModuleResult<MdnObservatoryData>(SOURCE, "error", null, startedAtMs, {
          httpStatus: res.status,
          reason: `MDN Observatory returned HTTP ${res.status}`,
        });
      }

      const json = (await res.json()) as MdnScanResponse;
      if (json.error || !json.grade) {
        return makeModuleResult<MdnObservatoryData>(SOURCE, "error", null, startedAtMs, {
          httpStatus: res.status,
          reason: json.error ?? "MDN Observatory scan did not return a grade",
        });
      }

      const testsFailed = json.tests_failed ?? 0;
      const failedHeaders =
        testsFailed > 0 ? await fetchTargetHeadersFallback(target.normalizedUrl) : [];

      return makeModuleResult<MdnObservatoryData>(
        SOURCE,
        "ok",
        {
          grade: json.grade,
          score: typeof json.score === "number" ? json.score : 0,
          testsPassed: json.tests_passed ?? 0,
          testsFailed,
          testsQuantity: json.tests_quantity ?? 0,
          failedHeaders,
        },
        startedAtMs,
        { httpStatus: 200 },
      );
    },
  );
}
