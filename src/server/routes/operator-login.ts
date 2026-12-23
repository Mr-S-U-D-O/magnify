import { Hono } from "hono";
import { generatePkcePair } from "../../outreach/gmail-oauth.js";
import { newToken } from "../../utils/id.js";
import {
  createSessionCookieValue,
  parseCookies,
  signHmacJson,
  timingSafeEqualStrings,
  verifyHmacJson,
} from "../middleware/operator-auth.js";

const LOGIN_STATE_TTL_MS = 10 * 60 * 1000;
const SESSION_MAX_AGE_SEC = 7 * 24 * 60 * 60;

interface OperatorLoginStateCookie {
  state: string;
  codeVerifier: string;
  exp: number;
}

export interface OperatorLoginConfig {
  getOperatorEmail: (env: unknown) => string;
  getSessionSecret: (env: unknown) => string;
  getClientId: (env: unknown) => string;
  getClientSecret: (env: unknown) => string;
  fetchFn?: typeof fetch;
}

function isHttpsRequest(reqUrl: string, forwardedProto?: string): boolean {
  if (forwardedProto?.toLowerCase() === "https") return true;
  return new URL(reqUrl).protocol === "https:";
}

function formatLoginStateCookie(value: string, maxAgeSec: number, secure: boolean): string {
  return `mag_login_state=${value}; Path=/auth/google; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? "; Secure" : ""}`;
}

function formatSessionCookie(value: string, maxAgeSec: number, secure: boolean): string {
  return `mag_session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? "; Secure" : ""}`;
}

export function createOperatorLoginRoutes(config: OperatorLoginConfig) {
  const router = new Hono();

  router.get("/login", async (c) => {
    const clientId = config.getClientId(c.env).trim();
    const sessionSecret = config.getSessionSecret(c.env).trim();
    const operatorEmail = config.getOperatorEmail(c.env).trim().toLowerCase();

    if (!clientId || !sessionSecret) {
      return c.json(
        { error: "Operator Google login is not configured (missing client ID or session secret)" },
        500,
      );
    }

    const reqUrl = new URL(c.req.url);
    const redirectUri = `${reqUrl.origin}/auth/google/callback`;
    const state = newToken(24);
    const pkce = await generatePkcePair();

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "openid email profile",
      state,
      code_challenge: pkce.codeChallenge,
      code_challenge_method: pkce.method,
      prompt: "select_account",
    });
    if (operatorEmail) {
      params.set("login_hint", operatorEmail);
    }

    const signedState = await signHmacJson<OperatorLoginStateCookie>(
      { state, codeVerifier: pkce.codeVerifier, exp: Date.now() + LOGIN_STATE_TTL_MS },
      sessionSecret,
    );
    const secure = isHttpsRequest(c.req.url, c.req.header("x-forwarded-proto"));

    c.header("Set-Cookie", formatLoginStateCookie(signedState, 600, secure));
    return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`, 302);
  });

  router.get("/callback", async (c) => {
    const secure = isHttpsRequest(c.req.url, c.req.header("x-forwarded-proto"));
    const clearLoginStateCookie = () => {
      c.header("Set-Cookie", formatLoginStateCookie("", 0, secure));
    };

    const oauthErr = c.req.query("error");
    if (oauthErr) {
      clearLoginStateCookie();
      return c.json({ error: `Google sign-in error: ${oauthErr}` }, 401);
    }

    const queryState = c.req.query("state") ?? "";
    const code = c.req.query("code") ?? "";
    const sessionSecret = config.getSessionSecret(c.env).trim();
    const cookies = parseCookies(c.req.header("cookie"));
    const statePayload = await verifyHmacJson<OperatorLoginStateCookie>(
      cookies["mag_login_state"],
      sessionSecret,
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
      clearLoginStateCookie();
      return c.json({ error: "Invalid or missing OAuth state" }, 400);
    }

    clearLoginStateCookie();

    if (!code) {
      return c.json({ error: "Missing authorization code" }, 400);
    }

    const clientId = config.getClientId(c.env).trim();
    const clientSecret = config.getClientSecret(c.env).trim();
    const expectedEmail = config.getOperatorEmail(c.env).trim().toLowerCase();
    if (!clientId || !clientSecret || !sessionSecret || !expectedEmail) {
      return c.json({ error: "Operator login server configuration incomplete" }, 500);
    }

    const reqUrl = new URL(c.req.url);
    const redirectUri = `${reqUrl.origin}/auth/google/callback`;
    const fetchFn = config.fetchFn ?? globalThis.fetch;

    const tokenRes = await fetchFn("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code_verifier: statePayload.codeVerifier,
      }).toString(),
    });

    const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
      access_token?: string;
      error?: string;
    };
    if (!tokenRes.ok || !tokenJson.access_token) {
      return c.json(
        { error: `Google token exchange failed: ${tokenJson.error ?? tokenRes.status}` },
        401,
      );
    }

    const userInfoRes = await fetchFn("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    });
    if (!userInfoRes.ok) {
      return c.json({ error: `Failed to verify Google userinfo (${userInfoRes.status})` }, 401);
    }

    const userInfo = (await userInfoRes.json().catch(() => ({}))) as {
      email?: string;
      email_verified?: boolean;
    };
    const verifiedEmail = userInfo.email?.trim().toLowerCase() ?? "";
    if (!verifiedEmail || userInfo.email_verified !== true) {
      return c.json({ error: "Google account email is missing or unverified" }, 403);
    }

    if (!timingSafeEqualStrings(verifiedEmail, expectedEmail)) {
      return c.json({ error: "Forbidden: operator email mismatch" }, 403);
    }

    const sessionCookieVal = await createSessionCookieValue(verifiedEmail, sessionSecret);
    c.header("Set-Cookie", formatSessionCookie(sessionCookieVal, SESSION_MAX_AGE_SEC, secure), {
      append: true,
    });
    return c.redirect("/", 302);
  });

  router.post("/logout", (c) => {
    const reqUrl = new URL(c.req.url);
    const secFetchSite = c.req.header("sec-fetch-site")?.trim().toLowerCase();
    if (secFetchSite === "cross-site") {
      return c.json({ error: "Forbidden: cross-site request rejected" }, 403);
    }
    const origin = c.req.header("origin");
    if (origin) {
      try {
        if (new URL(origin).origin !== reqUrl.origin) {
          return c.json({ error: "Forbidden: cross-origin request rejected" }, 403);
        }
      } catch {
        return c.json({ error: "Forbidden: invalid Origin header" }, 403);
      }
    }

    const secure = isHttpsRequest(c.req.url, c.req.header("x-forwarded-proto"));
    c.header("Set-Cookie", formatSessionCookie("", 0, secure));
    const accept = c.req.header("accept") ?? "";
    if (accept.includes("text/html")) {
      return c.redirect("/", 302);
    }
    return c.json({ ok: true });
  });

  router.get("/logout", (c) => {
    c.header("Cache-Control", "no-store");
    return c.html(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow"><title>Sign out — Magnify</title></head><body style="font-family:system-ui;max-width:420px;margin:72px auto;padding:20px;"><h2>Sign out of Magnify</h2><p>Click below to sign out of your operator session.</p><form method="POST" action="/auth/google/logout"><button type="submit" style="padding:10px 18px;font-size:15px;cursor:pointer;">Sign out</button></form></body></html>`,
      200,
    );
  });

  return router;
}
