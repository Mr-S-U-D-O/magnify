import fs from "node:fs/promises";
import path from "node:path";
import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import {
  getBrandingFilePath,
  loadBrandingConfig,
  loadBrandingLogoDataUri,
  saveBrandingConfig,
} from "../config/branding.js";
import {
  addCustomBlockedDomain,
  listCustomBlockedDomains,
  removeCustomBlockedDomain,
} from "../constants/directory-blocklist.js";
import {
  recompileAuditPdfsWithCurrentBranding,
  runStage4SynthesisAndPdf,
  swapCompetitorAndRecompile,
  updateDualNarrativeAndRecompilePdfs,
} from "../orchestrator/full-audit.js";
import { parseEvidenceSummary } from "../outreach/crm-outreach-state.js";
import { ClientFixCardSchema } from "../synthesis/types.js";
import { parseLeadsCsv } from "../utils/csv.js";
import { redactSecrets } from "../utils/http.js";
import { UnsafeUrlError, normalizeTargetUrl } from "../utils/url.js";
import { loadMonthlyUsage, recordApiUsage, resetMonthlyUsage, USAGE_CAPS } from "../utils/usage-tracker.js";
import type { StoragePorts } from "../core/ports/repositories.js";
import type { FullAuditReport } from "../orchestrator/full-audit.js";
import { loadPromptFile } from "../prompts/prompt-loader.js";
import { syncCompletedAuditToPorts } from "./audit-sync.js";
import { createGmailOAuthRoutes } from "./routes/gmail-oauth.js";
import { createMicrositeRoutes } from "./routes/microsite.js";
import { createOperatorLoginRoutes } from "./routes/operator-login.js";
import { createOutreachApiRoutes } from "./routes/outreach-api.js";
import {
  createShortUnsubscribeRoutes,
  createTrackingPixelRoutes,
  createUnsubscribeRoutes,
} from "./routes/tracking-and-unsub.js";
import {
  clearBatchQueueState,
  enqueueAuditJob,
  enqueueBatchJobs,
  getJob,
  listActiveAndRecentJobs,
  loadBatchQueueState,
  resumeBatchQueue,
  subscribeToJob,
  type AuditJobInput,
} from "./jobs.js";
import {
  PathTraversalError,
  deleteSavedAudit,
  getOutputDir,
  listSavedAudits,
  loadSavedAudit,
  resolveAuditPaths,
  saveAuditReport,
} from "./store.js";
import { renderDashboardHtml } from "./views/index.js";

const BusinessScopeSchema = z.enum(["local", "national_ecommerce", "auto"]);

const RunAuditSchema = z.object({
  url: z.string().min(1),
  companyName: z.string().optional(),
  contactName: z.string().optional(),
  contactEmail: z.string().optional(),
  keyword: z.string().optional(),
  city: z.string().optional(),
  country: z.string().default("za"),
  businessScope: BusinessScopeSchema.optional(),
  manualCompetitors: z.array(z.string()).optional(),
  noCache: z.boolean().optional(),
  noAi: z.boolean().optional(),
  fullCompetitorPsi: z.boolean().optional(),
  skipVisuals: z.boolean().optional(),
  leanSerpMode: z.boolean().optional(),
});

const BatchAuditSchema = z.object({
  leads: z.array(RunAuditSchema).min(1).max(50),
});

const ParseCsvSchema = z.object({
  csvText: z.string().min(1),
  defaultCountry: z.string().default("za"),
});

const SwapCompetitorSchema = z.object({
  replaceDomain: z.string().min(1),
  withDomain: z.string().min(1),
  blockReplacedDomain: z.boolean().optional(),
  rerunAi: z.boolean().optional(),
});

const ResynthesizeSchema = z.object({
  noAi: z.boolean().optional(),
});

const RerunAuditSchema = z.object({
  keyword: z.string().optional(),
  city: z.string().optional(),
  country: z.string().optional(),
  businessScope: BusinessScopeSchema.optional(),
  noCache: z.boolean().optional(),
  noAi: z.boolean().optional(),
});

const AddBlocklistSchema = z.object({
  domain: z.string().min(1),
});

const PatchWorkflowSchema = z.object({
  status: z.enum(["new", "reviewed", "brief_sent", "dossier_sent", "replied"]),
  note: z.string().max(400).default(""),
});

const PatchDualNarrativeSchema = z.object({
  brief: z
    .object({
      coverHeadline: z.string().min(1).optional(),
      brandSnapshot: z.string().min(1).optional(),
      executiveVerdict: z.string().min(1).optional(),
      competitorTakeaway: z.string().min(1).optional(),
      topThreeFixes: z.array(ClientFixCardSchema).length(3).optional(),
      dossierBridgeTeaser: z.string().min(1).optional(),
    })
    .optional(),
  dossier: z
    .object({
      executiveSummary: z.string().min(1).optional(),
      keyTakeaways: z.array(z.string().min(1)).length(3).optional(),
      uxTeardownNarrative: z.string().min(1).optional(),
      speedNarrative: z.string().min(1).optional(),
      onlineActivityNarrative: z.string().min(1).optional(),
      competitorShowdownNarrative: z.string().min(1).optional(),
      technicalAndAiNarrative: z.string().min(1).optional(),
      buyerDemandNarrative: z.string().min(1).optional(),
      roadmapIntro: z.string().min(1).optional(),
      roadmapFixes: z.array(ClientFixCardSchema).min(1).max(8).optional(),
    })
    .optional(),
});

