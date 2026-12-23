import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const WORKER_FREE_BUNDLE_LIMIT_BYTES = 3 * 1024 * 1024; // 3 MB Cloudflare Workers Free limit

export interface PreflightResult {
  passed: boolean;
  wranglerValid: boolean;
  workerPure: boolean;
  draftsOnlyVerified: boolean;
  migrationTablesCount: number;
  migrationFilesCount: number;
  migrationIndexesCount: number;
  workerBundleBytes: number | null;
  workerBundleWithinLimit: boolean;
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

const FORBIDDEN_WORKER_MODULES = [
  "src/server/audit-sync",
  "src/utils/usage-tracker",
  "src/prompts/prompt-loader",
];

export const DRAFTS_ONLY_FORBIDDEN_RE =
  /messages\/send|users\.messages\.send|auth\/gmail\.send|["']gmail\.send["']|drafts\/send|users\.drafts\.send|api\.resend\.com|api\.sendgrid\.com|api\.postmarkapp\.com|api\.mailgun\.net|\bnodemailer\b|\bsend_email\b/;

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTsFiles(full));
    else if (entry.isFile() && /\.(ts|tsx|js|mjs|mts|cts)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function resolveLocalModule(fromFile: string, spec: string): string | null {
  const base = path.resolve(path.dirname(fromFile), spec.replace(/\.js$/, ".ts"));
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    base.replace(/\.ts$/, ".tsx"),
    path.join(base.replace(/\.ts$/, ""), "index.ts"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) {
      return c;
    }
  }
  return null;
}

function isForbiddenWorkerSpecifier(spec: string, resolvedRel: string | null): boolean {
  if (
    spec.includes("playwright") ||
    spec.includes("@hono/node-server") ||
    spec === "node:fs" ||
    spec.startsWith("node:fs/") ||
    spec === "node:net" ||
    spec.startsWith("node:net/") ||
    spec === "node:dns" ||
    spec.startsWith("node:dns/") ||
    spec === "fs" ||
    spec === "fs/promises" ||
    spec === "net" ||
    spec === "dns" ||
    spec === "dns/promises"
  ) {
    return true;
  }
  if (resolvedRel) {
    const normalized = resolvedRel.replace(/\\/g, "/").replace(/\.(ts|tsx|js|mjs)$/, "");
    if (FORBIDDEN_WORKER_MODULES.some((mod) => normalized === mod || normalized.endsWith(`/${mod}`))) {
      return true;
    }
  }
  return false;
}

async function measureWorkerBundleSize(
  cwd: string,
  entryFile: string,
): Promise<{ bytes: number | null; error?: string; warning?: string }> {
  try {
    const esbuildMod = await import("esbuild").catch(() => null);
    if (!esbuildMod || typeof esbuildMod.build !== "function") {
      return {
        bytes: null,
        warning: "esbuild unavailable in node_modules; skipped Worker bundle size measurement.",
      };
    }

    const result = await esbuildMod.build({
      entryPoints: [entryFile],
      absWorkingDir: cwd,
      bundle: true,
      write: false,
      format: "esm",
      platform: "neutral",
      target: "es2022",
      mainFields: ["browser", "module", "main"],
      conditions: ["workerd", "worker", "browser", "module", "import"],
      external: ["cloudflare:*"],
      minify: true,
      logLevel: "silent",
    });

    const bytes = result.outputFiles.reduce((sum, f) => sum + f.contents.byteLength, 0);
    return { bytes };
  } catch (err) {
    return {
      bytes: null,
      error: `Worker esbuild bundle failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export async function runPreflightChecks(options?: {
  cwd?: string;
  env?: Record<string, string | undefined>;
  strictDeploy?: boolean;
}): Promise<PreflightResult> {
  const cwd = options?.cwd ?? process.cwd();
  const env = options?.env ?? process.env;
  const strictDeploy = options?.strictDeploy === true;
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
        d1_databases?: Array<{ binding?: string; database_id?: string }>;
        r2_buckets?: Array<{ binding?: string }>;
      };
      const hasMain = parsed.main === "src/worker/index.ts";
      const hasObs = parsed.observability?.enabled === true && parsed.observability?.traces?.enabled === true;
      const hasCron = Array.isArray(parsed.triggers?.crons) && parsed.triggers.crons.includes("*/5 * * * *");
      const hasD1 = Array.isArray(parsed.d1_databases) && parsed.d1_databases.some((d) => d.binding === "DB");
      const hasR2 = Array.isArray(parsed.r2_buckets) && parsed.r2_buckets.some((r) => r.binding === "ARTIFACTS_BUCKET");
      wranglerValid = hasMain && hasObs && hasCron && hasD1 && hasR2;
      if (!wranglerValid) errors.push("wrangler.jsonc is missing required main/observability/cron/D1/R2 bindings");
      if (raw.includes("REPLACE_WITH_D1_DATABASE_ID")) {
        const msg = "wrangler.jsonc still contains placeholder REPLACE_WITH_D1_DATABASE_ID — configure your real D1 database_id before deploying.";
        if (strictDeploy) errors.push(msg);
        else warnings.push(msg);
      }
    } catch (err) {
      errors.push(`Invalid wrangler.jsonc: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 2. Verify Worker transitive import graph purity
  const workerEntry = path.join(cwd, "src", "worker", "index.ts");
  const visited = new Set<string>();
  const forbiddenImports: string[] = [];
  function walkImports(filePath: string) {
    const abs = path.resolve(filePath);
    if (visited.has(abs) || !fs.existsSync(abs)) return;
    visited.add(abs);
    const content = fs.readFileSync(abs, "utf8");
    const staticRe = /(?:import|export)\s+(?:[^"']*?\s+from\s+)?["']([^"']+)["']/g;
    const dynamicRe = /import\s*\(\s*["']([^"']+)["']\s*\)/g;
    const specs: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = staticRe.exec(content)) !== null) {
      if (/^(?:import|export)\s+type\b/.test(m[0].trim())) continue;
      specs.push(m[1]!);
    }
    while ((m = dynamicRe.exec(content)) !== null) specs.push(m[1]!);

    for (const spec of specs) {
      const resolved = spec.startsWith(".") ? resolveLocalModule(abs, spec) : null;
      const resolvedRel = resolved ? path.relative(cwd, resolved) : null;
      if (isForbiddenWorkerSpecifier(spec, resolvedRel)) {
        forbiddenImports.push(`${path.relative(cwd, abs)} -> ${spec}`);
      } else if (resolved) {
        walkImports(resolved);
      }
    }
  }
  walkImports(workerEntry);
  const workerPure = forbiddenImports.length === 0;
  if (!workerPure) {
    errors.push(`Worker bundle purity violation: ${forbiddenImports.join(", ")}`);
  }

  // 3. Measure Worker bundle size (< 3 MB Cloudflare Workers Free limit)
  let workerBundleBytes: number | null = null;
  let workerBundleWithinLimit = true;
  if (fs.existsSync(workerEntry)) {
    const bundleRes = await measureWorkerBundleSize(cwd, workerEntry);
    workerBundleBytes = bundleRes.bytes;
    if (bundleRes.warning) warnings.push(bundleRes.warning);
    if (bundleRes.error) {
      workerBundleWithinLimit = false;
      errors.push(bundleRes.error);
    } else if (workerBundleBytes !== null && workerBundleBytes >= WORKER_FREE_BUNDLE_LIMIT_BYTES) {
      workerBundleWithinLimit = false;
      errors.push(
        `Worker bundle size (${(workerBundleBytes / (1024 * 1024)).toFixed(2)} MB) exceeds 3 MB Free limit`,
      );
    }
  }

  // 4. Verify Drafts-Only invariant across src/
  let draftsOnlyVerified = true;
  for (const file of walkTsFiles(path.join(cwd, "src"))) {
    const content = fs.readFileSync(file, "utf8");
    if (DRAFTS_ONLY_FORBIDDEN_RE.test(content)) {
      draftsOnlyVerified = false;
      errors.push(`Drafts-only invariant violated in ${path.relative(cwd, file)}`);
    }
  }

  // 5. Verify all migrations/*.sql apply cleanly in sorted filename order
  let migrationTablesCount = 0;
  let migrationFilesCount = 0;
  let migrationIndexesCount = 0;
  const migrationsDir = path.join(cwd, "migrations");
  if (!fs.existsSync(migrationsDir)) {
    errors.push("Missing migrations/ directory");
  } else {
    const migrationFiles = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql"))
      .sort((a, b) => a.localeCompare(b));
    migrationFilesCount = migrationFiles.length;
    if (!migrationFiles.includes("0001_init.sql")) {
      errors.push("Missing migrations/0001_init.sql");
    } else {
      try {
        const db = new DatabaseSync(":memory:");
        for (const file of migrationFiles) {
          db.exec(fs.readFileSync(path.join(migrationsDir, file), "utf8"));
        }
        const tables = db
          .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
          .all() as Array<{ name: string }>;
        const indexes = db
          .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'")
          .all() as Array<{ name: string }>;
        migrationTablesCount = tables.length;
        migrationIndexesCount = indexes.length;
        if (migrationTablesCount < 16) {
          errors.push(`Expected at least 16 tables across migrations/*.sql, found ${migrationTablesCount}`);
        }
        if (migrationFiles.includes("0002_indexes.sql")) {
          const idxNames = new Set(indexes.map((r) => r.name));
          if (!idxNames.has("idx_leads_op_updated") || !idxNames.has("idx_outreach_campaign_status")) {
            errors.push("Expected additive indexes from 0002_indexes.sql were not created");
          }
        }
        if (migrationFiles.includes("0003_hardening.sql")) {
          const idxNames = new Set(indexes.map((r) => r.name));
          const required0003 = [
            "idx_artifacts_audit_kind_unique",
            "idx_jobs_op_created",
            "idx_jobs_status_lease",
            "idx_deals_op_updated",
            "idx_outreach_camp_status_sched",
            "idx_outreach_lead_created",
            "idx_suppression_op_created",
            "idx_audits_lead_created",
          ];
          const missing0003 = required0003.filter((n) => !idxNames.has(n));
          if (missing0003.length > 0) {
            errors.push(`Expected hardening indexes from 0003_hardening.sql missing: ${missing0003.join(", ")}`);
          }
        }
        if (migrationFiles.includes("0004_two_step_outreach.sql")) {
          const idxNames = new Set(indexes.map((r) => r.name));
          const required0004 = [
            "idx_outreach_active_lead_step",
            "idx_outreach_conn_status_sent",
          ];
          const missing0004 = required0004.filter((n) => !idxNames.has(n));
          if (missing0004.length > 0) {
            errors.push(`Expected 2-step outreach indexes from 0004_two_step_outreach.sql missing: ${missing0004.join(", ")}`);
          }
        }
        db.close();
      } catch (err) {
        errors.push(`Migration failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  // 6. Env & compliance reminders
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
    migrationFilesCount,
    migrationIndexesCount,
    workerBundleBytes,
    workerBundleWithinLimit,
    errors,
    warnings,
  };
}

const isCli =
  typeof process !== "undefined" &&
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith("preflight-check.ts");

if (isCli) {
  const strictDeploy = process.argv.includes("--strict-deploy");
  runPreflightChecks({ strictDeploy }).then((res) => {
    console.log("=== Magnify V4 Preflight Check ===");
    console.log(`Wrangler config valid: ${res.wranglerValid}`);
    console.log(`Worker bundle pure (zero Playwright/node:fs/node:net/node:dns): ${res.workerPure}`);
    console.log(
      `Worker bundle size: ${
        res.workerBundleBytes !== null
          ? `${(res.workerBundleBytes / 1024).toFixed(1)} KB (< 3 MB: ${res.workerBundleWithinLimit})`
          : "skipped"
      }`,
    );
    console.log(`Drafts-only invariant verified: ${res.draftsOnlyVerified}`);
    console.log(
      `D1 migrations (${res.migrationFilesCount} files): ${res.migrationTablesCount} tables, ${res.migrationIndexesCount} indexes`,
    );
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
