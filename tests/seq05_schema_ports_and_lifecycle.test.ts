/**
 * Sequence 05 — 16-Table Schema (0001_init.sql), Hexagonal Storage Ports & Lifecycle State Machine.
 * See docs/IMPLEMENTATION_PLAN.md (Sequence 05) and ADR-031.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { createLocalStoragePorts } from "../src/adapters/local/local-repositories.js";
import {
  InvalidStateTransitionError,
  transitionLeadState,
} from "../src/core/lifecycle/lead-state-machine.js";
import { newUlid } from "../src/utils/id.js";

const EXPECTED_TABLES = [
  "operators",
  "oauth_connections",
  "leads",
  "lead_contacts",
  "audits",
  "audit_artifacts",
  "email_templates",
  "campaigns",
  "campaign_steps",
  "outreach_emails",
  "email_events",
  "suppression_list",
  "deals",
  "usage_quotas",
  "jobs",
  "notifications",
];

describe("Seq05 — 0001_init.sql Schema & LocalSqliteAdapter", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const d = tempDirs.pop()!;
      await fs.rm(d, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("applies migrations/0001_init.sql cleanly in node:sqlite and creates all 16 tables", async () => {
    const sql = await fs.readFile(
      path.resolve(process.cwd(), "migrations/0001_init.sql"),
      "utf-8",
    );
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec(sql);

    const rows = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all() as Array<{ name: string }>;
    const tableNames = rows.map((r) => r.name);

    for (const tbl of EXPECTED_TABLES) {
      expect(tableNames).toContain(tbl);
    }
    db.close();
  });

  it("preserves multi-audit history for the same domain without overwriting", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "mag-seq05-"));
    tempDirs.push(tmpDir);
    const ports = await createLocalStoragePorts({
      dbPath: ":memory:",
      outputDir: tmpDir,
      operatorEmail: "ops@agency.test",
    });
    const op = await ports.operators.ensureDefaultOperator("ops@agency.test");

    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "acme.co.za",
      normalizedUrl: "https://acme.co.za",
      companyName: "Acme Plumbing",
      sourceType: "manual",
    });

    const a1 = await ports.audits.create({
      leadId: lead.id,
      tier: "full_deep",
      status: "completed",
      v3HealthScore: 44,
      publicSlug: newUlid().toLowerCase(),
    });
    await ports.leads.setLatestAudit(lead.id, a1.id, 44, "paying_for_clicks_leaky_site");

    const a2 = await ports.audits.create({
      leadId: lead.id,
      tier: "full_deep",
      status: "completed",
      v3HealthScore: 52,
      publicSlug: newUlid().toLowerCase(),
    });
    await ports.leads.setLatestAudit(lead.id, a2.id, 52, "paying_for_clicks_leaky_site");

    const history = await ports.audits.listByLead(lead.id);
    expect(history).toHaveLength(2);
    const refreshed = await ports.leads.getById(lead.id);
    expect(refreshed?.latestAuditId).toBe(a2.id);
    expect(refreshed?.latestHealthScore).toBe(52);
  });

  it("backfills legacy *-full.json files from outputDir into SQLite", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "mag-seq05-backfill-"));
    tempDirs.push(tmpDir);

    await fs.writeFile(
      path.join(tmpDir, "legacy.co.za-full.json"),
      JSON.stringify({
        schemaVersion: "3.0.0",
        generatedAt: "2026-12-01T10:00:00.000Z",
        totalDurationMs: 1200,
        stage1: {
          target: {
            rawInput: "https://legacy.co.za",
            normalizedUrl: "https://legacy.co.za",
            origin: "https://legacy.co.za",
            hostname: "legacy.co.za",
            registrableDomain: "legacy.co.za",
          },
          healthScore: { overallScore: 61, confidence: "high", availableWeightPercent: 90 },
          v3HealthScore: { overallScore: 64, confidence: "high", availableWeightPercent: 90 },
        },
        decisionEngine: {
          archetype: { id: "outpaced_by_faster_rivals" },
        },
      }),
    );

    const ports = await createLocalStoragePorts({
      dbPath: ":memory:",
      outputDir: tmpDir,
      operatorEmail: "ops@agency.test",
    });
    const imported = await ports.audits.backfillFromOutputDir(tmpDir);
    expect(imported).toBe(1);

    const op = await ports.operators.ensureDefaultOperator("ops@agency.test");
    const leads = await ports.leads.listByOperator(op.id);
    expect(leads.some((l) => l.registrableDomain === "legacy.co.za")).toBe(true);
  });
});

describe("Seq05 — Lead Lifecycle State Machine & Guards", () => {
  it("blocks audited -> ready_for_outreach when unreviewed, lacking contacts, or suppressed", async () => {
    const ports = await createLocalStoragePorts({ dbPath: ":memory:" });
    const op = await ports.operators.ensureDefaultOperator("ops@agency.test");
    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "guard.co.za",
      normalizedUrl: "https://guard.co.za",
      sourceType: "manual",
    });

    await transitionLeadState(ports, { leadId: lead.id, toState: "queued_for_audit" });
    const audit = await ports.audits.create({
      leadId: lead.id,
      tier: "full_deep",
      status: "completed",
      v3HealthScore: 50,
      publicSlug: newUlid().toLowerCase(),
    });
    await ports.leads.setLatestAudit(lead.id, audit.id, 50, "outpaced_by_faster_rivals");
    await transitionLeadState(ports, { leadId: lead.id, toState: "audited" });

    // 1. Unreviewed -> rejected
    await expect(
      transitionLeadState(ports, { leadId: lead.id, toState: "ready_for_outreach" }),
    ).rejects.toBeInstanceOf(InvalidStateTransitionError);

    // 2. Reviewed but 0 contacts -> rejected
    await ports.audits.markReviewed(audit.id);
    await expect(
      transitionLeadState(ports, { leadId: lead.id, toState: "ready_for_outreach" }),
    ).rejects.toBeInstanceOf(InvalidStateTransitionError);

    // 3. Add valid contact, but domain is suppressed -> rejected
    await ports.leads.addContact({
      leadId: lead.id,
      email: "founder@guard.co.za",
      emailType: "named_personal",
      verificationStatus: "syntax_mx_ok",
      isPrimary: true,
    });
    await ports.suppression.add(op.id, {
      entryType: "domain",
      value: "guard.co.za",
      reason: "manual_block",
    });
    await expect(
      transitionLeadState(ports, { leadId: lead.id, toState: "ready_for_outreach" }),
    ).rejects.toBeInstanceOf(InvalidStateTransitionError);
  });

  it("handles contact-isolated bounce fallback and halts pending/drafting steps on reply", async () => {
    const ports = await createLocalStoragePorts({ dbPath: ":memory:" });
    const op = await ports.operators.ensureDefaultOperator("ops@agency.test");
    const oauth = await ports.oauth.upsertConnection({
      operatorId: op.id,
      provider: "gmail",
      senderEmail: "ops@agency.test",
      senderName: "Operator",
      accountType: "google_workspace",
      scopes: ["https://www.googleapis.com/auth/gmail.compose"],
      accessTokenEnc: "enc1",
      refreshTokenEnc: "enc2",
      tokenExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      dailySentResetDate: "2026-12-14",
    });
    const tpl = await ports.outreach.createTemplate({
      operatorId: op.id,
      name: "Step 1",
      subjectTemplate: "Quick note on {{domain}}",
      bodyTextTemplate: "Hi {{first_name}}",
    });
    const camp = await ports.outreach.createCampaign({
      operatorId: op.id,
      oauthConnectionId: oauth.id,
      name: "Test Camp",
    });
    const step1 = await ports.outreach.addCampaignStep({
      campaignId: camp.id,
      stepOrder: 1,
      delayDays: 0,
      templateId: tpl.id,
    });
    const step2 = await ports.outreach.addCampaignStep({
      campaignId: camp.id,
      stepOrder: 2,
      delayDays: 3,
      templateId: tpl.id,
    });

    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "bounce.co.za",
      normalizedUrl: "https://bounce.co.za",
      sourceType: "manual",
    });
    const cA = await ports.leads.addContact({
      leadId: lead.id,
      email: "a@bounce.co.za",
      emailType: "named_personal",
      verificationStatus: "syntax_mx_ok",
      isPrimary: true,
    });
    const cB = await ports.leads.addContact({
      leadId: lead.id,
      email: "b@bounce.co.za",
      emailType: "role_inbox",
      verificationStatus: "syntax_mx_ok",
      isPrimary: false,
    });

    const audit = await ports.audits.create({
      leadId: lead.id,
      tier: "full_deep",
      status: "completed",
      v3HealthScore: 50,
      publicSlug: newUlid().toLowerCase(),
    });
    await ports.audits.markReviewed(audit.id);
    await ports.leads.setLatestAudit(lead.id, audit.id, 50, "outpaced_by_faster_rivals");

    await transitionLeadState(ports, { leadId: lead.id, toState: "queued_for_audit" });
    await transitionLeadState(ports, { leadId: lead.id, toState: "audited" });
    await transitionLeadState(ports, { leadId: lead.id, toState: "ready_for_outreach" });
    await transitionLeadState(ports, { leadId: lead.id, toState: "in_sequence" });

    const e1 = await ports.outreach.createOutreachEmail({
      campaignId: camp.id,
      stepId: step1.id,
      leadId: lead.id,
      contactId: cA.id,
      auditId: audit.id,
      oauthConnectionId: oauth.id,
      stepOrder: 1,
      status: "sent",
      renderedSubject: "Sub",
      renderedText: "Body",
      trackingToken: newUlid().toLowerCase(),
    });
    const e2 = await ports.outreach.createOutreachEmail({
      campaignId: camp.id,
      stepId: step2.id,
      leadId: lead.id,
      contactId: cA.id,
      auditId: audit.id,
      oauthConnectionId: oauth.id,
      stepOrder: 2,
      status: "pending_approval",
      renderedSubject: "Re: Sub",
      renderedText: "Followup",
      trackingToken: newUlid().toLowerCase(),
    });

    // Bounce on contact A -> falls back to ready_for_outreach because contact B is valid
    const afterBounce = await transitionLeadState(ports, {
      leadId: lead.id,
      toState: "bounced",
      bouncedContactId: cA.id,
      bouncedOutreachEmailId: e1.id,
    });
    expect(afterBounce.lifecycleState).toBe("ready_for_outreach");
    const contacts = await ports.leads.listContacts(lead.id);
    expect(contacts.find((c) => c.id === cA.id)?.verificationStatus).toBe("invalid");
    const e2After = await ports.outreach.getOutreachEmail(e2.id);
    expect(e2After?.status).toBe("skipped_halted");

    // Re-enter sequence with contact B and receive positive reply -> halts remaining steps
    await transitionLeadState(ports, { leadId: lead.id, toState: "in_sequence" });
    const eB2 = await ports.outreach.createOutreachEmail({
      campaignId: camp.id,
      stepId: step2.id,
      leadId: lead.id,
      contactId: cB.id,
      auditId: audit.id,
      oauthConnectionId: oauth.id,
      stepOrder: 2,
      status: "drafting",
      renderedSubject: "Re: Sub",
      renderedText: "Followup B",
      trackingToken: newUlid().toLowerCase(),
    });
    await transitionLeadState(ports, { leadId: lead.id, toState: "replied_positive" });
    expect((await ports.outreach.getOutreachEmail(eB2.id))?.status).toBe("skipped_halted");
  });
});
