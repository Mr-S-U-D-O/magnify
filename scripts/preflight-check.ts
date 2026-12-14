import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface PreflightResult {
  passed: boolean;
  wranglerValid: boolean;
  workerPure: boolean;
  draftsOnlyVerified: boolean;
  migrationTablesCount: number;
  errors: string[];
  warnings: string[];
}

const REQUIRED_SECRETS = [
  "OPERATOR_EMAIL",
  "SESSION_HMAC_SECRET",
  "TOKEN_ENCRYPTION_KEY",
  "RUNNER_CALLBACK_SECRET",
  "GOOGLE_OAUTH_CLIENT_ID",
  "GOOGLE_OAUTH_CLIENT_SECRET",
  "GH_DISPATCH_PAT",
  "GH_REPO_OWNER",
  "GH_REPO_NAME",
  "TALLY_QUALIFY_FORM_URL",
];

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTsFiles(full));
    else if (entry.isFile() && /\.(ts|tsx|js|mjs)$/.test(entry.name)) out.push(full);
  }
  return out;
}

export async function runPreflightChecks(options?: {
  cwd?: string;
  env?: Record<string, string | undefined>;
}): Promise<PreflightResult> {
  const cwd = options?.cwd ?? process.cwd();
  const env = options?.env ?? process.env;
  const errors: string[] = [];
  const warnings: string[] = [];

  // 1. Validate wrangler.jsonc
  let wranglerValid = false;
  const wranglerPath = path.join(cwd, "wrangler.jsonc");
  if (!fs.existsSync(wranglerPath)) {
    errors.push("Missing wrangler.jsonc");
  } else {
    try {
      const raw = fs.readFileSync(wranglerPath, "utf8");
      const parsed = JSON.parse(raw) as {
        main?: string;
        observability?: { enabled?: boolean; traces?: { enabled?: boolean } };
        triggers?: { crons?: string[] };
        d1_databases?: Array<{ binding?: string }>;
        r2_buckets?: Array<{ binding?: string }>;
      };
      const hasMain = parsed.main === "src/worker/index.ts";
      const hasObs = parsed.observability?.enabled === true && parsed.observability?.traces?.enabled === true;
      const hasCron = Array.isArray(parsed.triggers?.crons) && parsed.triggers.crons.includes("*/5 * * * *");
      const hasD1 = Array.isArray(parsed.d1_databases) && parsed.d1_databases.some((d) => d.binding === "DB");
      const hasR2 = Array.isArray(parsed.r2_buckets) && parsed.r2_buckets.some((r) => r.binding === "ARTIFACTS_BUCKET");
      wranglerValid = hasMain && hasObs && hasCron && hasD1 && hasR2;
      if (!wranglerValid) errors.push("wrangler.jsonc is missing required main/observability/cron/D1/R2 bindings");
    } catch (err) {
      errors.push(`Invalid wrangler.jsonc: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 2. Verify Worker bundle purity (zero playwright / node:fs / @hono/node-server)
  const visited = new Set<string>();
  const forbiddenImports: string[] = [];
  function walkImports(filePath: string) {
    const abs = path.resolve(filePath);
    if (visited.has(abs) || !fs.existsSync(abs)) return;
    visited.add(abs);
    const content = fs.readFileSync(abs, "utf8");
    const importRe = /(?:import|export)\s+(?:[^"']*?\s+from\s+)?["']([^"']+)["']/g;
    let m: RegExpExecArray | null;
    while ((m = importRe.exec(content)) !== null) {
      const spec = m[1]!;
      if (
        spec.includes("playwright") ||
        spec.includes("@hono/node-server") ||
        spec === "node:fs" ||
        spec.startsWith("node:fs/")
      ) {
        forbiddenImports.push(`${path.relative(cwd, abs)} -> ${spec}`);
      } else if (spec.startsWith(".")) {
        walkImports(path.resolve(path.dirname(abs), spec.replace(/\.js$/, ".ts")));
      }
    }
  }
  walkImports(path.join(cwd, "src", "worker", "index.ts"));
  const workerPure = forbiddenImports.length === 0;
  if (!workerPure) {
    errors.push(`Worker bundle purity violation: ${forbiddenImports.join(", ")}`);
  }

  // 3. Verify Drafts-Only invariant across src/
  let draftsOnlyVerified = true;
  for (const file of walkTsFiles(path.join(cwd, "src"))) {
    const content = fs.readFileSync(file, "utf8");
    if (/messages\/send|users\.messages\.send|auth\/gmail\.send/.test(content)) {
      draftsOnlyVerified = false;
      errors.push(`Drafts-only invariant violated in ${path.relative(cwd, file)}`);
    }
  }

  // 4. Verify migrations/0001_init.sql applies cleanly
  let migrationTablesCount = 0;
  const migPath = path.join(cwd, "migrations", "0001_init.sql");
  if (!fs.existsSync(migPath)) {
    errors.push("Missing migrations/0001_init.sql");
  } else {
    try {
      const db = new DatabaseSync(":memory:");
      db.exec(fs.readFileSync(migPath, "utf8"));
      const rows = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
        .all() as Array<{ name: string }>;
      migrationTablesCount = rows.length;
      if (migrationTablesCount < 16) {
        errors.push(`Expected 16 tables in 0001_init.sql, found ${migrationTablesCount}`);
      }
      db.close();
    } catch (err) {
      errors.push(`Migration failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 5. Env & compliance reminders
  for (const key of REQUIRED_SECRETS) {
    if (!env[key]) {
      warnings.push(`Optional/deployment env var unset locally: ${key}`);
    }
  }
  warnings.push("Checklist: Publish Google OAuth app to 'In Production' or 'Internal' to prevent 7-day refresh token expiry.");
  warnings.push("Checklist: Set operators.physical_postal_address before drafting cold emails.");

  return {
    passed: errors.length === 0,
    wranglerValid,
    workerPure,
    draftsOnlyVerified,
    migrationTablesCount,
    errors,
    warnings,
  };
}

const isCli =
  typeof process !== "undefined" &&
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith("preflight-check.ts");

if (isCli) {
  runPreflightChecks().then((res) => {
    console.log("=== Magnify V4 Preflight Check ===");
    console.log(`Wrangler config valid: ${res.wranglerValid}`);
    console.log(`Worker bundle pure (zero Playwright/node:fs): ${res.workerPure}`);
    console.log(`Drafts-only invariant verified: ${res.draftsOnlyVerified}`);
    console.log(`D1 migration tables: ${res.migrationTablesCount}`);
    if (res.warnings.length > 0) {
      console.log("\nWarnings / Checklist:");
      for (const w of res.warnings) console.log(`  - ${w}`);
    }
    if (res.errors.length > 0) {
      console.error("\nErrors:");
      for (const e of res.errors) console.error(`  x ${e}`);
      process.exit(1);
    }
    console.log("\nPreflight PASSED.");
  });
}
