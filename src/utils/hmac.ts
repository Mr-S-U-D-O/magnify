/**
 * Edge-compatible (Web Crypto) HMAC-SHA256 signing & replay-window verification
 * for internal runner lease, heartbeat, artifact upload/download, and callback endpoints.
 * Binds timestamp, normalized HTTP method, and pathname to prevent cross-endpoint replay.
 */

const MAX_CLOCK_SKEW_SEC = 300;

function toHex(bytes: Uint8Array): string {
  let hex = "";
  for (const b of bytes) {
    hex += b.toString(16).padStart(2, "0");
  }
  return hex;
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function normalizePath(rawPath: string): string {
  const withoutQuery = rawPath.split("?")[0] ?? rawPath;
  return withoutQuery.startsWith("/") ? withoutQuery : `/${withoutQuery}`;
}

function buildMessageBytes(
  timestampSec: number,
  method: string,
  pathname: string,
  body: Uint8Array | string,
): Uint8Array<ArrayBuffer> {
  const prefix = new TextEncoder().encode(
    `${timestampSec}.${method.trim().toUpperCase()}.${normalizePath(pathname)}.`,
  );
  const bodyBytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
  const buf = new ArrayBuffer(prefix.byteLength + bodyBytes.byteLength);
  const out = new Uint8Array(buf);
  out.set(prefix, 0);
  out.set(bodyBytes, prefix.byteLength);
  return out;
}

export async function signRunnerPayload(
  secret: string,
  timestampSec: number,
  method: string,
  pathname: string,
  body: Uint8Array | string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const msg = buildMessageBytes(timestampSec, method, pathname, body);
  const sig = await crypto.subtle.sign("HMAC", key, msg);
  return toHex(new Uint8Array(sig));
}

export async function verifyRunnerSignature(
  secret: string,
  timestampSec: number,
  method: string,
  pathname: string,
  body: Uint8Array | string,
  signatureHex: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!secret || !Number.isFinite(timestampSec) || !signatureHex) return false;
  if (Math.abs(nowSec - timestampSec) > MAX_CLOCK_SKEW_SEC) return false;
  const expected = await signRunnerPayload(secret, timestampSec, method, pathname, body);
  return timingSafeEqualHex(expected, signatureHex.trim().toLowerCase());
}
