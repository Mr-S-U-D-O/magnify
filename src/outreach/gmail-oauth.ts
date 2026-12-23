import type { OAuthConnectionRecord, StoragePorts } from "../core/ports/repositories.js";
import { newToken } from "../utils/id.js";
import { decryptSecret, encryptSecret } from "./crypto-vault.js";

/**
 * Drafts-Only / Human-Sends OAuth2 Scopes:
 * `gmail.compose` allows creating drafts (`users.drafts.create`) without granting
 * unattended `gmail.send` permissions. `gmail.readonly` enables sent-detection,
 * reply triage, and DSN bounce parsing.
 */
export const GMAIL_OAUTH_SCOPES = [
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/userinfo.email",
] as const;

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Generates an RFC 7636 PKCE `code_verifier` and S256 `code_challenge` using Web Crypto.
 */
export async function generatePkcePair(): Promise<{
  codeVerifier: string;
  codeChallenge: string;
  method: "S256";
}> {
  const codeVerifier = newToken(64);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(codeVerifier));
  const codeChallenge = toBase64Url(new Uint8Array(digest));
  return { codeVerifier, codeChallenge, method: "S256" };
}

export function buildGmailOAuthStartUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge?: string;
  codeChallengeMethod?: "S256";
}): string {
  const q = new URLSearchParams({
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    response_type: "code",
    scope: GMAIL_OAUTH_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    state: params.state,
  });
  if (params.codeChallenge) {
    q.set("code_challenge", params.codeChallenge);
    q.set("code_challenge_method", params.codeChallengeMethod ?? "S256");
  }
  return `https://accounts.google.com/o/oauth2/v2/auth?${q.toString()}`;
}

export class GmailReauthRequiredError extends Error {
  readonly reauthRequired = true;
  constructor(message: string) {
    super(message);
    this.name = "GmailReauthRequiredError";
  }
}

export async function fetchWithAbortTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 15_000,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, {
      ...init,
      signal: init.signal ?? controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function exchangeGmailOAuthCode(params: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  codeVerifier?: string;
  fetchFn?: typeof fetch;
}): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresInSec: number;
}> {
  const fetchFn = params.fetchFn ?? globalThis.fetch;
  const formParams: Record<string, string> = {
    code: params.code,
    client_id: params.clientId,
    client_secret: params.clientSecret,
    redirect_uri: params.redirectUri,
    grant_type: "authorization_code",
  };
  if (params.codeVerifier) {
    formParams["code_verifier"] = params.codeVerifier;
  }

  const res = await fetchWithAbortTimeout(
    "https://oauth2.googleapis.com/token",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(formParams).toString(),
    },
    15_000,
    fetchFn,
  );
  const json = (await res.json().catch(() => null)) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
  } | null;
  if (!res.ok || !json?.access_token || !json?.refresh_token) {
    throw new Error(`Gmail OAuth code exchange failed: ${json?.error ?? res.status}`);
  }
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresInSec: json.expires_in ?? 3600,
  };
}

export async function getValidGmailAccessToken(params: {
  ports: StoragePorts;
  connection: OAuthConnectionRecord;
  encryptionKey: string;
  clientId: string;
  clientSecret: string;
  fetchFn?: typeof fetch;
}): Promise<string> {
  const { ports, connection, encryptionKey } = params;
  if (connection.status === "expired_needs_reauth" || connection.status === "revoked") {
    throw new GmailReauthRequiredError(
      "Gmail connection expired or revoked — please reconnect in Settings",
    );
  }

  const aad = `${connection.operatorId}:${connection.senderEmail}`;
  const expMs = Date.parse(connection.tokenExpiresAt);
  if (Number.isFinite(expMs) && expMs > Date.now() + 90_000) {
    return decryptSecret(connection.accessTokenEnc, encryptionKey, aad);
  }

  const refreshToken = await decryptSecret(connection.refreshTokenEnc, encryptionKey, aad);
  const fetchFn = params.fetchFn ?? globalThis.fetch;
  const res = await fetchWithAbortTimeout(
    "https://oauth2.googleapis.com/token",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: params.clientId,
        client_secret: params.clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }).toString(),
    },
    15_000,
    fetchFn,
  );

  const json = (await res.json().catch(() => null)) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
  } | null;

  if (!res.ok || !json?.access_token) {
    if (json?.error === "invalid_grant") {
      await ports.oauth.update(connection.id, { status: "expired_needs_reauth" });
      await ports.notifications.create({
        operatorId: connection.operatorId,
        kind: "reauth_needed",
        leadId: null,
        outreachEmailId: null,
        message: `Gmail token for ${connection.senderEmail} expired (invalid_grant). Reconnect in Settings.`,
      });
      throw new GmailReauthRequiredError(
        "Gmail OAuth token expired (invalid_grant) — needs reauth; please reconnect in Settings",
      );
    }
    throw new Error(`Gmail token refresh failed (${res.status}): ${json?.error ?? "unknown"}`);
  }

  const nextExp = new Date(Date.now() + (json.expires_in ?? 3600) * 1000).toISOString();
  const nextAccessEnc = await encryptSecret(json.access_token, encryptionKey, aad);
  const nextRefreshEnc = json.refresh_token
    ? await encryptSecret(json.refresh_token, encryptionKey, aad)
    : connection.refreshTokenEnc;

  await ports.oauth.update(connection.id, {
    accessTokenEnc: nextAccessEnc,
    refreshTokenEnc: nextRefreshEnc,
    tokenExpiresAt: nextExp,
    status: "connected",
  });

  return json.access_token;
}
