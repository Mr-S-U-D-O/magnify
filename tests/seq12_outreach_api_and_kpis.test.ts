import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLocalStoragePorts } from "../src/adapters/local/local-repositories.js";
import type { StoragePorts } from "../src/core/ports/repositories.js";
import { createApp } from "../src/server/app.js";
import { encryptSecret } from "../src/outreach/crypto-vault.js";

const TEST_ENC_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("Seq12 — Connected Outreach REST API Surface & 11-Metric Solo-Agency KPI Engine", () => {
  let ports: StoragePorts;
  let operatorId: string;
  let connId: string;
  let app: ReturnType<typeof createApp>;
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
      bookingLink: "https://calendly.com/mosamoleleki-dev/30-minute-website-strategy-and-discovery-call",
      dailySendCap: 20,
      timezone: "Africa/Johannesburg",
    });
    operatorId = op.id;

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
      accessTokenEnc: await encryptSecret("acc", TEST_ENC_KEY),
      refreshTokenEnc: await encryptSecret("ref", TEST_ENC_KEY),
      tokenExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      dailySentResetDate: new Date().toISOString().slice(0, 10),
    });
    connId = conn.id;

    app = createApp({
      ports,
      operatorEmail: "mosa@agency.co.za",
      appBaseUrl: "https://app.example.com",
      encryptionKey: TEST_ENC_KEY,
      tokenSecret: "tsec",
    });
  });

  afterEach(() => {
    if (tmpOutputDir) {
      fs.rmSync(tmpOutputDir, { recursive: true, force: true });
    }
  });

  it("executes full lead-to-booked-client lifecycle and computes exact 11-metric KPIs", async () => {
    // 1. Import CSV with contact columns
    const csvText = [
      "url,keyword,city,country,contact_name,contact_email,contact_title,company_name,industry_vertical,tier",
      "https://smileclinic.co.za,dentist,Cape Town,za,Thabo Mokoena,thabo@smileclinic.co.za,Founder,Smile Clinic,Dental,full_deep",
      "https://smileclinic.co.za,dentist,Cape Town,za,Thabo Mokoena,thabo@smileclinic.co.za,Founder,Smile Clinic,Dental,full_deep",
    ].join("\n");

    const importRes = await app.request("/api/leads/import-csv", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ csvText }),
    });
    expect(importRes.status).toBe(200);
    const importJson = (await importRes.json()) as {
      importedCount: number;
      duplicateCount: number;
      leads: Array<{ id: string; registrableDomain: string }>;
    };
    expect(importJson.importedCount).toBe(1);
    expect(importJson.duplicateCount).toBe(1);
    const leadId = importJson.leads[0]!.id;

    // 2. Simulate completed audit with evidence summary
    const audit = await ports.audits.create({
      leadId,
      tier: "full_deep",
      status: "completed",
      v2HealthScore: 54,
      v3HealthScore: 54,
      confidence: "high",
      archetypeId: "arch_conversion_leak",
      topCompetitorDomain: "rivaldental.co.za",
      publicSlug: "smile-clinic-audit",
      evidenceSummaryJson: JSON.stringify({
        archetypeLabel: "Conversion Leak",
        topFinding1: "Broken mobile booking CTA",
        topFindingEvidence: "Primary CTA overlaps hero image on 375px viewport",
        mobileLcpSeconds: 4.8,
        missingPagesCount: 3,
        dmarcStatus: "missing",
        outreachSnippets: {
          revenueLeakSummary: "slow mobile load + missing booking CTA",
          quickWinFixTitle: "DMARC + Mobile CTA Fix",
        },
      }),
    });
    await ports.leads.setLatestAudit(leadId, audit.id, 54, "arch_conversion_leak");
    await ports.leads.update(leadId, { icpFitScore: 82, icpTier: "hot", lifecycleState: "audited" });

    // 3. Approve Review Gate
    const approveRes = await app.request(`/api/audits/${audit.id}/approve-review`, {
      method: "POST",
    });
    expect(approveRes.status).toBe(200);
    const updatedLeadAfterApprove = await ports.leads.getById(leadId);
    expect(updatedLeadAfterApprove?.lifecycleState).toBe("ready_for_outreach");

    // 4. Create Template & 4-Step Campaign
    const tplRes = await app.request("/api/templates", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Dental Opener",
        subjectTemplate: "Quick note on {{domain}}",
        bodyTextTemplate:
          'Hi {{first_name | default:"there"}}, noticed {{top_finding_1}} on {{domain}} ({{health_score}}/100). Full notes: {{lead_magnet_url}}',
      }),
    });
    expect(tplRes.status).toBe(201);
    const { template } = (await tplRes.json()) as { template: { id: string } };

    const campRes = await app.request("/api/campaigns", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Cape Town Dental",
        oauthConnectionId: connId,
        dailyLimit: 20,
        trackOpens: true,
        steps: [
          { stepOrder: 1, delayDays: 0, templateId: template.id, replyInSameThread: false },
          { stepOrder: 2, delayDays: 3, templateId: template.id, replyInSameThread: true },
        ],
      }),
    });
    expect(campRes.status).toBe(201);
    const { campaign } = (await campRes.json()) as { campaign: { id: string } };

    // 5. Enroll lead in campaign
    const enrollRes = await app.request(`/api/leads/${leadId}/enroll`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ campaignId: campaign.id }),
    });
    expect(enrollRes.status).toBe(201);
    const enrollJson = (await enrollRes.json()) as { emails: Array<{ id: string; stepOrder: number }> };
    expect(enrollJson.emails).toHaveLength(2);

    // Mark step 1 sent & human-likely opened + microsite click + positive reply
    const step1Id = enrollJson.emails[0]!.id;
    await ports.outreach.updateOutreachEmail(step1Id, {
      status: "sent",
      sentAt: new Date().toISOString(),
      openCount: 1,
      humanLikelyOpenCount: 1,
      repliedAt: new Date().toISOString(),
      replyClassification: "positive",
      replySnippet: "Let's book a call this week!",
    });
    await ports.outreach.recordEvent({
      outreachEmailId: step1Id,
      leadId,
      auditId: audit.id,
      eventType: "microsite_view",
      userAgent: "Mozilla/5.0",
      ipHash: "abc123",
      metadataJson: null,
    });
    await ports.leads.update(leadId, { lifecycleState: "in_sequence" });

    // 6. Classify reply via /api/inbox/:emailId/classify
    const classifyRes = await app.request(`/api/inbox/${step1Id}/classify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ classification: "positive" }),
    });
    expect(classifyRes.status).toBe(200);
    const leadReplied = await ports.leads.getById(leadId);
    expect(leadReplied?.lifecycleState).toBe("replied_positive");

    // 7. Create deal -> client_won with mrr_value_cents = 850000
    const dealRes = await app.request("/api/deals", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        leadId,
        attributedCampaignId: campaign.id,
        stage: "meeting_booked",
        title: "Smile Clinic Retainer",
        mrrValueCents: 850000,
        oneTimeValueCents: 450000,
      }),
    });
    expect(dealRes.status).toBe(201);
    const { deal } = (await dealRes.json()) as { deal: { id: string } };

    const winRes = await app.request(`/api/deals/${deal.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ stage: "client_won" }),
    });
    expect(winRes.status).toBe(200);

    // 8. Fetch 11-metric KPIs
    const kpiRes = await app.request("/api/kpis?window=30d");
    expect(kpiRes.status).toBe(200);
    const kpis = (await kpiRes.json()) as {
      metrics: Array<{ id: string; value: number; reliability?: string }>;
      summary: { bookedMrrCents: number; oneTimeValueCents: number; clientsWon: number };
    };
    expect(kpis.metrics).toHaveLength(11);
    expect(kpis.summary.bookedMrrCents).toBe(850000);
    expect(kpis.summary.oneTimeValueCents).toBe(450000);
    expect(kpis.summary.clientsWon).toBe(1);

    const openMetric = kpis.metrics.find((m) => m.id === "directional_open_rate");
    const micrositeMetric = kpis.metrics.find((m) => m.id === "microsite_engagement_rate");
    expect(openMetric?.reliability).toBe("low_proxy_caveat");
    expect(micrositeMetric?.reliability).toBe("high_first_party");
  });

  it("rejects templates with unknown variables at creation time (400)", async () => {
    const res = await app.request("/api/templates", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "Bad Template",
        subjectTemplate: "Hi {{unknown_magic_var}}",
        bodyTextTemplate: "Body",
      }),
    });
    expect(res.status).toBe(400);
  });
});
