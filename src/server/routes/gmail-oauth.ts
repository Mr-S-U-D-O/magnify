import { Hono } from "hono";
import type { StoragePorts } from "../../core/ports/repositories.js";
import { decryptSecret, encryptSecret } from "../../outreach/crypto-vault.js";
import {
  buildGmailOAuthStartUrl,
  exchangeGmailOAuthCode,
  fetchWithAbortTimeout,
  generatePkcePair,
  GMAIL_OAUTH_SCOPES,
} from "../../outreach/gmail-oauth.js";
import { newToken } from "../../utils/id.js";
import {
  parseCookies,
  signHmacJson,
  timingSafeEqualStrings,
  verifyHmacJson,
} from "../middleware/operator-auth.js";

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

interface GmailOAuthStateCookie {
  state: string;
  codeVerifier: string;
  exp: number;
}

function isHttpsRequest(reqUrl: string, forwardedProto?: string): boolean {
  if (forwardedProto?.toLowerCase() === "https") return true;
  return new URL(reqUrl).protocol === "https:";
}

function formatStateCookie(value: string, maxAgeSec: number, secure: boolean): string {
  return `mag_oauth_state=${value}; Path=/api/oauth/gmail; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? "; Secure" : ""}`;
}

export function createGmailOAuthRoutes(options: {
  getPorts: (env: unknown) => StoragePorts;
  getClientId: (env: unknown) => string;
  getClientSecret: (env: unknown) => string;
  getEncryptionKey: (env: unknown) => string;
  getOperatorEmail: (env: unknown) => string;
  getSessionSecret?: (env: unknown) => string;
  fetchFn?: typeof fetch;
}) {
  const router = new Hono();

  const resolveCookieSecret = (env: unknown): string =>
    options.getSessionSecret?.(env)?.trim() ||
    options.getEncryptionKey(env)?.trim() ||
    options.getClientSecret(env)?.trim() ||
    "";

  router.get("/start", async (c) => {
    const clientId = options.getClientId(c.env);
    if (!clientId) {
      console.error("[Gmail OAuth ERROR] Cannot start Gmail sign-in: GOOGLE_OAUTH_CLIENT_ID is missing in .env");
      return c.redirect("/#/settings?gmail_error=" + encodeURIComponent("GOOGLE_OAUTH_CLIENT_ID is missing in .env"), 302);
    }

    const cookieSecret = resolveCookieSecret(c.env);
    if (!cookieSecret) {
      console.error("[Gmail OAuth ERROR] Cannot sign OAuth state cookie: missing session/encryption/client secret");
      return c.redirect("/#/settings?gmail_error=" + encodeURIComponent("OAuth signing secret is missing"), 302);
    }

    const reqUrl = new URL(c.req.url);
    const redirectUri = `${reqUrl.origin}/api/oauth/gmail/callback`;
    console.log(`[Gmail OAuth] Starting Gmail sign-in flow (redirect URI: ${redirectUri})`);

    const state = newToken(24);
    const pkce = await generatePkcePair();
    const url = buildGmailOAuthStartUrl({
      clientId,
      redirectUri,
      state,
      codeChallenge: pkce.codeChallenge,
      codeChallengeMethod: pkce.method,
    });

    const signedState = await signHmacJson<GmailOAuthStateCookie>(
      { state, codeVerifier: pkce.codeVerifier, exp: Date.now() + OAUTH_STATE_TTL_MS },
      cookieSecret,
    );
    const secure = isHttpsRequest(c.req.url, c.req.header("x-forwarded-proto"));

    c.header("Set-Cookie", formatStateCookie(signedState, 600, secure));
    return c.redirect(url, 302);
  });

  router.get("/callback", async (c) => {
    const secure = isHttpsRequest(c.req.url, c.req.header("x-forwarded-proto"));
    const clearCookie = () => {
      c.header("Set-Cookie", formatStateCookie("", 0, secure));
    };

    const oauthErr = c.req.query("error");
    if (oauthErr) {
      clearCookie();
      const msg =
        oauthErr === "access_denied"
          ? "Google sign-in was cancelled or blocked. Make sure your Gmail is listed under Audience -> Test users (or the app is Published)."
          : `Google returned an OAuth error: ${oauthErr}`;
      console.error(`[Gmail OAuth ERROR] ${msg}`);
      return c.redirect(`/#/settings?gmail_error=${encodeURIComponent(msg)}`, 302);
    }

    const queryState = c.req.query("state") ?? "";
    const cookies = parseCookies(c.req.header("cookie"));
    const cookieSecret = resolveCookieSecret(c.env);
    const statePayload = await verifyHmacJson<GmailOAuthStateCookie>(
      cookies["mag_oauth_state"],
      cookieSecret,
    );

    if (
      !queryState ||
      !statePayload ||
      typeof statePayload.exp !== "number" ||
      Date.now() > statePayload.exp ||
      typeof statePayload.state !== "string" ||
      typeof statePayload.codeVerifier !== "string" ||
      !timingSafeEqualStrings(statePayload.state, queryState)
    ) {
      clearCookie();
      console.error("[Gmail OAuth ERROR] OAuth state missing, expired, or mismatched.");
      return c.json({ error: "Invalid or missing OAuth state" }, 400);
    }

    clearCookie();

    const code = c.req.query("code");
    if (!code) {
      const msg = "Google did not return an authorization code. Please try connecting again.";
      console.error(`[Gmail OAuth ERROR] ${msg}`);
      return c.redirect(`/#/settings?gmail_error=${encodeURIComponent(msg)}`, 302);
    }

    try {
      const origin = new URL(c.req.url).origin;
      const redirectUri = `${origin}/api/oauth/gmail/callback`;
      const clientId = options.getClientId(c.env);
      const clientSecret = options.getClientSecret(c.env);
      const encKey = options.getEncryptionKey(c.env);
      const fetchFn = options.fetchFn ?? globalThis.fetch;

      if (!clientId || !clientSecret) {
        throw new Error("GOOGLE_OAUTH_CLIENT_ID or GOOGLE_OAUTH_CLIENT_SECRET is missing in .env");
      }
      if (!encKey) {
        throw new Error("TOKEN_ENCRYPTION_KEY is missing in .env — cannot encrypt Gmail tokens");
      }

      console.log("[Gmail OAuth] Exchanging Google authorization code for tokens...");
      const tokens = await exchangeGmailOAuthCode({
        code,
        clientId,
        clientSecret,
        redirectUri,
        codeVerifier: statePayload.codeVerifier,
        fetchFn,
      });

      const profileRes = await fetchWithAbortTimeout(
        "https://gmail.googleapis.com/gmail/v1/users/me/profile",
        {
          headers: { Authorization: `Bearer ${tokens.accessToken}` },
        },
        15_000,
        fetchFn,
      );
      if (!profileRes.ok) {
        const errTxt = await profileRes.text();
        throw new Error(
          `Could not read Gmail profile (${profileRes.status}). Make sure Gmail API is enabled in Google Cloud Console. Details: ${errTxt.slice(0, 180)}`,
        );
      }
      const profile = (await profileRes.json().catch(() => null)) as {
        emailAddress?: string;
        historyId?: string;
      } | null;

      const ports = options.getPorts(c.env);
      const op = await ports.operators.ensureDefaultOperator(options.getOperatorEmail(c.env));
      const senderEmail = (profile?.emailAddress ?? op.email).toLowerCase();
      const accountType =
        senderEmail.endsWith("@gmail.com") || senderEmail.endsWith("@googlemail.com")
          ? "gmail_consumer"
          : "google_workspace";
      const todayLocal = new Intl.DateTimeFormat("en-CA", { timeZone: op.timezone }).format(new Date());
      const aad = `${op.id}:${senderEmail}`;

      await ports.oauth.upsertConnection({
        operatorId: op.id,
        provider: "gmail",
        senderEmail,
        senderName: op.displayName,
        accountType,
        scopes: [...GMAIL_OAUTH_SCOPES],
        accessTokenEnc: await encryptSecret(tokens.accessToken, encKey, aad),
        refreshTokenEnc: await encryptSecret(tokens.refreshToken, encKey, aad),
        tokenExpiresAt: new Date(Date.now() + tokens.expiresInSec * 1000).toISOString(),
        gmailHistoryId: profile?.historyId ?? null,
        status: "connected",
        dailySentResetDate: todayLocal,
      });

      console.log(`[Gmail OAuth] Connected Gmail account: ${senderEmail} (${accountType})`);
      return c.redirect(`/#/settings?gmail=connected&email=${encodeURIComponent(senderEmail)}`, 302);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[Gmail OAuth ERROR] Failed to connect Gmail: ${msg}`);
      return c.redirect(`/#/settings?gmail_error=${encodeURIComponent(msg)}`, 302);
    }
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

  router.post("/disconnect", async (c) => {
    const ports = options.getPorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(options.getOperatorEmail(c.env));
    const body = (await c.req.json().catch(() => ({}))) as { connectionId?: string };
    const conns = await ports.oauth.listByOperator(op.id);
    const target = body.connectionId
      ? conns.find((cn) => cn.id === body.connectionId)
      : conns.find((cn) => cn.status === "connected") ?? conns[0];

    if (!target) {
      return c.json({ ok: true, disconnectedId: null });
    }

    const encKey = options.getEncryptionKey(c.env);
    const fetchFn = options.fetchFn ?? globalThis.fetch;
    if (encKey && target.refreshTokenEnc) {
      try {
        const aad = `${target.operatorId}:${target.senderEmail}`;
        const refreshToken = await decryptSecret(target.refreshTokenEnc, encKey, aad);
        if (refreshToken) {
          await fetchWithAbortTimeout(
            "https://oauth2.googleapis.com/revoke",
            {
              method: "POST",
              headers: { "Content-Type": "application/x-www-form-urlencoded" },
              body: new URLSearchParams({ token: refreshToken }).toString(),
            },
            8_000,
            fetchFn,
          );
        }
      } catch (err) {
        console.warn(
          `[Gmail OAuth WARN] Best-effort token revoke failed for ${target.senderEmail}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    await ports.oauth.update(target.id, {
      status: "revoked",
      accessTokenEnc: "",
      refreshTokenEnc: "",
    });
    return c.json({ ok: true, disconnectedId: target.id });
  });

  return router;
}
