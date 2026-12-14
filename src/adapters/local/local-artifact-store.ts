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
    const target = this.resolveSafe(prefix);
    await fsp.rm(target, { recursive: true, force: true }).catch(() => {});
  }
}
