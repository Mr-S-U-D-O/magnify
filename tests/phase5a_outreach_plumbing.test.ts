import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { DRAFTS_ONLY_FORBIDDEN_RE } from "../scripts/preflight-check.js";
import { createLocalStoragePorts } from "../src/adapters/local/local-repositories.js";
import { buildDeterministicFollowUp } from "../src/outreach/ai-email-writer.js";
import { decryptSecret, encryptSecret } from "../src/outreach/crypto-vault.js";
import {
  getValidGmailAccessToken,
  GmailReauthRequiredError,
} from "../src/outreach/gmail-oauth.js";
import { composeGmailMimeMessage } from "../src/outreach/mime-composer.js";
import {
  renderAndValidateOutreachEmail,
  validateTemplateSyntax,
} from "../src/outreach/pre-send-gate.js";
import { renderMustacheTemplate } from "../src/outreach/template-engine.js";
import { createGmailOAuthRoutes } from "../src/server/routes/gmail-oauth.js";
import { createTrackingPixelRoutes } from "../src/server/routes/tracking-and-unsub.js";

const tempDirs: string[] = [];

async function makeTempPorts() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "magnify-phase5a-"));
  tempDirs.push(dir);
  return createLocalStoragePorts({
    dbPath: ":memory:",
    outputDir: path.join(dir, "output"),
    operatorEmail: "op@agency.test",
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function fromBase64UrlToUtf8(b64url: string): string {
  const norm = b64url.replace(/-/g, "+").replace(/_/g, "/");
  const padded = norm + "=".repeat((4 - (norm.length % 4)) % 4);
  return Buffer.from(padded, "base64").toString("utf8");
}

describe("Phase 5A — MIME PDF Attachments, Pre-Send Gates, OAuth/Vault & Tracking", () => {
  it("1. MIME composer builds RFC-compliant multipart/mixed PDF attachment, wraps base64 <=76 chars, strips CRLF injection, and keeps References (R4-08)", () => {
    const pdfBytes = new TextEncoder().encode(
      "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n" + "A".repeat(240) + "\n%%EOF\n",
    );

    const composed = composeGmailMimeMessage({
      outreachEmailId: "oe-pdf-01",
      fromName: "Mosa — Café Digital",
      fromEmail: "mosa@agency.co.za",
      toEmail: "owner@plumber.co.za\r\nBcc: evil@attacker.com",
      subject: "Quick 2-page audit — Café Plumber\r\nBcc: evil@attacker.com",
      bodyText: "Hi there,\n\n" + "Long line ".repeat(25) + "\n\nAttached is your 2-page brief.",
      unsubscribeUrl: "https://app.magnify.test/unsubscribe/tok\r\nBcc: evil@attacker.com",
      trackOpens: false,
      inReplyToMessageId: "<parent-1@mail.gmail.com>",
      referencesMessageIds: [
        "<root-0@mail.gmail.com>",
        "<parent-1@mail.gmail.com>",
        "<parent-1@mail.gmail.com>",
      ],
      threadId: "thread-123",
      attachments: [
        {
          filename: "../../plumber-executive-brief.pdf",
          contentType: "application/pdf",
          data: pdfBytes,
        },
      ],
    });

    const rawMime = fromBase64UrlToUtf8(composed.rawBase64Url);
    expect(rawMime).toContain("Content-Type: multipart/mixed; boundary=");
    expect(rawMime).toContain('Content-Type: application/pdf; name="plumber-executive-brief.pdf"');
    expect(rawMime).toContain(
      'Content-Disposition: attachment; filename="plumber-executive-brief.pdf"',
    );
    expect(rawMime).not.toMatch(/\r\nBcc:\s*evil@attacker\.com/i);
    expect(rawMime).toContain("In-Reply-To: <parent-1@mail.gmail.com>");
    expect(rawMime).toContain("References: <root-0@mail.gmail.com> <parent-1@mail.gmail.com>");

    const parts = rawMime.split(/--mag_mix_oe-pdf-01(?:--)?\r\n/);
    const attPart = parts.find((p) => p.includes("application/pdf"));
    expect(attPart).toBeDefined();
    const b64Body = attPart!.split("\r\n\r\n")[1]!.trim();
    const b64Lines = b64Body.split("\r\n");
    for (const line of b64Lines) {
      expect(line.length).toBeLessThanOrEqual(76);
    }
    const decodedPdf = Buffer.from(b64Lines.join(""), "base64");
    expect(new Uint8Array(decodedPdf)).toEqual(pdfBytes);
  });

  it("2. Pre-send gate rejects /unsubscribe/preview, template syntax rejects unclosed/nested {{#if}}, and buildDeterministicFollowUp lints slop (R4-01, R4-13)", () => {
    const previewRejected = renderAndValidateOutreachEmail({
      subjectTemplate: "Quick check on {{domain}}",
      bodyTextTemplate: "Hi {{first_name | default:\"there\"}}, quick note on {{domain}}.",
      context: {
        domain: "plumber.co.za",
        unsubscribe_url: "https://app.magnify.test/unsubscribe/preview",
      },
      physicalPostalAddress: "12 Main Rd, Cape Town",
      requirePostalAddress: true,
      requireRealUnsubscribeUrl: true,
    });
    expect(previewRejected.ok).toBe(false);
    expect(previewRejected.errors.some((e) => e.includes("signed unsubscribe URL"))).toBe(true);

    const dryRunAllowed = renderAndValidateOutreachEmail({
      subjectTemplate: "Quick check on {{domain}}",
      bodyTextTemplate: "Hi {{first_name | default:\"there\"}}, quick note on {{domain}}.",
      context: {
        domain: "plumber.co.za",
        unsubscribe_url: "https://app.magnify.test/unsubscribe/preview",
      },
      physicalPostalAddress: "12 Main Rd, Cape Town",
      requirePostalAddress: true,
      requireRealUnsubscribeUrl: false,
    });
    expect(dryRunAllowed.ok).toBe(true);

    const unclosed = validateTemplateSyntax(
      "Audit for {{domain}}",
      "{{#if first_name}}Hi {{first_name}}",
    );
    expect(unclosed.valid).toBe(false);
    expect(unclosed.syntaxErrors.some((e) => e.includes("Unclosed"))).toBe(true);

    const nested = validateTemplateSyntax(
      "Audit for {{domain}}",
      "{{#if first_name}}{{#if top_finding_1}}Hello{{/if}}{{/if}}",
    );
    expect(nested.valid).toBe(false);
    expect(nested.syntaxErrors.some((e) => e.includes("Nested"))).toBe(true);

    const zeroMissing = renderMustacheTemplate(
      "Found gaps{{#if missing_pages_count}} across {{missing_pages_count}} topics{{/if}}.",
      { domain: "plumber.co.za", missing_pages_count: 0 },
    );
    expect(zeroMissing.output).toBe("Found gaps.");

    const followUp = buildDeterministicFollowUp({
      domain: "plumber.co.za",
      companyName: "Cape Town Plumber",
      firstName: "Sam",
      micrositeUrl: "https://app.magnify.test/r/plumber-co-za-12345678",
      senderName: "Mosa",
      topFinding: "elevating mobile speed & unlocking DMARC",
    });
    expect(followUp.bodyText).not.toMatch(/\belevating\b|\bunlocking\b/i);
    expect(followUp.bodyText).toContain("https://app.magnify.test/r/plumber-co-za-12345678");
  });

  it("3. Crypto vault v2 AAD roundtrip + v1 compat, @googlemail.com classification, and POST /api/oauth/gmail/disconnect (R1-13, R4-10)", async () => {
    const keyHex = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const v2Cipher = await encryptSecret("refresh-secret-1", keyHex, "op1:user@gmail.com");
    expect(v2Cipher.startsWith("v2:")).toBe(true);
    expect(await decryptSecret(v2Cipher, keyHex, "op1:user@gmail.com")).toBe("refresh-secret-1");
    await expect(decryptSecret(v2Cipher, keyHex, "op1:other@gmail.com")).rejects.toThrow();

    const v1Cipher = await encryptSecret("legacy-secret", keyHex);
    expect(v1Cipher.startsWith("v1:")).toBe(true);
    expect(await decryptSecret(v1Cipher, keyHex, "op1:user@gmail.com")).toBe("legacy-secret");

    const ports = await makeTempPorts();
    const op = await ports.operators.ensureDefaultOperator("op@agency.test", "Mosa");

    // Verify @googlemail.com classifies as gmail_consumer via OAuth callback
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("oauth2.googleapis.com/token")) {
        return new Response(
          JSON.stringify({ access_token: "acc-1", refresh_token: "ref-1", expires_in: 3600 }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("gmail/v1/users/me/profile")) {
        return new Response(
          JSON.stringify({ emailAddress: "founder@googlemail.com", historyId: "99" }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("oauth2.googleapis.com/revoke")) {
        return new Response("", { status: 200 });
      }
      return new Response("not found", { status: 404 });
    };

    const oauthApp = new Hono();
    oauthApp.route(
      "/api/oauth/gmail",
      createGmailOAuthRoutes({
        getPorts: () => ports,
        getClientId: () => "cid",
        getClientSecret: () => "csec",
        getEncryptionKey: () => keyHex,
        getOperatorEmail: () => op.email,
        getSessionSecret: () => "session-hmac-secret",
        fetchFn: mockFetch,
      }),
    );

    const startRes = await oauthApp.request("/api/oauth/gmail/start");
    expect(startRes.status).toBe(302);
    const location = new URL(startRes.headers.get("location")!);
    const state = location.searchParams.get("state")!;
    const setCookie = startRes.headers.get("set-cookie")!.split(";")[0]!;

    const cbRes = await oauthApp.request(
      `/api/oauth/gmail/callback?code=auth-code&state=${encodeURIComponent(state)}`,
      { headers: { Cookie: setCookie } },
    );
    expect(cbRes.status).toBe(302);
    const conns = await ports.oauth.listByOperator(op.id);
    expect(conns[0]?.accountType).toBe("gmail_consumer");
    expect(conns[0]?.status).toBe("connected");

    const discRes = await oauthApp.request("/api/oauth/gmail/disconnect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ connectionId: conns[0]!.id }),
    });
    expect(discRes.status).toBe(200);
    const afterDisc = await ports.oauth.listByOperator(op.id);
    expect(afterDisc[0]?.status).toBe("revoked");

    await expect(
      getValidGmailAccessToken({
        ports,
        connection: afterDisc[0]!,
        encryptionKey: keyHex,
        clientId: "cid",
        clientSecret: "csec",
        fetchFn: mockFetch,
      }),
    ).rejects.toBeInstanceOf(GmailReauthRequiredError);
  });

  it("4. Open pixel classifies GoogleImageProxy as proxy/bot even after 60s and Outlook-iOS as likely human (R4-11)", async () => {
    const ports = await makeTempPorts();
    const op = await ports.operators.ensureDefaultOperator("op@agency.test", "Mosa");
    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "pixtest.co.za",
      normalizedUrl: "https://pixtest.co.za/",
      companyName: "Pix Test",
      sourceType: "manual",
    });
    const contact = await ports.leads.addContact({
      leadId: lead.id,
      email: "owner@pixtest.co.za",
      emailType: "named_personal",
      isPrimary: true,
    });
    const conn = await ports.oauth.upsertConnection({
      operatorId: op.id,
      provider: "gmail",
      senderEmail: "op@agency.test",
      senderName: "Mosa",
      accountType: "google_workspace",
      scopes: ["https://www.googleapis.com/auth/gmail.compose"],
      accessTokenEnc: "v1:a:b",
      refreshTokenEnc: "v1:c:d",
      tokenExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      status: "connected",
      dailySentResetDate: "2026-06-01",
    });
    const tpl = await ports.outreach.createTemplate({
      operatorId: op.id,
      name: "Pix Test Tpl",
      subjectTemplate: "Quick check on {{domain}}",
      bodyTextTemplate: "Hi there",
    });
    const campaign = await ports.outreach.createCampaign({
      operatorId: op.id,
      oauthConnectionId: conn.id,
      name: "Pix Test Campaign",
    });
    const step = await ports.outreach.addCampaignStep({
      campaignId: campaign.id,
      stepOrder: 1,
      delayDays: 0,
      templateId: tpl.id,
    });
    const sentAt = new Date(Date.now() - 60_000).toISOString();
    const oe = await ports.outreach.createOutreachEmail({
      campaignId: campaign.id,
      stepId: step.id,
      leadId: lead.id,
      contactId: contact.id,
      oauthConnectionId: conn.id,
      stepOrder: 1,
      renderedSubject: "Quick check",
      renderedText: "Body",
      status: "sent",
      trackingToken: "tok-proxy-test",
    });
    await ports.outreach.updateOutreachEmail(oe.id, { sentAt });

    const pixelApp = new Hono();
    pixelApp.route(
      "/t/o",
      createTrackingPixelRoutes({
        getPorts: () => ports,
        getIpSalt: () => "salt-123",
      }),
    );

    const proxyRes = await pixelApp.request("/t/o/tok-proxy-test.gif", {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)",
      },
    });
    expect(proxyRes.status).toBe(200);

    const outlookRes = await pixelApp.request("/t/o/tok-proxy-test.gif", {
      headers: {
        "User-Agent": "Outlook-iOS/714.4150223.prod.iphone (3.29.0)",
      },
    });
    expect(outlookRes.status).toBe(200);

    const events = await ports.outreach.listEventsByLead(lead.id);
    const proxyEv = events.find((e) => e.userAgent?.includes("GoogleImageProxy"));
    const outlookEv = events.find((e) => e.userAgent?.includes("Outlook-iOS"));
    expect(proxyEv?.eventType).toBe("pixel_open_proxy_or_bot");
    expect(outlookEv?.eventType).toBe("pixel_open_likely_human");
  });

  it("5. Preflight drafts-only guard rejects users/me/drafts/send and api.resend.com (R4-14)", () => {
    expect(DRAFTS_ONLY_FORBIDDEN_RE.test("https://gmail.googleapis.com/gmail/v1/users/me/drafts/send")).toBe(true);
    expect(DRAFTS_ONLY_FORBIDDEN_RE.test("https://api.resend.com/emails")).toBe(true);
    expect(DRAFTS_ONLY_FORBIDDEN_RE.test("https://gmail.googleapis.com/gmail/v1/users/me/drafts")).toBe(false);
  });
});
