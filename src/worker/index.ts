import { zValidator } from "@hono/zod-validator";
import { Hono, type Context } from "hono";
import { parse as parseDomain } from "tldts";
import { z } from "zod";
import { createCloudflareStoragePorts } from "../adapters/cloudflare/d1-repositories.js";
import { dispatchGitHubAuditWorkflow } from "../adapters/cloudflare/gh-dispatcher.js";
import { transitionLeadState } from "../core/lifecycle/lead-state-machine.js";
import type {
  AuditArtifactRecord,
  AuditRecord,
  JobRecord,
  JobType,
  LeadRecord,
  OperatorRecord,
  StoragePorts,
} from "../core/ports/repositories.js";
import { classifyEmailType } from "../modules/contact-parser.js";
import { parseEvidenceSummary } from "../outreach/crm-sync-logic.js";
import { runOutreachDraftTick } from "../outreach/draft-scheduler.js";
import { runGmailInboxSyncTick } from "../outreach/gmail-sync.js";
import { createOperatorAuthMiddleware } from "../server/middleware/operator-auth.js";
import { createGmailOAuthRoutes } from "../server/routes/gmail-oauth.js";
import { createInternalRunnerRoutes } from "../server/routes/internal-runner.js";
import { createMicrositeRoutes } from "../server/routes/microsite.js";
import { createOperatorLoginRoutes } from "../server/routes/operator-login.js";
import { createOutreachApiRoutes } from "../server/routes/outreach-api.js";
import {
  createTrackingPixelRoutes,
  createUnsubscribeRoutes,
} from "../server/routes/tracking-and-unsub.js";
import { renderDashboardHtml } from "../server/views/index.js";
import { parseLeadsCsv } from "../utils/csv.js";
import { normalizeTargetUrl, UnsafeUrlError } from "../utils/url.js";
import type { WorkerEnv } from "./types.js";

