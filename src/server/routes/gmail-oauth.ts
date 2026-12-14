import { Hono } from "hono";
import type { StoragePorts } from "../../core/ports/repositories.js";
import { encryptSecret } from "../../outreach/crypto-vault.js";
import {
  buildGmailOAuthStartUrl,
  exchangeGmailOAuthCode,
  GMAIL_OAUTH_SCOPES,
} from "../../outreach/gmail-oauth.js";
import { newToken } from "../../utils/id.js";

export function createGmailOAuthRoutes(options: {
  getPorts: (env: unknown) => StoragePorts;
  getClientId: (env: unknown) => string;
  getClientSecret: (env: unknown) => string;
  getEncryptionKey: (env: unknown) => string;
  getOperatorEmail: (env: unknown) => string;
}) {
  const router = new Hono();

  router.get("/start", async (c) => {
    const clientId = options.getClientId(c.env);
    if (!clientId) return c.json({ error: "GOOGLE_OAUTH_CLIENT_ID not configured" }, 500);

    const origin = new URL(c.req.url).origin;
    const redirectUri = `${origin}/api/oauth/gmail/callback`;
    const state = newToken(24);
    const url = buildGmailOAuthStartUrl({ clientId, redirectUri, state });

    c.header(
      "Set-Cookie",
      `mag_oauth_state=${state}; Path=/api/oauth/gmail; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
    );
    return c.redirect(url, 302);
  });

  router.get("/callback", async (c) => {
    const code = c.req.query("code");
    if (!code) return c.json({ error: "Missing OAuth code" }, 400);

    const origin = new URL(c.req.url).origin;
    const redirectUri = `${origin}/api/oauth/gmail/callback`;

    const tokens = await exchangeGmailOAuthCode({
      code,
      clientId: options.getClientId(c.env),
      clientSecret: options.getClientSecret(c.env),
      redirectUri,
    });

    const profileRes = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", {
      headers: { Authorization: `Bearer ${tokens.accessToken}` },
    });
    const profile = (await profileRes.json()) as {
      emailAddress?: string;
      historyId?: string;
    };

    const ports = options.getPorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(options.getOperatorEmail(c.env));
    const senderEmail = (profile.emailAddress ?? op.email).toLowerCase();
    const accountType = senderEmail.endsWith("@gmail.com") ? "gmail_consumer" : "google_workspace";
    const encKey = options.getEncryptionKey(c.env);

    const todayLocal = new Intl.DateTimeFormat("en-CA", { timeZone: op.timezone }).format(new Date());

    await ports.oauth.upsertConnection({
      operatorId: op.id,
      provider: "gmail",
      senderEmail,
      senderName: op.displayName,
      accountType,
      scopes: [...GMAIL_OAUTH_SCOPES],
      accessTokenEnc: await encryptSecret(tokens.accessToken, encKey),
      refreshTokenEnc: await encryptSecret(tokens.refreshToken, encKey),
      tokenExpiresAt: new Date(Date.now() + tokens.expiresInSec * 1000).toISOString(),
      gmailHistoryId: profile.historyId ?? null,
      status: "connected",
      dailySentResetDate: todayLocal,
    });

    return c.redirect("/#/settings?gmail=connected", 302);
  });

  router.get("/status", async (c) => {
    const ports = options.getPorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(options.getOperatorEmail(c.env));
    const conns = await ports.oauth.listByOperator(op.id);
    return c.json({
      connections: conns.map((cn) => ({
        id: cn.id,
        senderEmail: cn.senderEmail,
        accountType: cn.accountType,
        status: cn.status,
        scopes: cn.scopes,
        dailySentCount: cn.dailySentCount,
        lastSyncedAt: cn.lastSyncedAt,
      })),
    });
  });

  return router;
}
