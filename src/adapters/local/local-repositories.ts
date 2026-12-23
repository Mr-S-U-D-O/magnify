import fsp from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { StoragePorts } from "../../core/ports/repositories.js";
import { transitionLeadState } from "../../core/lifecycle/lead-state-machine.js";
import type { FullAuditReport } from "../../orchestrator/full-audit.js";
import { buildFullAuditEvidenceSummary } from "../../outreach/crm-sync-logic.js";
import { newToken } from "../../utils/id.js";
import {
  buildSqlStoragePorts,
  type BatchStatement,
  type SqlDriver,
  type SqlParam,
} from "../sqlite/sql-repositories.js";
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

  async batch(statements: BatchStatement[]): Promise<Array<{ changes: number }>> {
    if (statements.length === 0) return [];
    const results: Array<{ changes: number }> = [];
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const s of statements) {
        const stmt = this.db.prepare(s.sql);
        const res = stmt.run(...(s.params ?? []));
        results.push({ changes: Number(res.changes ?? 0) });
      }
      this.db.exec("COMMIT");
      return results;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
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

  db.exec(`
    CREATE TABLE IF NOT EXISTS _magnify_migrations (
      name TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const migrationsDir = path.resolve(process.cwd(), "migrations");
  const migrationFiles = (await fsp.readdir(migrationsDir))
    .filter((f) => f.endsWith(".sql"))
    .sort((a, b) => a.localeCompare(b));
  const checkAppliedStmt = db.prepare("SELECT 1 FROM _magnify_migrations WHERE name = ?");
  const markAppliedStmt = db.prepare(
    "INSERT OR IGNORE INTO _magnify_migrations (name, applied_at) VALUES (?, ?)",
  );

  for (const migrationFile of migrationFiles) {
    if (checkAppliedStmt.get(migrationFile)) {
      continue;
    }
    const migrationSql = await fsp.readFile(path.join(migrationsDir, migrationFile), "utf-8");
    try {
      db.exec(migrationSql);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Bootstrap support for pre-existing local DBs created before _magnify_migrations existed
      if (!msg.includes("duplicate column name:")) {
        throw err;
      }
      const statements = migrationSql
        .split(/;\s*(?:\r?\n|$)/)
        .map((s) => s.trim())
        .filter(Boolean);
      for (const stmt of statements) {
        try {
          db.exec(`${stmt};`);
        } catch (stmtErr) {
          const stmtMsg = stmtErr instanceof Error ? stmtErr.message : String(stmtErr);
          if (!stmtMsg.includes("duplicate column name:")) {
            throw stmtErr;
          }
        }
      }
    }
    markAppliedStmt.run(migrationFile, new Date().toISOString());
  }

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
        if (existingLead) continue;

        const companyName =
          report.stage4?.bundle?.v3?.clientDisplayName ??
          report.stage1?.modules?.uxCroBrand?.data?.brandProfile?.businessName ??
          domain;

        const lead = await ports.leads.upsertByDomain(op.id, {
          registrableDomain: domain,
          normalizedUrl: report.stage1.target.normalizedUrl,
          companyName,
          sourceType: "manual",
        });

        const score =
          report.v3HealthScore?.overallScore ?? report.stage1.healthScore?.overallScore ?? null;
        const archetypeId = report.decisionEngine?.archetype?.id ?? null;
        const topComp = report.stage3?.matrix?.find((r) => r.role === "competitor")?.domain ?? null;

        const evidenceSummary = buildFullAuditEvidenceSummary(report);

        const slugBase = domain.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "audit";
        const publicSlug = `${slugBase}-${newToken(8)}`;

        const audit = await ports.audits.create({
          leadId: lead.id,
          tier: "full_deep",
          status: "completed",
          v2HealthScore: report.stage1.healthScore?.overallScore ?? null,
          v3HealthScore: report.v3HealthScore?.overallScore ?? null,
          confidence: report.v3HealthScore?.confidence ?? null,
          archetypeId,
          topCompetitorDomain: topComp,
          reportR2Key: file,
          evidenceSummaryJson: JSON.stringify(evidenceSummary),
          publicSlug,
        });

        // Link existing disk artifacts (Brief PDF + Screenshots) if present in outputDir
        const artifactCandidates: Array<{
          kind: "brief_pdf" | "dossier_pdf" | "desktop_hero" | "competitor1_desktop";
          relPath: string;
          mimeType: string;
        }> = [
          { kind: "brief_pdf", relPath: `${domain}-executive-brief.pdf`, mimeType: "application/pdf" },
          { kind: "dossier_pdf", relPath: `${domain}-full-dossier.pdf`, mimeType: "application/pdf" },
          { kind: "desktop_hero", relPath: path.join(`${domain}-assets`, "desktop-hero.jpg"), mimeType: "image/jpeg" },
          { kind: "competitor1_desktop", relPath: path.join(`${domain}-assets`, "competitor1-desktop.jpg"), mimeType: "image/jpeg" },
        ];
        for (const art of artifactCandidates) {
          try {
            const st = await fsp.stat(path.join(targetDir, art.relPath));
            if (st.isFile()) {
              await ports.audits.recordArtifact({
                auditId: audit.id,
                kind: art.kind,
                r2Key: art.relPath,
                mimeType: art.mimeType,
                sizeBytes: st.size,
                pageCount: null,
                overflowCount: 0,
              });
            }
          } catch {
            // Optional file not present
          }
        }

        await ports.leads.setLatestAudit(lead.id, audit.id, score, archetypeId);
        await transitionLeadState(ports, {
          leadId: lead.id,
          toState: "audited",
        });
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