const BRANDING_EXTRAS_KEY = "config/branding-extras.json";
const BLOCKLIST_KEY = "config/custom-blocklist.json";
const SAFE_ASSET_FILENAME_RE = /^[a-zA-Z0-9._-]+\.(jpg|jpeg|png|webp)$/i;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const RunAuditSchema = z.object({
  url: z.string().min(1),
  companyName: z.string().optional(),
  contactName: z.string().optional(),
  contactEmail: z.string().optional(),
  keyword: z.string().optional(),
  city: z.string().optional(),
  country: z.string().default("za"),
  businessScope: z.enum(["local", "national_ecommerce", "auto"]).optional(),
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

const PatchWorkflowSchema = z.object({
  status: z.enum(["new", "reviewed", "brief_sent", "dossier_sent", "replied"]),
  note: z.string().max(400).default(""),
});

const UpdateBrandingSchema = z.object({
  agencyName: z.string().min(1).max(80).optional(),
  agencyTagline: z.string().max(140).optional(),
  agencyWebsite: z.string().max(160).optional(),
  agencyEmail: z.string().max(120).optional(),
  agencyPhone: z.string().max(60).optional(),
  accentColor: z.string().regex(HEX_COLOR_RE).optional(),
  primaryDark: z.string().regex(HEX_COLOR_RE).optional(),
  briefCtaHeading: z.string().min(1).max(120).optional(),
  briefCtaBody: z.string().min(1).max(400).optional(),
  dossierCtaHeading: z.string().min(1).max(120).optional(),
  dossierCtaBody: z.string().min(1).max(400).optional(),
});

const UploadLogoSchema = z.object({
  filename: z.string().min(1).max(120),
  dataUri: z.string().min(1),
});

const AddBlocklistSchema = z.object({
  domain: z.string().min(1),
});

interface BrandingExtras {
  briefCtaHeading: string;
  briefCtaBody: string;
  dossierCtaHeading: string;
  dossierCtaBody: string;
}

const DEFAULT_BRANDING_EXTRAS: BrandingExtras = {
  briefCtaHeading: "Full 8-page breakdown available on request",
  briefCtaBody:
    "We also compiled an 8-page breakdown covering your page-by-page site crawl, full interface teardown, what local buyers search on Google, and a 90-day fix sequence. Reply if you'd like it sent over.",
  dossierCtaHeading: "Next steps",
  dossierCtaBody:
    "Pass this sequence directly to whoever manages your website, or reply if you'd like a 15-minute walkthrough of the highest-impact items first.",
};

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function normalizeRegistrable(raw: string): string {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return "";
  try {
    const withScheme = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
    const host = new URL(withScheme).hostname.toLowerCase();
    return parseDomain(host).domain ?? host;
  } catch {
    return parseDomain(cleaned).domain ?? cleaned;
  }
}

async function readR2Json<T>(ports: StoragePorts, key: string, fallback: T): Promise<T> {
  const obj = await ports.artifacts.get(key);
  if (!obj) return fallback;
  try {
    return JSON.parse(new TextDecoder().decode(obj.data)) as T;
  } catch {
    return fallback;
  }
}

async function writeR2Json(ports: StoragePorts, key: string, value: unknown): Promise<void> {
  await ports.artifacts.put(key, JSON.stringify(value, null, 2), "application/json");
}

async function resolveWorkerAudit(
  ports: StoragePorts,
  operatorId: string,
  paramId: string,
): Promise<{ audit: AuditRecord; lead: LeadRecord | null } | null> {
  let audit =
    (await ports.audits.getById(paramId)) ??
    (await ports.audits.getBySlug(paramId));

  let lead: LeadRecord | null = null;
  if (!audit) {
    lead = await ports.leads.getByDomain(operatorId, paramId);
    if (lead?.latestAuditId) {
      audit = await ports.audits.getById(lead.latestAuditId);
    }
  }
  if (!audit) return null;
  if (!lead) lead = await ports.leads.getById(audit.leadId);
  if (!lead || lead.operatorId !== operatorId) return null;
  return { audit, lead };
}

function projectJobForSpa(job: JobRecord) {
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(job.payloadJson) as Record<string, unknown>;
  } catch {
    payload = {};
  }
  const url = typeof payload["url"] === "string" ? payload["url"] : "";
  const domain = url ? normalizeRegistrable(url) : "";
  const createdMs = Date.parse(job.createdAt);
  const endMs = job.completedAt ? Date.parse(job.completedAt) : Date.now();
  const elapsedSec =
    Number.isFinite(createdMs) && Number.isFinite(endMs)
      ? Math.max(0, Number(((endMs - createdMs) / 1000).toFixed(1)))
      : 0;
  return {
    jobId: job.id,
    jobType: job.jobType,
    runner: job.runner,
    url,
    domain,
    auditId: job.auditId ?? (domain || undefined),
    status: job.status === "dispatched" ? "queued" : job.status,
    stage: job.stage,
    message: job.message,
    elapsedSeconds: elapsedSec,
    elapsedSec,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    ...(job.errorMessage ? { error: job.errorMessage } : {}),
  };
}

function normalizeAssetStemToKind(filename: string): AuditArtifactRecord["kind"] | null {
  const stem = filename.replace(/\.[^.]+$/, "").toLowerCase().replace(/-/g, "_");
  switch (stem) {
    case "desktop_hero":
    case "mobile_hero":
    case "desktop_annotated":
    case "mobile_annotated":
    case "competitor1_desktop":
    case "competitor1_mobile":
    case "crop":
      return stem;
    default:
      if (stem.startsWith("crop_")) return "crop";
      return null;
  }
}

async function dispatchRemoteAuditJob(
  env: WorkerEnv,
  ports: StoragePorts,
  op: OperatorRecord,
  params: {
    leadId: string | null;
    auditId?: string | null;
    jobType: JobType;
    payload: Record<string, unknown>;
  },
): Promise<{ job: JobRecord; dispatched: boolean }> {
  const canDispatchGh = Boolean(
    env.GH_DISPATCH_PAT?.trim() && env.GH_REPO_OWNER?.trim() && env.GH_REPO_NAME?.trim(),
  );
  const runner = canDispatchGh ? "github_actions" : "local_cli";

  const job = await ports.jobs.create({
    operatorId: op.id,
    leadId: params.leadId,
    auditId: params.auditId ?? null,
    jobType: params.jobType,
    runner,
    payloadJson: JSON.stringify(params.payload),
  });

  if (canDispatchGh) {
    try {
      await dispatchGitHubAuditWorkflow(
        {
          pat: env.GH_DISPATCH_PAT!.trim(),
          owner: env.GH_REPO_OWNER!.trim(),
          repo: env.GH_REPO_NAME!.trim(),
          ref: env.GH_BRANCH?.trim() || "main",
        },
        job.id,
        params.jobType,
      );
      await ports.jobs.update(job.id, {
        status: "dispatched",
        stage: "queued",
        message: "Dispatched to GitHub Actions runner...",
      });
      const updated = (await ports.jobs.getById(job.id)) ?? job;
      return { job: updated, dispatched: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await ports.jobs.update(job.id, {
        status: "failed",
        stage: "failed",
        errorMessage: msg,
        message: `GitHub dispatch failed: ${msg}`,
      });
      throw err;
    }
  }

  await ports.jobs.update(job.id, {
    message: "Queued for local runner (npm run worker:poll)...",
  });
  return { job: (await ports.jobs.getById(job.id)) ?? job, dispatched: false };
}

function buildSynthesizedReportFromD1(lead: LeadRecord, audit: AuditRecord) {
  const summary = parseEvidenceSummary(audit.evidenceSummaryJson);
  const topThreeFixes = Array.isArray(summary["topThreeFixes"])
    ? summary["topThreeFixes"]
    : [];
  const score = audit.v3HealthScore ?? audit.v2HealthScore ?? 50;
  const confidence = audit.confidence ?? "medium";
  const workflow = summary["workflow"] as
    | { status?: string; note?: string; updatedAt?: string }
    | undefined;

  return {
    schemaVersion: "3.0.0",
    generatedAt: audit.completedAt || audit.createdAt,
    totalDurationMs: audit.durationMs ?? 0,
    publicSlug: audit.publicSlug,
    micrositeEnabled: audit.micrositeEnabled,
    workflow: {
      status: workflow?.status ?? "new",
      note: workflow?.note ?? "",
      updatedAt: workflow?.updatedAt ?? audit.completedAt,
    },
    stage1: {
      schemaVersion: "1.0.0",
      generatedAt: audit.completedAt || audit.createdAt,
      totalDurationMs: audit.durationMs ?? 0,
      target: {
        rawInput: lead.normalizedUrl,
        normalizedUrl: lead.normalizedUrl,
        origin: new URL(lead.normalizedUrl).origin,
        hostname: new URL(lead.normalizedUrl).hostname,
        registrableDomain: lead.registrableDomain,
      },
      healthScore: {
        overallScore: score,
        confidence,
        availableWeightPercent: 100,
        pillarScores: summary["v3ScoreBreakdown"] ?? {},
        excludedSignals: [],
      },
      v3HealthScore: {
        overallScore: score,
        confidence,
        availableWeightPercent: 100,
        pillarScores: summary["v3ScoreBreakdown"] ?? {},
        excludedSignals: [],
      },
      modules: {
        browserRecon: {
          source: "browserRecon",
          status: "ok",
          data: {
            httpStatus: 200,
            finalUrl: lead.normalizedUrl,
            redirected: false,
            headers: {},
            cmsAndStack: [],
            trackingPixels: [],
            title: (summary["title"] as string | null) ?? null,
            titleLength: typeof summary["title"] === "string" ? summary["title"].length : 0,
            metaDescription: (summary["metaDescription"] as string | null) ?? null,
            metaDescriptionLength:
              typeof summary["metaDescription"] === "string" ? summary["metaDescription"].length : 0,
            canonicalUrl: null,
            h1: [],
            h1Count: 0,
            h2Count: 0,
            hasViewportMeta: true,
            brokenAssetCount: 0,
            hasMixedContent: false,
            schemaTypes: [],
            navLinks: Array.isArray(summary["commercialPaths"])
              ? (summary["commercialPaths"] as string[]).map((p) => ({ label: p, path: p }))
              : [],
            socialLinks: Array.isArray(summary["socialLinks"]) ? summary["socialLinks"] : [],
          },
        },
        pagespeed: {
          source: "pagespeed",
          status: typeof summary["mobileLcpSeconds"] === "number" ? "ok" : "skipped",
          data:
            typeof summary["mobileLcpSeconds"] === "number"
              ? {
                  mobile: {
                    strategy: "mobile",
                    scores: {
                      performance: null,
                      seo: null,
                      accessibility: null,
                      bestPractices: null,
                    },
                    vitals: {
                      lcpMs: summary["mobileLcpSeconds"] * 1000,
                      lcpDisplay: `${summary["mobileLcpSeconds"]}s`,
                      cls: null,
                      tbtMs: null,
                      fcpMs: null,
                    },
                    topCulprits: [],
                  },
                  desktop: null,
                }
              : null,
        },
        dnsHygiene: {
          source: "dnsHygiene",
          status: summary["dmarcStatus"] ? "ok" : "skipped",
          data: summary["dmarcStatus"]
            ? {
                mxRecords: [],
                emailHost: "Unknown",
                spfStatus: "missing",
                spfRecord: null,
                dmarcStatus: summary["dmarcStatus"],
                dmarcRecord: (summary["existingDmarcRecord"] as string | null) ?? null,
                recommendedDmarcRecord:
                  (summary["recommendedDmarcRecord"] as string | null) ?? null,
                nameservers: [],
              }
            : null,
        },
      },
    },
    stage2: {
      query: {
        query: lead.targetKeyword ?? lead.registrableDomain,
        primaryQuery: lead.targetKeyword ?? lead.registrableDomain,
        queriesUsed: [],
        businessScope: lead.businessScope,
        requestedScope: lead.businessScope,
        country: lead.country,
        city: lead.city ?? undefined,
        source: "user",
        confidence: "medium",
        rationale: "",
      },
      selection: {
        prospectRanks: {
          googleRank: null,
          googleRankingUrl: null,
          bingRank: null,
          bingRankingUrl: null,
          googleLocalPackMentioned: false,
        },
        selectedCompetitors: [],
        backupCandidates: [],
        filteredOut: [],
      },
    },
    stage3: {
      matrix: Array.isArray(summary["competitorMatrix"]) ? summary["competitorMatrix"] : [],
      competitors: [],
      pageGapDiff: {
        status: "ok",
        gaps: Array.isArray(summary["missingMoneyPages"]) ? summary["missingMoneyPages"] : [],
      },
    },
    decisionEngine: {
      archetype: {
        id: audit.archetypeId ?? "full_audit",
        label: (summary["archetypeLabel"] as string | undefined) ?? "Growth Audit",
      },
      primaryOutreachHook: (summary["topFinding1"] as string | null) ?? "",
      opportunities: [],
    },
    stage4: {
      dualNarrative: {
        brief: {
          coverHeadline: (summary["headline"] as string | undefined) ?? lead.registrableDomain,
          brandSnapshot: (summary["primaryOfferingSummary"] as string | null) ?? "",
          executiveVerdict: "",
          competitorTakeaway: "",
          topThreeFixes,
          dossierBridgeTeaser: "",
        },
      },
    },
  };
}

export function createWorkerApp() {
  const app = new Hono<{ Bindings: WorkerEnv }>();

  app.use("*", async (c, next) => {
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Frame-Options", "SAMEORIGIN");
  });

  app.onError((err, c) => {
    const msg = err instanceof Error ? err.message : String(err);
    if (err instanceof UnsafeUrlError) {
      return c.json({ error: msg }, 400);
    }
    return c.json({ error: msg || "Internal server error" }, 500);
  });

  app.use(
    "*",
    createOperatorAuthMiddleware({
      getOperatorEmail: (env) => (env as WorkerEnv).OPERATOR_EMAIL ?? "",
      getSessionSecret: (env) => (env as WorkerEnv).SESSION_HMAC_SECRET ?? "",
    }),
  );

  // Public Google Operator Login / Callback / Logout
  app.route(
    "/auth/google",
    createOperatorLoginRoutes({
      getOperatorEmail: (env) => (env as WorkerEnv).OPERATOR_EMAIL ?? "",
      getSessionSecret: (env) => (env as WorkerEnv).SESSION_HMAC_SECRET ?? "",
      getClientId: (env) => (env as WorkerEnv).GOOGLE_OAUTH_CLIENT_ID ?? "",
      getClientSecret: (env) => (env as WorkerEnv).GOOGLE_OAUTH_CLIENT_SECRET ?? "",
    }),
  );

  // Internal HMAC-signed runner routes (GitHub Actions + automatic local residential poller)
  app.route(
    "/api/internal/jobs",
    createInternalRunnerRoutes({
      getPorts: (env) => createCloudflareStoragePorts(env as WorkerEnv),
      getCallbackSecret: (env) => (env as WorkerEnv).RUNNER_CALLBACK_SECRET ?? "",
      getOperatorEmail: (env) => (env as WorkerEnv).OPERATOR_EMAIL ?? "",
    }),
  );

  // Public capability routes
  app.route(
    "/t/o",
    createTrackingPixelRoutes({
      getPorts: (env) => createCloudflareStoragePorts(env as WorkerEnv),
      getIpSalt: (env) => (env as WorkerEnv).SESSION_HMAC_SECRET ?? "magnify-salt",
    }),
  );

  app.route(
    "/unsubscribe",
    createUnsubscribeRoutes({
      getPorts: (env) => createCloudflareStoragePorts(env as WorkerEnv),
      getSecret: (env) => (env as WorkerEnv).SESSION_HMAC_SECRET ?? "",
    }),
  );

  app.route(
    "/api/oauth/gmail",
    createGmailOAuthRoutes({
      getPorts: (env) => createCloudflareStoragePorts(env as WorkerEnv),
      getClientId: (env) => (env as WorkerEnv).GOOGLE_OAUTH_CLIENT_ID ?? "",
      getClientSecret: (env) => (env as WorkerEnv).GOOGLE_OAUTH_CLIENT_SECRET ?? "",
      getEncryptionKey: (env) => (env as WorkerEnv).TOKEN_ENCRYPTION_KEY ?? "",
      getOperatorEmail: (env) => (env as WorkerEnv).OPERATOR_EMAIL ?? "",
    }),
  );

  app.route(
    "/r",
    createMicrositeRoutes({
      getPorts: (env) => createCloudflareStoragePorts(env as WorkerEnv),
      getIpSalt: (env) => (env as WorkerEnv).SESSION_HMAC_SECRET ?? "magnify-salt",
      getTallyFormUrl: (env) => (env as WorkerEnv).TALLY_QUALIFY_FORM_URL,
    }),
  );

  // Worker SPA Home
  app.get("/", (c) => {
    c.header("Cache-Control", "no-store, no-cache, must-revalidate");
    return c.html(renderDashboardHtml());
  });

  // System Status (Worker parity with Node)
  app.get("/api/system/status", async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const monthKey = new Date().toISOString().slice(0, 7);
    const [quota, leadsCount, blocklist] = await Promise.all([
      ports.quotas.get(op.id, monthKey),
      ports.leads.countByOperator(op.id),
      readR2Json<string[]>(ports, BLOCKLIST_KEY, []),
    ]);
    const hasKey = (val: string | undefined) => Boolean(val?.trim());

    return c.json({
      brand: "Magnify",
      appVersion: "4.0.0",
      runtime: "cloudflare_worker",
      apis: {
        googlePageSpeed: {
          configured: hasKey(c.env.GOOGLE_PAGESPEED_API_KEY ?? c.env.PAGESPEED_API_KEY),
          label: "Google PageSpeed & CrUX",
        },
        openPageRank: {
          configured: hasKey(c.env.OPEN_PAGERANK_API_KEY),
          label: "Keywords Everywhere Open Page Rank v1",
        },
        brightData: {
          configured: hasKey(c.env.BRIGHTDATA_API_KEY) && hasKey(c.env.BRIGHTDATA_SERP_ZONE),
          label: "Bright Data SERP (Google & Bing)",
        },
        serper: {
          configured: hasKey(c.env.SERPER_API_KEY),
          label: "Serper.dev Google SERP Fallback",
        },
        gemini: {
          configured: hasKey(c.env.GEMINI_API_KEY),
          model: c.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite",
          label: "Google Gemini Narrative & Relevance",
        },
        gmailOAuth: {
          configured:
            hasKey(c.env.GOOGLE_OAUTH_CLIENT_ID) && hasKey(c.env.GOOGLE_OAUTH_CLIENT_SECRET),
          label: "Gmail OAuth2 (Drafts-Only)",
        },
        tally: {
          configured: hasKey(c.env.TALLY_QUALIFY_FORM_URL),
          label: "Tally Lead Qualification + Calendly",
        },
        playwright: {
          configured:
            hasKey(c.env.GH_DISPATCH_PAT) &&
            hasKey(c.env.GH_REPO_OWNER) &&
            hasKey(c.env.GH_REPO_NAME),
          label: "Remote Runner (GitHub Actions / Local)",
        },
      },
      customBlocklistCount: blocklist.length,
      savedAuditsCount: leadsCount,
      usage: {
        month: quota.month,
        updatedAt: quota.updatedAt,
        brightDataSerp: quota.brightDataSerp,
        serperSerp: quota.serperSerp,
        openPageRankDomains: quota.openPageRankDomains,
        pageSpeedCalls: quota.pagespeedCalls,
        geminiCalls: quota.geminiCalls,
        auditsRunThisMonth: quota.auditsRun,
      },
      usageCaps: {
        brightDataSerp: 5000,
        serperSerp: 2500,
        openPageRankDomains: 30000,
      },
    });
  });

  // Branding Studio Routes (backed by D1 operators + R2)
  app.get("/api/branding", async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const extras = await readR2Json<BrandingExtras>(
      ports,
      BRANDING_EXTRAS_KEY,
      DEFAULT_BRANDING_EXTRAS,
    );
    let logoDataUri: string | null = null;
    if (op.logoR2Key) {
      const obj = await ports.artifacts.get(op.logoR2Key);
      if (obj) {
        logoDataUri = `data:${obj.contentType ?? "image/png"};base64,${bytesToBase64(obj.data)}`;
      }
    }
    return c.json({
      branding: {
        agencyName: op.agencyName,
        agencyTagline: op.agencyTagline ?? "",
        agencyWebsite: op.agencyWebsite ?? "",
        agencyEmail: op.email,
        agencyPhone: op.agencyPhone ?? "",
        accentColor: op.accentColor,
        primaryDark: op.primaryDark,
        ...(op.logoR2Key ? { logoPath: op.logoR2Key } : {}),
        ...extras,
      },
      hasLogo: Boolean(logoDataUri),
      logoDataUri,
    });
  });

  app.put("/api/branding", zValidator("json", UpdateBrandingSchema), async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const patch = c.req.valid("json");
    const updatedOp = await ports.operators.update(op.id, {
      ...(patch.agencyName !== undefined ? { agencyName: patch.agencyName } : {}),
      ...(patch.agencyTagline !== undefined ? { agencyTagline: patch.agencyTagline } : {}),
      ...(patch.agencyWebsite !== undefined ? { agencyWebsite: patch.agencyWebsite } : {}),
      ...(patch.agencyPhone !== undefined ? { agencyPhone: patch.agencyPhone } : {}),
      ...(patch.accentColor !== undefined ? { accentColor: patch.accentColor } : {}),
      ...(patch.primaryDark !== undefined ? { primaryDark: patch.primaryDark } : {}),
    });
    const prevExtras = await readR2Json<BrandingExtras>(
      ports,
      BRANDING_EXTRAS_KEY,
      DEFAULT_BRANDING_EXTRAS,
    );
    const nextExtras: BrandingExtras = {
      briefCtaHeading: patch.briefCtaHeading ?? prevExtras.briefCtaHeading,
      briefCtaBody: patch.briefCtaBody ?? prevExtras.briefCtaBody,
      dossierCtaHeading: patch.dossierCtaHeading ?? prevExtras.dossierCtaHeading,
      dossierCtaBody: patch.dossierCtaBody ?? prevExtras.dossierCtaBody,
    };
    await writeR2Json(ports, BRANDING_EXTRAS_KEY, nextExtras);

    let logoDataUri: string | null = null;
    if (updatedOp.logoR2Key) {
      const obj = await ports.artifacts.get(updatedOp.logoR2Key);
      if (obj) {
        logoDataUri = `data:${obj.contentType ?? "image/png"};base64,${bytesToBase64(obj.data)}`;
      }
    }
    return c.json({
      ok: true,
      branding: {
        agencyName: updatedOp.agencyName,
        agencyTagline: updatedOp.agencyTagline ?? "",
        agencyWebsite: updatedOp.agencyWebsite ?? "",
        agencyEmail: updatedOp.email,
        agencyPhone: updatedOp.agencyPhone ?? "",
        accentColor: updatedOp.accentColor,
        primaryDark: updatedOp.primaryDark,
        ...(updatedOp.logoR2Key ? { logoPath: updatedOp.logoR2Key } : {}),
        ...nextExtras,
      },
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
    let bytes = base64ToBytes(b64);
    if (bytes.byteLength === 0 || bytes.byteLength > 250 * 1024) {
      return c.json({ error: "Decoded logo must be between 1 byte and 250 KB" }, 400);
    }

    const ext = mime === "image/png" ? "png" : mime === "image/jpeg" ? "jpg" : "svg";
    if (ext === "svg") {
      const cleanedSvg = new TextDecoder()
        .decode(bytes)
        .replace(/<script[\s\S]*?<\/script>/gi, "")
        .replace(/\bon[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
      bytes = new TextEncoder().encode(cleanedSvg);
    }

    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const r2Key = `branding/agency-logo.${ext}`;
    await ports.artifacts.deletePrefix("branding/agency-logo.");
    await ports.artifacts.put(r2Key, bytes, mime);
    await ports.operators.update(op.id, { logoR2Key: r2Key });
    const cleanDataUri = `data:${mime};base64,${bytesToBase64(bytes)}`;
    const extras = await readR2Json<BrandingExtras>(
      ports,
      BRANDING_EXTRAS_KEY,
      DEFAULT_BRANDING_EXTRAS,
    );
    return c.json({
      ok: true,
      branding: {
        agencyName: op.agencyName,
        agencyTagline: op.agencyTagline ?? "",
        agencyWebsite: op.agencyWebsite ?? "",
        agencyEmail: op.email,
        agencyPhone: op.agencyPhone ?? "",
        accentColor: op.accentColor,
        primaryDark: op.primaryDark,
        logoPath: r2Key,
        ...extras,
      },
      logoDataUri: cleanDataUri,
    });
  });

  app.delete("/api/branding/logo", async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    await ports.artifacts.deletePrefix("branding/agency-logo.");
    await ports.operators.update(op.id, { logoR2Key: null });
    const extras = await readR2Json<BrandingExtras>(
      ports,
      BRANDING_EXTRAS_KEY,
      DEFAULT_BRANDING_EXTRAS,
    );
    return c.json({
      ok: true,
      branding: {
        agencyName: op.agencyName,
        agencyTagline: op.agencyTagline ?? "",
        agencyWebsite: op.agencyWebsite ?? "",
        agencyEmail: op.email,
        agencyPhone: op.agencyPhone ?? "",
        accentColor: op.accentColor,
        primaryDark: op.primaryDark,
        ...extras,
      },
      logoDataUri: null,
    });
  });

  // Custom Blocklist Routes (backed by R2)
  app.get("/api/blocklist", async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const domains = await readR2Json<string[]>(ports, BLOCKLIST_KEY, []);
    return c.json({ domains });
  });

  app.post("/api/blocklist", zValidator("json", AddBlocklistSchema), async (c) => {
    const { domain } = c.req.valid("json");
    const norm = normalizeRegistrable(domain);
    if (!norm) return c.json({ error: `Invalid domain: "${domain}"` }, 400);
    const ports = createCloudflareStoragePorts(c.env);
    const current = new Set(await readR2Json<string[]>(ports, BLOCKLIST_KEY, []));
    current.add(norm);
    const domains = Array.from(current).sort();
    await writeR2Json(ports, BLOCKLIST_KEY, domains);
    return c.json({ ok: true, domains });
  });

  app.delete("/api/blocklist/:domain", async (c) => {
    const norm = normalizeRegistrable(c.req.param("domain"));
    const ports = createCloudflareStoragePorts(c.env);
    const current = new Set(await readR2Json<string[]>(ports, BLOCKLIST_KEY, []));
    current.delete(norm);
    const domains = Array.from(current).sort();
    await writeR2Json(ports, BLOCKLIST_KEY, domains);
    return c.json({ ok: true, domains });
  });

  // Audits Control Plane (D1 + R2)
  app.get("/api/audits", async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const [leads, latestAudits] = await Promise.all([
      ports.leads.listByOperator(op.id),
      ports.audits.listLatestByOperator(op.id),
    ]);
    const leadById = new Map(leads.map((l) => [l.id, l]));
    const artifactsByAuditId = await ports.audits.listArtifactsByAuditIds(
      latestAudits.map((a) => a.id),
    );

    const audits = latestAudits.map((audit) => {
      const lead = leadById.get(audit.leadId);
      const artifacts = artifactsByAuditId[audit.id] ?? [];
        const summary = parseEvidenceSummary(audit.evidenceSummaryJson);
        const workflow = summary["workflow"] as { status?: string; note?: string } | undefined;
        const domain = lead?.registrableDomain ?? audit.publicSlug ?? audit.id;
        const hasBriefPdf = artifacts.some((a) => a.kind === "brief_pdf");
        const hasDossierPdf = artifacts.some((a) => a.kind === "dossier_pdf");
        const hasAssets = artifacts.some((a) =>
          a.kind.includes("hero") || a.kind.includes("annotated") || a.kind.includes("competitor"),
        );
        const score = audit.v3HealthScore ?? audit.v2HealthScore ?? 0;

        return {
          id: audit.publicSlug ?? domain,
          auditId: audit.id,
          domain,
          auditedAt: audit.completedAt || audit.createdAt,
          targetQuery: lead?.targetKeyword ?? domain,
          country: lead?.country ?? "za",
          healthScore: audit.v2HealthScore ?? score,
          confidence: audit.confidence ?? "medium",
          hasPdf: hasBriefPdf,
          hasHtml: artifacts.some((a) => a.kind === "brief_html"),
          pageCount: hasBriefPdf ? 2 : null,
          overflowCount: 0,
          warningsCount: 0,
          competitorCount: Array.isArray(summary["competitorMatrix"])
            ? Math.max(0, (summary["competitorMatrix"] as unknown[]).length - 1)
            : audit.topCompetitorDomain
              ? 1
              : 0,
          clientDisplayName: lead?.companyName ?? domain,
          v3Score: score,
          archetypeLabel: (summary["archetypeLabel"] as string | null) ?? audit.archetypeId,
          hasBriefPdf,
          hasDossierPdf,
          hasAssets,
          workflowStatus: (workflow?.status ?? "new") as
            | "new"
            | "reviewed"
            | "brief_sent"
            | "dossier_sent"
            | "replied",
          workflowNote: workflow?.note ?? "",
        };
      });

    audits.sort((a, b) => Date.parse(b.auditedAt) - Date.parse(a.auditedAt));
    return c.json({ audits });
  });

  app.post("/api/audits/run", zValidator("json", RunAuditSchema), async (c) => {
    const input = c.req.valid("json");
    const target = normalizeTargetUrl(input.url);
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);

    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: target.registrableDomain,
      normalizedUrl: target.normalizedUrl,
      companyName: input.companyName ?? null,
      targetKeyword: input.keyword ?? null,
      city: input.city ?? null,
      country: input.country || "za",
      businessScope: input.businessScope ?? "auto",
      sourceType: "manual",
    });
    if (input.contactEmail?.trim()) {
      const manualEmail = input.contactEmail.trim().toLowerCase();
      const existing = await ports.leads.listContacts(lead.id);
      if (!existing.some((ct) => ct.email.toLowerCase() === manualEmail)) {
        const fullName = input.contactName?.trim() || null;
        await ports.leads.addContact({
          leadId: lead.id,
          fullName,
          firstName: fullName ? fullName.split(/\s+/)[0] ?? null : null,
          roleTitle: null,
          email: manualEmail,
          emailType: classifyEmailType(manualEmail),
          verificationStatus: "syntax_mx_ok",
          verificationProvider: "manual_intake",
          sourceUrl: target.normalizedUrl,
          isPrimary: existing.length === 0,
        });
      }
    }
    await transitionLeadState(ports, {
      leadId: lead.id,
      toState: "queued_for_audit",
    });

    const { job } = await dispatchRemoteAuditJob(c.env, ports, op, {
      leadId: lead.id,
      jobType: "full_deep_audit",
      payload: {
        url: target.normalizedUrl,
        keyword: input.keyword,
        city: input.city,
        country: input.country || "za",
        businessScope: input.businessScope ?? "auto",
        leanSerpMode: Boolean(input.leanSerpMode),
        skipVisuals: Boolean(input.skipVisuals),
      },
    });
    return c.json(
      { jobId: job.id, job: projectJobForSpa(job), leadId: lead.id },
      202,
    );
  });

  app.post("/api/audits/parse-csv", zValidator("json", ParseCsvSchema), (c) => {
    const { csvText, defaultCountry } = c.req.valid("json");
    const parsed = parseLeadsCsv(csvText, { defaultCountry, maxRows: 50 });
    const leads = parsed.rows.map((r) => ({
      url: r.normalizedUrl,
      ...(r.companyName ? { companyName: r.companyName } : {}),
      ...(r.contactName ? { contactName: r.contactName } : {}),
      ...(r.contactEmail ? { contactEmail: r.contactEmail } : {}),
      ...(r.keyword ? { keyword: r.keyword } : {}),
      ...(r.city ? { city: r.city } : {}),
      country: r.country,
      businessScope: r.businessScope,
    }));
    return c.json({ leads });
  });

  app.post("/api/audits/batch", zValidator("json", BatchAuditSchema), async (c) => {
    const { leads: batchInputs } = c.req.valid("json");
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const batchId = `batch-${Date.now().toString(36)}`;
    const jobs = [];

    for (const item of batchInputs) {
      const target = normalizeTargetUrl(item.url);
      const lead = await ports.leads.upsertByDomain(op.id, {
        registrableDomain: target.registrableDomain,
        normalizedUrl: target.normalizedUrl,
        companyName: item.companyName ?? null,
        targetKeyword: item.keyword ?? null,
        city: item.city ?? null,
        country: item.country || "za",
        businessScope: item.businessScope ?? "auto",
        sourceType: "csv_import",
      });
      if (item.contactEmail?.trim()) {
        const manualEmail = item.contactEmail.trim().toLowerCase();
        const existing = await ports.leads.listContacts(lead.id);
        if (!existing.some((ct) => ct.email.toLowerCase() === manualEmail)) {
          const fullName = item.contactName?.trim() || null;
          await ports.leads.addContact({
            leadId: lead.id,
            fullName,
            firstName: fullName ? fullName.split(/\s+/)[0] ?? null : null,
            roleTitle: null,
            email: manualEmail,
            emailType: classifyEmailType(manualEmail),
            verificationStatus: "syntax_mx_ok",
            verificationProvider: "csv_import",
            sourceUrl: target.normalizedUrl,
            isPrimary: existing.length === 0,
          });
        }
      }
      await transitionLeadState(ports, {
        leadId: lead.id,
        toState: "queued_for_audit",
      });
      const { job } = await dispatchRemoteAuditJob(c.env, ports, op, {
        leadId: lead.id,
        jobType: "full_deep_audit",
        payload: {
          url: target.normalizedUrl,
          keyword: item.keyword,
          city: item.city,
          country: item.country || "za",
          businessScope: item.businessScope ?? "auto",
          leanSerpMode: Boolean(item.leanSerpMode),
          skipVisuals: Boolean(item.skipVisuals),
          batchId,
        },
      });
      jobs.push(projectJobForSpa(job));
    }

    return c.json({ batchId, jobIds: jobs.map((j) => j.jobId), jobs }, 202);
  });

  app.get("/api/batch/state", (c) => c.json({ state: null }));

  app.get("/api/audits/:id", async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const resolved = await resolveWorkerAudit(ports, op.id, c.req.param("id"));
    if (!resolved) return c.json({ error: "Audit not found" }, 404);

    const { audit, lead } = resolved;
    const [artifacts, customBlocklist] = await Promise.all([
      ports.audits.listArtifacts(audit.id),
      readR2Json<string[]>(ports, BLOCKLIST_KEY, []),
    ]);

    const jsonArt = artifacts.find((a) => a.kind === "full_json");
    const candidateKeys = Array.from(
      new Set(
        [jsonArt?.r2Key, audit.reportR2Key, `audits/${audit.id}/full_json.json`].filter(
          (k): k is string => Boolean(k),
        ),
      ),
    );

    let fullReport: Record<string, unknown> | null = null;
    for (const key of candidateKeys) {
      const obj = await ports.artifacts.get(key);
      if (obj) {
        try {
          fullReport = JSON.parse(new TextDecoder().decode(obj.data)) as Record<string, unknown>;
          break;
        } catch {
          // try next key
        }
      }
    }

    if (!fullReport && lead) {
      fullReport = buildSynthesizedReportFromD1(lead, audit);
    }

    const publicId = audit.publicSlug ?? lead?.registrableDomain ?? audit.id;
    const enrichedReport = {
      ...(fullReport ?? {}),
      publicSlug: audit.publicSlug ?? publicId,
      micrositeEnabled: audit.micrositeEnabled,
    };

    return c.json({
      id: publicId,
      report: enrichedReport,
      customBlocklist,
      pdfUrl: `/api/audits/${encodeURIComponent(publicId)}/pdf`,
      jsonUrl: `/api/audits/${encodeURIComponent(publicId)}/json`,
      previewUrl: `/api/audits/${encodeURIComponent(publicId)}/preview`,
    });
  });

  app.patch("/api/audits/:id/workflow", zValidator("json", PatchWorkflowSchema), async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const resolved = await resolveWorkerAudit(ports, op.id, c.req.param("id"));
    if (!resolved) return c.json({ error: "Audit not found" }, 404);

    const body = c.req.valid("json");
    const workflow = {
      status: body.status,
      note: body.note.trim(),
      updatedAt: new Date().toISOString(),
    };
    await ports.audits.patchEvidenceSummary(resolved.audit.id, { workflow });

    return c.json({ ok: true, workflow });
  });

  app.delete("/api/audits/:id", async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const resolved = await resolveWorkerAudit(ports, op.id, c.req.param("id"));
    if (!resolved) return c.json({ error: "Audit not found" }, 404);

    await ports.artifacts.deletePrefix(`audits/${resolved.audit.id}/`);
    if (resolved.lead) {
      await ports.leads.delete(resolved.lead.id);
    }
    return c.json({ deleted: true, id: c.req.param("id") });
  });

  app.post(
    "/api/audits/:id/swap-competitor",
    zValidator("json", SwapCompetitorSchema),
    async (c) => {
      const ports = createCloudflareStoragePorts(c.env);
      const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
      const resolved = await resolveWorkerAudit(ports, op.id, c.req.param("id"));
      if (!resolved) return c.json({ error: "Audit not found" }, 404);

      const body = c.req.valid("json");
      if (body.blockReplacedDomain) {
        const norm = normalizeRegistrable(body.replaceDomain);
        if (norm) {
          const current = new Set(await readR2Json<string[]>(ports, BLOCKLIST_KEY, []));
          current.add(norm);
          await writeR2Json(ports, BLOCKLIST_KEY, Array.from(current).sort());
        }
      }

      const { job } = await dispatchRemoteAuditJob(c.env, ports, op, {
        leadId: resolved.lead?.id ?? null,
        auditId: resolved.audit.id,
        jobType: "competitor_swap",
        payload: {
          url: resolved.lead?.normalizedUrl,
          replaceDomain: body.replaceDomain,
          withDomain: body.withDomain,
          blockReplacedDomain: Boolean(body.blockReplacedDomain),
          rerunAi: body.rerunAi ?? true,
        },
      });
      return c.json({ ok: true, queued: true, jobId: job.id, job: projectJobForSpa(job) }, 202);
    },
  );

  app.post("/api/audits/:id/recompile-pdfs", async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const resolved = await resolveWorkerAudit(ports, op.id, c.req.param("id"));
    if (!resolved) return c.json({ error: "Audit not found" }, 404);

    const { job } = await dispatchRemoteAuditJob(c.env, ports, op, {
      leadId: resolved.lead?.id ?? null,
      auditId: resolved.audit.id,
      jobType: "recompile_pdfs",
      payload: {
        url: resolved.lead?.normalizedUrl,
      },
    });
    return c.json({ ok: true, queued: true, jobId: job.id, job: projectJobForSpa(job) }, 202);
  });

  async function serveAuditArtifact(
    c: Context<{ Bindings: WorkerEnv }>,
    kind: AuditArtifactRecord["kind"],
    fallbackKinds: AuditArtifactRecord["kind"][] = [],
  ) {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const resolved = await resolveWorkerAudit(ports, op.id, c.req.param("id") ?? "");
    if (!resolved) return c.json({ error: "Audit not found" }, 404);

    const { audit, lead } = resolved;
    const artifacts = await ports.audits.listArtifacts(audit.id);
    const kindsToTry = [kind, ...fallbackKinds];
    const domain = lead?.registrableDomain ?? audit.publicSlug ?? audit.id;

    const candidateKeys: string[] = [];
    for (const k of kindsToTry) {
      const matched = artifacts.find((a) => a.kind === k);
      if (matched?.r2Key) candidateKeys.push(matched.r2Key);
      const ext = k.endsWith("_pdf") ? "pdf" : k.endsWith("_html") ? "html" : k === "full_json" ? "json" : "jpg";
      candidateKeys.push(`audits/${audit.id}/${k}.${ext}`);
      if (k === "brief_pdf") candidateKeys.push(`${domain}-executive-brief.pdf`);
      if (k === "dossier_pdf") candidateKeys.push(`${domain}-full-dossier.pdf`);
      if (k === "full_json" && audit.reportR2Key) candidateKeys.push(audit.reportR2Key);
    }

    let obj: { data: Uint8Array; contentType?: string } | null = null;
    for (const key of Array.from(new Set(candidateKeys))) {
      obj = await ports.artifacts.get(key);
      if (obj) break;
    }
    if (!obj) return c.json({ error: `${kind} not found for this audit` }, 404);

    if (kind.endsWith("_html")) {
      return c.html(new TextDecoder().decode(obj.data), 200, { "Cache-Control": "no-store" });
    }
    if (kind === "full_json") {
      return c.body(new Uint8Array(obj.data), 200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${domain}-magnify-audit.json"`,
        "Cache-Control": "no-store",
      });
    }
    const inline = c.req.query("inline") === "1";
    const suffix = kind === "dossier_pdf" ? "full-dossier" : "executive-brief";
    return c.body(new Uint8Array(obj.data), 200, {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${domain}-magnify-${suffix}.pdf"`,
      "Cache-Control": "no-store",
    });
  }

  app.get("/api/audits/:id/brief/pdf", (c) => serveAuditArtifact(c, "brief_pdf"));
  app.get("/api/audits/:id/dossier/pdf", (c) => serveAuditArtifact(c, "dossier_pdf"));
  app.get("/api/audits/:id/pdf", (c) => serveAuditArtifact(c, "brief_pdf"));
  app.get("/api/audits/:id/brief/preview", (c) => serveAuditArtifact(c, "brief_html"));
  app.get("/api/audits/:id/dossier/preview", (c) => serveAuditArtifact(c, "dossier_html"));
  app.get("/api/audits/:id/preview", (c) => serveAuditArtifact(c, "brief_html", ["dossier_html"]));
  app.get("/api/audits/:id/json", (c) => serveAuditArtifact(c, "full_json"));

  app.get("/api/audits/:id/assets/:filename", async (c) => {
    const filename = c.req.param("filename");
    if (!SAFE_ASSET_FILENAME_RE.test(filename) || filename.includes("..")) {
      return c.json({ error: "Invalid asset filename" }, 400);
    }
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const resolved = await resolveWorkerAudit(ports, op.id, c.req.param("id"));
    if (!resolved) return c.json({ error: "Audit not found" }, 404);

    const { audit, lead } = resolved;
    const artifacts = await ports.audits.listArtifacts(audit.id);
    const stemKind = normalizeAssetStemToKind(filename);
    const targetLower = filename.toLowerCase();
    const exactMatch = artifacts.find((a) => a.r2Key.split(/[/\\]/).pop()?.toLowerCase() === targetLower);
    const kindMatch = !exactMatch && stemKind ? artifacts.find((a) => a.kind === stemKind) : undefined;
    const underscoreVariant = filename.replace(/-/g, "_");
    const dashVariant = filename.replace(/_/g, "-");

    const candidateKeys = Array.from(
      new Set(
        [
          exactMatch?.r2Key,
          kindMatch?.r2Key,
          `audits/${audit.id}/${filename}`,
          `audits/${audit.id}/${underscoreVariant}`,
          lead ? `${lead.registrableDomain}-assets/${filename}` : null,
          lead ? `${lead.registrableDomain}-assets/${dashVariant}` : null,
        ].filter((k): k is string => Boolean(k)),
      ),
    );

    let obj: { data: Uint8Array; contentType?: string } | null = null;
    for (const key of candidateKeys) {
      obj = await ports.artifacts.get(key);
      if (obj) break;
    }
    if (!obj) return c.json({ error: "Asset not found" }, 404);

    const lower = filename.toLowerCase();
    const mime =
      obj.contentType ??
      (lower.endsWith(".png") ? "image/png" : lower.endsWith(".webp") ? "image/webp" : "image/jpeg");
    return c.body(new Uint8Array(obj.data), 200, {
      "Content-Type": mime,
      "Cache-Control": "no-store",
    });
  });

  // Jobs polling parity for SPA
  app.get("/api/jobs/active", async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const recent = await ports.jobs.listRecent(op.id, 30);
    const tenMinMs = 10 * 60 * 1000;
    const nowMs = Date.now();
    const active = recent
      .filter(
        (j) =>
          j.status === "queued" ||
          j.status === "dispatched" ||
          j.status === "running" ||
          nowMs - Date.parse(j.updatedAt) <= tenMinMs,
      )
      .map(projectJobForSpa);
    return c.json({ jobs: active });
  });

  app.get("/api/jobs/:jobId", async (c) => {
    const ports = createCloudflareStoragePorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(c.env.OPERATOR_EMAIL);
    const job = await ports.jobs.getById(c.req.param("jobId"));
    if (!job || job.operatorId !== op.id) return c.json({ error: "Job not found" }, 404);
    return c.json({ job: projectJobForSpa(job) });
  });

  // Protected operator CRM, Outreach, Inbox, Deals & KPI routes
  app.route(
    "/api",
    createOutreachApiRoutes({
      getPorts: (env) => createCloudflareStoragePorts(env as WorkerEnv),
      getOperatorEmail: (env) => (env as WorkerEnv).OPERATOR_EMAIL ?? "",
      getAppBaseUrl: (env) => (env as WorkerEnv).APP_BASE_URL ?? "https://magnify.local",
      getEncryptionKey: (env) => (env as WorkerEnv).TOKEN_ENCRYPTION_KEY ?? "",
      getClientId: (env) => (env as WorkerEnv).GOOGLE_OAUTH_CLIENT_ID ?? "",
      getClientSecret: (env) => (env as WorkerEnv).GOOGLE_OAUTH_CLIENT_SECRET ?? "",
      getTokenSecret: (env) => (env as WorkerEnv).SESSION_HMAC_SECRET ?? "",
      getGeminiApiKey: (env) => (env as WorkerEnv).GEMINI_API_KEY,
      onGeminiUsage: async (units, env, operatorId) => {
        const ports = createCloudflareStoragePorts(env as WorkerEnv);
        const monthKey = new Date().toISOString().slice(0, 7);
        await ports.quotas.increment(operatorId, monthKey, "geminiCalls", units);
      },
      getReadinessContext: (env) => {
        const e = env as WorkerEnv;
        return {
          hasPsiKey: Boolean((e.GOOGLE_PAGESPEED_API_KEY ?? e.PAGESPEED_API_KEY)?.trim()),
          hasSerpKey: Boolean(
            (e.BRIGHTDATA_API_KEY?.trim() && e.BRIGHTDATA_SERP_ZONE?.trim()) ||
              e.SERPER_API_KEY?.trim(),
          ),
          hasGeminiKey: Boolean(e.GEMINI_API_KEY?.trim()),
          hasTallyUrl: Boolean(e.TALLY_QUALIFY_FORM_URL?.trim()),
        };
      },
      onRunFullAudit: async (lead, op, env) => {
        const wEnv = env as WorkerEnv;
        const ports = createCloudflareStoragePorts(wEnv);
        const { job } = await dispatchRemoteAuditJob(wEnv, ports, op, {
          leadId: lead.id,
          jobType: "full_deep_audit",
          payload: {
            url: lead.normalizedUrl,
            keyword: lead.targetKeyword ?? undefined,
            city: lead.city ?? undefined,
            country: lead.country || "za",
            businessScope: lead.businessScope || "auto",
          },
        });
        return { jobId: job.id, job: projectJobForSpa(job) };
      },
    }),
  );

  return app;
}

