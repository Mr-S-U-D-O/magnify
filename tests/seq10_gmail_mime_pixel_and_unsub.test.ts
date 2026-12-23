/**
 * Sequence 10 — Gmail OAuth2 Vault (AES-256-GCM), Pure-TS MIME Draft Composer, Tracking Pixel & RFC 8058 Unsubscribe.
 * See docs/IMPLEMENTATION_PLAN.md (Sequence 10) and ADR-036.
 */
import fsSync from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import type {
  D1DatabaseLike,
  D1PreparedStatementLike,
} from "../src/adapters/cloudflare/d1-repositories.js";
import { createCloudflareStoragePorts } from "../src/adapters/cloudflare/d1-repositories.js";
import { decryptSecret, encryptSecret } from "../src/outreach/crypto-vault.js";
import {
  buildGmailOAuthStartUrl,
  getValidGmailAccessToken,
  GMAIL_OAUTH_SCOPES,
} from "../src/outreach/gmail-oauth.js";
import { composeGmailMimeMessage } from "../src/outreach/mime-composer.js";
import { createSignedUnsubscribeToken } from "../src/server/routes/tracking-and-unsub.js";
import { newUlid } from "../src/utils/id.js";
import worker from "../src/worker/index.js";

function makeTestEnv() {
  const db = new DatabaseSync(":memory:");
  const migDir = path.resolve(process.cwd(), "migrations");
  for (const file of fsSync.readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort()) {
    db.exec(fsSync.readFileSync(path.join(migDir, file), "utf-8"));
  }
  const wrapStmt = (sql: string, bound: unknown[] = []): D1PreparedStatementLike => ({
    bind: (...values: unknown[]) => wrapStmt(sql, values),
    all: async <T = Record<string, unknown>>() => ({
      results: db.prepare(sql).all(...(bound as never[])) as T[],
    }),
    first: async <T = Record<string, unknown>>() =>
      (db.prepare(sql).get(...(bound as never[])) as T | undefined) ?? null,
    run: async () => {
      const res = db.prepare(sql).run(...(bound as never[]));
      return { meta: { changes: Number(res.changes ?? 0) } };
    },
  });
  const DB: D1DatabaseLike = {
    prepare: (sql: string) => wrapStmt(sql),
    batch: async (stmts) => {
      const out: Array<{ meta?: { changes?: number } }> = [];
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const s of stmts) out.push(await s.run());
        db.exec("COMMIT");
        return out;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
  const ARTIFACTS_BUCKET = {
    put: async () => ({}),
    get: async () => null,
    list: async () => ({ objects: [] }),
    delete: async () => {},
  };
  return {
    DB,
    ARTIFACTS_BUCKET,
    OPERATOR_EMAIL: "owner@agency.co.za",
    SESSION_HMAC_SECRET: "session-secret-key-32-chars-min",
    RUNNER_CALLBACK_SECRET: "runner-callback-secret-32-chars",
    TOKEN_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  };
}

function decodeBase64Url(str: string): string {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  return Buffer.from(padded, "base64").toString("utf-8");
}

describe("Seq10 — AES-256-GCM Credential Vault & Drafts-Only OAuth2", () => {
  const keyHex = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  it("encrypts/decrypts tokens and rejects tampered ciphertext", async () => {
    const enc = await encryptSecret("refresh_tok_secret_123", keyHex);
    expect(enc.startsWith("v1:")).toBe(true);
    expect(await decryptSecret(enc, keyHex)).toBe("refresh_tok_secret_123");

    const tampered = `${enc.slice(0, -2)}AA`;
    await expect(decryptSecret(tampered, keyHex)).rejects.toThrow();
  });

  it("requests gmail.compose + gmail.readonly + userinfo.email and NEVER gmail.send", () => {
    expect(GMAIL_OAUTH_SCOPES).toContain("https://www.googleapis.com/auth/gmail.compose");
    expect(GMAIL_OAUTH_SCOPES).toContain("https://www.googleapis.com/auth/gmail.readonly");
    expect(GMAIL_OAUTH_SCOPES.some((s) => s.includes("gmail.send"))).toBe(false);

    const url = buildGmailOAuthStartUrl({
      clientId: "cid-123",
      redirectUri: "https://mag.workers.dev/api/oauth/gmail/callback",
      state: "st-abc",
    });
    expect(url).toContain("access_type=offline");
    expect(url).toContain("prompt=consent");
    expect(url).not.toContain("gmail.send");
  });

  it("marks connection expired_needs_reauth on invalid_grant refresh failure", async () => {
    const env = makeTestEnv();
    const ports = createCloudflareStoragePorts(env);
    const op = await ports.operators.ensureDefaultOperator(env.OPERATOR_EMAIL);
    const conn = await ports.oauth.upsertConnection({
      operatorId: op.id,
      provider: "gmail",
      senderEmail: "owner@agency.co.za",
      senderName: "Owner",
      accountType: "google_workspace",
      scopes: [...GMAIL_OAUTH_SCOPES],
      accessTokenEnc: await encryptSecret("expired_acc", env.TOKEN_ENCRYPTION_KEY),
      refreshTokenEnc: await encryptSecret("revoked_ref", env.TOKEN_ENCRYPTION_KEY),
      tokenExpiresAt: new Date(Date.now() - 60_000).toISOString(),
      dailySentResetDate: "2026-12-14",
    });

    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 }),
    );

    await expect(
      getValidGmailAccessToken({
        ports,
        connection: conn,
        encryptionKey: env.TOKEN_ENCRYPTION_KEY,
        clientId: "cid",
        clientSecret: "csec",
        fetchFn: mockFetch,
      }),
    ).rejects.toThrow(/reauth/i);

    const updated = await ports.oauth.getById(conn.id);
    expect(updated?.status).toBe("expired_needs_reauth");
  });
});

