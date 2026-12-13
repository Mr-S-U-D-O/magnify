import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

export const TTL_48H_MS = 48 * 60 * 60 * 1000;
export const TTL_72H_MS = 72 * 60 * 60 * 1000;

export interface CacheEnvelope<T> {
  source: string;
  key: string;
  cachedAt: string;
  data: T;
}

const DEFAULT_CACHE_DIR = path.resolve(process.cwd(), "data", "cache");

function buildCacheFilePath(source: string, key: string, cacheDir = DEFAULT_CACHE_DIR): string {
  const safeSource = source.replace(/[^a-z0-9_-]/gi, "_").toLowerCase();
  const hash = crypto.createHash("sha256").update(key).digest("hex");
  return path.join(cacheDir, safeSource, `${hash}.json`);
}

/**
 * Reads a cached entry if it exists and has not exceeded `ttlMs`.
 * Returns null on miss, corruption, or expiration.
 */
export async function getCached<T>(
  source: string,
  key: string,
  ttlMs: number,
  options?: { bypassCache?: boolean; cacheDir?: string; nowMs?: number },
): Promise<T | null> {
  if (options?.bypassCache) {
    return null;
  }

  const filePath = buildCacheFilePath(source, key, options?.cacheDir);
  try {
    const raw = await fs.readFile(filePath, "utf-8");
    const parsed = JSON.parse(raw) as CacheEnvelope<T>;
    const cachedAtMs = Date.parse(parsed.cachedAt);
    if (!Number.isFinite(cachedAtMs)) {
      return null;
    }
    const now = options?.nowMs ?? Date.now();
    if (now - cachedAtMs > ttlMs) {
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

/**
 * Atomically writes a cache entry via a `.tmp` file + `fs.rename()`.
 */
export async function setCached<T>(
  source: string,
  key: string,
  data: T,
  options?: { cacheDir?: string; nowMs?: number },
): Promise<void> {
  const filePath = buildCacheFilePath(source, key, options?.cacheDir);
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });

  const envelope: CacheEnvelope<T> = {
    source,
    key,
    cachedAt: new Date(options?.nowMs ?? Date.now()).toISOString(),
    data,
  };

  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(envelope, null, 2), "utf-8");
  await fs.rename(tmpPath, filePath);
}
