import { Hono } from "hono";
import { transitionLeadState } from "../../core/lifecycle/lead-state-machine.js";
import type { StoragePorts } from "../../core/ports/repositories.js";

// Pre-compiled 43-byte 1x1 transparent GIF
const TRANSPARENT_GIF_1X1 = new Uint8Array([
  71, 73, 70, 56, 57, 97, 1, 0, 1, 0, 128, 0, 0, 255, 255, 255, 0, 0, 0, 33, 249, 4, 1, 0, 0,
  0, 0, 44, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 68, 1, 0, 59,
]);

const SCANNER_UA_RE = /(barracuda|mimecast|proofpoint|slackbot|discordbot|headlesschrome)/i;
const IMAGE_PROXY_UA_RE = /(googleimageproxy|ggpht\.com|applewebkit.*icloud|mpp)/i;

async function hashIpDaily(ip: string, salt: string): Promise<string> {
  const day = new Date().toISOString().slice(0, 10);
  const data = new TextEncoder().encode(`${ip}:${day}:${salt}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 24);
}

function toB64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64Url(str: string): Uint8Array<ArrayBuffer> {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  const bin = atob(padded);
  const buf = new ArrayBuffer(bin.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export interface UnsubscribePayload {
  leadId: string;
  contactId: string;
  email: string;
  operatorId: string;
  exp?: number;
}

export async function createSignedUnsubscribeToken(
  payload: UnsubscribePayload,
  secret: string,
): Promise<string> {
  const body = {
    ...payload,
    exp: payload.exp ?? Date.now() + 365 * 24 * 60 * 60 * 1000,
  };
  const bodyB64 = toB64Url(new TextEncoder().encode(JSON.stringify(body)));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(bodyB64));
  return `${bodyB64}.${toB64Url(new Uint8Array(sig))}`;
}

async function verifySingleUnsubscribeSecret(
  bodyB64: string,
  sigB64: string,
  secret: string,
): Promise<boolean> {
  const cleanSecret = secret.trim();
  if (!cleanSecret) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(cleanSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  return crypto.subtle.verify(
    "HMAC",
    key,
    fromB64Url(sigB64),
    new TextEncoder().encode(bodyB64),
  );
}

export async function verifySignedUnsubscribeToken(
  token: string,
  secret: string,
  previousSecret?: string,
): Promise<UnsubscribePayload | null> {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [bodyB64, sigB64] = parts as [string, string];
  try {
    let valid = await verifySingleUnsubscribeSecret(bodyB64, sigB64, secret);
    if (!valid && previousSecret?.trim()) {
      valid = await verifySingleUnsubscribeSecret(bodyB64, sigB64, previousSecret);
    }
    if (!valid) return null;
    const parsed = JSON.parse(new TextDecoder().decode(fromB64Url(bodyB64))) as UnsubscribePayload;
    if (parsed.exp && Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function createTrackingPixelRoutes(options: {
  getPorts: (env: unknown) => StoragePorts;
  getIpSalt: (env: unknown) => string;
}) {
  const router = new Hono();

  router.get("/:tokenParam", async (c) => {
    const rawParam = c.req.param("tokenParam");
    const token = rawParam.replace(/\.gif$/i, "");

    const recordHit = async () => {
      try {
        const ports = options.getPorts(c.env);
        const oe = await ports.outreach.getByTrackingToken(token);
        if (!oe) return;

        const ua = c.req.header("user-agent") ?? "";
        const clientIp =
          c.req.header("cf-connecting-ip") ?? c.req.header("x-forwarded-for") ?? "unknown";
        const ipHash = await hashIpDaily(clientIp, options.getIpSalt(c.env));
        const nowIso = new Date().toISOString();

        // Drafts-Only Guard: ignore hits while draft is still unsent in operator's Gmail
        if (!oe.sentAt) {
          await ports.outreach.recordEvent({
            outreachEmailId: oe.id,
            leadId: oe.leadId,
            auditId: oe.auditId,
            eventType: "pixel_preview_ignored",
            userAgent: ua.slice(0, 200),
            ipHash,
            metadataJson: JSON.stringify({ reason: "unsent_draft" }),
          });
          return;
        }

        const elapsedMs = Date.now() - Date.parse(oe.sentAt);
        const isImmediateOrScanner = elapsedMs < 12_000 || SCANNER_UA_RE.test(ua);
        const viaImageProxy = IMAGE_PROXY_UA_RE.test(ua);
        const isProxyOrBot = isImmediateOrScanner || viaImageProxy;

        const eventType = isProxyOrBot
          ? "pixel_open_proxy_or_bot"
          : "pixel_open_likely_human";

        await ports.outreach.recordEvent({
          outreachEmailId: oe.id,
          leadId: oe.leadId,
          auditId: oe.auditId,
          eventType,
          userAgent: ua.slice(0, 200),
          ipHash,
          metadataJson: JSON.stringify({
            elapsedMs,
            viaImageProxy,
          }),
        });

        await ports.outreach.updateOutreachEmail(oe.id, {
          firstOpenedAt: oe.firstOpenedAt ?? nowIso,
          lastOpenedAt: nowIso,
          openCount: oe.openCount + 1,
          humanLikelyOpenCount: oe.humanLikelyOpenCount + (isProxyOrBot ? 0 : 1),
        });
      } catch {
        // Non-fatal: pixel response must always succeed
      }
    };

    let execCtx: { waitUntil(p: Promise<unknown>): void } | undefined;
    try {
      execCtx = (c as unknown as { executionCtx?: { waitUntil(p: Promise<unknown>): void } })
        .executionCtx;
    } catch {
      execCtx = undefined;
    }
    if (execCtx?.waitUntil) {
      execCtx.waitUntil(recordHit());
    } else {
      await recordHit();
    }

    return c.body(TRANSPARENT_GIF_1X1, 200, {
      "Content-Type": "image/gif",
      "Content-Length": "43",
      "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
      Pragma: "no-cache",
      Expires: "0",
    });
  });

  return router;
}

function escapeHtml(value: unknown): string {
  if (value == null) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const UNSUB_SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

async function executeUnsubscribe(
  ports: StoragePorts,
  params: {
    operatorId: string;
    leadId: string;
    email: string;
    outreachEmailId: string | null;
  },
): Promise<string> {
  await ports.suppression.add(params.operatorId, {
    entryType: "email",
    value: params.email.toLowerCase(),
    reason: "unsubscribed",
    sourceOutreachEmailId: params.outreachEmailId,
  });
  await ports.outreach.haltLeadPendingEmails(params.leadId);
  await transitionLeadState(ports, {
    leadId: params.leadId,
    toState: "unsubscribed",
  }).catch((err) => {
    console.warn(
      "[unsub] transitionLeadState skipped:",
      err instanceof Error ? err.message : String(err),
    );
  });
  await ports.outreach.recordEvent({
    outreachEmailId: params.outreachEmailId,
    leadId: params.leadId,
    auditId: null,
    eventType: "unsubscribed",
    userAgent: null,
    ipHash: null,
    metadataJson: JSON.stringify({ email: params.email }),
  });
  const safeEmail = escapeHtml(params.email);
  return `<!doctype html><html><body style="font-family:system-ui;max-width:520px;margin:60px auto;padding:20px;"><h2>You are unsubscribed</h2><p>${safeEmail} has been removed from all future follow-ups.</p></body></html>`;
}

function renderConfirmUnsubscribeHtml(email: string, actionUrl: string): string {
  const safeEmail = escapeHtml(email);
  const safeAction = escapeHtml(actionUrl);
  return `<!doctype html><html><body style="font-family:system-ui;max-width:520px;margin:60px auto;padding:20px;"><h2>Confirm unsubscribe</h2><p>Remove <strong>${safeEmail}</strong> from all future follow-ups?</p><form method="POST" action="${safeAction}"><button type="submit" style="padding:10px 18px;font-size:15px;cursor:pointer;">Confirm unsubscribe</button></form></body></html>`;
}

export function createUnsubscribeRoutes(options: {
  getPorts: (env: unknown) => StoragePorts;
  getSecret: (env: unknown) => string;
  getPreviousSecret?: (env: unknown) => string;
}) {
  const router = new Hono();

  router.get("/:signedToken", async (c) => {
    const token = c.req.param("signedToken");
    const payload = await verifySignedUnsubscribeToken(
      token,
      options.getSecret(c.env),
      options.getPreviousSecret?.(c.env),
    );
    if (!payload) {
      return c.text("Invalid or expired unsubscribe link.", 400, UNSUB_SECURITY_HEADERS);
    }

    return c.html(
      renderConfirmUnsubscribeHtml(payload.email, `/unsubscribe/${encodeURIComponent(token)}`),
      200,
      UNSUB_SECURITY_HEADERS,
    );
  });

  router.post("/:signedToken", async (c) => {
    const token = c.req.param("signedToken");
    const payload = await verifySignedUnsubscribeToken(
      token,
      options.getSecret(c.env),
      options.getPreviousSecret?.(c.env),
    );
    if (!payload) {
      return c.text("Invalid or expired unsubscribe link.", 400, UNSUB_SECURITY_HEADERS);
    }

    const ports = options.getPorts(c.env);
    const html = await executeUnsubscribe(ports, {
      operatorId: payload.operatorId,
      leadId: payload.leadId,
      email: payload.email,
      outreachEmailId: null,
    });
    return c.html(html, 200, UNSUB_SECURITY_HEADERS);
  });

  return router;
}

export function createShortUnsubscribeRoutes(options: {
  getPorts: (env: unknown) => StoragePorts;
}) {
  const router = new Hono();

  async function resolveTokenTarget(ports: StoragePorts, token: string) {
    const emailRow = await ports.outreach.getByTrackingToken(token);
    if (!emailRow) return null;
    const [lead, contacts] = await Promise.all([
      ports.leads.getById(emailRow.leadId),
      ports.leads.listContacts(emailRow.leadId),
    ]);
    const contact = contacts.find((ct) => ct.id === emailRow.contactId) ?? contacts[0];
    if (!lead || !contact?.email) return null;
    return {
      operatorId: lead.operatorId,
      leadId: lead.id,
      email: contact.email,
      outreachEmailId: emailRow.id,
    };
  }

  router.get("/:token", async (c) => {
    const token = c.req.param("token");
    if (!token || token.length > 128) {
      return c.text("Invalid or expired unsubscribe link.", 400, UNSUB_SECURITY_HEADERS);
    }
    const ports = options.getPorts(c.env);
    const target = await resolveTokenTarget(ports, token);
    if (!target) {
      return c.text("Invalid or expired unsubscribe link.", 400, UNSUB_SECURITY_HEADERS);
    }
    return c.html(
      renderConfirmUnsubscribeHtml(target.email, `/u/${encodeURIComponent(token)}`),
      200,
      UNSUB_SECURITY_HEADERS,
    );
  });

  router.post("/:token", async (c) => {
    const token = c.req.param("token");
    if (!token || token.length > 128) {
      return c.text("Invalid or expired unsubscribe link.", 400, UNSUB_SECURITY_HEADERS);
    }
    const ports = options.getPorts(c.env);
    const target = await resolveTokenTarget(ports, token);
    if (!target) {
      return c.text("Invalid or expired unsubscribe link.", 400, UNSUB_SECURITY_HEADERS);
    }
    const html = await executeUnsubscribe(ports, target);
    return c.html(html, 200, UNSUB_SECURITY_HEADERS);
  });

  return router;
}