const workerApp = createWorkerApp();

export default {
  fetch(request: Request, env: WorkerEnv, ctx?: unknown): Promise<Response> | Response {
    return workerApp.fetch(request, env, ctx as never);
  },
  async scheduled(_event: unknown, env: WorkerEnv, _ctx: unknown): Promise<void> {
    if (!env.DB || !env.OPERATOR_EMAIL || !env.TOKEN_ENCRYPTION_KEY) return;
    const ports = createCloudflareStoragePorts(env);
    const op = await ports.operators.ensureDefaultOperator(env.OPERATOR_EMAIL);
    const clientId = env.GOOGLE_OAUTH_CLIENT_ID ?? "";
    const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET ?? "";

    // Always sync Gmail inbox (sent-detection, replies, bounces) BEFORE creating new drafts
    await runGmailInboxSyncTick(ports, {
      operatorId: op.id,
      encryptionKey: env.TOKEN_ENCRYPTION_KEY,
      clientId,
      clientSecret,
    });

    await runOutreachDraftTick(ports, {
      operatorId: op.id,
      appBaseUrl: env.APP_BASE_URL ?? op.agencyWebsite ?? "https://magnify.local",
      encryptionKey: env.TOKEN_ENCRYPTION_KEY,
      clientId,
      clientSecret,
      tokenSecret: env.SESSION_HMAC_SECRET ?? "",
    });
  },
};
