/**
 * Local file-based JSON cache (`./data/cache/<source>/<sha256>.json`) with
 * 48h/72h TTLs and Windows-resilient atomic `.tmp` + `fs.rename()` writes.
 */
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

function resolveCacheDir(cacheDir?: string): string {
  if (cacheDir) return cacheDir;
  const envDir = process.env["MAGNIFY_CACHE_DIR"]?.trim();
  return envDir ? path.resolve(envDir) : DEFAULT_CACHE_DIR;
}

function buildCacheFilePath(source: string, key: string, cacheDir?: string): string {
  const safeSource = source.replace(/[^a-z0-9_-]/gi, "_").toLowerCase();
  const hash = crypto.createHash("sha256").update(key).digest("hex");
  return path.join(resolveCacheDir(cacheDir), safeSource, `${hash}.json`);
}

/**
 * Atomically writes UTF-8 content via a temp file + `fs.rename()`, retrying up to
 * 3 times on Windows `EPERM`/`EBUSY` (antivirus/indexer lock) and cleaning up `.tmp` on failure.
 */
export async function writeFileAtomic(filePath: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  await fs.writeFile(tmpPath, content, "utf-8");

  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await fs.rename(tmpPath, filePath);
        return;
      } catch (err) {
        const code = (err as { code?: string }).code;
        if ((code === "EPERM" || code === "EBUSY") && attempt < 2) {
          await new Promise((r) => setTimeout(r, 50));
          continue;
        }
        throw err;
      }
    }
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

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
    if (!Number.isFinite(cachedAtMs)) return null;
    const now = options?.nowMs ?? Date.now();
    if (now - cachedAtMs > ttlMs) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

export async function setCached<T>(
  source: string,
  key: string,
  data: T,
  options?: { cacheDir?: string; nowMs?: number },
): Promise<void> {
  const filePath = buildCacheFilePath(source, key, options?.cacheDir);
  const envelope: CacheEnvelope<T> = {
    source,
    key,
    cachedAt: new Date(options?.nowMs ?? Date.now()).toISOString(),
    data,
  };
  await writeFileAtomic(filePath, JSON.stringify(envelope, null, 2));
}