describe("Seq10 — Pure-TS MIME Draft Composer", () => {
  it("builds pure text/plain when trackOpens=false and multipart/alternative with pixel + thread headers when trackOpens=true", () => {
    const plain = composeGmailMimeMessage({
      outreachEmailId: "oe_1",
      fromName: "Mosa",
      fromEmail: "mosa@agency.co.za",
      toEmail: "thabo@macramos.co.za",
      subject: "macramos.co.za — speed note",
      bodyText: "Hi Thabo,\n\nQuick note.",
      unsubscribeUrl: "https://mag.workers.dev/unsubscribe/tok1",
      trackOpens: false,
    });
    const rawPlain = decodeBase64Url(plain.rawBase64Url);
    expect(rawPlain).toContain("Content-Type: text/plain");
    expect(rawPlain).toContain("List-Unsubscribe-Post: List-Unsubscribe=One-Click");
    expect(rawPlain).not.toContain("/t/o/");

    const tracked = composeGmailMimeMessage({
      outreachEmailId: "oe_2",
      fromName: "Mosa",
      fromEmail: "mosa@agency.co.za",
      toEmail: "thabo@macramos.co.za",
      subject: "Re: macramos.co.za — speed note",
      bodyText: "Hi Thabo,\n\nFollowing up.",
      unsubscribeUrl: "https://mag.workers.dev/unsubscribe/tok1",
      trackOpens: true,
      trackingPixelUrl: "https://mag.workers.dev/t/o/pixtok123.gif",
      inReplyToMessageId: plain.rfcMessageId,
      referencesMessageIds: [plain.rfcMessageId],
      threadId: "gmail_thread_99",
    });
    const rawTracked = decodeBase64Url(tracked.rawBase64Url);
    expect(rawTracked).toContain("Content-Type: multipart/alternative");
    const htmlB64Match = rawTracked.match(
      /Content-Type: text\/html[^\r\n]*\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)/,
    );
    expect(htmlB64Match).toBeTruthy();
    const decodedHtml = Buffer.from(htmlB64Match![1]!.replace(/\r\n/g, ""), "base64").toString(
      "utf-8",
    );
    expect(decodedHtml).toContain("https://mag.workers.dev/t/o/pixtok123.gif");
    expect(rawTracked).toContain(`In-Reply-To: ${plain.rfcMessageId}`);
    expect(tracked.threadId).toBe("gmail_thread_99");
  });
});

