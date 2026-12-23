import type { ArtifactStore, StoragePorts } from "../../core/ports/repositories.js";
import {
  buildSqlStoragePorts,
  type BatchStatement,
  type SqlDriver,
  type SqlParam,
} from "../sqlite/sql-repositories.js";

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ meta?: { changes?: number } }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch?(
    statements: D1PreparedStatementLike[],
  ): Promise<Array<{ meta?: { changes?: number } }>>;
}

export interface R2BucketLike {
  put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | string,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  get(key: string): Promise<{
    body?: ReadableStream;
    size?: number;
    arrayBuffer(): Promise<ArrayBuffer>;
    httpMetadata?: { contentType?: string };
  } | null>;
  list(options?: {
    prefix?: string;
    cursor?: string;
  }): Promise<{ objects: Array<{ key: string }>; truncated?: boolean; cursor?: string }>;
  delete(keys: string | string[]): Promise<void>;
}

class D1Driver implements SqlDriver {
  constructor(private readonly db: D1DatabaseLike) {}

  async all<T extends Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T[]> {
    const res = await this.db.prepare(sql).bind(...params).all<T>();
    return res.results ?? [];
  }

  async first<T extends Record<string, unknown>>(
    sql: string,
    params: SqlParam[] = [],
  ): Promise<T | null> {
    return this.db.prepare(sql).bind(...params).first<T>();
  }

  async run(sql: string, params: SqlParam[] = []): Promise<{ changes: number }> {
    const res = await this.db.prepare(sql).bind(...params).run();
    return { changes: Number(res.meta?.changes ?? 0) };
  }

  async batch(statements: BatchStatement[]): Promise<Array<{ changes: number }>> {
    if (statements.length === 0) return [];
    if (typeof this.db.batch === "function") {
      const prepared = statements.map((s) => this.db.prepare(s.sql).bind(...(s.params ?? [])));
      const results = await this.db.batch(prepared);
      return results.map((r) => ({ changes: Number(r.meta?.changes ?? 0) }));
    }
    const out: Array<{ changes: number }> = [];
    for (const s of statements) {
      out.push(await this.run(s.sql, s.params ?? []));
    }
    return out;
  }
}

export class R2ArtifactStore implements ArtifactStore {
  constructor(private readonly bucket: R2BucketLike) {}

  async put(
    key: string,
    data: Uint8Array | string,
    contentType: string,
  ): Promise<{ sizeBytes: number }> {
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    await this.bucket.put(key, bytes, { httpMetadata: { contentType } });
    return { sizeBytes: bytes.byteLength };
  }

  async get(key: string): Promise<{ data: Uint8Array; contentType?: string } | null> {
    const obj = await this.bucket.get(key);
    if (!obj) return null;
    const buf = await obj.arrayBuffer();
    return {
      data: new Uint8Array(buf),
      contentType: obj.httpMetadata?.contentType,
    };
  }

  async getStream(
    key: string,
  ): Promise<{ body: ReadableStream; contentType?: string; size?: number } | null> {
    const obj = await this.bucket.get(key);
    if (!obj || !obj.body) return null;
    return {
      body: obj.body,
      contentType: obj.httpMetadata?.contentType,
      size: obj.size,
    };
  }

  async deletePrefix(prefix: string): Promise<void> {
    const clean = prefix.replace(/^[/\\]+/, "").trim();
    if (!clean) {
      throw new Error(`Refusing to delete empty or root prefix: "${prefix}"`);
    }
    let cursor: string | undefined;
    do {
      const listed = await this.bucket.list(
        cursor ? { prefix: clean, cursor } : { prefix: clean },
      );
      const keys = listed.objects.map((o) => o.key);
      if (keys.length > 0) {
        await this.bucket.delete(keys);
      }
      cursor = listed.truncated ? listed.cursor : undefined;
    } while (cursor);
  }
}

export function createCloudflareStoragePorts(env: {
  DB: D1DatabaseLike;
  ARTIFACTS_BUCKET: R2BucketLike;
}): StoragePorts {
  return buildSqlStoragePorts(new D1Driver(env.DB), new R2ArtifactStore(env.ARTIFACTS_BUCKET));
}
