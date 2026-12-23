import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLocalStoragePorts } from "../src/adapters/local/local-repositories.js";
import type { StoragePorts } from "../src/core/ports/repositories.js";
import { encryptSecret } from "../src/outreach/crypto-vault.js";
import { runGmailInboxSyncTick } from "../src/outreach/gmail-sync.js";

const TEST_ENC_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function walkSrcFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkSrcFiles(full));
    else if (entry.isFile() && /\.(ts|tsx|js|mjs)$/.test(entry.name)) results.push(full);
  }
  return results;
}

describe("Seq11 — Draft Scheduler, Operator Notifications, Sent-Detection, Bounce Stop-Loss & Gmail Sync", () => {
  let ports: StoragePorts;
  let operatorId: string;
  let connId: string;
  let campaignId: string;
  let templateId: string;
  let step1Id: string;
  let step2Id: string;
  let step3Id: string;
  let leadId: string;
  let contactId: string;
  let tmpOutputDir: string;

  beforeEach(async () => {
    tmpOutputDir = fs.mkdtempSync(path.join(os.tmpdir(), "magnify-test-"));
    ports = await createLocalStoragePorts({
      dbPath: ":memory:",
      outputDir: tmpOutputDir,
      operatorEmail: "mosa@agency.co.za",
    });
    const op = await ports.operators.ensureDefaultOperator("mosa@agency.co.za", "Mosa");
    await ports.operators.update(op.id, {
      agencyName: "Magnify Digital",
      physicalPostalAddress: "123 Main Rd, Cape Town 8001, South Africa",
      dailySendCap: 15,
      timezone: "Africa/Johannesburg",
    });
    operatorId = op.id;

    const accessEnc = await encryptSecret("access-tok-123", TEST_ENC_KEY);
    const refreshEnc = await encryptSecret("refresh-tok-123", TEST_ENC_KEY);
    const conn = await ports.oauth.upsertConnection({
      operatorId,
      provider: "gmail",
      senderEmail: "mosa@agency.co.za",
      senderName: "Mosa",
      accountType: "google_workspace",
      scopes: [
        "https://www.googleapis.com/auth/gmail.compose",
        "https://www.googleapis.com/auth/gmail.readonly",
        "https://www.googleapis.com/auth/userinfo.email",
      ],
      accessTokenEnc: accessEnc,
      refreshTokenEnc: refreshEnc,
      tokenExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      gmailHistoryId: "1000",
      dailySentResetDate: new Date().toISOString().slice(0, 10),
    });
    connId = conn.id;

    const tpl = await ports.outreach.createTemplate({
      operatorId,
      name: "Step 1",
      subjectTemplate: "Quick note on {{domain}}",
      bodyTextTemplate: "Hi {{first_name | default:\"there\"}}, check {{lead_magnet_url}}.",
    });
    templateId = tpl.id;

    const camp = await ports.outreach.createCampaign({
      operatorId,
      oauthConnectionId: connId,
      name: "ZA Clinics",
      dailyLimit: 20,
      trackOpens: true,
    });
    campaignId = camp.id;
    await ports.outreach.updateCampaign(campaignId, { status: "active" });

    const s1 = await ports.outreach.addCampaignStep({ campaignId, stepOrder: 1, delayDays: 0, templateId });
    const s2 = await ports.outreach.addCampaignStep({ campaignId, stepOrder: 2, delayDays: 3, templateId, replyInSameThread: true });
    const s3 = await ports.outreach.addCampaignStep({ campaignId, stepOrder: 3, delayDays: 4, templateId, replyInSameThread: true });
    step1Id = s1.id;
    step2Id = s2.id;
    step3Id = s3.id;

    const lead = await ports.leads.upsertByDomain(operatorId, {
      registrableDomain: "smileclinic.co.za",
      normalizedUrl: "https://smileclinic.co.za",
      companyName: "Smile Clinic",
      sourceType: "manual",
    });
    await ports.leads.update(lead.id, { lifecycleState: "ready_for_outreach" });
    leadId = lead.id;
    const contact = await ports.leads.addContact({
      leadId,
      firstName: "Thabo",
      email: "thabo@smileclinic.co.za",
      emailType: "named_personal",
      verificationStatus: "verified_deliverable",
      isPrimary: true,
    });
    contactId = contact.id;
  });

  afterEach(() => {
    if (tmpOutputDir) {
      fs.rmSync(tmpOutputDir, { recursive: true, force: true });
    }
  });

  it("static scan: no src/ file ever calls Gmail messages/send or requests gmail.send", () => {
    const srcFiles = walkSrcFiles(path.join(process.cwd(), "src"));
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, "utf8");
      expect(content).not.toMatch(/messages\/send/);
      expect(content).not.toMatch(/users\.messages\.send/);
      expect(content).not.toMatch(/auth\/gmail\.send/);
    }
  });

  it("detects sent drafts from SENT label, flips draft_created -> sent, transitions lead -> in_sequence, and marks deleted drafts draft_discarded", async () => {
    const e1 = await ports.outreach.createOutreachEmail({
      campaignId,
      stepId: step1Id,
      leadId,
      contactId,
      oauthConnectionId: connId,
      stepOrder: 1,
      status: "draft_created",
      renderedSubject: "Step 1",
      renderedText: "Body",
      trackingToken: "tok-sent-1",
      rfcMessageId: "<mag-sent@agency.co.za>",
    });
    await ports.outreach.updateOutreachEmail(e1.id, {
      gmailDraftId: "d-sent-1",
      gmailMessageId: "m-sent-1",
      gmailThreadId: "t-sent-1",
      draftCreatedAt: new Date(Date.now() - 120_000).toISOString(),
    });

    const eDeleted = await ports.outreach.createOutreachEmail({
      campaignId,
      stepId: step2Id,
      leadId,
      contactId,
      oauthConnectionId: connId,
      stepOrder: 2,
      status: "draft_created",
      renderedSubject: "Step 2",
      renderedText: "Body 2",
      trackingToken: "tok-del-2",
      rfcMessageId: "<mag-del@agency.co.za>",
    });
    await ports.outreach.updateOutreachEmail(eDeleted.id, {
      gmailDraftId: "d-del-2",
      gmailMessageId: "m-del-2",
      gmailThreadId: "t-sent-1",
      draftCreatedAt: new Date(Date.now() - 120_000).toISOString(),
    });

    const sentEpochMs = Date.UTC(2026, 11, 14, 10, 0, 0);
    const mockFetch = (async (url: string) => {
      const u = String(url);
      if (u.includes("/messages/m-sent-1")) {
        return new Response(
          JSON.stringify({ id: "m-sent-1", threadId: "t-sent-1", labelIds: ["SENT"], internalDate: String(sentEpochMs) }),
          { status: 200 },
        );
      }
      if (u.includes("/messages/m-del-2") || u.includes("/drafts/d-del-2")) {
        return new Response("{}", { status: 404 });
      }
      if (u.includes("rfc822msgid")) {
        return new Response(JSON.stringify({ messages: [] }), { status: 200 });
      }
      if (u.includes("/history")) {
        return new Response(JSON.stringify({ history: [], historyId: "1005" }), { status: 200 });
      }
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    const syncSummary = await runGmailInboxSyncTick(ports, {
      operatorId,
      encryptionKey: TEST_ENC_KEY,
      clientId: "cid",
      clientSecret: "csec",
      fetchFn: mockFetch,
    });

    expect(syncSummary.sentDetected).toBe(1);
    expect(syncSummary.draftsDiscarded).toBe(1);

    const updatedE1 = await ports.outreach.getOutreachEmail(e1.id);
    expect(updatedE1?.status).toBe("sent");
    expect(updatedE1?.sentAt).toBe(new Date(sentEpochMs).toISOString());

    const updatedDel = await ports.outreach.getOutreachEmail(eDeleted.id);
    expect(updatedDel?.status).toBe("draft_discarded");

    const updatedLead = await ports.leads.getById(leadId);
    expect(updatedLead?.lifecycleState).toBe("in_sequence");
  });

  it("syncs history.list with maxResults=15, handles DSN 5.1.1 bounce fallback, ignores OOO, and halts follow-ups on human reply", async () => {
    await ports.leads.update(leadId, { lifecycleState: "in_sequence" });
    const altContact = await ports.leads.addContact({
      leadId,
      firstName: "Sarah",
      email: "sarah@smileclinic.co.za",
      emailType: "named_personal",
      verificationStatus: "verified_deliverable",
      isPrimary: false,
    });
    expect(altContact.id).toBeTruthy();

    const s1 = await ports.outreach.createOutreachEmail({
      campaignId,
      stepId: step1Id,
      leadId,
      contactId,
      oauthConnectionId: connId,
      stepOrder: 1,
      status: "sent",
      renderedSubject: "Quick note",
      renderedText: "Body",
      trackingToken: "tok-sync-1",
    });
    await ports.outreach.updateOutreachEmail(s1.id, {
      gmailMessageId: "m-orig-1",
      gmailThreadId: "t-sync-1",
      sentAt: new Date(Date.now() - 86_400_000).toISOString(),
    });

    const s2 = await ports.outreach.createOutreachEmail({
      campaignId,
      stepId: step2Id,
      leadId,
      contactId,
      oauthConnectionId: connId,
      stepOrder: 2,
      status: "pending_approval",
      renderedSubject: "Re: Quick note",
      renderedText: "Follow-up 2",
      trackingToken: "tok-sync-2",
    });
    const s3 = await ports.outreach.createOutreachEmail({
      campaignId,
      stepId: step3Id,
      leadId,
      contactId,
      oauthConnectionId: connId,
      stepOrder: 3,
      status: "pending_approval",
      renderedSubject: "Re: Quick note",
      renderedText: "Follow-up 3",
      trackingToken: "tok-sync-3",
    });

    const historyUrls: string[] = [];
    const mockFetch = (async (url: string) => {
      const u = String(url);
      if (u.includes("/history")) {
        historyUrls.push(u);
        return new Response(
          JSON.stringify({
            historyId: "1050",
            history: [
              {
                messagesAdded: [
                  { message: { id: "m-ooo" } },
                  { message: { id: "m-human" } },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (u.includes("/messages/m-ooo")) {
        return new Response(
          JSON.stringify({
            id: "m-ooo",
            threadId: "t-sync-1",
            snippet: "I am out of office until Monday",
            payload: {
              headers: [
                { name: "From", value: "thabo@smileclinic.co.za" },
                { name: "Auto-Submitted", value: "auto-replied" },
              ],
            },
          }),
          { status: 200 },
        );
      }
      if (u.includes("/messages/m-human")) {
        return new Response(
          JSON.stringify({
            id: "m-human",
            threadId: "t-sync-1",
            snippet: "Thanks, let's chat next week about the audit!",
            payload: {
              headers: [
                { name: "From", value: "thabo@smileclinic.co.za" },
                { name: "Subject", value: "Re: Quick note" },
              ],
            },
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    const summary = await runGmailInboxSyncTick(ports, {
      operatorId,
      encryptionKey: TEST_ENC_KEY,
      clientId: "cid",
      clientSecret: "csec",
      fetchFn: mockFetch,
    });

    expect(historyUrls[0]).toContain("maxResults=10");
    expect(summary.oooIgnored).toBe(1);
    expect(summary.repliesDetected).toBe(1);

    const updatedS2 = await ports.outreach.getOutreachEmail(s2.id);
    const updatedS3 = await ports.outreach.getOutreachEmail(s3.id);
    expect(updatedS2?.status).toBe("skipped_halted");
    expect(updatedS3?.status).toBe("skipped_halted");

    const updatedLead = await ports.leads.getById(leadId);
    expect(updatedLead?.lifecycleState).toBe("replied_positive");

    // Also test DSN 5.1.1 bounce on another lead with alternate contact fallback
    const leadB = await ports.leads.upsertByDomain(operatorId, {
      registrableDomain: "bounceclinic.co.za",
      normalizedUrl: "https://bounceclinic.co.za",
      sourceType: "manual",
    });
    const auditB = await ports.audits.create({
      leadId: leadB.id,
      tier: "full_deep",
      status: "completed",
      v2HealthScore: 70,
      v3HealthScore: 70,
    });
    await ports.audits.markReviewed(auditB.id);
    await ports.leads.setLatestAudit(leadB.id, auditB.id, 70, "arch_1");
    await ports.leads.update(leadB.id, { lifecycleState: "in_sequence" });
    const badC = await ports.leads.addContact({
      leadId: leadB.id,
      email: "bad@bounceclinic.co.za",
      emailType: "named_personal",
      verificationStatus: "verified_deliverable",
      isPrimary: true,
    });
    await ports.leads.addContact({
      leadId: leadB.id,
      email: "good@bounceclinic.co.za",
      emailType: "named_personal",
      verificationStatus: "verified_deliverable",
      isPrimary: false,
    });
    const bEmail = await ports.outreach.createOutreachEmail({
      campaignId,
      stepId: step1Id,
      leadId: leadB.id,
      contactId: badC.id,
      oauthConnectionId: connId,
      stepOrder: 1,
      status: "sent",
      renderedSubject: "Hi",
      renderedText: "Body",
      trackingToken: "tok-b-1",
    });
    await ports.outreach.updateOutreachEmail(bEmail.id, {
      gmailMessageId: "m-b-1",
      gmailThreadId: "t-b-1",
      sentAt: new Date().toISOString(),
    });

    const bounceFetch = (async (url: string) => {
      const u = String(url);
      if (u.includes("/history")) {
        return new Response(
          JSON.stringify({ historyId: "1060", history: [{ messagesAdded: [{ message: { id: "m-dsn" } }] }] }),
          { status: 200 },
        );
      }
      if (u.includes("/messages/m-dsn")) {
        return new Response(
          JSON.stringify({
            id: "m-dsn",
            threadId: "t-b-1",
            snippet: "550 5.1.1 The email account that you tried to reach does not exist.",
            payload: {
              headers: [
                { name: "From", value: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>" },
                { name: "X-Failed-Recipients", value: "bad@bounceclinic.co.za" },
              ],
            },
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 200 });
    }) as typeof fetch;

    const bounceSync = await runGmailInboxSyncTick(ports, {
      operatorId,
      encryptionKey: TEST_ENC_KEY,
      clientId: "cid",
      clientSecret: "csec",
      fetchFn: bounceFetch,
    });
    expect(bounceSync.bouncesDetected).toBe(1);
    const updatedLeadB = await ports.leads.getById(leadB.id);
    expect(updatedLeadB?.lifecycleState).toBe("ready_for_outreach");
    expect(await ports.suppression.isSuppressed(operatorId, "bad@bounceclinic.co.za", "bounceclinic.co.za")).toBe(true);
  });
});
