export type SqlParam = string | number | null;

export interface BatchStatement {
  sql: string;
  params?: SqlParam[];
}

export interface SqlDriver {
  all<T extends Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]>;
  first<T extends Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T | null>;
  run(sql: string, params?: SqlParam[]): Promise<{ changes: number }>;
  batch(statements: BatchStatement[]): Promise<Array<{ changes: number }>>;
  close?(): Promise<void>;
}

export function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function appendPagination(
  sql: string,
  params: SqlParam[],
  options?: { limit?: number; offset?: number },
  defaultLimit = 500,
): string {
  const limit = options?.limit ?? defaultLimit;
  const safeLimit = Math.max(1, Math.min(2000, Math.floor(limit)));
  let nextSql = `${sql} LIMIT ?`;
  params.push(safeLimit);
  if (options?.offset !== undefined) {
    nextSql += " OFFSET ?";
    params.push(Math.max(0, Math.floor(options.offset)));
  }
  return nextSql;
}
