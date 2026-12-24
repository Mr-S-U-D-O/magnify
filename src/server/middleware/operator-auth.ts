import type { MiddlewareHandler } from "hono";

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(str: string): Uint8Array<ArrayBuffer> {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  const bin = atob(padded);
  const buf = new ArrayBuffer(bin.length);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

/**
 * Signs an arbitrary JSON payload with HMAC-SHA256 (`<b64url>.<sig>`).
 */
export async function signHmacJson<T>(payload: T, secret: string): Promise<string> {
  const cleanSecret = secret.trim();
  const payloadB64 = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await importHmacKey(cleanSecret);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadB64));
  return `${payloadB64}.${toBase64Url(new Uint8Array(sig))}`;
}

/**
 * Verifies an HMAC-SHA256 signed JSON token produced by `signHmacJson()`.
 */
export async function verifyHmacJson<T>(token: string | undefined, secret: string): Promise<T | null> {
  const cleanSecret = secret.trim();
  if (!token || !cleanSecret) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts as [string, string];

  try {
    const key = await importHmacKey(cleanSecret);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      fromBase64Url(sigB64),
      new TextEncoder().encode(payloadB64),
    );
    if (!valid) return null;
    return JSON.parse(new TextDecoder().decode(fromBase64Url(payloadB64))) as T;
  } catch {
    return null;
  }
}

export async function createSessionCookieValue(
  email: string,
  secret: string,
  ttlMs = SESSION_TTL_MS,
): Promise<string> {
  return signHmacJson(
    {
      email: email.trim().toLowerCase(),
      exp: Date.now() + ttlMs,
    },
    secret,
  );
}

export async function verifySessionCookieValue(
  cookieVal: string | undefined,
  secret: string,
  previousSecret?: string,
): Promise<{ email: string; exp: number } | null> {
  let parsed = await verifyHmacJson<{ email?: string; exp?: number }>(cookieVal, secret);
  if (!parsed && previousSecret?.trim()) {
    parsed = await verifyHmacJson<{ email?: string; exp?: number }>(
      cookieVal,
      previousSecret.trim(),
    );
  }
  if (!parsed || !parsed.email || typeof parsed.exp !== "number" || Date.now() > parsed.exp) {
    return null;
  }
  return { email: parsed.email.toLowerCase(), exp: parsed.exp };
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return out;
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function renderOperatorSignInHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Sign in — Magnify</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #F7F8FA;
      color: #03192A;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      padding: 24px;
    }
    .card {
      width: 100%;
      max-width: 400px;
      background: #FFFFFF;
      border: 1px solid rgba(3, 25, 42, 0.08);
      border-radius: 16px;
      padding: 32px 28px;
    }
    .brand {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-size: 14px;
      font-weight: 600;
      color: #03192A;
      margin-bottom: 20px;
    }
    .dot {
      width: 10px;
      height: 10px;
      border-radius: 3px;
      background: #FE8C08;
    }
    h1 {
      margin: 0 0 8px;
      font-size: 20px;
      font-weight: 600;
      line-height: 1.3;
    }
    p {
      margin: 0 0 24px;
      font-size: 14px;
      line-height: 1.5;
      color: #475569;
    }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      padding: 11px 16px;
      border-radius: 10px;
      background: #03192A;
      color: #FFFFFF;
      font-size: 14px;
      font-weight: 500;
      text-decoration: none;
      transition: background 140ms ease;
    }
    .btn:hover { background: #0B2A45; }
  </style>
</head>
<body>
  <main class="card">
    <div class="brand"><span class="dot" aria-hidden="true"></span><span>Magnify</span></div>
    <h1>Operator sign in</h1>
    <p>Sign in with your authorized Google operator account to access the Magnify command center.</p>
    <a class="btn" href="/auth/google/login">Sign in with Google</a>
  </main>
</body>
</html>`;
}

const PUBLIC_PREFIXES = ["/t/o/", "/r/", "/u/", "/unsubscribe/", "/auth/google/"];
const INTERNAL_RUNNER_PREFIX = "/api/internal/jobs/";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export interface OperatorAuthConfig {
  getOperatorEmail: (env: unknown) => string;
  getSessionSecret: (env: unknown) => string;
  getPreviousSessionSecret?: (env: unknown) => string;
  allowLoopbackBypass?: boolean;
}

export function createOperatorAuthMiddleware(config: OperatorAuthConfig): MiddlewareHandler {
  return async (c, next) => {
    const reqUrl = new URL(c.req.url);
    const pathname = reqUrl.pathname;

    if (
      PUBLIC_PREFIXES.some((p) => pathname.startsWith(p)) ||
      pathname.startsWith(INTERNAL_RUNNER_PREFIX)
    ) {
      return next();
    }

    const isLoopback = reqUrl.hostname === "127.0.0.1" || reqUrl.hostname === "localhost";
    if (config.allowLoopbackBypass && isLoopback) {
      return next();
    }

    const cookies = parseCookies(c.req.header("cookie"));
    const session = await verifySessionCookieValue(
      cookies["mag_session"],
      config.getSessionSecret(c.env).trim(),
      config.getPreviousSessionSecret?.(c.env)?.trim(),
    );
    if (!session) {
      const accept = c.req.header("accept") ?? "";
      const isHtmlBrowserReq =
        c.req.method.toUpperCase() === "GET" &&
        !pathname.startsWith("/api/") &&
        (pathname === "/" || accept.includes("text/html"));

      if (!isLoopback && isHtmlBrowserReq) {
        c.header("Cache-Control", "no-store");
        return c.html(renderOperatorSignInHtml(), 401);
      }
      return c.json({ error: "Authentication required" }, 401);
    }

    const expectedEmail = config.getOperatorEmail(c.env).trim().toLowerCase();
    if (!expectedEmail || session.email !== expectedEmail) {
      return c.json({ error: "Forbidden: operator email mismatch" }, 403);
    }

    if (!SAFE_METHODS.has(c.req.method.toUpperCase())) {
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
    }

    return next();
  };
}
