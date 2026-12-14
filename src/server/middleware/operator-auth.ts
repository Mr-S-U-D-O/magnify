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

export async function createSessionCookieValue(
  email: string,
  secret: string,
  ttlMs = SESSION_TTL_MS,
): Promise<string> {
  const payload = JSON.stringify({
    email: email.trim().toLowerCase(),
    exp: Date.now() + ttlMs,
  });
  const payloadB64 = toBase64Url(new TextEncoder().encode(payload));
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadB64));
  return `${payloadB64}.${toBase64Url(new Uint8Array(sig))}`;
}

export async function verifySessionCookieValue(
  cookieVal: string | undefined,
  secret: string,
): Promise<{ email: string; exp: number } | null> {
  if (!cookieVal || !secret) return null;
  const parts = cookieVal.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts as [string, string];

  try {
    const key = await importHmacKey(secret);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      fromBase64Url(sigB64),
      new TextEncoder().encode(payloadB64),
    );
    if (!valid) return null;
    const parsed = JSON.parse(new TextDecoder().decode(fromBase64Url(payloadB64))) as {
      email?: string;
      exp?: number;
    };
    if (!parsed.email || typeof parsed.exp !== "number" || Date.now() > parsed.exp) {
      return null;
    }
    return { email: parsed.email.toLowerCase(), exp: parsed.exp };
  } catch {
    return null;
  }
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return out;
}

const PUBLIC_PREFIXES = ["/t/o/", "/r/", "/unsubscribe/", "/auth/google/"];
const INTERNAL_RUNNER_PREFIX = "/api/internal/jobs/";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export interface OperatorAuthConfig {
  getOperatorEmail: (env: unknown) => string;
  getSessionSecret: (env: unknown) => string;
  allowLoopbackBypass?: boolean;
}

export function createOperatorAuthMiddleware(config: OperatorAuthConfig): MiddlewareHandler {
  return async (c, next) => {
    const pathname = new URL(c.req.url).pathname;

    if (
      PUBLIC_PREFIXES.some((p) => pathname.startsWith(p)) ||
      pathname.startsWith(INTERNAL_RUNNER_PREFIX)
    ) {
      return next();
    }

    const reqUrl = new URL(c.req.url);
    if (
      config.allowLoopbackBypass &&
      (reqUrl.hostname === "127.0.0.1" || reqUrl.hostname === "localhost")
    ) {
      return next();
    }

    const cookies = parseCookies(c.req.header("cookie"));
    const session = await verifySessionCookieValue(
      cookies["mag_session"],
      config.getSessionSecret(c.env),
    );
    if (!session) {
      return c.json({ error: "Authentication required" }, 401);
    }

    const expectedEmail = config.getOperatorEmail(c.env).trim().toLowerCase();
    if (!expectedEmail || session.email !== expectedEmail) {
      return c.json({ error: "Forbidden: operator email mismatch" }, 403);
    }

    if (!SAFE_METHODS.has(c.req.method.toUpperCase())) {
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
