import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createCloudflareStoragePorts } from "../adapters/cloudflare/d1-repositories.js";
import { createOperatorAuthMiddleware } from "../server/middleware/operator-auth.js";
import { createGmailOAuthRoutes } from "../server/routes/gmail-oauth.js";
import {
  createInternalRelayRoutes,
  createInternalRunnerRoutes,
} from "../server/routes/internal-runner.js";
import { createMicrositeRoutes } from "../server/routes/microsite.js";
import { createOperatorLoginRoutes } from "../server/routes/operator-login.js";
import { createOutreachApiRoutes } from "../server/routes/outreach-api.js";
import {
  createShortUnsubscribeRoutes,
  createTrackingPixelRoutes,
  createUnsubscribeRoutes,
} from "../server/routes/tracking-and-unsub.js";
import { renderDashboardHtml } from "../server/views/index.js";
import { redactSensitiveText } from "../utils/redact.js";
import { UnsafeUrlError } from "../utils/url.js";
import { handleScheduledCron } from "./cron.js";
import { dispatchRemoteAuditJob, projectJobForSpa } from "./helpers.js";
import { createWorkerAuditRoutes } from "./routes/audit-routes.js";
import { createWorkerConfigRoutes } from "./routes/config-routes.js";
import type { WorkerEnv } from "./types.js";

export type { WorkerEnv };

export function createWorkerApp() {
  const app = new Hono<{ Bindings: WorkerEnv }>();

  app.use("*", async (c, next) => {
    const startMs = Date.now();
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Frame-Options", "SAMEORIGIN");
    console.log(
      JSON.stringify({
        event: "http_request",
        method: c.req.method,
        path: new URL(c.req.url).pathname,
        status: c.res.status,
        durationMs: Date.now() - startMs,
      }),
    );
  });

  app.onError((err, c) => {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const e = c.env as Partial<WorkerEnv> | undefined;
    const scrubbed = redactSensitiveText(rawMsg, [
      e?.SESSION_HMAC_SECRET,
      e?.SESSION_HMAC_SECRET_PREVIOUS,
      e?.RUNNER_CALLBACK_SECRET,
      e?.TOKEN_ENCRYPTION_KEY,
      e?.GOOGLE_OAUTH_CLIENT_SECRET,
      e?.GEMINI_API_KEY,
      e?.GH_DISPATCH_PAT,
      e?.BRIGHTDATA_API_KEY,
      e?.SERPER_API_KEY,
      e?.OPEN_PAGERANK_API_KEY,
    ]);
    if (err instanceof UnsafeUrlError) {
      return c.json({ error: scrubbed }, 400);
    }
    console.error(
      JSON.stringify({
        level: "error",
        method: c.req.method,
        path: new URL(c.req.url).pathname,
        error: scrubbed,
      }),
    );
    return c.json({ error: "Internal server error" }, 500);
  });

  // Route-scoped body size limits (256 KB default for /api/*, higher for CSV/logo/artifacts)
  app.use("/api/internal/jobs/*/artifacts/*", bodyLimit({ maxSize: 15 * 1024 * 1024 }));
  app.use("/api/audits/batch", bodyLimit({ maxSize: 2 * 1024 * 1024 }));
  app.use("/api/audits/parse-csv", bodyLimit({ maxSize: 2 * 1024 * 1024 }));
  app.use("/api/leads/import-csv", bodyLimit({ maxSize: 2 * 1024 * 1024 }));
  app.use("/api/branding/logo", bodyLimit({ maxSize: 350 * 1024 }));
  app.use("/api/*", async (c, next) => {
    const p = new URL(c.req.url).pathname;
    if (
      p.startsWith("/api/internal/jobs/") ||
      p === "/api/audits/batch" ||
      p === "/api/audits/parse-csv" ||
      p === "/api/leads/import-csv" ||
      p === "/api/branding/logo"
    ) {
      return next();
    }
    return bodyLimit({ maxSize: 256 * 1024 })(c, next);
  });

  app.use(
    "*",
    createOperatorAuthMiddleware({
      getOperatorEmail: (env) => (env as WorkerEnv).OPERATOR_EMAIL ?? "",
      getSessionSecret: (env) => (env as WorkerEnv).SESSION_HMAC_SECRET ?? "",
      getPreviousSessionSecret: (env) => (env as WorkerEnv).SESSION_HMAC_SECRET_PREVIOUS ?? "",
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

  // Internal HMAC-signed runner routes
  app.route(
    "/api/internal/jobs",
    createInternalRunnerRoutes({
      getPorts: (env) => createCloudflareStoragePorts(env as WorkerEnv),
      getCallbackSecret: (env) => (env as WorkerEnv).RUNNER_CALLBACK_SECRET ?? "",
      getOperatorEmail: (env) => (env as WorkerEnv).OPERATOR_EMAIL ?? "",
    }),
  );

  app.route(
    "/api/internal/relay",
    createInternalRelayRoutes({
      getCallbackSecret: (env) => (env as WorkerEnv).RUNNER_CALLBACK_SECRET ?? "",
      getOpenPageRankApiKey: (env) => (env as WorkerEnv).OPEN_PAGERANK_API_KEY,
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
    "/u",
    createShortUnsubscribeRoutes({
      getPorts: (env) => createCloudflareStoragePorts(env as WorkerEnv),
    }),
  );
  app.route(
    "/unsubscribe",
    createUnsubscribeRoutes({
      getPorts: (env) => createCloudflareStoragePorts(env as WorkerEnv),
      getSecret: (env) => (env as WorkerEnv).SESSION_HMAC_SECRET ?? "",
      getPreviousSecret: (env) => (env as WorkerEnv).SESSION_HMAC_SECRET_PREVIOUS ?? "",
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
      getSessionSecret: (env) => (env as WorkerEnv).SESSION_HMAC_SECRET ?? "",
    }),
  );

  app.route(
    "/r",
    createMicrositeRoutes({
      getPorts: (env) => createCloudflareStoragePorts(env as WorkerEnv),
      getIpSalt: (env) => (env as WorkerEnv).SESSION_HMAC_SECRET ?? "magnify-salt",
      getTallyFormUrl: (env) => (env as WorkerEnv).TALLY_QUALIFY_FORM_URL,
      getSessionSecret: (env) => (env as WorkerEnv).SESSION_HMAC_SECRET ?? "",
    }),
  );

  app.get("/", (c) => {
    c.header("Cache-Control", "no-store, no-cache, must-revalidate");
    return c.html(renderDashboardHtml());
  });

  app.route("/", createWorkerConfigRoutes());
  app.route("/", createWorkerAuditRoutes());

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
      getGeminiModel: (env) => (env as WorkerEnv).GEMINI_MODEL,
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
      onDeleteLeadCleanup: async (domain, slugs, env) => {
        const ports = createCloudflareStoragePorts(env as WorkerEnv);
        await ports.artifacts.deletePrefix(`audits/${domain}/`);
        for (const s of slugs) {
          await ports.artifacts.deletePrefix(`audits/${s}/`);
        }
      },
      onResetAllCleanup: async (env) => {
        const ports = createCloudflareStoragePorts(env as WorkerEnv);
        await ports.artifacts.deletePrefix("audits/");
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
    await handleScheduledCron(env);
  },
};
