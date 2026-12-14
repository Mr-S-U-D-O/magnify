import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import { computeSoloAgencyKpis, type KpiWindow } from "../../analysis/kpi-engine.js";
import { transitionLeadState } from "../../core/lifecycle/lead-state-machine.js";
import type {
  CampaignRecord,
  DealStage,
  EmailTemplateRecord,
  LeadLifecycleState,
  ReplyClassification,
  StoragePorts,
} from "../../core/ports/repositories.js";
import { buildQuickWinFixPack } from "../../lead-magnet/fix-pack.js";
import { classifyEmailType } from "../../modules/contact-parser.js";
import { runOutreachDraftTick } from "../../outreach/draft-scheduler.js";
import { getValidGmailAccessToken } from "../../outreach/gmail-oauth.js";
import { runGmailInboxSyncTick } from "../../outreach/gmail-sync.js";
import { composeGmailMimeMessage } from "../../outreach/mime-composer.js";
import {
  renderAndValidateOutreachEmail,
  validateTemplateSyntax,
} from "../../outreach/pre-send-gate.js";
import type { OutreachVariableContext } from "../../outreach/template-engine.js";
import { newToken } from "../../utils/id.js";
import { normalizeTargetUrl } from "../../utils/url.js";
import { createSignedUnsubscribeToken } from "./tracking-and-unsub.js";

export interface OutreachApiConfig {
  getPorts: (env: unknown) => StoragePorts;
  getOperatorEmail: (env: unknown) => string;
  getAppBaseUrl: (env: unknown) => string;
  getEncryptionKey: (env: unknown) => string;
  getClientId: (env: unknown) => string;
  getClientSecret: (env: unknown) => string;
  getTokenSecret: (env: unknown) => string;
}

function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\n") {
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

const CreateLeadSchema = z.object({
  url: z.string().min(1),
  companyName: z.string().optional(),
  industryVertical: z.string().optional(),
  targetKeyword: z.string().optional(),
  city: z.string().optional(),
  country: z.string().default("za"),
  contactName: z.string().optional(),
  contactEmail: z.string().email().optional(),
  contactTitle: z.string().optional(),
});

const ImportCsvSchema = z.object({
  csvText: z.string().min(1),
  defaultCountry: z.string().default("za"),
});

const PatchLeadSchema = z.object({
  companyName: z.string().optional(),
  industryVertical: z.string().optional(),
  ownerNotes: z.string().optional(),
  tagsJson: z.string().optional(),
});

const StateTransitionSchema = z.object({
  toState: z.string().min(1),
});

const AddContactSchema = z.object({
  fullName: z.string().optional(),
  firstName: z.string().optional(),
  roleTitle: z.string().optional(),
  email: z.string().email(),
  isPrimary: z.boolean().optional(),
});

const CreateTemplateSchema = z.object({
  name: z.string().min(1),
  archetypeFilter: z.string().nullable().optional(),
  subjectTemplate: z.string().min(1),
  bodyTextTemplate: z.string().min(1),
  includeTrackingPixel: z.boolean().optional(),
});

const CreateCampaignSchema = z.object({
  name: z.string().min(1),
  oauthConnectionId: z.string().min(1),
  dailyLimit: z.number().int().min(1).max(100).optional(),
  trackOpens: z.boolean().optional(),
  steps: z
    .array(
      z.object({
        stepOrder: z.number().int().min(1),
        delayDays: z.number().int().min(0),
        templateId: z.string().min(1),
        replyInSameThread: z.boolean().optional(),
        subjectOverride: z.string().nullable().optional(),
      }),
    )
    .optional(),
});

const EnrollLeadSchema = z.object({
  campaignId: z.string().min(1),
  contactId: z.string().optional(),
});

const ClassifyReplySchema = z.object({
  classification: z.enum([
    "positive",
    "neutral",
    "info_request",
    "objection",
    "not_now",
    "ooo",
    "negative",
    "unsubscribe",
    "bounce",
  ]),
});

