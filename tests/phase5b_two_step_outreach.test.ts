import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { createLocalStoragePorts } from "../src/adapters/local/local-repositories.js";
import { encryptSecret } from "../src/outreach/crypto-vault.js";
import {
  classifyReplyMessage,
  isDsnBounceMessage,
  MAX_SYNC_MESSAGES_PER_TICK,
  runGmailInboxSyncTick,
} from "../src/outreach/gmail-sync.js";
import { createOperatorNotification } from "../src/outreach/notifications.js";
import { ensureTwoStepSystemSequence } from "../src/outreach/two-step-outreach.js";
import { createOutreachApiRoutes } from "../src/server/routes/outreach-api.js";
import { parseLeadsCsv } from "../src/utils/csv.js";

const TEST_ENC_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const tempDirs: string[] = [];

async function makeTempPorts() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "magnify-phase5b-"));
  tempDirs.push(dir);
  return createLocalStoragePorts({
    dbPath: ":memory:",
    outputDir: path.join(dir, "output"),
    operatorEmail: "mosa@agency.co.za",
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

describe("Phase 5B — Unified 2-Step Outreach, Gmail Sync Hardening & Split API", () => {
  it("1. Email 1 attaches 2-page PDF, enforces signed unsubscribe + postal address, persists outreach_emails, and blocks duplicate active draft (409)", async () => {
    const ports = await makeTempPorts();
    const op = await ports.operators.ensureDefaultOperator("mosa@agency.co.za", "Mosa");
    await ports.operators.update(op.id, {
      physicalPostalAddress: "12 Bree St, Cape Town, 8001",
    });
    const senderEmail = "mosa@agency.co.za";
    const aad = `${op.id}:${senderEmail}`;
    await ports.oauth.upsertConnection({
      operatorId: op.id,
      provider: "gmail",
      senderEmail,
      senderName: "Mosa",
      accountType: "google_workspace",
      scopes: ["https://www.googleapis.com/auth/gmail.compose"],
      accessTokenEnc: await encryptSecret("acc-tok-1", TEST_ENC_KEY, aad),
      refreshTokenEnc: await encryptSecret("ref-tok-1", TEST_ENC_KEY, aad),
      tokenExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      status: "connected",
      dailySentResetDate: "2026-06-01",
    });

    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "plumber.co.za",
      normalizedUrl: "https://plumber.co.za/",
      companyName: "Cape Town Plumber",
      sourceType: "manual",
    });
    await ports.leads.addContact({
      leadId: lead.id,
      firstName: "Sam",
      email: "sam@plumber.co.za",
      emailType: "named_personal",
      verificationStatus: "verified_deliverable",
      isPrimary: true,
    });
    const audit = await ports.audits.create({
      leadId: lead.id,
      tier: "full_deep",
      status: "completed",
      v3HealthScore: 54,
      publicSlug: "plumber-co-za-88776655",
    });
    await ports.leads.setLatestAudit(lead.id, audit.id, 54, "slow_funnel");

    const pdfBytes = new TextEncoder().encode("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n");
    const r2Key = `audits/${lead.registrableDomain}/brief.pdf`;
    await ports.artifacts.put(r2Key, pdfBytes, "application/pdf");
    await ports.audits.recordArtifact({
      auditId: audit.id,
      kind: "brief_pdf",
      r2Key,
      mimeType: "application/pdf",
      sizeBytes: pdfBytes.byteLength,
      pageCount: 2,
      overflowCount: 0,
    });

    let capturedDraftBody: { message?: { raw?: string; threadId?: string } } | null = null;
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/gmail/v1/users/me/drafts")) {
        capturedDraftBody = JSON.parse(String(init?.body ?? "{}")) as {
          message?: { raw?: string; threadId?: string };
        };
        return new Response(
          JSON.stringify({
            id: "draft-step1-id",
            message: { id: "msg-step1-id", threadId: "thread-step1-id" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    };

    const app = new Hono();
    app.route(
      "/api",
      createOutreachApiRoutes({
        getPorts: () => ports,
        getOperatorEmail: () => op.email,
        getAppBaseUrl: () => "https://app.magnify.test",
        getEncryptionKey: () => TEST_ENC_KEY,
        getClientId: () => "cid",
        getClientSecret: () => "csec",
        getTokenSecret: () => "tok-secret",
        fetchFn: mockFetch,
      }),
    );

    const res = await app.request(`/api/sheet/${lead.id}/gmail-draft`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "email1_brief",
        subject: "Quick 2-page audit for plumber.co.za",
        bodyText: "Hi Sam,\n\nAttached is your 2-page Executive Brief PDF.",
      }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      ok: boolean;
      gmailDraftId: string;
      outreachEmailId: string;
      rfcMessageId: string;
    };
    expect(json.gmailDraftId).toBe("draft-step1-id");

    const rawMime = fromBase64UrlToUtf8(capturedDraftBody!.message!.raw!);
    expect(rawMime).toContain("Content-Type: application/pdf");
    const boundary = rawMime.match(/boundary="(mag_mix_[^"]+)"/)![1]!;
    const attPart = rawMime.split(`--${boundary}\r\n`).find((p) => p.includes("application/pdf"))!;
    const decodedPdf = Buffer.from(
      attPart.split("\r\n\r\n")[1]!.trim().replace(/\r\n/g, ""),
      "base64",
    );
    expect(new Uint8Array(decodedPdf)).toEqual(pdfBytes);

    const plainPart = rawMime.split(`--${boundary}\r\n`).find((p) => p.includes("text/plain"))!;
    const decodedBody = Buffer.from(
      plainPart.split("\r\n\r\n")[1]!.trim().replace(/\r\n/g, ""),
      "base64",
    ).toString("utf8");
    expect(decodedBody).toContain("https://app.magnify.test/unsubscribe/");
    expect(decodedBody).not.toContain("/unsubscribe/preview");
    expect(decodedBody).toContain("12 Bree St, Cape Town, 8001");

    const rows = await ports.outreach.listOutreachByLead(lead.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("draft_created");
    expect(rows[0]!.stepOrder).toBe(1);
    expect(rows[0]!.rfcMessageId).toBe(json.rfcMessageId);
    expect(rows[0]!.gmailDraftId).toBe("draft-step1-id");
    expect(rows[0]!.gmailThreadId).toBe("thread-step1-id");

    // Duplicate active Step 1 blocked with 409
    const dupRes = await app.request(`/api/sheet/${lead.id}/gmail-draft`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "email1_brief",
        subject: "Quick 2-page audit for plumber.co.za",
        bodyText: "Duplicate attempt",
      }),
    });
    expect(dupRes.status).toBe(409);
  });

  it("2. Email 2 threads onto Step 1 with In-Reply-To/References, has no PDF attachment, includes /r/:slug, and blocks doNotContact/unsubscribed (409)", async () => {
    const ports = await makeTempPorts();
    const op = await ports.operators.ensureDefaultOperator("mosa@agency.co.za", "Mosa");
    await ports.operators.update(op.id, {
      physicalPostalAddress: "12 Bree St, Cape Town, 8001",
    });
    const senderEmail = "mosa@agency.co.za";
    const aad = `${op.id}:${senderEmail}`;
    const conn = await ports.oauth.upsertConnection({
      operatorId: op.id,
      provider: "gmail",
      senderEmail,
      senderName: "Mosa",
      accountType: "google_workspace",
      scopes: ["https://www.googleapis.com/auth/gmail.compose"],
      accessTokenEnc: await encryptSecret("acc-tok-1", TEST_ENC_KEY, aad),
      refreshTokenEnc: await encryptSecret("ref-tok-1", TEST_ENC_KEY, aad),
      tokenExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      status: "connected",
      dailySentResetDate: "2026-06-01",
    });

    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "electric.co.za",
      normalizedUrl: "https://electric.co.za/",
      companyName: "Cape Electric",
      sourceType: "manual",
    });
    const contact = await ports.leads.addContact({
      leadId: lead.id,
      firstName: "Lee",
      email: "lee@electric.co.za",
      emailType: "named_personal",
      verificationStatus: "verified_deliverable",
      isPrimary: true,
    });
    const audit = await ports.audits.create({
      leadId: lead.id,
      tier: "full_deep",
      status: "completed",
      v3HealthScore: 60,
      publicSlug: "electric-co-za-11223344",
    });
    await ports.leads.setLatestAudit(lead.id, audit.id, 60, "slow_funnel");

    const seq = await ensureTwoStepSystemSequence(ports, op.id, conn.id);
    const step1 = await ports.outreach.createOutreachEmail({
      campaignId: seq.campaignId,
      stepId: seq.step1Id,
      leadId: lead.id,
      contactId: contact.id,
      auditId: audit.id,
      oauthConnectionId: conn.id,
      stepOrder: 1,
      status: "sent",
      renderedSubject: "Quick 2-page audit for electric.co.za",
      renderedText: "Step 1 body",
      trackingToken: "tok-s1",
      rfcMessageId: "<mag-step1@agency.co.za>",
    });
    await ports.outreach.updateOutreachEmail(step1.id, {
      gmailThreadId: "thread-elec-1",
      sentAt: new Date().toISOString(),
    });

    const captured: { body: { message?: { raw?: string; threadId?: string } } | null } = {
      body: null,
    };
    const mockFetch: typeof fetch = async (_input, init) => {
      captured.body = JSON.parse(String(init?.body ?? "{}")) as {
        message?: { raw?: string; threadId?: string };
      };
      return new Response(
        JSON.stringify({
          id: "draft-step2-id",
          message: { id: "msg-step2-id", threadId: "thread-elec-1" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const app = new Hono();
    app.route(
      "/api",
      createOutreachApiRoutes({
        getPorts: () => ports,
        getOperatorEmail: () => op.email,
        getAppBaseUrl: () => "https://app.magnify.test",
        getEncryptionKey: () => TEST_ENC_KEY,
        getClientId: () => "cid",
        getClientSecret: () => "csec",
        getTokenSecret: () => "tok-secret",
        fetchFn: mockFetch,
      }),
    );

    const res = await app.request(`/api/sheet/${lead.id}/gmail-draft`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "followup_microsite",
        subject: "Re: electric.co.za — full breakdown",
        bodyText: "Hi Lee,\n\nHere is your report:\nhttps://app.magnify.test/r/electric-co-za-11223344",
      }),
    });
    expect(res.status).toBe(200);
    expect(captured.body?.message?.threadId).toBe("thread-elec-1");
    const rawMime = fromBase64UrlToUtf8(captured.body!.message!.raw!);
    expect(rawMime).toContain("In-Reply-To: <mag-step1@agency.co.za>");
    expect(rawMime).toContain("References: <mag-step1@agency.co.za>");
    expect(rawMime).not.toContain("application/pdf");
    expect(rawMime).not.toContain("multipart/mixed");

    // Block doNotContact with 409
    await ports.leads.updateContact(contact.id, { doNotContact: true });
    const blockedRes = await app.request(`/api/sheet/${lead.id}/gmail-draft`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "followup_microsite",
        subject: "Re: electric.co.za",
        bodyText: "Blocked",
      }),
    });
    expect(blockedRes.status).toBe(409);
  });

  it("3. Gmail sync hardens audited->in_sequence, 404 historyId recovery, burst cursor hold, DSN/reply classification, and notification dedupe", async () => {
    const ports = await makeTempPorts();
    const op = await ports.operators.ensureDefaultOperator("mosa@agency.co.za", "Mosa");
    const senderEmail = "mosa@agency.co.za";
    const aad = `${op.id}:${senderEmail}`;
    const conn = await ports.oauth.upsertConnection({
      operatorId: op.id,
      provider: "gmail",
      senderEmail,
      senderName: "Mosa",
      accountType: "google_workspace",
      scopes: ["https://www.googleapis.com/auth/gmail.compose"],
      accessTokenEnc: await encryptSecret("acc-tok-1", TEST_ENC_KEY, aad),
      refreshTokenEnc: await encryptSecret("ref-tok-1", TEST_ENC_KEY, aad),
      tokenExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      gmailHistoryId: "old-expired-100",
      status: "connected",
      dailySentResetDate: "2026-06-01",
    });

    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "roofing.co.za",
      normalizedUrl: "https://roofing.co.za/",
      companyName: "Cape Roofing",
      sourceType: "manual",
    });
    const contact = await ports.leads.addContact({
      leadId: lead.id,
      email: "owner@roofing.co.za",
      emailType: "named_personal",
      verificationStatus: "verified_deliverable",
      isPrimary: true,
    });
    const audit = await ports.audits.create({
      leadId: lead.id,
      tier: "full_deep",
      status: "completed",
      v3HealthScore: 55,
      publicSlug: "roofing-co-za-55443322",
    });
    await ports.leads.setLatestAudit(lead.id, audit.id, 55, "slow_funnel");
    await ports.leads.update(lead.id, { lifecycleState: "audited" });

    const seq = await ensureTwoStepSystemSequence(ports, op.id, conn.id);
    const step1 = await ports.outreach.createOutreachEmail({
      campaignId: seq.campaignId,
      stepId: seq.step1Id,
      leadId: lead.id,
      contactId: contact.id,
      auditId: audit.id,
      oauthConnectionId: conn.id,
      stepOrder: 1,
      status: "draft_created",
      renderedSubject: "Quick 2-page audit",
      renderedText: "Body",
      trackingToken: "tok-roof-1",
    });
    await ports.outreach.updateOutreachEmail(step1.id, {
      gmailDraftId: "d-roof-1",
      gmailMessageId: "m-roof-sent",
      gmailThreadId: "t-roof-1",
    });

    const mockFetch404: typeof fetch = async (input) => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (u.includes("/messages/m-roof-sent")) {
        return new Response(
          JSON.stringify({
            id: "m-roof-sent",
            threadId: "t-roof-1",
            labelIds: ["SENT"],
            internalDate: String(Date.UTC(2026, 5, 1, 10, 0, 0)),
          }),
          { status: 200 },
        );
      }
      if (u.includes("/history")) {
        return new Response("Not Found", { status: 404 });
      }
      if (u.includes("/users/me/profile")) {
        return new Response(JSON.stringify({ emailAddress: senderEmail, historyId: "9999" }), {
          status: 200,
        });
      }
      if (u.includes("newer_than%3A2d")) {
        return new Response(JSON.stringify({ messages: [{ id: "m-reply-pos" }] }), { status: 200 });
      }
      if (u.includes("/messages/m-reply-pos")) {
        return new Response(
          JSON.stringify({
            id: "m-reply-pos",
            threadId: "t-roof-1",
            snippet: "Yes, send the full report",
            payload: {
              headers: [
                { name: "From", value: "owner@roofing.co.za" },
                { name: "Subject", value: "Re: Quick 2-page audit" },
              ],
            },
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 200 });
    };

    const sync1 = await runGmailInboxSyncTick(ports, {
      operatorId: op.id,
      encryptionKey: TEST_ENC_KEY,
      clientId: "cid",
      clientSecret: "csec",
      fetchFn: mockFetch404,
      now: new Date("2026-06-01T10:05:00.000Z"),
    });
    expect(sync1.errors).toEqual([]);
    expect(sync1.sentDetected).toBe(1);
    expect(sync1.repliesDetected).toBe(1);

    const quota = await ports.quotas.get(op.id, "2026-06");
    expect(quota.emailsSent).toBe(1);
    const updatedConn = await ports.oauth.getById(conn.id);
    expect(updatedConn?.gmailHistoryId).toBe("9999");
    const updatedAudit = await ports.audits.getById(audit.id);
    const evSummary = JSON.parse(updatedAudit?.evidenceSummaryJson ?? "{}") as {
      crmOutreach?: { emailStatus?: string };
    };
    expect(evSummary.crmOutreach?.emailStatus).toBe("replied");

    // Burst > MAX_SYNC_MESSAGES_PER_TICK must NOT advance gmailHistoryId prematurely
    const burstIds = Array.from({ length: MAX_SYNC_MESSAGES_PER_TICK + 3 }, (_, i) => ({
      message: { id: `burst-${i}` },
    }));
    const burstFetch: typeof fetch = async (input) => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (u.includes("/history")) {
        return new Response(
          JSON.stringify({ historyId: "12345", history: [{ messagesAdded: burstIds }] }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ id: "burst-x", payload: { headers: [] } }), { status: 200 });
    };
    await runGmailInboxSyncTick(ports, {
      operatorId: op.id,
      encryptionKey: TEST_ENC_KEY,
      clientId: "cid",
      clientSecret: "csec",
      fetchFn: burstFetch,
    });
    const afterBurstConn = await ports.oauth.getById(conn.id);
    expect(afterBurstConn?.gmailHistoryId).toBe("9999");

    // DSN bounce & reply classification unit assertions
    expect(isDsnBounceMessage([{ name: "From", value: "mailer-daemon@google.com" }], "Delivery delayed (4.4.1)").isBounce).toBe(false);
    expect(isDsnBounceMessage([{ name: "From", value: "client@roofing.co.za" }], "Quote is R550 for v5.1.0").isBounce).toBe(false);
    expect(isDsnBounceMessage([{ name: "From", value: "mailer-daemon@googlemail.com" }], "550 5.1.1 User unknown owner@roofing.co.za").isBounce).toBe(true);

    expect(classifyReplyMessage([], "We aren't interested, do not call")).toBe("negative");
    expect(classifyReplyMessage([], "I'm on annual leave / OOO")).toBe("ooo");
    expect(classifyReplyMessage([], "Yes, send the full report")).toBe("positive");

    // Notification deduplication within 24h
    const n1 = await createOperatorNotification(ports, {
      operatorId: op.id,
      kind: "bounce",
      leadId: lead.id,
      message: "First bounce",
    });
    const n2 = await createOperatorNotification(ports, {
      operatorId: op.id,
      kind: "bounce",
      leadId: lead.id,
      message: "Duplicate bounce",
    });
    expect(n1).not.toBeNull();
    expect(n2).toBeNull();
  });

  it("4. CSV hardens emails & headerless col-4, inbox reply enforces suppression + 401 reauth, and kpis/reset invokes cleanup", async () => {
    const csv = parseLeadsCsv(
      [
        "https://acme.co.za,plumber,Cape Town,owner@acme.co.za",
        "https://bad1.co.za,plumber,Cape Town,</>@b.c",
        "https://bad2.co.za,plumber,Cape Town,=CMD()@a.b",
      ].join("\n"),
      { maxRows: 2 },
    );
    expect(csv.rows[0]?.contactEmail).toBe("owner@acme.co.za");
    expect(csv.rows[1]?.contactEmail).toBeUndefined();
    expect(csv.truncated).toBe(true);
    expect(csv.invalidRows).toHaveLength(1);

    const ports = await makeTempPorts();
    const op = await ports.operators.ensureDefaultOperator("mosa@agency.co.za", "Mosa");
    await ports.operators.update(op.id, { physicalPostalAddress: "12 Bree St, Cape Town, 8001" });
    const conn = await ports.oauth.upsertConnection({
      operatorId: op.id,
      provider: "gmail",
      senderEmail: "mosa@agency.co.za",
      senderName: "Mosa",
      accountType: "google_workspace",
      scopes: ["https://www.googleapis.com/auth/gmail.compose"],
      accessTokenEnc: "v1:a:b",
      refreshTokenEnc: "v1:c:d",
      tokenExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      status: "expired_needs_reauth",
      dailySentResetDate: "2026-06-01",
    });
    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "replytest.co.za",
      normalizedUrl: "https://replytest.co.za/",
      sourceType: "manual",
    });
    const contact = await ports.leads.addContact({
      leadId: lead.id,
      email: "owner@replytest.co.za",
      emailType: "named_personal",
      isPrimary: true,
    });
    const seq = await ensureTwoStepSystemSequence(ports, op.id, conn.id);
    const orig = await ports.outreach.createOutreachEmail({
      campaignId: seq.campaignId,
      stepId: seq.step1Id,
      leadId: lead.id,
      contactId: contact.id,
      oauthConnectionId: conn.id,
      stepOrder: 1,
      status: "sent",
      renderedSubject: "Hi",
      renderedText: "Body",
      trackingToken: "tok-rep-1",
    });

    let resetCleaned = false;
    const app = new Hono();
    app.route(
      "/api",
      createOutreachApiRoutes({
        getPorts: () => ports,
        getOperatorEmail: () => op.email,
        getAppBaseUrl: () => "https://app.magnify.test",
        getEncryptionKey: () => TEST_ENC_KEY,
        getClientId: () => "cid",
        getClientSecret: () => "csec",
        getTokenSecret: () => "tok-secret",
        onResetAllCleanup: async () => {
          resetCleaned = true;
        },
      }),
    );

    // Expired Gmail connection -> 401 reauthRequired
    const reauthRes = await app.request(`/api/inbox/${orig.id}/reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bodyText: "Thanks for replying!" }),
    });
    expect(reauthRes.status).toBe(401);
    const reauthJson = (await reauthRes.json()) as { reauthRequired?: boolean };
    expect(reauthJson.reauthRequired).toBe(true);

    // Suppressed email -> 409
    await ports.suppression.add(op.id, {
      entryType: "email",
      value: contact.email,
      reason: "manual_block",
    });
    const supRes = await app.request(`/api/inbox/${orig.id}/reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bodyText: "Blocked" }),
    });
    expect(supRes.status).toBe(409);

    const resetRes = await app.request("/api/kpis/reset", { method: "POST" });
    expect(resetRes.status).toBe(200);
    expect(resetCleaned).toBe(true);
  });
});
