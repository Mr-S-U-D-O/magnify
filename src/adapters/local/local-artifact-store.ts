import fsp from "node:fs/promises";
import path from "node:path";
import type { ArtifactStore } from "../../core/ports/repositories.js";

/**
 * Local filesystem implementation of `ArtifactStore` rooted under `baseDir`
 * with strict path-traversal containment.
 */
export class LocalArtifactStore implements ArtifactStore {
  private readonly root: string;

  constructor(baseDir?: string) {
    this.root = path.resolve(baseDir ?? path.resolve(process.cwd(), "output"));
  }

  private resolveSafe(key: string): string {
    const cleanKey = key.replace(/^[/\\]+/, "");
    const resolved = path.resolve(this.root, cleanKey);
    if (!resolved.startsWith(this.root + path.sep) && resolved !== this.root) {
      throw new Error(`Artifact key escapes root directory: "${key}"`);
    }
    return resolved;
  }

  async put(
    key: string,
    data: Uint8Array | string,
    _contentType: string,
  ): Promise<{ sizeBytes: number }> {
    const target = this.resolveSafe(key);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    const buf = typeof data === "string" ? Buffer.from(data, "utf-8") : data;
    await fsp.writeFile(target, buf);
    return { sizeBytes: buf.byteLength };
  }

  async get(key: string): Promise<{ data: Uint8Array; contentType?: string } | null> {
    try {
      const target = this.resolveSafe(key);
      const data = await fsp.readFile(target);
      return { data };
    } catch {
      return null;
    }
  }

  async deletePrefix(prefix: string): Promise<void> {
    const clean = prefix.replace(/^[/\\]+/, "").trim();
    if (!clean) {
      throw new Error(`Refusing to delete empty or root prefix: "${prefix}"`);
    }
    const target = this.resolveSafe(clean);
    if (target === this.root) {
      throw new Error(`Refusing to delete root directory for prefix: "${prefix}"`);
    }

    // 1. If prefix is an existing directory (or ends with /), remove it recursively
    try {
      const stat = await fsp.stat(target);
      if (stat.isDirectory() || clean.endsWith("/") || clean.endsWith("\\")) {
        await fsp.rm(target, { recursive: true, force: true });
        return;
      }
    } catch (err) {
      if ((err as { code?: string }).code !== "ENOENT") {
        throw err;
      }
    }

    // 2. Otherwise treat as a filename prefix inside the resolved parent directory
    const parentDir = path.dirname(target);
    const basePrefix = path.basename(target);
    let entries: string[];
    try {
      entries = await fsp.readdir(parentDir);
    } catch (err) {
      if ((err as { code?: string }).code === "ENOENT") {
        return;
      }
      throw err;
    }

    for (const entry of entries) {
      if (entry.startsWith(basePrefix)) {
        await fsp.rm(path.join(parentDir, entry), { recursive: true, force: true });
      }
    }
  }
}