describe("Seq10 — Tracking Pixel Classification & RFC 8058 Unsubscribe", () => {
  it("ignores unsent draft opens, filters <12s/scanner UAs, flags proxy opens, and handles unsubscribe", async () => {
    const env = makeTestEnv();
    const ports = createCloudflareStoragePorts(env);
    const op = await ports.operators.ensureDefaultOperator(env.OPERATOR_EMAIL);
    const oauth = await ports.oauth.upsertConnection({
      operatorId: op.id,
      provider: "gmail",
      senderEmail: "owner@agency.co.za",
      senderName: "Owner",
      accountType: "google_workspace",
      scopes: [...GMAIL_OAUTH_SCOPES],
      accessTokenEnc: "e1",
      refreshTokenEnc: "e2",
      tokenExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      dailySentResetDate: "2026-12-14",
    });
    const tpl = await ports.outreach.createTemplate({
      operatorId: op.id,
      name: "T1",
      subjectTemplate: "S",
      bodyTextTemplate: "B",
    });
    const camp = await ports.outreach.createCampaign({
      operatorId: op.id,
      oauthConnectionId: oauth.id,
      name: "C1",
      trackOpens: true,
    });
    const step1 = await ports.outreach.addCampaignStep({
      campaignId: camp.id,
      stepOrder: 1,
      delayDays: 0,
      templateId: tpl.id,
    });
    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "pix.co.za",
      normalizedUrl: "https://pix.co.za",
      sourceType: "manual",
    });
    const contact = await ports.leads.addContact({
      leadId: lead.id,
      email: "lee@pix.co.za",
      emailType: "named_personal",
      verificationStatus: "syntax_mx_ok",
      isPrimary: true,
    });
    const audit = await ports.audits.create({
      leadId: lead.id,
      tier: "full_deep",
      status: "completed",
      v3HealthScore: 55,
      publicSlug: "pixslug",
    });
    await ports.audits.markReviewed(audit.id);
    await ports.leads.setLatestAudit(lead.id, audit.id, 55, "outpaced_by_faster_rivals");
    await ports.leads.update(lead.id, { lifecycleState: "in_sequence" });

    const oe = await ports.outreach.createOutreachEmail({
      campaignId: camp.id,
      stepId: step1.id,
      leadId: lead.id,
      contactId: contact.id,
      auditId: audit.id,
      oauthConnectionId: oauth.id,
      stepOrder: 1,
      status: "draft_created",
      renderedSubject: "Sub",
      renderedText: "Body",
      trackingToken: "tok_pixel_seq10_01",
    });

    // 1. Unsent draft (sentAt is null) -> pixel_preview_ignored, openCount stays 0
    const draftHit = await worker.fetch(
      new Request("https://mag.workers.dev/t/o/tok_pixel_seq10_01.gif"),
      env,
    );
    expect(draftHit.status).toBe(200);
    expect((await ports.outreach.getOutreachEmail(oe.id))?.openCount).toBe(0);

    // 2. Mark sent 3s ago + Proofpoint scanner -> pixel_open_proxy_or_bot
    await ports.outreach.updateOutreachEmail(oe.id, {
      status: "sent",
      sentAt: new Date(Date.now() - 3_000).toISOString(),
    });
    await worker.fetch(
      new Request("https://mag.workers.dev/t/o/tok_pixel_seq10_01.gif", {
        headers: { "User-Agent": "Proofpoint-URL-Defense/1.0" },
      }),
      env,
    );
    expect((await ports.outreach.getOutreachEmail(oe.id))?.humanLikelyOpenCount).toBe(0);

    // 3. Sent 60s ago + GoogleImageProxy -> pixel_open_proxy_or_bot with viaImageProxy=true (R4-11)
    await ports.outreach.updateOutreachEmail(oe.id, {
      sentAt: new Date(Date.now() - 60_000).toISOString(),
    });
    await worker.fetch(
      new Request("https://mag.workers.dev/t/o/tok_pixel_seq10_01.gif", {
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)" },
      }),
      env,
    );
    const afterProxy = await ports.outreach.getOutreachEmail(oe.id);
    expect(afterProxy?.humanLikelyOpenCount).toBe(0);
    const evsAfterProxy = await ports.outreach.listEventsByLead(lead.id);
    const proxyEv = evsAfterProxy.find((e) => e.userAgent?.includes("GoogleImageProxy"));
    expect(proxyEv?.eventType).toBe("pixel_open_proxy_or_bot");
    expect(proxyEv?.metadataJson).toContain("viaImageProxy");

    // 3b. Sent 60s ago + direct human browser UA -> pixel_open_likely_human
    await worker.fetch(
      new Request("https://mag.workers.dev/t/o/tok_pixel_seq10_01.gif", {
        headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" },
      }),
      env,
    );
    const afterHuman = await ports.outreach.getOutreachEmail(oe.id);
    expect(afterHuman?.humanLikelyOpenCount).toBe(1);

    // 4. Unknown token still returns 43-byte GIF 200 OK (no 404 oracle)
    const unknownRes = await worker.fetch(
      new Request("https://mag.workers.dev/t/o/nonexistent_token.gif"),
      env,
    );
    expect(unknownRes.status).toBe(200);
    expect(unknownRes.headers.get("content-length")).toBe("43");

    // 5. GET /unsubscribe/:token returns confirmation form without mutating state (anti-scanner prefetch)
    const oe2 = await ports.outreach.createOutreachEmail({
      campaignId: camp.id,
      stepId: step1.id,
      leadId: lead.id,
      contactId: contact.id,
      auditId: audit.id,
      oauthConnectionId: oauth.id,
      stepOrder: 2,
      status: "pending_approval",
      renderedSubject: "Re: Sub",
      renderedText: "Followup",
      trackingToken: newUlid().toLowerCase(),
    });
    const unsubToken = await createSignedUnsubscribeToken(
      { leadId: lead.id, contactId: contact.id, email: contact.email, operatorId: op.id },
      env.SESSION_HMAC_SECRET,
    );
    const getUnsubRes = await worker.fetch(
      new Request(`https://mag.workers.dev/unsubscribe/${unsubToken}`, { method: "GET" }),
      env,
    );
    expect(getUnsubRes.status).toBe(200);
    expect(getUnsubRes.headers.get("cache-control")).toBe("no-store");
    expect(getUnsubRes.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const getHtml = await getUnsubRes.text();
    expect(getHtml).toContain(`<form method="POST" action="/unsubscribe/${encodeURIComponent(unsubToken)}">`);
    expect(getHtml).toContain("Confirm unsubscribe");
    expect((await ports.leads.getById(lead.id))?.lifecycleState).toBe("in_sequence");
    expect((await ports.outreach.getOutreachEmail(oe2.id))?.status).toBe("pending_approval");
    expect(await ports.suppression.isSuppressed(op.id, contact.email, lead.registrableDomain)).toBe(false);

    // 6. POST /unsubscribe/:token (RFC 8058 One-Click) halts pending drafts & adds to suppression_list
    const unsubRes = await worker.fetch(
      new Request(`https://mag.workers.dev/unsubscribe/${unsubToken}`, { method: "POST" }),
      env,
    );
    expect(unsubRes.status).toBe(200);
    expect((await ports.leads.getById(lead.id))?.lifecycleState).toBe("unsubscribed");
    expect((await ports.outreach.getOutreachEmail(oe2.id))?.status).toBe("skipped_halted");
    expect(await ports.suppression.isSuppressed(op.id, contact.email, lead.registrableDomain)).toBe(true);

    // 7. Crafted token with XSS payload in email is HTML-escaped in both GET and POST responses
    const xssEmail = `attacker+<img src=x onerror=alert(1)>@evil.test`;
    const xssToken = await createSignedUnsubscribeToken(
      { leadId: lead.id, contactId: contact.id, email: xssEmail, operatorId: op.id },
      env.SESSION_HMAC_SECRET,
    );
    const xssGetRes = await worker.fetch(
      new Request(`https://mag.workers.dev/unsubscribe/${xssToken}`, { method: "GET" }),
      env,
    );
    expect(xssGetRes.status).toBe(200);
    const xssGetBody = await xssGetRes.text();
    expect(xssGetBody).not.toContain("<img");
    expect(xssGetBody).toContain("&lt;img src=x onerror=alert(1)&gt;");

    const xssPostRes = await worker.fetch(
      new Request(`https://mag.workers.dev/unsubscribe/${xssToken}`, { method: "POST" }),
      env,
    );
    expect(xssPostRes.status).toBe(200);
    const xssPostBody = await xssPostRes.text();
    expect(xssPostBody).not.toContain("<img");
    expect(xssPostBody).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });
});