const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Must be a valid #RRGGBB hex color");

const UpdateBrandingSchema = z.object({
  agencyName: z.string().min(1).max(80).optional(),
  agencyTagline: z.string().max(140).optional(),
  agencyWebsite: z.string().max(160).optional(),
  agencyEmail: z.string().max(120).optional(),
  agencyPhone: z.string().max(60).optional(),
  accentColor: HexColorSchema.optional(),
  primaryDark: HexColorSchema.optional(),
  briefCtaHeading: z.string().min(1).max(120).optional(),
  briefCtaBody: z.string().min(1).max(400).optional(),
  dossierCtaHeading: z.string().min(1).max(120).optional(),
  dossierCtaBody: z.string().min(1).max(400).optional(),
});

const UploadLogoSchema = z.object({
  filename: z.string().min(1).max(120),
  dataUri: z.string().min(1),
});

const SAFE_ASSET_FILENAME_RE = /^[a-zA-Z0-9._-]+\.(jpg|jpeg|png|webp)$/i;

function parseLeadsFromCsvText(csvText: string, defaultCountry: string): AuditJobInput[] {
  const parsed = parseLeadsCsv(csvText, { defaultCountry, maxRows: 50 });
  return parsed.rows.map((r) => ({
    url: r.normalizedUrl,
    ...(r.companyName ? { companyName: r.companyName } : {}),
    ...(r.contactName ? { contactName: r.contactName } : {}),
    ...(r.contactEmail ? { contactEmail: r.contactEmail } : {}),
    ...(r.keyword ? { keyword: r.keyword } : {}),
    ...(r.city ? { city: r.city } : {}),
    country: r.country,
    businessScope: r.businessScope,
  }));
}

export interface CreateAppOptions {
  outputDir?: string;
  customBlocklistPath?: string;
  brandingPath?: string;
  usagePath?: string;
  queueStatePath?: string;
  ports?: StoragePorts;
  operatorEmail?: string;
  appBaseUrl?: string;
  encryptionKey?: string;
  clientId?: string;
  clientSecret?: string;
  tokenSecret?: string;
}