const CreateDealSchema = z.object({
  leadId: z.string().min(1),
  primaryContactId: z.string().nullable().optional(),
  attributedCampaignId: z.string().nullable().optional(),
  stage: z.enum(["meeting_booked", "proposal_sent", "client_won", "client_lost"]).default("meeting_booked"),
  title: z.string().min(1),
  oneTimeValueCents: z.number().int().min(0).default(0),
  mrrValueCents: z.number().int().min(0).default(0),
  currency: z.string().default("ZAR"),
  notes: z.string().optional(),
});

export function createOutreachApiRoutes(config: OutreachApiConfig) {
  const app = new Hono();

  async function resolveOp(c: { env: unknown }) {
    const ports = config.getPorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(config.getOperatorEmail(c.env));
    return { ports, op };
  }

  // --- LEADS & INTAKE ---
  app.get("/leads", async (c) => {
    const { ports, op } = await resolveOp(c);
    const state = c.req.query("state") as LeadLifecycleState | undefined;
    const tier = c.req.query("tier") as "hot" | "warm" | "cold" | undefined;
    const leads = await ports.leads.listByOperator(op.id, {
      lifecycleState: state || undefined,
      icpTier: tier || undefined,
    });
    return c.json({ leads });
  });

  app.post("/leads", zValidator("json", CreateLeadSchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const body = c.req.valid("json");
    const target = normalizeTargetUrl(body.url);
    const norm = target.normalizedUrl;
    const domain = target.registrableDomain;
    const existing = await ports.leads.getByDomain(op.id, domain);
    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: domain,
      normalizedUrl: norm,
      companyName: body.companyName ?? null,
      industryVertical: body.industryVertical ?? null,
      targetKeyword: body.targetKeyword ?? null,
      city: body.city ?? null,
      country: body.country,
      sourceType: "manual",
    });
    if (body.contactEmail) {
      const firstName = body.contactName?.split(/\s+/)[0] ?? null;
      await ports.leads.addContact({
        leadId: lead.id,
        fullName: body.contactName ?? null,
        firstName,
        roleTitle: body.contactTitle ?? null,
        email: body.contactEmail.toLowerCase(),
        emailType: classifyEmailType(body.contactEmail),
        verificationStatus: "syntax_mx_ok",
        isPrimary: true,
      });
    }
    return c.json({ lead, duplicate: Boolean(existing) }, existing ? 200 : 201);
  });

  app.post("/leads/import-csv", zValidator("json", ImportCsvSchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const body = c.req.valid("json");
    const rows = parseCsvRows(body.csvText);
    if (rows.length < 2) {
      return c.json({ error: "CSV must include a header row and at least one lead row." }, 400);
    }
    const headers = rows[0]!.map((h) => h.toLowerCase().trim());
    const idx = (names: string[]) => headers.findIndex((h) => names.includes(h));

    const urlIdx = idx(["url", "website", "site", "domain"]);
    if (urlIdx < 0) {
      return c.json({ error: "CSV header must include a url/website/domain column." }, 400);
    }

    const kwIdx = idx(["keyword", "target_keyword", "niche"]);
    const cityIdx = idx(["city", "location"]);
    const countryIdx = idx(["country"]);
    const cnameIdx = idx(["contact_name", "name", "contact"]);
    const cemailIdx = idx(["contact_email", "email"]);
    const ctitleIdx = idx(["contact_title", "title", "role"]);
    const compIdx = idx(["company_name", "company", "business"]);
    const vertIdx = idx(["industry_vertical", "vertical", "industry"]);
    const srcIdx = idx(["source_url"]);

    const importedLeads = [];
    let duplicateCount = 0;

    for (let r = 1; r < rows.length; r++) {
      const cols = rows[r]!;
      const rawUrl = cols[urlIdx];
      if (!rawUrl) continue;

      const target = normalizeTargetUrl(rawUrl);
      const norm = target.normalizedUrl;
      const domain = target.registrableDomain;
      const existing = await ports.leads.getByDomain(op.id, domain);
      if (existing) {
        duplicateCount += 1;
        continue;
      }

      const lead = await ports.leads.upsertByDomain(op.id, {
        registrableDomain: domain,
        normalizedUrl: norm,
        companyName: compIdx >= 0 ? cols[compIdx] || null : null,
        industryVertical: vertIdx >= 0 ? cols[vertIdx] || null : null,
        targetKeyword: kwIdx >= 0 ? cols[kwIdx] || null : null,
        city: cityIdx >= 0 ? cols[cityIdx] || null : null,
        country: (countryIdx >= 0 ? cols[countryIdx] : undefined) || body.defaultCountry,
        sourceType: "csv_import",
        sourceUrl: srcIdx >= 0 ? cols[srcIdx] || null : null,
      });

      const emailVal = cemailIdx >= 0 ? cols[cemailIdx] : "";
      if (emailVal && emailVal.includes("@")) {
        const fullName = cnameIdx >= 0 ? cols[cnameIdx] || null : null;
        await ports.leads.addContact({
          leadId: lead.id,
          fullName,
          firstName: fullName ? fullName.split(/\s+/)[0] ?? null : null,
          roleTitle: ctitleIdx >= 0 ? cols[ctitleIdx] || null : null,
          email: emailVal.toLowerCase(),
          emailType: classifyEmailType(emailVal),
          verificationStatus: "syntax_mx_ok",
          isPrimary: true,
        });
      }

      importedLeads.push(lead);
    }

    return c.json({
      importedCount: importedLeads.length,
      duplicateCount,
      leads: importedLeads,
    });
  });

  app.get("/leads/:id", async (c) => {
    const { ports } = await resolveOp(c);
    const id = c.req.param("id");
    const lead = await ports.leads.getById(id);
    if (!lead) return c.json({ error: "Lead not found" }, 404);
    const [contacts, audits, outreachEmails, events] = await Promise.all([
      ports.leads.listContacts(id),
      ports.audits.listByLead(id),
      ports.outreach.listOutreachByLead(id),
      ports.outreach.listEventsByLead(id),
    ]);
    return c.json({ lead, contacts, audits, outreachEmails, events });
  });

  app.patch("/leads/:id", zValidator("json", PatchLeadSchema), async (c) => {
    const { ports } = await resolveOp(c);
    const lead = await ports.leads.update(c.req.param("id"), c.req.valid("json"));
    return c.json({ lead });
  });

  app.post("/leads/:id/state", zValidator("json", StateTransitionSchema), async (c) => {
    const { ports } = await resolveOp(c);
    const { toState } = c.req.valid("json");
    try {
      const lead = await transitionLeadState(ports, {
        leadId: c.req.param("id"),
        toState: toState as LeadLifecycleState,
      });
      return c.json({ lead });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post("/leads/:id/contacts", zValidator("json", AddContactSchema), async (c) => {
    const { ports } = await resolveOp(c);
    const body = c.req.valid("json");
    const contact = await ports.leads.addContact({
      leadId: c.req.param("id"),
      fullName: body.fullName ?? null,
      firstName: body.firstName ?? (body.fullName ? body.fullName.split(/\s+/)[0] ?? null : null),
      roleTitle: body.roleTitle ?? null,
      email: body.email.toLowerCase(),
      emailType: classifyEmailType(body.email),
      verificationStatus: "syntax_mx_ok",
      isPrimary: body.isPrimary ?? false,
    });
    return c.json({ contact }, 201);
  });

  app.post("/leads/:id/verify-contacts", async (c) => {
    const { ports } = await resolveOp(c);
    const contacts = await ports.leads.listContacts(c.req.param("id"));
    for (const ct of contacts) {
      const validSyntax = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ct.email);
      await ports.leads.updateContact(ct.id, {
        verificationStatus: validSyntax ? "syntax_mx_ok" : "invalid",
        verifiedAt: new Date().toISOString(),
      });
    }
    return c.json({ verified: contacts.length });
  });

  // --- REVIEW GATE & CAMPAIGN ENROLLMENT ---
  app.post("/audits/:id/approve-review", async (c) => {
    const { ports } = await resolveOp(c);
    const auditId = c.req.param("id");
    const audit = await ports.audits.getById(auditId);
    if (!audit) return c.json({ error: "Audit not found" }, 404);

    await ports.audits.markReviewed(auditId);
    await ports.audits.update(auditId, { micrositeEnabled: true });

    const lead = await ports.leads.getById(audit.leadId);
    let updatedLead = lead;
    if (lead && lead.lifecycleState === "audited") {
      try {
        updatedLead = await transitionLeadState(ports, {
          leadId: lead.id,
          toState: "ready_for_outreach",
        });
      } catch {
        // Leave state as-is if contact/suppression guard fails; return audit review success
      }
    }
    return c.json({ ok: true, auditId, lead: updatedLead });
  });

  app.post("/leads/:id/enroll", zValidator("json", EnrollLeadSchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const leadId = c.req.param("id");
    const { campaignId, contactId } = c.req.valid("json");

    const lead = await ports.leads.getById(leadId);
    if (!lead) return c.json({ error: "Lead not found" }, 404);
    const campaign = await ports.outreach.getCampaign(campaignId);
    if (!campaign) return c.json({ error: "Campaign not found" }, 404);
    const contacts = await ports.leads.listContacts(leadId);
    const contact =
      (contactId ? contacts.find((ct) => ct.id === contactId) : contacts.find((ct) => ct.isPrimary)) ??
      contacts[0];
    if (!contact) return c.json({ error: "Lead has no contact email" }, 400);

    const steps = await ports.outreach.listCampaignSteps(campaignId);
    if (steps.length === 0) return c.json({ error: "Campaign has no steps" }, 400);

    const audit = lead.latestAuditId ? await ports.audits.getById(lead.latestAuditId) : null;
    const summary = audit?.evidenceSummaryJson ? JSON.parse(audit.evidenceSummaryJson) : {};
    const appBase = config.getAppBaseUrl(c.env).replace(/\/+$/, "");
    const leadMagnetUrl = audit?.publicSlug ? `${appBase}/r/${audit.publicSlug}` : lead.normalizedUrl;

    const fixPack = buildQuickWinFixPack({
      domain: lead.registrableDomain,
      origin: lead.normalizedUrl,
      businessName: lead.companyName ?? lead.registrableDomain,
      city: lead.city,
    });
    const context: OutreachVariableContext = {
      first_name: contact.firstName ?? null,
      company_name: lead.companyName ?? null,
      domain: lead.registrableDomain,
      health_score: audit?.v3HealthScore ?? lead.latestHealthScore ?? null,
      archetype_label: summary.archetypeLabel ?? lead.latestArchetypeId ?? null,
      top_finding_1: summary.topFinding1 ?? null,
      top_finding_evidence: summary.topFindingEvidence ?? null,
      top_competitor: audit?.topCompetitorDomain ?? null,
      mobile_lcp: summary.mobileLcpSeconds ? `${summary.mobileLcpSeconds}s` : null,
      missing_pages_count: summary.missingPagesCount ?? null,
      dmarc_status: summary.dmarcStatus ?? null,
      revenue_leak_summary: summary.outreachSnippets?.revenueLeakSummary ?? null,
      quick_win_fix:
        summary.outreachSnippets?.quickWinFixTitle ??
        (fixPack.dmarcHost ? `DMARC + Schema Fix for ${lead.registrableDomain}` : null),
      lead_magnet_url: leadMagnetUrl,
      booking_link: op.bookingLink ?? null,
      unsubscribe_url: `${appBase}/unsubscribe/preview`,
    };

    const createdEmails = [];
    for (const step of steps) {
      const tpl = await ports.outreach.getTemplate(step.templateId);
      if (!tpl) return c.json({ error: `Template ${step.templateId} not found` }, 400);

      const gate = renderAndValidateOutreachEmail({
        subjectTemplate: step.subjectOverride ?? tpl.subjectTemplate,
        bodyTextTemplate: tpl.bodyTextTemplate,
        context,
        physicalPostalAddress: op.physicalPostalAddress,
      });

      if (!gate.ok) {
        return c.json(
          {
            error: "Pre-draft validation gate blocked enrollment",
            stepOrder: step.stepOrder,
            unresolvedVariables: gate.unresolvedVariables,
            errors: gate.errors,
          },
          400,
        );
      }

      const emailRow = await ports.outreach.createOutreachEmail({
        campaignId,
        stepId: step.id,
        leadId,
        contactId: contact.id,
        auditId: audit?.id ?? null,
        oauthConnectionId: campaign.oauthConnectionId,
        stepOrder: step.stepOrder,
        status: "pending_approval",
        renderedSubject: gate.renderedSubject,
        renderedText: gate.renderedText,
        trackingToken: newToken(18),
        scheduledFor: step.stepOrder === 1 ? new Date().toISOString() : null,
      });
      createdEmails.push(emailRow);
    }

    return c.json({ ok: true, emails: createdEmails }, 201);
  });

  // --- TEMPLATES & CAMPAIGNS ---
  app.get("/templates", async (c) => {
    const { ports, op } = await resolveOp(c);
    const templates = await ports.outreach.listTemplates(op.id);
    return c.json({ templates });
  });

  app.post("/templates", zValidator("json", CreateTemplateSchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const body = c.req.valid("json");
    const syntax = validateTemplateSyntax(body.subjectTemplate, body.bodyTextTemplate);
    if (!syntax.valid) {
      return c.json(
        { error: "Unknown template variables", unknownVariables: syntax.unknownVariables },
        400,
      );
    }
    const template = await ports.outreach.createTemplate({
      operatorId: op.id,
      ...body,
    });
    return c.json({ template }, 201);
  });

  app.patch("/templates/:id", async (c) => {
    const { ports } = await resolveOp(c);
    const patch = (await c.req.json()) as Partial<EmailTemplateRecord>;
    await ports.outreach.updateTemplate(c.req.param("id"), patch);
    return c.json({ ok: true });
  });

  app.delete("/templates/:id", async (c) => {
    const { ports } = await resolveOp(c);
    await ports.outreach.deleteTemplate(c.req.param("id"));
    return c.json({ ok: true });
  });

  app.get("/campaigns", async (c) => {
    const { ports, op } = await resolveOp(c);
    const campaigns = await ports.outreach.listCampaigns(op.id);
    return c.json({ campaigns });
  });

  app.post("/campaigns", zValidator("json", CreateCampaignSchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const body = c.req.valid("json");
    const campaign = await ports.outreach.createCampaign({
      operatorId: op.id,
      oauthConnectionId: body.oauthConnectionId,
      name: body.name,
      dailyLimit: body.dailyLimit,
      trackOpens: body.trackOpens,
    });
    if (body.steps) {
      for (const s of body.steps) {
        await ports.outreach.addCampaignStep({ campaignId: campaign.id, ...s });
      }
    }
    return c.json({ campaign }, 201);
  });

  app.patch("/campaigns/:id", async (c) => {
    const { ports } = await resolveOp(c);
    const patch = (await c.req.json()) as Partial<CampaignRecord>;
    await ports.outreach.updateCampaign(c.req.param("id"), patch);
    return c.json({ ok: true });
  });

  // --- OUTREACH QUEUE & MANUAL TICK ---
  app.get("/outreach/queue", async (c) => {
    const { ports } = await resolveOp(c);
    const [pending, drafting, draftCreated] = await Promise.all([
      ports.outreach.listByStatus("pending_approval", 50),
      ports.outreach.listByStatus("drafting", 50),
      ports.outreach.listByStatus("draft_created", 50),
    ]);
    return c.json({ queue: [...pending, ...drafting, ...draftCreated] });
  });

  app.post("/outreach/:emailId/approve", async (c) => {
    const { ports } = await resolveOp(c);
    await ports.outreach.updateOutreachEmail(c.req.param("emailId"), {
      scheduledFor: new Date().toISOString(),
    });
    return c.json({ ok: true });
  });

  app.post("/outreach/:emailId/skip", async (c) => {
    const { ports } = await resolveOp(c);
    await ports.outreach.updateOutreachEmail(c.req.param("emailId"), {
      status: "skipped_halted",
    });
    return c.json({ ok: true });
  });

  app.post("/outreach/tick", async (c) => {
    const { ports, op } = await resolveOp(c);
    const sync = await runGmailInboxSyncTick(ports, {
      operatorId: op.id,
      encryptionKey: config.getEncryptionKey(c.env),
      clientId: config.getClientId(c.env),
      clientSecret: config.getClientSecret(c.env),
    });
    const draft = await runOutreachDraftTick(ports, {
      operatorId: op.id,
      appBaseUrl: config.getAppBaseUrl(c.env),
      encryptionKey: config.getEncryptionKey(c.env),
      clientId: config.getClientId(c.env),
      clientSecret: config.getClientSecret(c.env),
      tokenSecret: config.getTokenSecret(c.env),
    });
    return c.json({ sync, draft });
  });

  // --- NOTIFICATIONS ---
  app.get("/notifications", async (c) => {
    const { ports, op } = await resolveOp(c);
    const notifications = await ports.notifications.listUnread(op.id);
    return c.json({ notifications });
  });

  app.post("/notifications/:id/read", async (c) => {
    const { ports } = await resolveOp(c);
    await ports.notifications.markRead(c.req.param("id"));
    return c.json({ ok: true });
  });

  // --- INBOX & REPLY DRAFTS ---
  app.get("/inbox", async (c) => {
    const { ports, op } = await resolveOp(c);
    const [sent, bounced, draftCreated] = await Promise.all([
      ports.outreach.listByStatus("sent", 100),
      ports.outreach.listByStatus("bounced", 50),
      ports.outreach.listByStatus("draft_created", 50),
    ]);
    const replies = sent.filter((e) => Boolean(e.repliedAt));
    const leads = await ports.leads.listByOperator(op.id);
    const recentEvents = [];
    for (const l of leads.slice(0, 50)) {
      const evs = await ports.outreach.listEventsByLead(l.id);
      recentEvents.push(...evs);
    }
    return c.json({
      draftsReady: draftCreated,
      replies,
      bounces: bounced,
      events: recentEvents.slice(0, 100),
    });
  });

  app.post("/inbox/:emailId/classify", zValidator("json", ClassifyReplySchema), async (c) => {
    const { ports } = await resolveOp(c);
    const emailId = c.req.param("emailId");
    const { classification } = c.req.valid("json");
    const email = await ports.outreach.getOutreachEmail(emailId);
    if (!email) return c.json({ error: "Outreach email not found" }, 404);

    await ports.outreach.updateOutreachEmail(emailId, {
      replyClassification: classification as ReplyClassification,
    });
    const lead = await ports.leads.getById(email.leadId);
    if (lead) {
      const nextState: LeadLifecycleState =
        classification === "unsubscribe"
          ? "unsubscribed"
          : classification === "positive" || classification === "info_request"
            ? "replied_positive"
            : classification === "negative"
              ? "replied_negative"
              : "replied_neutral";
      if (lead.lifecycleState === "ready_for_outreach") {
        await transitionLeadState(ports, { leadId: lead.id, toState: "in_sequence" });
      }
      await transitionLeadState(ports, { leadId: lead.id, toState: nextState });
    }
    return c.json({ ok: true });
  });

  app.post("/inbox/:emailId/reply", async (c) => {
    const { ports, op } = await resolveOp(c);
    const emailId = c.req.param("emailId");
    const body = (await c.req.json()) as { bodyText?: string; subject?: string };
    if (!body.bodyText?.trim()) return c.json({ error: "bodyText is required" }, 400);

    const orig = await ports.outreach.getOutreachEmail(emailId);
    if (!orig) return c.json({ error: "Outreach email not found" }, 404);
    const conn = await ports.oauth.getById(orig.oauthConnectionId);
    if (!conn) return c.json({ error: "OAuth connection not found" }, 404);
    const contacts = await ports.leads.listContacts(orig.leadId);
    const contact = contacts.find((ct) => ct.id === orig.contactId);
    if (!contact) return c.json({ error: "Contact not found" }, 404);

    const accessToken = await getValidGmailAccessToken({
      ports,
      connection: conn,
      encryptionKey: config.getEncryptionKey(c.env),
      clientId: config.getClientId(c.env),
      clientSecret: config.getClientSecret(c.env),
    });

    const unsubToken = await createSignedUnsubscribeToken(
      { leadId: orig.leadId, contactId: contact.id, email: contact.email, operatorId: op.id },
      config.getTokenSecret(c.env),
    );
    const base = config.getAppBaseUrl(c.env).replace(/\/+$/, "");

    const mime = composeGmailMimeMessage({
      outreachEmailId: `${orig.id}-reply-${Date.now()}`,
      fromName: conn.senderName || op.displayName,
      fromEmail: conn.senderEmail,
      toEmail: contact.email,
      subject: body.subject ?? `Re: ${orig.renderedSubject}`,
      bodyText: body.bodyText,
      unsubscribeUrl: `${base}/unsubscribe/${unsubToken}`,
      trackOpens: false,
      inReplyToMessageId: orig.rfcMessageId,
      referencesMessageIds: orig.rfcMessageId ? [orig.rfcMessageId] : [],
      threadId: orig.gmailThreadId,
    });

    const draftPayload: { message: { raw: string; threadId?: string } } = {
      message: { raw: mime.rawBase64Url },
    };
    if (mime.threadId) draftPayload.message.threadId = mime.threadId;

    const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/drafts", {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(draftPayload),
    });
    if (!res.ok) return c.json({ error: `Gmail drafts.create failed: ${res.status}` }, 502);
    const created = (await res.json()) as { id: string };
    return c.json({ ok: true, gmailDraftId: created.id });
  });

  // --- DEALS, SUPPRESSION & KPIS ---
  app.get("/deals", async (c) => {
    const { ports, op } = await resolveOp(c);
    const deals = await ports.deals.listByOperator(op.id);
    return c.json({ deals });
  });

  app.post("/deals", zValidator("json", CreateDealSchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const body = c.req.valid("json");
    const deal = await ports.deals.create({ operatorId: op.id, ...body });
    const lead = await ports.leads.getById(body.leadId);
    if (lead) {
      try {
        await transitionLeadState(ports, { leadId: lead.id, toState: body.stage });
      } catch {
        // Allow deal creation even if lead was already in a later stage
      }
    }
    return c.json({ deal }, 201);
  });

  app.patch("/deals/:id", async (c) => {
    const { ports } = await resolveOp(c);
    const patch = (await c.req.json()) as { stage?: DealStage; mrrValueCents?: number; oneTimeValueCents?: number; notes?: string };
    const deal = await ports.deals.update(c.req.param("id"), patch);
    if (patch.stage) {
      try {
        await transitionLeadState(ports, { leadId: deal.leadId, toState: patch.stage });
      } catch {
        // Ignore illegal jump if already in terminal state
      }
    }
    return c.json({ deal });
  });

  app.get("/suppression", async (c) => {
    const { ports, op } = await resolveOp(c);
    const entries = await ports.suppression.list(op.id);
    return c.json({ entries });
  });

  app.post("/suppression", async (c) => {
    const { ports, op } = await resolveOp(c);
    const body = (await c.req.json()) as { entryType: "email" | "domain"; value: string; reason?: string };
    const entry = await ports.suppression.add(op.id, {
      entryType: body.entryType,
      value: body.value.toLowerCase(),
      reason: (body.reason as "manual_block") ?? "manual_block",
    });
    return c.json({ entry }, 201);
  });

  app.delete("/suppression/:id", async (c) => {
    const { ports, op } = await resolveOp(c);
    await ports.suppression.remove(op.id, c.req.param("id"));
    return c.json({ ok: true });
  });

  app.get("/kpis", async (c) => {
    const { ports, op } = await resolveOp(c);
    const window = (c.req.query("window") as KpiWindow | undefined) ?? "30d";
    const campaignId = c.req.query("campaignId") || undefined;
    const report = await computeSoloAgencyKpis(ports, {
      operatorId: op.id,
      window,
      campaignId,
    });
    return c.json(report);
  });

  return app;
}
