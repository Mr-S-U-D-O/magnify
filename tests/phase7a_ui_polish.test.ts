import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { afterAll, describe, expect, it } from "vitest";
import { createLocalStoragePorts } from "../src/adapters/local/local-repositories.js";
import { transitionLeadState } from "../src/core/lifecycle/lead-state-machine.js";
import { classifyEmailType } from "../src/modules/contact-parser.js";
import { ensureTwoStepSystemSequence } from "../src/outreach/two-step-outreach.js";
import { createApp } from "../src/server/app.js";
import { DASHBOARD_CLIENT_JS } from "../src/server/views/client-app.js";
import { DASHBOARD_AUDIT_TABS_JS } from "../src/server/views/client-audit-tabs.js";
import { DASHBOARD_SHEET_JS } from "../src/server/views/client-sheet.js";
import { DASHBOARD_LAYOUT_HTML } from "../src/server/views/layout.js";
import { DASHBOARD_SHEET_CSV_JS } from "../src/server/views/sheet/csv-preview.js";
import { DASHBOARD_CSS } from "../src/server/views/styles.js";

describe("Phase 7A — Reply Re-Classification, Contact Edit, CSV Parity & CRAFT_RULES", () => {
  let tempDir = "";

  afterAll(async () => {
    if (tempDir) {
      await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("re-classifies replied_positive -> replied_negative -> replied_neutral with HTTP 200 and updates contacts via PATCH", async () => {
    tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "magnify-phase7a-"));
    const ports = await createLocalStoragePorts({
      dbPath: ":memory:",
      outputDir: path.join(tempDir, "artifacts"),
      operatorEmail: "op@agency.co.za",
    });
    const op = await ports.operators.ensureDefaultOperator("op@agency.co.za");

    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "reclass.co.za",
      normalizedUrl: "https://reclass.co.za/",
      sourceType: "manual",
    });
    const contact = await ports.leads.addContact({
      leadId: lead.id,
      fullName: "Jane Doe",
      email: "jane@reclass.co.za",
      emailType: classifyEmailType("jane@reclass.co.za"),
      verificationStatus: "syntax_mx_ok",
      isPrimary: true,
    });
    const audit = await ports.audits.create({
      leadId: lead.id,
      tier: "full_deep",
      status: "completed",
      v3HealthScore: 62,
      publicSlug: "reclass-co-za-1234",
    });
    await ports.leads.update(lead.id, { latestAuditId: audit.id });
    await transitionLeadState(ports, { leadId: lead.id, toState: "audited" });
    await transitionLeadState(ports, { leadId: lead.id, toState: "ready_for_outreach" });
    await transitionLeadState(ports, { leadId: lead.id, toState: "in_sequence" });

    const conn = await ports.oauth.upsertConnection({
      operatorId: op.id,
      provider: "gmail",
      accountType: "google_workspace",
      senderEmail: "op@agency.co.za",
      senderName: "Operator",
      scopes: ["gmail.compose"],
      accessTokenEnc: "v1:stub",
      refreshTokenEnc: "v1:stub",
      tokenExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      status: "connected",
      dailySentResetDate: "2026-12-23",
    });
    const { campaignId, step1Id } = await ensureTwoStepSystemSequence(ports, op.id, conn.id);
    const emailRow = await ports.outreach.createOutreachEmail({
      leadId: lead.id,
      contactId: contact.id,
      campaignId,
      stepId: step1Id,
      stepOrder: 1,
      oauthConnectionId: conn.id,
      renderedSubject: "Quick audit",
      renderedText: "Body",
      trackingToken: "tok_reclass_1",
      status: "sent",
    });

    const app = createApp({ ports, operatorEmail: "op@agency.co.za", outputDir: path.join(tempDir, "out") });

    // Re-classify positive -> negative -> neutral
    const r1 = await app.request(`/api/inbox/${emailRow.id}/classify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ classification: "positive" }),
    });
    expect(r1.status).toBe(200);
    expect((await ports.leads.getById(lead.id))?.lifecycleState).toBe("replied_positive");

    const r2 = await app.request(`/api/inbox/${emailRow.id}/classify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ classification: "negative" }),
    });
    expect(r2.status).toBe(200);
    expect((await ports.leads.getById(lead.id))?.lifecycleState).toBe("replied_negative");

    const r3 = await app.request(`/api/inbox/${emailRow.id}/classify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ classification: "neutral" }),
    });
    expect(r3.status).toBe(200);
    expect((await ports.leads.getById(lead.id))?.lifecycleState).toBe("replied_neutral");

    // PATCH existing contact
    const patchRes = await app.request(`/api/leads/${lead.id}/contacts/${contact.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fullName: "Jane Updated", email: "director@reclass.co.za" }),
    });
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as { contact: { fullName: string; email: string } };
    expect(patchJson.contact.fullName).toBe("Jane Updated");
    expect(patchJson.contact.email).toBe("director@reclass.co.za");
  });

  it("previewBatchTextClient parses quoted multiline CSV, rejects localhost & bad emails, and aligns with csv.ts", () => {
    const ctx = vm.createContext({
      sheetRowsCache: [{ lead: { registrableDomain: "existing.co.za" } }],
      systemStatus: { runtime: "cloudflare_worker" },
      Set,
      String,
      Number,
      Array,
    });
    vm.runInContext(DASHBOARD_SHEET_CSV_JS, ctx);
    const preview = ctx.previewBatchTextClient as (s: string) => {
      validRows: number;
      duplicateCount: number;
      invalidCount: number;
      invalidEmailCount: number;
      exceedsCap: boolean;
      batchCap: number;
    };

    const multilineCsv = [
      `"https://acme.co.za","plumber\njohannesburg","Johannesburg","info@acme.co.za"`,
      `"http://localhost:3000","dev","Cape Town","dev@localhost"`,
      `"https://badmail.co.za","dentist","Pretoria","</>@b.c"`,
      `"https://existing.co.za","roofer","Durban","hi@existing.co.za"`,
    ].join("\n");

    const res = preview(multilineCsv);
    expect(res.validRows).toBe(3); // acme, badmail, existing (localhost skipped as invalid)
    expect(res.invalidCount).toBe(1);
    expect(res.invalidEmailCount).toBe(1); // </ >@b.c on 4th col
    expect(res.duplicateCount).toBe(1); // existing.co.za
    expect(res.batchCap).toBe(15);
    expect(res.exceedsCap).toBe(false);
  });

  it("enforces CRAFT_RULES & accessibility invariants across views and split sheet modules", () => {
    expect(DASHBOARD_LAYOUT_HTML).not.toContain('stroke-width="1.8"');
    expect(DASHBOARD_CSS).not.toContain("letter-spacing: -");
    expect(DASHBOARD_CSS).not.toContain("100vh");
    expect(DASHBOARD_CSS).toContain("100dvh");
    expect(DASHBOARD_AUDIT_TABS_JS).not.toContain("★");
    expect(DASHBOARD_CLIENT_JS).not.toContain("→");
    expect(DASHBOARD_SHEET_JS).toContain("Showing ");
    expect(DASHBOARD_SHEET_JS).toContain("Email 1 — Intro + 2-page PDF attached");
    expect(DASHBOARD_SHEET_JS).toContain("Email 2 — Reply with micropage link");
    expect(fs.existsSync(path.resolve(process.cwd(), "src/server/views/sheet/csv-preview.ts"))).toBe(true);
    expect(fs.existsSync(path.resolve(process.cwd(), "src/server/views/sheet/sheet-table.ts"))).toBe(true);
    expect(fs.existsSync(path.resolve(process.cwd(), "src/server/views/sheet/sheet-email-modal.ts"))).toBe(true);
  });
});