export function createApp(options: CreateAppOptions = {}): Hono {
  const app = new Hono();

  // Plain-English terminal request logger for local testing & diagnostics
  app.use("*", async (c, next) => {
    const start = Date.now();
    await next();
    const ms = Date.now() - start;
    const status = c.res.status;
    if (c.req.path.startsWith("/api/") || c.req.path.startsWith("/r/") || c.req.path.startsWith("/unsubscribe/") || status >= 400) {
      const level = status >= 500 ? "ERROR" : status >= 400 ? "WARN" : "OK";
      console.log(`[Magnify ${level}] ${c.req.method} ${c.req.path} -> HTTP ${status} (${ms}ms)`);
    }
  });

  if (options.ports) {
    const ports = options.ports;
    const getOpEmail = () => options.operatorEmail ?? process.env["OPERATOR_EMAIL"] ?? "operator@localhost";
    const getAppBase = () => options.appBaseUrl ?? process.env["APP_BASE_URL"] ?? "http://127.0.0.1:3000";
    const getEncKey = () => options.encryptionKey ?? process.env["TOKEN_ENCRYPTION_KEY"] ?? "";
    const getClientId = () => options.clientId ?? process.env["GOOGLE_OAUTH_CLIENT_ID"] ?? "";
    const getClientSecret = () => options.clientSecret ?? process.env["GOOGLE_OAUTH_CLIENT_SECRET"] ?? "";
    const getTokenSecret = () => options.tokenSecret ?? process.env["SESSION_HMAC_SECRET"] ?? "local-dev-secret";

    app.route(
      "/api",
      createOutreachApiRoutes({
        getPorts: () => ports,
        getOperatorEmail: getOpEmail,
        getAppBaseUrl: getAppBase,
        getEncryptionKey: getEncKey,
        getClientId: getClientId,
        getClientSecret: getClientSecret,
        getTokenSecret: getTokenSecret,
        getGeminiApiKey: () => process.env["GEMINI_API_KEY"],
        onGeminiUsage: async (units) => {
          await recordApiUsage("geminiCalls", units, options.usagePath).catch(() => {});
        },
        getReadinessContext: () => ({
          hasPsiKey: Boolean(process.env["GOOGLE_PAGESPEED_API_KEY"]?.trim()),
          hasSerpKey: Boolean(
            (process.env["BRIGHTDATA_API_KEY"]?.trim() && process.env["BRIGHTDATA_SERP_ZONE"]?.trim()) ||
              process.env["SERPER_API_KEY"]?.trim(),
          ),
          hasGeminiKey: Boolean(process.env["GEMINI_API_KEY"]?.trim()),
          hasTallyUrl: Boolean(process.env["TALLY_QUALIFY_FORM_URL"]?.trim()),
        }),
        onOperatorUpdated: async (updatedOp) => {
          await saveBrandingConfig(
            {
              agencyName: updatedOp.agencyName,
              agencyTagline: updatedOp.agencyTagline ?? "",
              agencyWebsite: updatedOp.agencyWebsite ?? "",
              agencyEmail: updatedOp.email,
              agencyPhone: updatedOp.agencyPhone ?? "",
              accentColor: updatedOp.accentColor,
              primaryDark: updatedOp.primaryDark,
            },
            options.brandingPath,
          );
        },
        onRunFullAudit: async (lead, op) => {
          const job = enqueueAuditJob(
            {
              url: lead.normalizedUrl,
              companyName: lead.companyName ?? undefined,
              keyword: lead.targetKeyword ?? undefined,
              city: lead.city ?? undefined,
              country: lead.country || "za",
              businessScope: lead.businessScope || "auto",
            },
            {
              outputDir: options.outputDir,
              onJobCompleted: async (report, jobInput) => {
                await syncCompletedAuditToPorts(ports, report, {
                  operatorEmail: op.email,
                  companyName: jobInput.companyName,
                  contactName: jobInput.contactName,
                  contactEmail: jobInput.contactEmail,
                  outputDir: options.outputDir,
                  appBaseUrl: getAppBase(),
                  generateEmail1: true,
                });
              },
            },
          );
          return { jobId: job.jobId, job };
        },
        onDeleteLeadCleanup: async (domain, slugs) => {
          const targets = Array.from(new Set([domain, ...slugs].filter(Boolean)));
          for (const t of targets) {
            await deleteSavedAudit(t, options.outputDir).catch(() => {});
          }
        },
        onResetAllCleanup: async () => {
          const outDir = getOutputDir(options.outputDir);
          const entries = await fs.readdir(outDir).catch(() => []);
          for (const entry of entries) {
            await fs.rm(path.join(outDir, entry), { recursive: true, force: true }).catch(() => {});
          }
          await resetMonthlyUsage().catch(() => {});
        },
        loadPromptTemplate: loadPromptFile,
      }),
    );

    if (getClientId() && getClientSecret()) {
      app.route(
        "/auth/google",
        createOperatorLoginRoutes({
          getOperatorEmail: getOpEmail,
          getSessionSecret: getTokenSecret,
          getClientId: getClientId,
          getClientSecret: getClientSecret,
        }),
      );
    }

    app.route(
      "/r",
      createMicrositeRoutes({
        getPorts: () => ports,
        getIpSalt: getTokenSecret,
        getTallyFormUrl: () => process.env["TALLY_QUALIFY_FORM_URL"],
      }),
    );

    app.route(
      "/t/o",
      createTrackingPixelRoutes({
        getPorts: () => ports,
        getIpSalt: getTokenSecret,
      }),
    );

    app.route(
      "/u",
      createShortUnsubscribeRoutes({
        getPorts: () => ports,
      }),
    );
    app.route(
      "/unsubscribe",
      createUnsubscribeRoutes({
        getPorts: () => ports,
        getSecret: getTokenSecret,
      }),
    );

    app.route(
      "/api/oauth/gmail",
      createGmailOAuthRoutes({
        getPorts: () => ports,
        getClientId: getClientId,
        getClientSecret: getClientSecret,
        getEncryptionKey: getEncKey,
        getOperatorEmail: getOpEmail,
        getSessionSecret: getTokenSecret,
      }),
    );
  }

  // Security headers on all responses (SAMEORIGIN preserves our /preview iframe)
  app.use("*", async (c, next) => {
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Frame-Options", "SAMEORIGIN");
  });

  // Request body size limits (2 MB for batch CSV, 256 KB for standard JSON routes)
  app.use(
    "/api/audits/batch",
    bodyLimit({
      maxSize: 2 * 1024 * 1024,
      onError: (c) => c.json({ error: "Batch payload exceeds 2 MB limit" }, 413),
    }),
  );
  app.use(
    "/api/audits/parse-csv",
    bodyLimit({
      maxSize: 2 * 1024 * 1024,
      onError: (c) => c.json({ error: "CSV payload exceeds 2 MB limit" }, 413),
    }),
  );
  app.use(
    "/api/branding/logo",
    bodyLimit({
      maxSize: 350 * 1024,
      onError: (c) => c.json({ error: "Logo payload exceeds 350 KB limit" }, 413),
    }),
  );
  app.use(
    "/api/*",
    bodyLimit({
      maxSize: 256 * 1024,
      onError: (c) => c.json({ error: "Request body exceeds 256 KB limit" }, 413),
    }),
  );

  app.onError((err, c) => {
    const safeMsg = redactSecrets(err.message || "Internal server error");
    if (err instanceof PathTraversalError || err instanceof UnsafeUrlError) {
      console.warn(`[Magnify WARN] ${c.req.method} ${c.req.path} blocked: ${safeMsg}`);
      return c.json({ error: safeMsg }, 400);
    }
    console.error(`[Magnify ERROR] ${c.req.method} ${c.req.path} failed: ${safeMsg}`);
    return c.json({ error: safeMsg }, 500);
  });

  // UI Home (always uncached so browser reloads updated SPA scripts immediately)
  app.get("/", (c) => {
    c.header("Cache-Control", "no-store, no-cache, must-revalidate");
    return c.html(renderDashboardHtml());
  });

  // System & Integration Health Status (never returns actual secret key values)
  app.get("/api/system/status", async (c) => {
    const [audits, usage, op] = await Promise.all([
      listSavedAudits(options.outputDir),
      loadMonthlyUsage(options.usagePath),
      options.ports
        ? options.ports.operators
            .ensureDefaultOperator(options.operatorEmail ?? "operator@magnify.local")
            .catch(() => null)
        : Promise.resolve(null),
    ]);
    const customBlocklist = listCustomBlockedDomains(options.customBlocklistPath);
    const hasKey = (name: string) => Boolean(process.env[name]?.trim());

    c.header("Cache-Control", "no-store");
    return c.json({
      brand: "Magnify",
      appVersion: "4.0.0",
      apis: {
        googlePageSpeed: { configured: hasKey("GOOGLE_PAGESPEED_API_KEY"), label: "Google PageSpeed & CrUX" },
        openPageRank: { configured: hasKey("OPEN_PAGERANK_API_KEY"), label: "Keywords Everywhere Open Page Rank v1" },
        brightData: {
          configured: hasKey("BRIGHTDATA_API_KEY") && hasKey("BRIGHTDATA_SERP_ZONE"),
          label: "Bright Data SERP (Google & Bing)",
        },
        serper: { configured: hasKey("SERPER_API_KEY"), label: "Serper.dev Google SERP Fallback" },
        gemini: {
          configured: hasKey("GEMINI_API_KEY"),
          model: process.env["GEMINI_MODEL"]?.trim() || "gemini-3.5-flash-lite",
          label: "Google Gemini Narrative & Relevance",
        },
        gmailOAuth: {
          configured: hasKey("GOOGLE_OAUTH_CLIENT_ID") && hasKey("GOOGLE_OAUTH_CLIENT_SECRET"),
          label: "Gmail OAuth2 (Drafts-Only)",
        },
        tally: {
          configured: hasKey("TALLY_QUALIFY_FORM_URL") || Boolean(op?.bookingLink?.trim()),
          label: "Tally Lead Qualification + Calendly",
        },
        playwright: { configured: true, label: "Playwright Chromium Recon & PDF" },
      },
      customBlocklistCount: customBlocklist.length,
      savedAuditsCount: audits.length,
      usage,
      usageCaps: USAGE_CAPS,
    });
  });

  // Saved Audits
  app.get("/api/audits", async (c) => {
    const audits = await listSavedAudits(options.outputDir);
    return c.json({ audits });
  });

  const onJobCompleted = options.ports
    ? async (report: FullAuditReport, jobInput: AuditJobInput) => {
        await syncCompletedAuditToPorts(options.ports!, report, {
          operatorEmail: options.operatorEmail,
          companyName: jobInput.companyName,
          contactName: jobInput.contactName,
          contactEmail: jobInput.contactEmail,
          outputDir: options.outputDir,
          appBaseUrl: options.appBaseUrl,
          generateEmail1: true,
        });
      }
    : undefined;

  // Start Single Full Audit Job
  app.post("/api/audits/run", zValidator("json", RunAuditSchema), (c) => {
    const input = c.req.valid("json");
    const job = enqueueAuditJob(input, {
      outputDir: options.outputDir,
      onJobCompleted,
    });
    return c.json({ jobId: job.jobId, job }, 202);
  });

  // Parse CSV Helper
  app.post("/api/audits/parse-csv", zValidator("json", ParseCsvSchema), (c) => {
    const { csvText, defaultCountry } = c.req.valid("json");
    const leads = parseLeadsFromCsvText(csvText, defaultCountry);
    return c.json({ leads });
  });

  // Start Batch Audit Queue
  app.post("/api/audits/batch", zValidator("json", BatchAuditSchema), (c) => {
    const { leads } = c.req.valid("json");
    const seen = new Set<string>();
    const uniqueLeads: typeof leads = [];
    let skippedDuplicates = 0;
    for (const item of leads) {
      let domainKey = item.url.trim().toLowerCase();
      try {
        domainKey = normalizeTargetUrl(item.url).registrableDomain;
      } catch {
        // Let enqueueBatchJobs validate invalid URLs if any
      }
      if (seen.has(domainKey)) {
        skippedDuplicates += 1;
        continue;
      }
      seen.add(domainKey);
      uniqueLeads.push(item);
    }
    const { batchId, jobs } = enqueueBatchJobs(uniqueLeads, {
      outputDir: options.outputDir,
      queueStatePath: options.queueStatePath,
      onJobCompleted,
    });
    return c.json(
      { batchId, skippedDuplicates, jobIds: jobs.map((j) => j.jobId), jobs },
      202,
    );
  });

  // Crash-Safe Batch Queue State, Resume & Clear
  app.get("/api/batch/state", async (c) => {
    const state = await loadBatchQueueState(options.queueStatePath);
    return c.json({ state });
  });

  app.post("/api/batch/resume", async (c) => {
    const resumed = await resumeBatchQueue({
      outputDir: options.outputDir,
      queueStatePath: options.queueStatePath,
      onJobCompleted,
    });
    if (!resumed) {
      return c.json({ error: "No pending batch items to resume" }, 404);
    }
    return c.json({ ok: true, ...resumed }, 202);
  });

  app.post("/api/batch/clear", async (c) => {
    await clearBatchQueueState(options.queueStatePath);
    return c.json({ ok: true });
  });

  // Get Single Audit Details
  app.get("/api/audits/:id", async (c) => {
    const id = c.req.param("id");
    const report = await loadSavedAudit(id, options.outputDir);
    if (!report) {
      return c.json({ error: `Audit "${id}" not found` }, 404);
    }
    const paths = resolveAuditPaths(id, options.outputDir);
    let publicSlug: string | null = paths.id;
    let micrositeEnabled = true;

    if (options.ports) {
      let sqlAudit =
        (await options.ports.audits.getBySlug(paths.id)) ??
        (await options.ports.audits.getById(paths.id));
      if (!sqlAudit) {
        await options.ports.audits.backfillFromOutputDir(options.outputDir);
        sqlAudit = await options.ports.audits.getBySlug(paths.id);
      }
      if (sqlAudit) {
        publicSlug = sqlAudit.publicSlug ?? paths.id;
        micrositeEnabled = sqlAudit.micrositeEnabled;
      }
    }

    const enrichedReport = {
      ...report,
      publicSlug,
      micrositeEnabled,
    };

    return c.json({
      id: paths.id,
      report: enrichedReport,
      customBlocklist: listCustomBlockedDomains(options.customBlocklistPath),
      pdfUrl: `/api/audits/${encodeURIComponent(paths.id)}/pdf`,
      jsonUrl: `/api/audits/${encodeURIComponent(paths.id)}/json`,
      previewUrl: `/api/audits/${encodeURIComponent(paths.id)}/preview`,
    });
  });

  // Delete Saved Audit (JSON, HTML, PDF + SQLite lead if present)
  app.delete("/api/audits/:id", async (c) => {
    const id = c.req.param("id");
    const res = await deleteSavedAudit(id, options.outputDir);
    if (!res.deleted) {
      return c.json({ error: `Audit "${id}" not found` }, 404);
    }
    if (options.ports) {
      const op = await options.ports.operators.ensureDefaultOperator(
        options.operatorEmail ?? process.env["OPERATOR_EMAIL"] ?? "operator@magnify.local",
      );
      const { id: safeId } = resolveAuditPaths(id, options.outputDir);
      const lead =
        (await options.ports.leads.getByDomain(op.id, safeId)) ??
        (await options.ports.leads.getByDomain(op.id, id));
      if (lead) {
        await options.ports.leads.delete(lead.id);
      }
    }
    return c.json(res);
  });

  // Re-run Audit with Updated Scope/Query
  app.post("/api/audits/:id/rerun", zValidator("json", RerunAuditSchema), async (c) => {
    const id = c.req.param("id");
    const existing = await loadSavedAudit(id, options.outputDir);
    if (!existing) {
      return c.json({ error: `Audit "${id}" not found` }, 404);
    }
    const body = c.req.valid("json");
    const job = enqueueAuditJob(
      {
        url: existing.stage1.target.normalizedUrl,
        keyword: body.keyword ?? existing.stage2.query.primaryQuery,
        city: body.city ?? existing.stage2.query.city,
        country: body.country ?? existing.stage2.query.country,
        businessScope: body.businessScope ?? existing.stage2.query.businessScope,
        noCache: body.noCache ?? true,
        noAi: body.noAi ?? false,
      },
      { outputDir: options.outputDir, onJobCompleted },
    );
    return c.json({ jobId: job.jobId, job }, 202);
  });

  // Serve Rendered HTML Proof for Iframe Preview (2-page Executive Brief)
  app.get("/api/audits/:id/preview", async (c) => {
    const id = c.req.param("id");
    const { briefHtmlPath } = resolveAuditPaths(id, options.outputDir);
    try {
      const html = await fs.readFile(briefHtmlPath, "utf-8");
      c.header("Cache-Control", "no-store");
      return c.html(html);
    } catch {
      return c.text("Preview HTML not generated yet for this audit.", 404);
    }
  });

  // Dual-PDF HTML Previews
  app.get("/api/audits/:id/brief/preview", async (c) => {
    const id = c.req.param("id");
    const { briefHtmlPath } = resolveAuditPaths(id, options.outputDir);
    try {
      const html = await fs.readFile(briefHtmlPath, "utf-8");
      c.header("Cache-Control", "no-store");
      return c.html(html);
    } catch {
      return c.text("Executive Brief preview HTML not generated yet.", 404);
    }
  });

  app.get("/api/audits/:id/dossier/preview", async (c) => {
    const id = c.req.param("id");
    const { dossierHtmlPath } = resolveAuditPaths(id, options.outputDir);
    try {
      const html = await fs.readFile(dossierHtmlPath, "utf-8");
      c.header("Cache-Control", "no-store");
      return c.html(html);
    } catch {
      return c.text("Full Dossier preview HTML not generated yet.", 404);
    }
  });

  // Safe Visual Asset Streaming
  app.get("/api/audits/:id/assets/:filename", async (c) => {
    const id = c.req.param("id");
    const filename = c.req.param("filename");
    if (!SAFE_ASSET_FILENAME_RE.test(filename) || filename.includes("..")) {
      return c.json({ error: "Invalid asset filename" }, 400);
    }
    const { assetsDir } = resolveAuditPaths(id, options.outputDir);
    const resolvedBase = path.resolve(assetsDir);
    const resolvedFile = path.resolve(resolvedBase, filename);
    if (!resolvedFile.startsWith(resolvedBase + path.sep)) {
      return c.json({ error: "Invalid asset path" }, 400);
    }
    try {
      const buf = await fs.readFile(resolvedFile);
      const ext = path.extname(filename).toLowerCase();
      const mime =
        ext === ".png"
          ? "image/png"
          : ext === ".webp"
            ? "image/webp"
            : "image/jpeg";
      return new Response(buf, {
        status: 200,
        headers: {
          "Content-Type": mime,
          "Cache-Control": "no-store",
        },
      });
    } catch {
      return c.json({ error: "Asset not found" }, 404);
    }
  });

  // Export JSON Report
  app.get("/api/audits/:id/json", async (c) => {
    const id = c.req.param("id");
    const { jsonPath, id: safeId } = resolveAuditPaths(id, options.outputDir);
    try {
      const jsonBuf = await fs.readFile(jsonPath);
      return new Response(jsonBuf, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeId}-magnify-audit.json"`,
          "Cache-Control": "no-store",
        },
      });
    } catch {
      return c.json({ error: "JSON file not found for this audit" }, 404);
    }
  });

  // Serve Dual PDFs (`?inline=1` for browser tab viewer, default attachment download)
  app.get("/api/audits/:id/brief/pdf", async (c) => {
    const id = c.req.param("id");
    const inline = c.req.query("inline") === "1";
    const { briefPdfPath, id: safeId } = resolveAuditPaths(id, options.outputDir);
    try {
      const pdfBuf = await fs.readFile(briefPdfPath);
      const disposition = inline
        ? `inline; filename="${safeId}-magnify-executive-brief.pdf"`
        : `attachment; filename="${safeId}-magnify-executive-brief.pdf"`;
      return new Response(pdfBuf, {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": disposition,
          "Cache-Control": "no-store",
        },
      });
    } catch {
      return c.json({ error: "Executive Brief PDF not found for this audit" }, 404);
    }
  });

  app.get("/api/audits/:id/dossier/pdf", async (c) => {
    const id = c.req.param("id");
    const inline = c.req.query("inline") === "1";
    const { dossierPdfPath, id: safeId } = resolveAuditPaths(id, options.outputDir);
    try {
      const pdfBuf = await fs.readFile(dossierPdfPath);
      const disposition = inline
        ? `inline; filename="${safeId}-magnify-full-dossier.pdf"`
        : `attachment; filename="${safeId}-magnify-full-dossier.pdf"`;
      return new Response(pdfBuf, {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": disposition,
          "Cache-Control": "no-store",
        },
      });
    } catch {
      return c.json({ error: "Full Dossier PDF not found for this audit" }, 404);
    }
  });

  // Serve 2-Page Executive Brief PDF (default `/pdf` alias)
  app.get("/api/audits/:id/pdf", async (c) => {
    const id = c.req.param("id");
    const inline = c.req.query("inline") === "1";
    const { briefPdfPath, id: safeId } = resolveAuditPaths(id, options.outputDir);
    try {
      const pdfBuf = await fs.readFile(briefPdfPath);
      const disposition = inline
        ? `inline; filename="${safeId}-magnify-executive-brief.pdf"`
        : `attachment; filename="${safeId}-magnify-executive-brief.pdf"`;
      return new Response(pdfBuf, {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": disposition,
          "Cache-Control": "no-store",
        },
      });
    } catch {
      return c.json({ error: "Executive Brief PDF file not found for this audit" }, 404);
    }
  });

  // Swap Competitor (and optionally block permanently)
  app.post(
    "/api/audits/:id/swap-competitor",
    zValidator("json", SwapCompetitorSchema),
    async (c) => {
      const id = c.req.param("id");
      const body = c.req.valid("json");
      const existing = await loadSavedAudit(id, options.outputDir);
      if (!existing) {
        return c.json({ error: `Audit "${id}" not found` }, 404);
      }
      const updated = await swapCompetitorAndRecompile(existing, {
        replaceDomain: body.replaceDomain,
        withDomain: body.withDomain,
        blockReplacedDomain: body.blockReplacedDomain,
        rerunAi: body.rerunAi ?? true,
        auditId: id,
        outputDir: options.outputDir,
        keepBrowserOpen: true,
      });
      await saveAuditReport(id, updated, options.outputDir);
      if (options.ports) {
        await syncCompletedAuditToPorts(options.ports, updated, {
          operatorEmail: options.operatorEmail,
          outputDir: options.outputDir,
          appBaseUrl: options.appBaseUrl,
          generateEmail1: false,
        }).catch(() => {});
      }
      return c.json({
        ok: true,
        report: updated,
        pageCount: updated.stage4?.pdfArtifacts?.brief?.pageCount ?? updated.stage4?.pdf?.pageCount ?? null,
        overflowWarnings: updated.stage4?.pdfArtifacts?.brief?.overflowWarnings ?? updated.stage4?.pdf?.overflowWarnings ?? [],
        customBlocklist: listCustomBlockedDomains(options.customBlocklistPath),
      });
    },
  );

  // Resynthesize Stage 4 Narrative + Dual PDFs from existing Stage 1–3 data
  app.post(
    "/api/audits/:id/resynthesize",
    zValidator("json", ResynthesizeSchema),
    async (c) => {
      const id = c.req.param("id");
      const { noAi } = c.req.valid("json");
      const existing = await loadSavedAudit(id, options.outputDir);
      if (!existing) {
        return c.json({ error: `Audit "${id}" not found` }, 404);
      }
      const { id: safeId } = resolveAuditPaths(id, options.outputDir);
      const stage4 = await runStage4SynthesisAndPdf(existing, {
        noAi: Boolean(noAi),
        auditId: safeId,
        outputDir: options.outputDir,
        keepBrowserOpen: true,
      });
      const updated = {
        ...existing,
        schemaVersion: "3.0.0" as const,
        stage4,
      };
      await saveAuditReport(id, updated, options.outputDir);
      if (options.ports) {
        await syncCompletedAuditToPorts(options.ports, updated, {
          operatorEmail: options.operatorEmail,
          outputDir: options.outputDir,
          appBaseUrl: options.appBaseUrl,
          generateEmail1: false,
        }).catch(() => {});
      }
      return c.json({
        ok: true,
        pageCount: stage4.pdfArtifacts?.brief?.pageCount ?? stage4.pdf?.pageCount ?? null,
        overflowWarnings: stage4.pdfArtifacts?.brief?.overflowWarnings ?? stage4.pdf?.overflowWarnings ?? [],
        report: updated,
      });
    },
  );

  // Lightweight Lead Workflow Status & Private Note (fast JSON save, no PDF recompile)
  app.patch(
    "/api/audits/:id/workflow",
    zValidator("json", PatchWorkflowSchema),
    async (c) => {
      const id = c.req.param("id");
      const body = c.req.valid("json");
      const existing = await loadSavedAudit(id, options.outputDir);
      if (!existing) {
        return c.json({ error: `Audit "${id}" not found` }, 404);
      }
      const workflow = {
        status: body.status,
        note: body.note.trim(),
        updatedAt: new Date().toISOString(),
      };
      const updated = { ...existing, workflow };
      await saveAuditReport(id, updated, options.outputDir);
      if (options.ports) {
        const sqlAudit =
          (await options.ports.audits.getBySlug(id)) ??
          (await options.ports.audits.getById(id));
        if (sqlAudit) {
          await options.ports.audits.patchEvidenceSummary(sqlAudit.id, { workflow });
        }
      }
      return c.json({ ok: true, workflow });
    },
  );

  // Active & Recent Background Jobs (must be registered BEFORE /api/jobs/:jobId)
  app.get("/api/jobs/active", (c) => {
    return c.json({ jobs: listActiveAndRecentJobs() });
  });

  // Job Status Polling & SSE Stream
  app.get("/api/jobs/:jobId", (c) => {
    const job = getJob(c.req.param("jobId"));
    if (!job) return c.json({ error: "Job not found" }, 404);
    return c.json({ job });
  });

  app.get("/api/jobs/:jobId/events", (c) => {
    const jobId = c.req.param("jobId");
    const initial = getJob(jobId);
    if (!initial) return c.json({ error: "Job not found" }, 404);

    return streamSSE(c, async (stream) => {
      await stream.writeSSE({ data: JSON.stringify(initial) });
      if (initial.status === "completed" || initial.status === "failed") {
        return;
      }

      await new Promise<void>((resolve) => {
        const unsub = subscribeToJob(jobId, (updated) => {
          void stream.writeSSE({ data: JSON.stringify(updated) }).then(() => {
            if (updated.status === "completed" || updated.status === "failed") {
              unsub();
              resolve();
            }
          });
        });

        stream.onAbort(() => {
          unsub();
          resolve();
        });
      });
    });
  });

  // Inline Dual Narrative Edit + Instant Dual-PDF Recompile (~2s)
  app.patch(
    "/api/audits/:id/dual-narrative",
    zValidator("json", PatchDualNarrativeSchema),
    async (c) => {
      const id = c.req.param("id");
      const patch = c.req.valid("json");
      const existing = await loadSavedAudit(id, options.outputDir);
      if (!existing) {
        return c.json({ error: `Audit "${id}" not found` }, 404);
      }
      const { id: safeId } = resolveAuditPaths(id, options.outputDir);
      const normalizedPatch = {
        ...(patch.brief
          ? {
              brief: {
                ...patch.brief,
                ...(patch.brief.topThreeFixes
                  ? {
                      topThreeFixes: patch.brief.topThreeFixes.map((f) => ({
                        ...f,
                        copyPasteSnippet: f.copyPasteSnippet ?? undefined,
                      })),
                    }
                  : {}),
              },
            }
          : {}),
        ...(patch.dossier
          ? {
              dossier: {
                ...patch.dossier,
                ...(patch.dossier.roadmapFixes
                  ? {
                      roadmapFixes: patch.dossier.roadmapFixes.map((f) => ({
                        ...f,
                        copyPasteSnippet: f.copyPasteSnippet ?? undefined,
                      })),
                    }
                  : {}),
              },
            }
          : {}),
      };
      const { updatedReport, dualNarrative, pdfArtifacts, warnings } =
        await updateDualNarrativeAndRecompilePdfs(existing, normalizedPatch, {
          auditId: safeId,
          outputDir: options.outputDir,
          brandingPath: options.brandingPath,
          keepBrowserOpen: true,
        });
      await saveAuditReport(id, updatedReport, options.outputDir);
      if (options.ports) {
        await syncCompletedAuditToPorts(options.ports, updatedReport, {
          operatorEmail: options.operatorEmail,
          outputDir: options.outputDir,
          appBaseUrl: options.appBaseUrl,
          generateEmail1: false,
        }).catch(() => {});
      }
      return c.json({
        ok: true,
        dualNarrative,
        pdfArtifacts,
        warnings,
        report: updatedReport,
      });
    },
  );

  // Instant Re-Brand: Recompile Brief + Dossier PDFs with Latest Branding (~2s)
  app.post("/api/audits/:id/recompile-pdfs", async (c) => {
    const id = c.req.param("id");
    const existing = await loadSavedAudit(id, options.outputDir);
    if (!existing) {
      return c.json({ error: `Audit "${id}" not found` }, 404);
    }
    const { id: safeId } = resolveAuditPaths(id, options.outputDir);
    const { updatedReport, pdfArtifacts, warnings } =
      await recompileAuditPdfsWithCurrentBranding(existing, {
        auditId: safeId,
        outputDir: options.outputDir,
        brandingPath: options.brandingPath,
        keepBrowserOpen: true,
      });
    await saveAuditReport(id, updatedReport, options.outputDir);
    if (onJobCompleted) {
      await onJobCompleted(updatedReport, {
        url: updatedReport.stage1.target.normalizedUrl,
      });
    }
    return c.json({
      ok: true,
      pdfArtifacts,
      warnings,
      report: updatedReport,
    });
  });

  // Agency Branding Studio Routes
  app.get("/api/branding", async (c) => {
    const branding = await loadBrandingConfig(options.brandingPath);
    const logoDataUri = await loadBrandingLogoDataUri(branding.logoPath);
    return c.json({
      branding,
      hasLogo: Boolean(logoDataUri),
      logoDataUri,
    });
  });

  app.put("/api/branding", zValidator("json", UpdateBrandingSchema), async (c) => {
    const patch = c.req.valid("json");
    const branding = await saveBrandingConfig(patch, options.brandingPath);
    const logoDataUri = await loadBrandingLogoDataUri(branding.logoPath);
    return c.json({
      ok: true,
      branding,
      hasLogo: Boolean(logoDataUri),
      logoDataUri,
    });
  });

  app.post("/api/branding/logo", zValidator("json", UploadLogoSchema), async (c) => {
    const { dataUri } = c.req.valid("json");
    const match = dataUri.match(/^data:(image\/(?:png|jpeg|svg\+xml));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      return c.json(
        { error: "Invalid logo dataUri. Allowed types: image/png, image/jpeg, image/svg+xml" },
        400,
      );
    }
    const mime = match[1]!;
    const b64 = match[2]!;
    let buf = Buffer.from(b64, "base64");
    if (buf.byteLength === 0 || buf.byteLength > 250 * 1024) {
      return c.json({ error: "Decoded logo must be between 1 byte and 250 KB" }, 400);
    }

    const ext = mime === "image/png" ? "png" : mime === "image/jpeg" ? "jpg" : "svg";
    if (ext === "svg") {
      const cleanedSvg = buf
        .toString("utf-8")
        .replace(/<script[\s\S]*?<\/script>/gi, "")
        .replace(/\bon[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
      buf = Buffer.from(cleanedSvg, "utf-8");
    }

    const brandingFile = getBrandingFilePath(options.brandingPath);
    const dataDir = path.dirname(brandingFile);
    await fs.mkdir(dataDir, { recursive: true });
    const safeName = `agency-logo.${ext}`;
    const destPath = path.resolve(dataDir, safeName);
    if (!destPath.startsWith(dataDir + path.sep)) {
      return c.json({ error: "Invalid logo path" }, 400);
    }

    // Remove any previous agency-logo.* files
    for (const oldExt of ["png", "jpg", "jpeg", "svg", "webp"]) {
      await fs.unlink(path.join(dataDir, `agency-logo.${oldExt}`)).catch(() => {});
    }
    await fs.writeFile(destPath, buf);

    const relLogoPath = path.relative(process.cwd(), destPath).replace(/\\/g, "/");
    const branding = await saveBrandingConfig(
      { logoPath: relLogoPath || destPath },
      options.brandingPath,
    );
    const logoDataUri = await loadBrandingLogoDataUri(branding.logoPath);
    return c.json({ ok: true, branding, logoDataUri });
  });

  app.delete("/api/branding/logo", async (c) => {
    const brandingFile = getBrandingFilePath(options.brandingPath);
    const dataDir = path.dirname(brandingFile);
    for (const oldExt of ["png", "jpg", "jpeg", "svg", "webp"]) {
      await fs.unlink(path.join(dataDir, `agency-logo.${oldExt}`)).catch(() => {});
    }
    const branding = await saveBrandingConfig({ logoPath: "" }, options.brandingPath);
    return c.json({ ok: true, branding, logoDataUri: null });
  });

  // Custom Blocklist Management
  app.get("/api/blocklist", (c) => {
    return c.json({ domains: listCustomBlockedDomains(options.customBlocklistPath) });
  });

  app.post("/api/blocklist", zValidator("json", AddBlocklistSchema), async (c) => {
    const { domain } = c.req.valid("json");
    const domains = await addCustomBlockedDomain(domain, options.customBlocklistPath);
    return c.json({ ok: true, domains });
  });

  app.delete("/api/blocklist/:domain", async (c) => {
    const domain = c.req.param("domain");
    const domains = await removeCustomBlockedDomain(domain, options.customBlocklistPath);
    return c.json({ ok: true, domains });
  });

  return app;
}
