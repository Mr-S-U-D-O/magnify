import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  R2ArtifactStore,
  type R2BucketLike,
} from "../src/adapters/cloudflare/d1-repositories.js";
import { LocalArtifactStore } from "../src/adapters/local/local-artifact-store.js";
import { createLocalStoragePorts } from "../src/adapters/local/local-repositories.js";
import {
  InvalidStateTransitionError,
  transitionLeadState,
} from "../src/core/lifecycle/lead-state-machine.js";
import { parseEvidenceSummary } from "../src/outreach/crm-outreach-state.js";
import { createApp } from "../src/server/app.js";

const TEST_ENC_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("Phase 1B — DB Hardening, Repositories, State Machine & Artifact Stores", () => {
  const tmpDirs: string[] = [];

  function makeTmpDir(prefix = "magnify-1b-"): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tmpDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    while (tmpDirs.length > 0) {
      const dir = tmpDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("1. 0003_hardening.sql applies cleanly and enforces UNIQUE(audit_id, kind) with idempotent recordArtifact", async () => {
    const db = new DatabaseSync(":memory:");
    const migDir = path.resolve(process.cwd(), "migrations");
    for (const f of fs.readdirSync(migDir).filter((x) => x.endsWith(".sql")).sort()) {
      db.exec(fs.readFileSync(path.join(migDir, f), "utf8"));
    }
    const idxRows = db
      .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'")
      .all() as Array<{ name: string }>;
    const idxSet = new Set(idxRows.map((r) => r.name));
    expect(idxSet.has("idx_artifacts_audit_kind_unique")).toBe(true);
    expect(idxSet.has("idx_jobs_status_lease")).toBe(true);
    db.close();

    const tmpOut = makeTmpDir();
    const ports = await createLocalStoragePorts({
      dbPath: ":memory:",
      outputDir: tmpOut,
      operatorEmail: "op@agency.co.za",
    });
    const op = await ports.operators.ensureDefaultOperator("op@agency.co.za");
    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "uniq.co.za",
      normalizedUrl: "https://uniq.co.za",
      sourceType: "manual",
    });
    const audit = await ports.audits.create({
      leadId: lead.id,
      tier: "full_deep",
      status: "completed",
    });

    await ports.audits.recordArtifact({
      auditId: audit.id,
      kind: "brief_pdf",
      r2Key: "audits/v1.pdf",
      mimeType: "application/pdf",
      sizeBytes: 100,
      pageCount: 2,
      overflowCount: 0,
    });
    await ports.audits.recordArtifact({
      auditId: audit.id,
      kind: "brief_pdf",
      r2Key: "audits/v2.pdf",
      mimeType: "application/pdf",
      sizeBytes: 250,
      pageCount: 2,
      overflowCount: 0,
    });

    const arts = await ports.audits.listArtifacts(audit.id);
    expect(arts).toHaveLength(1);
    expect(arts[0]?.r2Key).toBe("audits/v2.pdf");
    expect(arts[0]?.sizeBytes).toBe(250);
  });

  it("2. listArtifactsByAuditIds batches >50 audit IDs accurately and countByOperator returns exact count", async () => {
    const tmpOut = makeTmpDir();
    const ports = await createLocalStoragePorts({
      dbPath: ":memory:",
      outputDir: tmpOut,
      operatorEmail: "op@agency.co.za",
    });
    const op = await ports.operators.ensureDefaultOperator("op@agency.co.za");

    const auditIds: string[] = [];
    for (let i = 0; i < 65; i++) {
      const lead = await ports.leads.upsertByDomain(op.id, {
        registrableDomain: `site${i}.co.za`,
        normalizedUrl: `https://site${i}.co.za`,
        sourceType: "manual",
      });
      const audit = await ports.audits.create({
        leadId: lead.id,
        tier: "full_deep",
        status: "completed",
      });
      await ports.audits.recordArtifact({
        auditId: audit.id,
        kind: "brief_pdf",
        r2Key: `audits/${audit.id}/brief.pdf`,
        mimeType: "application/pdf",
        sizeBytes: 100 + i,
        pageCount: 2,
        overflowCount: 0,
      });
      auditIds.push(audit.id);
    }

    expect(await ports.leads.countByOperator(op.id)).toBe(65);
    const grouped = await ports.audits.listArtifactsByAuditIds(auditIds);
    expect(Object.keys(grouped)).toHaveLength(65);
    for (const id of auditIds) {
      expect(grouped[id]).toHaveLength(1);
    }
  });

  it("3. leads.delete runs atomically and leads.update / updateContact persist all fields including isPrimary: false", async () => {
    const tmpOut = makeTmpDir();
    const ports = await createLocalStoragePorts({
      dbPath: ":memory:",
      outputDir: tmpOut,
      operatorEmail: "op@agency.co.za",
    });
    const op = await ports.operators.ensureDefaultOperator("op@agency.co.za");
    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "fields.co.za",
      normalizedUrl: "https://fields.co.za",
      sourceType: "manual",
    });
    const updatedLead = await ports.leads.update(lead.id, {
      normalizedUrl: "https://www.fields.co.za",
      businessScope: "national_ecommerce",
      sourceType: "csv_import",
      sourceUrl: "https://fields.co.za/about",
    });
    expect(updatedLead.normalizedUrl).toBe("https://www.fields.co.za");
    expect(updatedLead.businessScope).toBe("national_ecommerce");
    expect(updatedLead.sourceType).toBe("csv_import");
    expect(updatedLead.sourceUrl).toBe("https://fields.co.za/about");

    const contact = await ports.leads.addContact({
      leadId: lead.id,
      email: "a@fields.co.za",
      emailType: "named_personal",
      isPrimary: true,
    });
    await ports.leads.updateContact(contact.id, {
      fullName: "Alice Smith",
      firstName: "Alice",
      roleTitle: "Director",
      linkedinUrl: "https://linkedin.com/in/alice",
      isPrimary: false,
    });
    const contacts = await ports.leads.listContacts(lead.id);
    expect(contacts[0]?.fullName).toBe("Alice Smith");
    expect(contacts[0]?.roleTitle).toBe("Director");
    expect(contacts[0]?.linkedinUrl).toBe("https://linkedin.com/in/alice");
    expect(contacts[0]?.isPrimary).toBe(false);

    const audit = await ports.audits.create({
      leadId: lead.id,
      tier: "full_deep",
      status: "completed",
    });
    await ports.leads.setLatestAudit(lead.id, audit.id, 70, "arch_1");
    await ports.leads.delete(lead.id);
    expect(await ports.leads.getById(lead.id)).toBeNull();
    expect(await ports.audits.getById(audit.id)).toBeNull();
  });

  it("4. patchEvidenceSummary merges without clobbering sibling keys and POST /api/sheet/:leadId/email-status replied preserves repliedAt", async () => {
    const tmpOut = makeTmpDir();
    const ports = await createLocalStoragePorts({
      dbPath: ":memory:",
      outputDir: tmpOut,
      operatorEmail: "op@agency.co.za",
    });
    const op = await ports.operators.ensureDefaultOperator("op@agency.co.za");
    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "patch.co.za",
      normalizedUrl: "https://patch.co.za",
      sourceType: "manual",
    });
    const audit = await ports.audits.create({
      leadId: lead.id,
      tier: "full_deep",
      status: "completed",
      publicSlug: "patch-co-za",
      evidenceSummaryJson: JSON.stringify({
        dossierBreakdown: { speed: 40 },
        workflow: { status: "reviewed", note: "Keep me" },
      }),
    });
    await ports.leads.setLatestAudit(lead.id, audit.id, 55, "arch_1");

    const patched = await ports.audits.patchEvidenceSummary(audit.id, {
      crmOutreach: { emailStatus: "email_1_sent" },
    });
    const parsed = parseEvidenceSummary(patched?.evidenceSummaryJson);
    expect(parsed["dossierBreakdown"]).toEqual({ speed: 40 });
    expect(parsed["workflow"]).toEqual({ status: "reviewed", note: "Keep me" });
    expect(parsed["crmOutreach"]).toEqual({ emailStatus: "email_1_sent" });

    // RFC 7396 null-key deletion semantics
    const afterNull = await ports.audits.patchEvidenceSummary(audit.id, {
      dossierBreakdown: null,
    });
    expect(parseEvidenceSummary(afterNull?.evidenceSummaryJson)["dossierBreakdown"]).toBeUndefined();

    const app = createApp({
      ports,
      operatorEmail: "op@agency.co.za",
      appBaseUrl: "https://app.example.com",
      encryptionKey: TEST_ENC_KEY,
      tokenSecret: "tsec",
    });
    const res = await app.request(`/api/sheet/${lead.id}/email-status`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ emailStatus: "replied" }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { crmOutreach: { repliedAt?: string; emailStatus: string } };
    expect(json.crmOutreach.emailStatus).toBe("followup_ready");
    expect(json.crmOutreach.repliedAt).toBeTruthy();

    const freshAudit = await ports.audits.getById(audit.id);
    const freshCrm = parseEvidenceSummary(freshAudit?.evidenceSummaryJson)["crmOutreach"] as {
      repliedAt?: string;
    };
    expect(freshCrm.repliedAt).toBeTruthy();
  });

  it("5. claimLease and claimEmailForDrafting succeed once and reject concurrent second claims", async () => {
    const tmpOut = makeTmpDir();
    const ports = await createLocalStoragePorts({
      dbPath: ":memory:",
      outputDir: tmpOut,
      operatorEmail: "op@agency.co.za",
    });
    const op = await ports.operators.ensureDefaultOperator("op@agency.co.za");
    const job = await ports.jobs.create({
      operatorId: op.id,
      jobType: "full_deep_audit",
      runner: "local_cli",
      payloadJson: "{}",
    });
    const nowIso = new Date().toISOString();
    const leaseExp = new Date(Date.now() + 60_000).toISOString();
    const firstClaim = await ports.jobs.claimLease(job.id, nowIso, leaseExp);
    const secondClaim = await ports.jobs.claimLease(job.id, nowIso, leaseExp);
    expect(firstClaim).not.toBeNull();
    expect(firstClaim?.status).toBe("running");
    expect(firstClaim?.attemptCount).toBe(1);
    expect(secondClaim).toBeNull();

    const conn = await ports.oauth.upsertConnection({
      operatorId: op.id,
      provider: "gmail",
      senderEmail: "op@agency.co.za",
      senderName: "Op",
      accountType: "google_workspace",
      scopes: [],
      accessTokenEnc: "a",
      refreshTokenEnc: "r",
      tokenExpiresAt: leaseExp,
      dailySentResetDate: "2026-12-22",
    });
    const tpl = await ports.outreach.createTemplate({
      operatorId: op.id,
      name: "T",
      subjectTemplate: "S",
      bodyTextTemplate: "B",
    });
    const camp = await ports.outreach.createCampaign({
      operatorId: op.id,
      oauthConnectionId: conn.id,
      name: "C",
    });
    const step = await ports.outreach.addCampaignStep({
      campaignId: camp.id,
      stepOrder: 1,
      delayDays: 0,
      templateId: tpl.id,
    });
    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "cas.co.za",
      normalizedUrl: "https://cas.co.za",
      sourceType: "manual",
    });
    const contact = await ports.leads.addContact({
      leadId: lead.id,
      email: "c@cas.co.za",
      emailType: "named_personal",
    });
    const oe = await ports.outreach.createOutreachEmail({
      campaignId: camp.id,
      stepId: step.id,
      leadId: lead.id,
      contactId: contact.id,
      oauthConnectionId: conn.id,
      stepOrder: 1,
      status: "pending_approval",
      renderedSubject: "S",
      renderedText: "B",
      trackingToken: "tok_cas_1",
    });

    expect(await ports.outreach.claimEmailForDrafting(oe.id, nowIso)).toBe(true);
    expect(await ports.outreach.claimEmailForDrafting(oe.id, nowIso)).toBe(false);
  });

  it("6. transitionLeadState blocks escaping unsubscribed even with manualOperatorOverride and bulk set_stage cannot un-unsubscribe", async () => {
    const tmpOut = makeTmpDir();
    const ports = await createLocalStoragePorts({
      dbPath: ":memory:",
      outputDir: tmpOut,
      operatorEmail: "op@agency.co.za",
    });
    const op = await ports.operators.ensureDefaultOperator("op@agency.co.za");
    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "unsub.co.za",
      normalizedUrl: "https://unsub.co.za",
      sourceType: "manual",
    });
    await transitionLeadState(ports, {
      leadId: lead.id,
      toState: "unsubscribed",
      manualOperatorOverride: true,
    });

    await expect(
      transitionLeadState(ports, {
        leadId: lead.id,
        toState: "ready_for_outreach",
        manualOperatorOverride: true,
      }),
    ).rejects.toThrow(InvalidStateTransitionError);

    const app = createApp({
      ports,
      operatorEmail: "op@agency.co.za",
      appBaseUrl: "https://app.example.com",
      encryptionKey: TEST_ENC_KEY,
      tokenSecret: "tsec",
    });
    const res = await app.request("/api/sheet/bulk", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        leadIds: [lead.id],
        action: "set_stage",
        stage: "audited",
      }),
    });
    expect(res.status).toBe(400);
    expect((await ports.leads.getById(lead.id))?.lifecycleState).toBe("unsubscribed");
  });

  it("7. LocalArtifactStore.deletePrefix handles filename prefixes & rejects empty/root; R2ArtifactStore.deletePrefix paginates", async () => {
    const tmpOut = makeTmpDir();
    const local = new LocalArtifactStore(tmpOut);
    await local.put("branding/agency-logo.png", "png-bytes", "image/png");
    await local.put("branding/other.png", "keep", "image/png");
    await local.deletePrefix("branding/agency-logo.");
    expect(await local.get("branding/agency-logo.png")).toBeNull();
    expect(await local.get("branding/other.png")).not.toBeNull();
    await expect(local.deletePrefix("")).rejects.toThrow();
    await expect(local.deletePrefix("/")).rejects.toThrow();

    const pages: Array<Array<{ key: string }>> = [
      [{ key: "audits/a1/1.pdf" }, { key: "audits/a1/2.pdf" }],
      [{ key: "audits/a1/3.pdf" }],
    ];
    const deleted: string[] = [];
    const fakeBucket: R2BucketLike = {
      put: async () => ({}),
      get: async () => null,
      list: async (opts) => {
        const idx = opts?.cursor === "p2" ? 1 : 0;
        return {
          objects: pages[idx] ?? [],
          truncated: idx === 0,
          cursor: idx === 0 ? "p2" : undefined,
        };
      },
      delete: async (keys) => {
        deleted.push(...(Array.isArray(keys) ? keys : [keys]));
      },
    };
    const r2 = new R2ArtifactStore(fakeBucket);
    await r2.deletePrefix("audits/a1/");
    expect(deleted).toEqual(["audits/a1/1.pdf", "audits/a1/2.pdf", "audits/a1/3.pdf"]);
  });

  it("8. Deleting a lead locally and calling GET /api/sheet does NOT resurrect it from *-full.json", async () => {
    const tmpOut = makeTmpDir();
    fs.writeFileSync(
      path.join(tmpOut, "ghost.co.za-full.json"),
      JSON.stringify({
        stage1: {
          target: {
            registrableDomain: "ghost.co.za",
            normalizedUrl: "https://ghost.co.za",
          },
          healthScore: { overallScore: 60 },
          modules: {},
        },
        stage3: { matrix: [] },
      }),
    );

    const ports = await createLocalStoragePorts({
      dbPath: ":memory:",
      outputDir: tmpOut,
      operatorEmail: "op@agency.co.za",
    });
    expect(await ports.audits.backfillFromOutputDir(tmpOut)).toBe(1);
    const op = await ports.operators.ensureDefaultOperator("op@agency.co.za");
    const lead = await ports.leads.getByDomain(op.id, "ghost.co.za");
    expect(lead).not.toBeNull();
    await ports.leads.delete(lead!.id);

    const app = createApp({
      ports,
      operatorEmail: "op@agency.co.za",
      appBaseUrl: "https://app.example.com",
      encryptionKey: TEST_ENC_KEY,
      tokenSecret: "tsec",
    });
    const res = await app.request("/api/sheet");
    expect(res.status).toBe(200);
    const json = (await res.json()) as { rows: Array<{ lead: { registrableDomain: string } }> };
    expect(json.rows.some((r) => r.lead.registrableDomain === "ghost.co.za")).toBe(false);
  });
});
