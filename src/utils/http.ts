/**
 * Shared Node.js HTTP timeout, DNS-rebinding SSRF verification, secret redaction,
 * and `ModuleResult<T>` cache-isolation wrapper for all Stage 1–2 collectors.
 */
import dns from "node:dns";
import type { ModuleResult, ModuleStatus } from "../types/audit.js";
import { getCached, setCached } from "./cache.js";
import {
  assertSafePublicUrl,
  assertSafeResolvedUrl,
  setDefaultDnsLookup,
  type LookupAllFn,
} from "./url.js";

export const nodeDnsLookupAll: LookupAllFn = (hostname) =>
  dns.promises.lookup(hostname, { all: true, verbatim: true });

setDefaultDnsLookup(nodeDnsLookupAll);

const SECRET_ENV_KEYS = [
  "GOOGLE_PAGESPEED_API_KEY",
  "GEMINI_API_KEY",
  "OPEN_PAGERANK_API_KEY",
  "BRIGHTDATA_API_KEY",
  "SERPER_API_KEY",
];

/**
 * Scrubs API keys, Bearer tokens, and query-string `key=...` parameters from
 * error strings before they are logged, cached, or serialized into JSON reports.
 */
export function redactSecrets(text: string): string {
  let scrubbed = text
    .replace(/([?&]key=)[^&\s"']+/gi, "$1[REDACTED]")
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, "$1[REDACTED]")
    .replace(/(API-OPR[:=]\s*)[^\s"']+/gi, "$1[REDACTED]");

  for (const envName of SECRET_ENV_KEYS) {
    const val = process.env[envName]?.trim().replace(/^["']|["']$/g, "");
    if (val && val.length >= 6 && scrubbed.includes(val)) {
      scrubbed = scrubbed.split(val).join("[REDACTED]");
    }
  }
  return scrubbed;
}

/**
 * Performs a fetch with an explicit AbortController timeout and SSRF checks
 * both before the request (including DNS-resolved IPs) and on the final redirected URL.
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number,
): Promise<Response> {
  await assertSafeResolvedUrl(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
    });
    if (response.url) {
      assertSafePublicUrl(response.url);
    }
    return response;
  } finally {
    clearTimeout(timer);
  }
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function stripSensitiveHeadersOnCrossOrigin(
  headersInit: HeadersInit | undefined,
  fromOrigin: string,
  toOrigin: string,
): Headers {
  const headers = new Headers(headersInit);
  if (fromOrigin !== toOrigin) {
    headers.delete("authorization");
    headers.delete("cookie");
  }
  return headers;
}

/**
 * Performs a fetch with manual redirect handling, validating every hop with
 * `assertSafeResolvedUrl()` and stripping `authorization`/`cookie` on cross-origin hops.
 */
export async function fetchWithSafeRedirects(
  url: string,
  init: RequestInit = {},
  timeoutMs: number,
  maxHops = 5,
): Promise<{ response: Response; finalUrl: string; redirectCount: number }> {
  let currentUrl = url;
  let currentInit: RequestInit = { ...init, redirect: "manual" };
  let redirectCount = 0;

  while (true) {
    await assertSafeResolvedUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let response: Response;
    try {
      response = await fetch(currentUrl, {
        ...currentInit,
        redirect: "manual",
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (!REDIRECT_STATUSES.has(response.status)) {
      return { response, finalUrl: currentUrl, redirectCount };
    }

    const location = response.headers.get("location");
    if (!location) {
      return { response, finalUrl: currentUrl, redirectCount };
    }

    redirectCount += 1;
    if (redirectCount > maxHops) {
      throw new Error(`Too many redirects (${redirectCount} > ${maxHops}) for ${url}`);
    }

    const nextUrl = new URL(location, currentUrl).toString();
    await assertSafeResolvedUrl(nextUrl);

    const prevOrigin = new URL(currentUrl).origin;
    const nextOrigin = new URL(nextUrl).origin;
    const nextHeaders = stripSensitiveHeadersOnCrossOrigin(
      currentInit.headers,
      prevOrigin,
      nextOrigin,
    );

    const method = (currentInit.method ?? "GET").toUpperCase();
    const switchToGet =
      response.status === 303 ||
      ((response.status === 301 || response.status === 302) && method === "POST");

    currentInit = {
      ...currentInit,
      headers: nextHeaders,
      ...(switchToGet ? { method: "GET", body: undefined } : {}),
    };
    currentUrl = nextUrl;
  }
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = (err as { name?: string }).name;
  return name === "AbortError" || name === "TimeoutError";
}

export function makeModuleResult<T>(
  source: string,
  status: ModuleStatus,
  data: T | null,
  startedAtMs: number,
  extra?: { fromCache?: boolean; httpStatus?: number; reason?: string },
): ModuleResult<T> {
  const result: ModuleResult<T> = {
    source,
    status,
    data,
    fetchedAt: new Date().toISOString(),
    durationMs: Math.max(0, Date.now() - startedAtMs),
    fromCache: extra?.fromCache ?? false,
  };
  if (extra?.httpStatus !== undefined) {
    result.httpStatus = extra.httpStatus;
  }
  if (extra?.reason !== undefined) {
    result.reason = redactSecrets(extra.reason);
  }
  return result;
}

/**
 * Wraps any Stage 1/2 collector with cache lookup, atomic cache write on `ok` or
 * `insufficient_data`, and guaranteed exception/timeout isolation.
 */
export async function runWithCacheAndIsolation<T>(
  source: string,
  cacheKey: string,
  ttlMs: number,
  bypassCache: boolean,
  runner: (startedAtMs: number) => Promise<ModuleResult<T>>,
  options?: { cacheDir?: string; writeCacheOnBypass?: boolean },
): Promise<ModuleResult<T>> {
  const startedAtMs = Date.now();

  const cached = await getCached<ModuleResult<T>>(source, cacheKey, ttlMs, {
    bypassCache,
    cacheDir: options?.cacheDir,
  });
  if (cached) {
    return {
      ...cached,
      fromCache: true,
      durationMs: Math.max(0, Date.now() - startedAtMs),
    };
  }

  try {
    const fresh = await runner(startedAtMs);
    const shouldWriteCache = !bypassCache || options?.writeCacheOnBypass === true;
    if (shouldWriteCache && (fresh.status === "ok" || fresh.status === "insufficient_data")) {
      await setCached(source, cacheKey, fresh, { cacheDir: options?.cacheDir }).catch((err) => {
        console.warn(
          "[cache] setCached failed:",
          err instanceof Error ? err.message : String(err),
        );
      });
    }
    return fresh;
  } catch (err) {
    const status: ModuleStatus = isAbortError(err) ? "timeout" : "error";
    const rawReason = err instanceof Error ? err.message : String(err);
    return makeModuleResult<T>(source, status, null, startedAtMs, {
      reason: redactSecrets(rawReason),
    });
  }
}
