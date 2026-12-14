import { Hono } from "hono";
import { createCloudflareStoragePorts } from "../adapters/cloudflare/d1-repositories.js";
import { runOutreachDraftTick } from "../outreach/draft-scheduler.js";
import { runGmailInboxSyncTick } from "../outreach/gmail-sync.js";
import { createOperatorAuthMiddleware } from "../server/middleware/operator-auth.js";
import { createGmailOAuthRoutes } from "../server/routes/gmail-oauth.js";
import { createInternalRunnerRoutes } from "../server/routes/internal-runner.js";
import { createMicrositeRoutes } from "../server/routes/microsite.js";
import { createOutreachApiRoutes } from "../server/routes/outreach-api.js";
import {
  createTrackingPixelRoutes,
  createUnsubscribeRoutes,
} from "../server/routes/tracking-and-unsub.js";
import type { WorkerEnv } from "./types.js";

export function createWorkerApp() {
  const app = new Hono<{ Bindings: WorkerEnv }>();

  app.use(
    "*",
    createOperatorAuthMiddleware({
      getOperatorEmail: (env) => (env as WorkerEnv).OPERATOR_EMAIL ?? "",
      getSessionSecret: (env) => (env as WorkerEnv).SESSION_HMAC_SECRET ?? "",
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
