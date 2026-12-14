import fsp from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { StoragePorts } from "../../core/ports/repositories.js";
import type { FullAuditReport } from "../../orchestrator/full-audit.js";
import { newToken } from "../../utils/id.js";
import { buildSqlStoragePorts, type SqlDriver, type SqlParam } from "../sqlite/sql-repositories.js";
import { LocalArtifactStore } from "./local-artifact-store.js";

class NodeSqliteDriver implements SqlDriver {
  constructor(private readonly db: DatabaseSync) {}

  async all<T extends Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T[]> {
    const stmt = this.db.prepare(sql);
    return stmt.all(...params) as T[];
  }

  async first<T extends Record<string, unknown>>(
    sql: string,
    params: SqlParam[] = [],
  ): Promise<T | null> {
    const stmt = this.db.prepare(sql);
    const row = stmt.get(...params) as T | undefined;
    return row ?? null;
  }

  async run(sql: string, params: SqlParam[] = []): Promise<{ changes: number }> {
    const stmt = this.db.prepare(sql);
    const res = stmt.run(...params);
    return { changes: Number(res.changes ?? 0) };
  }

  async close(): Promise<void> {
    this.db.close();
  }
}

/**
 * Creates a local Node.js `StoragePorts` instance backed by `node:sqlite`
 * (`./data/magnify.db` or `:memory:`) and `LocalArtifactStore` (`./output/`).
 */
export async function createLocalStoragePorts(options: {
  dbPath?: string;
  outputDir?: string;
  operatorEmail?: string;
} = {}): Promise<StoragePorts> {
  const dbPath =
    options.dbPath ?? path.resolve(process.cwd(), "data", "magnify.db");
  if (dbPath !== ":memory:") {
    await fsp.mkdir(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");

  const migrationSql = await fsp.readFile(
    path.resolve(process.cwd(), "migrations", "0001_init.sql"),
    "utf-8",
  );
  db.exec(migrationSql);

  const driver = new NodeSqliteDriver(db);
  const artifacts = new LocalArtifactStore(options.outputDir);
  const defaultEmail = options.operatorEmail ?? process.env["OPERATOR_EMAIL"] ?? "operator@localhost";

  let ports: StoragePorts;
  const backfillFromOutputDir = async (dir?: string): Promise<number> => {
    const targetDir = path.resolve(dir ?? options.outputDir ?? path.resolve(process.cwd(), "output"));
    let entries: string[];
    try {
      entries = await fsp.readdir(targetDir);
    } catch {
      return 0;
    }
    const op = await ports.operators.ensureDefaultOperator(defaultEmail);
    let count = 0;

    for (const file of entries.filter((f) => f.endsWith("-full.json"))) {
      try {
        const raw = await fsp.readFile(path.join(targetDir, file), "utf-8");
        const report = JSON.parse(raw) as FullAuditReport;
        const domain = report.stage1?.target?.registrableDomain;
        if (!domain) continue;

        const existingLead = await ports.leads.getByDomain(op.id, domain);
        if (existingLead?.latestAuditId) continue;

        const lead = await ports.leads.upsertByDomain(op.id, {
          registrableDomain: domain,
          normalizedUrl: report.stage1.target.normalizedUrl,
          sourceType: "manual",
        });

        const score =
          report.v3HealthScore?.overallScore ?? report.stage1.healthScore?.overallScore ?? null;
        const archetypeId = report.decisionEngine?.archetype?.id ?? null;

        const audit = await ports.audits.create({
          leadId: lead.id,
          tier: "full_deep",
          status: "completed",
          v2HealthScore: report.stage1.healthScore?.overallScore ?? null,
          v3HealthScore: report.v3HealthScore?.overallScore ?? null,
          confidence: report.v3HealthScore?.confidence ?? null,
          archetypeId,
          reportR2Key: file,
          publicSlug: newToken(14),
        });
        await ports.leads.setLatestAudit(lead.id, audit.id, score, archetypeId);
        await ports.leads.update(lead.id, { lifecycleState: "audited" });
        count += 1;
      } catch {
        // Ignore malformed legacy JSON
      }
    }
    return count;
  };

  ports = buildSqlStoragePorts(driver, artifacts, backfillFromOutputDir);
  return ports;
}
