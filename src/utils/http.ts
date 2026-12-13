import type { ModuleResult, ModuleStatus } from "../types/audit.js";
import { getCached, setCached } from "./cache.js";

export interface FetchTimeoutResult {
  response: Response;
}

/**
 * Performs a fetch with an explicit AbortController timeout.
 * Distinguishes AbortError timeouts from network errors.
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
    });
    return response;
  } finally {
    clearTimeout(timer);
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
    result.reason = extra.reason;
  }
  return result;
}

/**
 * Wraps any Stage 1 collector with cache lookup, atomic cache write on `ok` or `insufficient_data`,
 * and guaranteed exception/timeout isolation so no module ever throws.
 */
export async function runWithCacheAndIsolation<T>(
  source: string,
  cacheKey: string,
  ttlMs: number,
  bypassCache: boolean,
  runner: (startedAtMs: number) => Promise<ModuleResult<T>>,
): Promise<ModuleResult<T>> {
  const startedAtMs = Date.now();

  const cached = await getCached<ModuleResult<T>>(source, cacheKey, ttlMs, {
    bypassCache,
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
    if (fresh.status === "ok" || fresh.status === "insufficient_data") {
      await setCached(source, cacheKey, fresh).catch(() => {
        // Cache write failures should never break an audit
      });
    }
    return fresh;
  } catch (err) {
    const status: ModuleStatus = isAbortError(err) ? "timeout" : "error";
    const reason = err instanceof Error ? err.message : String(err);
    return makeModuleResult<T>(source, status, null, startedAtMs, { reason });
  }
}
