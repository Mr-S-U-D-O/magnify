import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { z } from "zod";
import { computeSoloAgencyKpis, type KpiWindow } from "../../analysis/kpi-engine.js";
import { transitionLeadState } from "../../core/lifecycle/lead-state-machine.js";
import type {
  AuditRecord,
  DealRecord,
  LeadContactRecord,
  LeadLifecycleState,
  LeadRecord,
  OutreachEmailRecord,
  ReplyClassification,
  StoragePorts,
} from "../../core/ports/repositories.js";
import { buildQuickWinFixPack } from "../../lead-magnet/fix-pack.js";
import { verifyEmailSyntaxAndMx } from "../../modules/contact-discovery.js";
import { classifyEmailType } from "../../modules/contact-parser.js";
import { generateOutreachEmailPair } from "../../outreach/ai-email-writer.js";
import {
  getCrmOutreachFromAudit,
  parseEvidenceSummary,
  updateAuditCrmOutreach,
  type AiCrmFields,
  type SheetEmailStatus,
} from "../../outreach/crm-outreach-state.js";
import { ensureDefaultOutreachSeed } from "../../outreach/default-sequences.js";
import { runOutreachDraftTick } from "../../outreach/draft-scheduler.js";
import { getValidGmailAccessToken } from "../../outreach/gmail-oauth.js";
import { runGmailInboxSyncTick } from "../../outreach/gmail-sync.js";
import { composeGmailMimeMessage } from "../../outreach/mime-composer.js";
import {
  renderAndValidateOutreachEmail,
  validateTemplateSyntax,
} from "../../outreach/pre-send-gate.js";
import type { OutreachVariableContext } from "../../outreach/template-engine.js";
import { DEFAULT_PROMPTS, type PromptFileName } from "../../prompts/default-prompts.js";
import type { IcpTier } from "../../scoring/icp-fit.js";
import { parseLeadsCsv } from "../../utils/csv.js";
import { newToken } from "../../utils/id.js";
import { normalizeTargetUrl } from "../../utils/url.js";
import { createSignedUnsubscribeToken } from "./tracking-and-unsub.js";

export interface ReadinessContext {
  hasPsiKey: boolean;
  hasSerpKey: boolean;
  hasGeminiKey: boolean;
  hasTallyUrl: boolean;
}

export interface OutreachApiConfig {
  getPorts: (env: unknown) => StoragePorts;
  getOperatorEmail: (env: unknown) => string;
  getAppBaseUrl: (env: unknown) => string;
  getEncryptionKey: (env: unknown) => string;
  getClientId: (env: unknown) => string;
  getClientSecret: (env: unknown) => string;
  getTokenSecret: (env: unknown) => string;
  getGeminiApiKey?: (env: unknown) => string | undefined;
  onGeminiUsage?: (units: number, env: unknown, operatorId: string) => Promise<void> | void;
  getReadinessContext?: (env: unknown) => ReadinessContext;
  onOperatorUpdated?: (
    operator: import("../../core/ports/repositories.js").OperatorRecord,
    env: unknown,
  ) => Promise<void> | void;
  onRunFullAudit?: (
    lead: import("../../core/ports/repositories.js").LeadRecord,
    op: import("../../core/ports/repositories.js").OperatorRecord,
    env: unknown,
  ) => Promise<{ jobId?: string; job?: unknown } | void>;
  onDeleteLeadCleanup?: (domain: string, slugs: string[]) => Promise<void>;
  onResetAllCleanup?: () => Promise<void>;
  loadPromptTemplate?: (filename: string) => string | null;
}

const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Must be a valid #RRGGBB hex color");

const UpdateOperatorSchema = z.object({
  displayName: z.string().min(1).max(80).optional(),
  agencyName: z.string().min(1).max(80).optional(),
  agencyTagline: z.string().max(160).nullable().optional(),
  agencyWebsite: z.string().max(200).nullable().optional(),
  agencyPhone: z.string().max(60).nullable().optional(),
  physicalPostalAddress: z.string().max(300).optional(),
  bookingLink: z.string().max(300).nullable().optional(),
  dailySendCap: z.number().int().min(1).max(200).optional(),
  sendWindowStartUtc: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  sendWindowEndUtc: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  timezone: z.string().min(1).max(80).optional(),
  accentColor: HexColorSchema.optional(),
  primaryDark: HexColorSchema.optional(),
});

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

const UpdateTemplateSchema = z.object({
  name: z.string().min(1).optional(),
  archetypeFilter: z.string().nullable().optional(),
  subjectTemplate: z.string().min(1).optional(),
  bodyTextTemplate: z.string().min(1).optional(),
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

const UpdateCampaignSchema = z.object({
  name: z.string().min(1).optional(),
  status: z.enum(["draft", "active", "paused", "archived"]).optional(),
  dailyLimit: z.number().int().min(1).max(100).optional(),
  trackOpens: z.boolean().optional(),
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

const ReplyDraftSchema = z.object({
  bodyText: z.string().min(1),
  subject: z.string().optional(),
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

const UpdateDealSchema = z.object({
  stage: z.enum(["meeting_booked", "proposal_sent", "client_won", "client_lost"]).optional(),
  title: z.string().min(1).optional(),
  mrrValueCents: z.number().int().min(0).optional(),
  oneTimeValueCents: z.number().int().min(0).optional(),
  notes: z.string().optional(),
  lossReason: z.string().nullable().optional(),
});

const CreateSuppressionSchema = z.object({
  entryType: z.enum(["email", "domain"]),
  value: z.string().min(1),
  reason: z
    .enum(["unsubscribed", "hard_bounce", "negative_reply", "manual_block", "competitor_or_client"])
    .optional(),
});

const SheetBulkSchema = z.object({
  leadIds: z.array(z.string().min(1)).min(1),
  action: z.enum(["delete", "run_full_audit", "set_stage"]),
  stage: z
    .enum([
      "new",
      "queued_for_audit",
      "rejected",
      "audited",
      "ready_for_outreach",
      "in_sequence",
      "replied_positive",
      "replied_neutral",
      "replied_negative",
      "bounced",
      "unsubscribed",
      "tally_submitted",
      "meeting_booked",
      "proposal_sent",
      "client_won",
      "client_lost",
      "nurture",
    ])
    .optional(),
});

const GenerateSheetEmailSchema = z.object({
  mode: z.enum(["email1_brief", "followup_microsite"]).default("email1_brief"),
  instructions: z.string().optional(),
  currentSubject: z.string().optional(),
  currentBody: z.string().optional(),
});

const SheetEmailStatusSchema = z.object({
  emailStatus: z.enum([
    "not_drafted",
    "email_1_ready",
    "email_1_sent",
    "replied",
    "followup_ready",
    "followup_sent",
    "bounced",
  ]),
  subject: z.string().optional(),
  bodyText: z.string().optional(),
});

const SheetGmailDraftSchema = z.object({
  mode: z.enum(["email1_brief", "followup_microsite"]).default("email1_brief"),
  subject: z.string().min(1),
  bodyText: z.string().min(1),
});

function parseBoundedPagination(
  limitParam: string | undefined,
  offsetParam: string | undefined,
): { limit: number; offset: number } {
  const parsedLimit = limitParam ? Number(limitParam) : 200;
  const parsedOffset = offsetParam ? Number(offsetParam) : 0;
  const limit = Number.isFinite(parsedLimit)
    ? Math.max(1, Math.min(500, Math.floor(parsedLimit)))
    : 200;
  const offset = Number.isFinite(parsedOffset) ? Math.max(0, Math.floor(parsedOffset)) : 0;
  return { limit, offset };
}

function groupByLeadId<T extends { leadId: string }>(items: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    let list = map.get(item.leadId);
    if (!list) {
      list = [];
      map.set(item.leadId, list);
    }
    list.push(item);
  }
  return map;
}

export function createOutreachApiRoutes(config: OutreachApiConfig) {
  const app = new Hono();

  async function resolveOp(c: { env: unknown }) {
    const ports = config.getPorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(config.getOperatorEmail(c.env));
    return { ports, op };
  }

  function resolvePromptTemplate(filename: PromptFileName): string {
    return config.loadPromptTemplate?.(filename) ?? DEFAULT_PROMPTS[filename];
  }

  function resolveGeminiHooks(env: unknown, operatorId: string) {
    const apiKey = config.getGeminiApiKey?.(env);
    const onUsage = config.onGeminiUsage
      ? (units: number) => config.onGeminiUsage!(units, env, operatorId)
      : undefined;
    return {
      ...(apiKey !== undefined ? { apiKey } : {}),
      ...(onUsage ? { onUsage } : {}),
    };
  }

  // --- OPERATOR PROFILE & ONBOARDING READINESS ---
  app.get("/operator", async (c) => {
    const { op } = await resolveOp(c);
    return c.json({ operator: op });
  });

  app.put("/operator", zValidator("json", UpdateOperatorSchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const body = c.req.valid("json");
    const updated = await ports.operators.update(op.id, body);
    if (config.onOperatorUpdated) {
      await Promise.resolve(config.onOperatorUpdated(updated, c.env)).catch(() => {});
    }
    return c.json({ ok: true, operator: updated });
  });

  app.get("/system/readiness", async (c) => {
    const { ports, op } = await resolveOp(c);
    const [conns, templates] = await Promise.all([
      ports.oauth.listByOperator(op.id),
      ports.outreach.listTemplates(op.id),
    ]);
    const ctx = config.getReadinessContext?.(c.env);
    const connectedConn = conns.find((cn) => cn.status === "connected") ?? null;

    const brandingConfigured = Boolean(
      op.agencyName?.trim() &&
        (op.agencyWebsite?.trim() || op.agencyPhone?.trim() || op.email?.trim()),
    );
    const postalAddressSet = op.physicalPostalAddress.trim().length >= 8;
    const bookingLinkSet = Boolean(op.bookingLink?.trim() || ctx?.hasTallyUrl);
    const gmailConnected = Boolean(connectedConn);
    const templatesReady = templates.length >= 1;
    const auditsApiReady = ctx
      ? Boolean(ctx.hasPsiKey || ctx.hasSerpKey || ctx.hasGeminiKey)
      : true;

    const checks = {
      brandingConfigured,
      postalAddressSet,
      bookingLinkSet,
      gmailConnected,
      templatesReady,
      auditsApiReady,
    };
    const missingItems = Object.entries(checks)
      .filter(([, ok]) => !ok)
      .map(([k]) => k);

    return c.json({
      ready: missingItems.length === 0,
      ...checks,
      checks,
      missingItems,
      senderEmail: connectedConn?.senderEmail ?? null,
    });
  });

  // --- LEADS SHEET (GOOGLE SHEETS-STYLE CONSOLIDATED VIEW) ---
  app.get("/sheet", async (c) => {
    const { ports, op } = await resolveOp(c);
    await ports.audits.backfillFromOutputDir();
    await ensureDefaultOutreachSeed(ports, op.id);

    const state = c.req.query("state") as LeadLifecycleState | undefined;
    const tier = c.req.query("tier") as IcpTier | undefined;
    const q = c.req.query("q") || undefined;
    const { limit, offset } = parseBoundedPagination(c.req.query("limit"), c.req.query("offset"));

    const [
      filteredLeads,
      deals,
      campaigns,
      templates,
      conns,
      allContacts,
      latestAudits,
      allOutreach,
    ] = await Promise.all([
      ports.leads.listByOperator(op.id, {
        lifecycleState: state || undefined,
        icpTier: tier || undefined,
        q,
      }),
      ports.deals.listByOperator(op.id),
      ports.outreach.listCampaigns(op.id),
      ports.outreach.listTemplates(op.id),
      ports.oauth.listByOperator(op.id),
      ports.leads.listContactsByOperator(op.id),
      ports.audits.listLatestByOperator(op.id),
      ports.outreach.listOutreachByOperator(op.id, 1000),
    ]);

    const total = filteredLeads.length;
    const pagedLeads = filteredLeads.slice(offset, offset + limit);

    const contactsByLead = groupByLeadId<LeadContactRecord>(allContacts);
    const auditsByLead = groupByLeadId<AuditRecord>(latestAudits);
    const emailsByLead = groupByLeadId<OutreachEmailRecord>(allOutreach);
    const dealByLead = new Map<string, DealRecord>();
    for (const d of deals) {
      if (!dealByLead.has(d.leadId)) dealByLead.set(d.leadId, d);
    }

    const rows = pagedLeads.map((lead) => {
      const contacts = contactsByLead.get(lead.id) ?? [];
      const audits = auditsByLead.get(lead.id) ?? [];
      const emails = emailsByLead.get(lead.id) ?? [];
      const primaryContact = contacts.find((ct) => ct.isPrimary) ?? contacts[0] ?? null;
      const latestAudit =
        (lead.latestAuditId ? audits.find((a) => a.id === lead.latestAuditId) : undefined) ??
        audits[0] ??
        null;
      const latestDeal = dealByLead.get(lead.id) ?? null;

      const draftsCreated = emails.filter((e) => e.status === "draft_created").length;
      const sentCount = emails.filter((e) => e.status === "sent").length;
      const openCount = emails.reduce((s, e) => s + (e.openCount || 0), 0);
      const repliedAt = emails.find((e) => Boolean(e.repliedAt))?.repliedAt ?? null;
      const latestStatus = emails[0]?.status ?? null;
      const crmOutreach = getCrmOutreachFromAudit(latestAudit);
      const summary = parseEvidenceSummary(latestAudit?.evidenceSummaryJson ?? null);
      const aiCrmFields = (summary["aiCrmFields"] as AiCrmFields | undefined) ?? null;

      return {
        lead,
        primaryContact,
        latestAudit: latestAudit
          ? {
              id: latestAudit.id,
              tier: latestAudit.tier,
              v3HealthScore: latestAudit.v3HealthScore,
              confidence: latestAudit.confidence,
              topCompetitorDomain: latestAudit.topCompetitorDomain,
              publicSlug: latestAudit.publicSlug,
              micrositeEnabled: latestAudit.micrositeEnabled,
              micrositeViewsCount: latestAudit.micrositeViewsCount,
              reviewedByOperatorAt: latestAudit.reviewedByOperatorAt,
            }
          : null,
        aiCrmFields,
        crmOutreach,
        briefPdfUrl: latestAudit
          ? `/api/audits/${encodeURIComponent(lead.registrableDomain)}/brief/pdf`
          : null,
        outreachSummary: {
          totalSteps: emails.length,
          draftsCreated,
          sentCount,
          openCount,
          repliedAt,
          latestStatus,
        },
        latestDeal: latestDeal
          ? { id: latestDeal.id, stage: latestDeal.stage, mrrValueCents: latestDeal.mrrValueCents }
          : null,
      };
    });

    return c.json({ rows, total, limit, offset, campaigns, templates, gmailConnections: conns });
  });

  app.post("/sheet/bulk", zValidator("json", SheetBulkSchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const body = c.req.valid("json");
    const leadIds = Array.from(new Set(body.leadIds.map((x) => x.trim()).filter(Boolean)));
    if (leadIds.length === 0) return c.json({ error: "No leads selected" }, 400);

    const startedJobs: Array<{ jobId?: string; job?: unknown }> = [];
    let affected = 0;

    for (const id of leadIds) {
      const lead = await ports.leads.getById(id);
      if (!lead || lead.operatorId !== op.id) continue;
      affected += 1;

      if (body.action === "delete") {
        const audits = await ports.audits.listByLead(id);
        const slugs = audits.map((a) => a.publicSlug).filter((s): s is string => Boolean(s));
        await ports.leads.delete(id);
        if (config.onDeleteLeadCleanup) {
          await config.onDeleteLeadCleanup(lead.registrableDomain, slugs).catch(() => {});
        }
      } else if (body.action === "run_full_audit") {
        const updated = await ports.leads.update(id, { lifecycleState: "queued_for_audit" });
        if (config.onRunFullAudit) {
          const started = await config.onRunFullAudit(updated, op, c.env);
          if (started) startedJobs.push(started);
        }
      } else if (body.action === "set_stage" && body.stage) {
        await ports.leads.update(id, { lifecycleState: body.stage });
      }
    }

    return c.json({ ok: true, affected, startedJobs });
  });

  app.post("/sheet/:leadId/generate-email", zValidator("json", GenerateSheetEmailSchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const leadId = c.req.param("leadId");
    const body = c.req.valid("json");
    const mode = body.mode;

    const lead = await ports.leads.getById(leadId);
    if (!lead || lead.operatorId !== op.id) return c.json({ error: "Lead not found" }, 404);
    const audits = await ports.audits.listByLead(lead.id);
    const audit =
      (lead.latestAuditId ? audits.find((a) => a.id === lead.latestAuditId) : undefined) ?? audits[0];
    if (!audit) return c.json({ error: "Run an audit for this lead first" }, 400);

    const contacts = await ports.leads.listContacts(lead.id);
    const primary = contacts.find((ct) => ct.isPrimary) ?? contacts[0] ?? null;
    const base = config.getAppBaseUrl(c.env).replace(/\/+$/, "");
    const slug = audit.publicSlug || lead.registrableDomain;

    if (mode === "followup_microsite" && !audit.micrositeEnabled) {
      await ports.audits.markReviewed(audit.id);
      await ports.audits.update(audit.id, { micrositeEnabled: true, publicSlug: slug });
    }

    const summary = parseEvidenceSummary(audit.evidenceSummaryJson);
    const fakeReport = {
      stage1: {
        target: { registrableDomain: lead.registrableDomain, normalizedUrl: lead.normalizedUrl },
        modules: {
          pagespeed: {
            data: summary["mobileLcpSeconds"]
              ? { mobile: { vitals: { lcpDisplay: `${summary["mobileLcpSeconds"]}s` } } }
              : null,
          },
        },
      },
      decisionEngine: { primaryOutreachHook: summary["topFinding1"] ?? null },
      stage4: { dualNarrative: { brief: { topThreeFixes: summary["topThreeFixes"] ?? [] } } },
    } as never;

    const generated = await generateOutreachEmailPair({
      mode,
      domain: lead.registrableDomain,
      companyName: lead.companyName || lead.registrableDomain,
      firstName: primary?.firstName ?? null,
      micrositeUrl: `${base}/r/${slug}`,
      senderName: op.displayName || "Mosa",
      senderAgency: op.agencyName || "Magnify",
      report: fakeReport,
      instructions: body.instructions,
      currentDraft:
        body.currentSubject || body.currentBody
          ? { subject: body.currentSubject, bodyText: body.currentBody }
          : undefined,
      promptTemplate: resolvePromptTemplate(
        mode === "email1_brief" ? "05-outreach-email1.txt" : "06-outreach-followup.txt",
      ),
      ...resolveGeminiHooks(c.env, op.id),
    });

    const crmOutreach = await updateAuditCrmOutreach(ports, audit, (prev) => {
      const draft = {
        subject: generated.subject,
        bodyText: generated.bodyText,
        generatedAt: new Date().toISOString(),
        sentAt: null,
        usedAi: generated.usedAi,
      };
      if (mode === "email1_brief") {
        return {
          ...prev,
          emailStatus: prev.emailStatus === "not_drafted" ? "email_1_ready" : prev.emailStatus,
          email1: draft,
        };
      }
      return {
        ...prev,
        emailStatus: "followup_ready",
        followUp: draft,
      };
    });

    return c.json({ ok: true, crmOutreach, publicSlug: slug });
  });

  app.post("/sheet/:leadId/email-status", zValidator("json", SheetEmailStatusSchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const leadId = c.req.param("leadId");
    const body = c.req.valid("json");

    const lead = await ports.leads.getById(leadId);
    if (!lead || lead.operatorId !== op.id) return c.json({ error: "Lead not found" }, 404);
    const audits = await ports.audits.listByLead(lead.id);
    const audit =
      (lead.latestAuditId ? audits.find((a) => a.id === lead.latestAuditId) : undefined) ?? audits[0];
    if (!audit) return c.json({ error: "Audit not found for lead" }, 404);

    const nowIso = new Date().toISOString();
    const base = config.getAppBaseUrl(c.env).replace(/\/+$/, "");
    const slug = audit.publicSlug || lead.registrableDomain;

    let crmOutreach = await updateAuditCrmOutreach(ports, audit, (prev) => {
      const next = { ...prev, emailStatus: body.emailStatus as SheetEmailStatus };
      if (body.emailStatus === "email_1_sent") {
        next.email1 = {
          subject: body.subject ?? prev.email1?.subject ?? `Quick 2-page audit for ${lead.registrableDomain}`,
          bodyText: body.bodyText ?? prev.email1?.bodyText ?? "",
          generatedAt: prev.email1?.generatedAt ?? nowIso,
          sentAt: prev.email1?.sentAt ?? nowIso,
        };
      } else if (body.emailStatus === "replied") {
        next.repliedAt = prev.repliedAt ?? nowIso;
      } else if (body.emailStatus === "followup_sent") {
        next.followUp = {
          subject: body.subject ?? prev.followUp?.subject ?? `Re: ${lead.registrableDomain} — full breakdown`,
          bodyText: body.bodyText ?? prev.followUp?.bodyText ?? "",
          generatedAt: prev.followUp?.generatedAt ?? nowIso,
          sentAt: prev.followUp?.sentAt ?? nowIso,
        };
      }
      return next;
    });

    if (body.emailStatus === "email_1_sent") {
      await ports.outreach.recordEvent({
        outreachEmailId: null,
        leadId: lead.id,
        auditId: audit.id,
        eventType: "sent",
        userAgent: null,
        ipHash: null,
        metadataJson: JSON.stringify({ step: 1, source: "sheet_crm" }),
        occurredAt: nowIso,
      });
      await ports.leads.update(lead.id, {
        lastContactedAt: nowIso,
        ...(lead.lifecycleState === "audited" || lead.lifecycleState === "ready_for_outreach"
          ? { lifecycleState: "in_sequence" }
          : {}),
      });
    } else if (body.emailStatus === "replied") {
      await ports.audits.markReviewed(audit.id);
      await ports.audits.update(audit.id, { micrositeEnabled: true, publicSlug: slug });
      await ports.outreach.recordEvent({
        outreachEmailId: null,
        leadId: lead.id,
        auditId: audit.id,
        eventType: "reply_received",
        userAgent: null,
        ipHash: null,
        metadataJson: JSON.stringify({ source: "sheet_crm" }),
        occurredAt: nowIso,
      });
      await ports.leads.update(lead.id, {
        lastRepliedAt: nowIso,
        lifecycleState: "replied_positive",
      });

      const contacts = await ports.leads.listContacts(lead.id);
      const primary = contacts.find((ct) => ct.isPrimary) ?? contacts[0] ?? null;
      const summary = parseEvidenceSummary(audit.evidenceSummaryJson);
      const fakeReport = {
        stage1: {
          target: { registrableDomain: lead.registrableDomain, normalizedUrl: lead.normalizedUrl },
          modules: {},
        },
        decisionEngine: { primaryOutreachHook: summary["topFinding1"] ?? null },
        stage4: { dualNarrative: { brief: { topThreeFixes: summary["topThreeFixes"] ?? [] } } },
      } as never;
      const followUpGen = await generateOutreachEmailPair({
        mode: "followup_microsite",
        domain: lead.registrableDomain,
        companyName: lead.companyName || lead.registrableDomain,
        firstName: primary?.firstName ?? null,
        micrositeUrl: `${base}/r/${slug}`,
        senderName: op.displayName || "Mosa",
        senderAgency: op.agencyName || "Magnify",
        report: fakeReport,
        promptTemplate: resolvePromptTemplate("06-outreach-followup.txt"),
        ...resolveGeminiHooks(c.env, op.id),
      });
      crmOutreach = await updateAuditCrmOutreach(ports, audit, (prev) => ({
        ...prev,
        emailStatus: "followup_ready",
        followUp: {
          subject: followUpGen.subject,
          bodyText: followUpGen.bodyText,
          generatedAt: new Date().toISOString(),
          sentAt: null,
          usedAi: followUpGen.usedAi,
        },
      }));
    } else if (body.emailStatus === "followup_sent") {
      await ports.outreach.recordEvent({
        outreachEmailId: null,
        leadId: lead.id,
        auditId: audit.id,
        eventType: "sent",
        userAgent: null,
        ipHash: null,
        metadataJson: JSON.stringify({ step: 2, source: "sheet_crm" }),
        occurredAt: nowIso,
      });
    }

    return c.json({ ok: true, crmOutreach, publicSlug: slug });
  });

  app.post("/sheet/:leadId/gmail-draft", zValidator("json", SheetGmailDraftSchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const leadId = c.req.param("leadId");
    const body = c.req.valid("json");

    const lead = await ports.leads.getById(leadId);
    if (!lead || lead.operatorId !== op.id) return c.json({ error: "Lead not found" }, 404);
    const contacts = await ports.leads.listContacts(lead.id);
    const contact = contacts.find((ct) => ct.isPrimary) ?? contacts[0];
    if (!contact) return c.json({ error: "Add a Contact Email for this lead first" }, 400);

    const suppressed = await ports.suppression.isSuppressed(
      op.id,
      contact.email,
      lead.registrableDomain,
    );
    if (suppressed) {
      return c.json(
        { error: `Contact ${contact.email} or domain ${lead.registrableDomain} is on the suppression list` },
        400,
      );
    }

    const unsubToken = await createSignedUnsubscribeToken(
      { leadId: lead.id, contactId: contact.id, email: contact.email, operatorId: op.id },
      config.getTokenSecret(c.env),
    );
    const base = config.getAppBaseUrl(c.env).replace(/\/+$/, "");
    const unsubscribeUrl = `${base}/unsubscribe/${unsubToken}`;

    const gate = renderAndValidateOutreachEmail({
      subjectTemplate: body.subject,
      bodyTextTemplate: body.bodyText,
      context: {
        first_name: contact.firstName ?? null,
        company_name: lead.companyName ?? null,
        domain: lead.registrableDomain,
        unsubscribe_url: unsubscribeUrl,
      },
      physicalPostalAddress: op.physicalPostalAddress,
      requirePostalAddress: true,
    });
    if (!gate.ok) {
      return c.json(
        {
          error: gate.errors.join("; "),
          errors: gate.errors,
          lintWarnings: gate.lintWarnings,
        },
        400,
      );
    }

    const conns = await ports.oauth.listByOperator(op.id);
    const conn = conns.find((cn) => cn.status === "connected");
    if (!conn) return c.json({ error: "Connect your Gmail account in Settings first" }, 400);

    const accessToken = await getValidGmailAccessToken({
      ports,
      connection: conn,
      encryptionKey: config.getEncryptionKey(c.env),
      clientId: config.getClientId(c.env),
      clientSecret: config.getClientSecret(c.env),
    });

    const mime = composeGmailMimeMessage({
      outreachEmailId: `sheet-${lead.id}-${Date.now()}`,
      fromName: conn.senderName || op.displayName,
      fromEmail: conn.senderEmail,
      toEmail: contact.email,
      subject: gate.renderedSubject,
      bodyText: gate.renderedText,
      unsubscribeUrl,
      trackOpens: false,
    });

    const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/drafts", {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: { raw: mime.rawBase64Url } }),
    });
    if (!res.ok) return c.json({ error: `Gmail drafts.create failed: ${res.status}` }, 502);
    const created = (await res.json()) as { id: string };
    return c.json({ ok: true, gmailDraftId: created.id, lintWarnings: gate.lintWarnings });
  });

  // --- LEADS & INTAKE ---
  app.get("/leads", async (c) => {
    const { ports, op } = await resolveOp(c);
    const state = c.req.query("state") as LeadLifecycleState | undefined;
    const tier = c.req.query("tier") as IcpTier | undefined;
    const q = c.req.query("q") || undefined;
    const { limit, offset } = parseBoundedPagination(c.req.query("limit"), c.req.query("offset"));

    const allLeads = await ports.leads.listByOperator(op.id, {
      lifecycleState: state || undefined,
      icpTier: tier || undefined,
      q,
    });
    const leads = allLeads.slice(offset, offset + limit);
    return c.json({ leads, total: allLeads.length, limit, offset });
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
    const parsed = parseLeadsCsv(body.csvText, {
      defaultCountry: body.defaultCountry,
      maxRows: 500,
    });

    if (parsed.rows.length === 0) {
      const msg =
        parsed.invalidRows[0]?.reason ??
        "CSV must include a header row with a url/website/domain column and at least one lead row.";
      return c.json({ error: msg, invalidRows: parsed.invalidRows }, 400);
    }

    const importedLeads: LeadRecord[] = [];
    let duplicateCount = 0;

    for (const row of parsed.rows) {
      const existing = await ports.leads.getByDomain(op.id, row.registrableDomain);
      if (existing) {
        duplicateCount += 1;
        continue;
      }

      const lead = await ports.leads.upsertByDomain(op.id, {
        registrableDomain: row.registrableDomain,
        normalizedUrl: row.normalizedUrl,
        companyName: row.companyName ?? null,
        industryVertical: row.industryVertical ?? null,
        targetKeyword: row.keyword ?? null,
        city: row.city ?? null,
        country: row.country,
        businessScope: row.businessScope,
        sourceType: "csv_import",
        sourceUrl: row.sourceUrl ?? null,
      });

      if (row.contactEmail) {
        await ports.leads.addContact({
          leadId: lead.id,
          fullName: row.contactName ?? null,
          firstName: row.contactName ? row.contactName.split(/\s+/)[0] ?? null : null,
          roleTitle: row.contactTitle ?? null,
          email: row.contactEmail,
          emailType: classifyEmailType(row.contactEmail),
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
      invalidRows: parsed.invalidRows,
    });
  });

  app.get("/leads/:id", async (c) => {
    const { ports, op } = await resolveOp(c);
    const id = c.req.param("id");
    const lead = await ports.leads.getById(id);
    if (!lead || lead.operatorId !== op.id) return c.json({ error: "Lead not found" }, 404);
    const [contacts, audits, outreachEmails, events] = await Promise.all([
      ports.leads.listContacts(id),
      ports.audits.listByLead(id),
      ports.outreach.listOutreachByLead(id),
      ports.outreach.listEventsByLead(id),
    ]);
    return c.json({ lead, contacts, audits, outreachEmails, events });
  });

  app.patch("/leads/:id", zValidator("json", PatchLeadSchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const id = c.req.param("id");
    const existing = await ports.leads.getById(id);
    if (!existing || existing.operatorId !== op.id) return c.json({ error: "Lead not found" }, 404);
    const lead = await ports.leads.update(id, c.req.valid("json"));
    return c.json({ lead });
  });

  app.post("/leads/:id/state", zValidator("json", StateTransitionSchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const id = c.req.param("id");
    const existing = await ports.leads.getById(id);
    if (!existing || existing.operatorId !== op.id) return c.json({ error: "Lead not found" }, 404);
    const { toState } = c.req.valid("json");
    try {
      const lead = await transitionLeadState(ports, {
        leadId: id,
        toState: toState as LeadLifecycleState,
      });
      return c.json({ lead });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
    }
  });

  app.post("/leads/:id/contacts", zValidator("json", AddContactSchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const id = c.req.param("id");
    const existing = await ports.leads.getById(id);
    if (!existing || existing.operatorId !== op.id) return c.json({ error: "Lead not found" }, 404);
    const body = c.req.valid("json");
    const contact = await ports.leads.addContact({
      leadId: id,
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
    const { ports, op } = await resolveOp(c);
    const id = c.req.param("id");
    const existing = await ports.leads.getById(id);
    if (!existing || existing.operatorId !== op.id) return c.json({ error: "Lead not found" }, 404);
    const contacts = await ports.leads.listContacts(id);
    const results = [];
    for (const ct of contacts) {
      const res = await verifyEmailSyntaxAndMx(ct.email);
      await ports.leads.updateContact(ct.id, {
        verificationStatus: res.status,
        verificationProvider: res.provider,
        verifiedAt: new Date().toISOString(),
      });
      results.push({ id: ct.id, email: ct.email, status: res.status, provider: res.provider });
    }
    return c.json({ verified: contacts.length, results });
  });

  // --- REVIEW GATE & CAMPAIGN ENROLLMENT ---
  app.post("/audits/:id/approve-review", async (c) => {
    const { ports, op } = await resolveOp(c);
    const paramId = c.req.param("id");
    let audit =
      (await ports.audits.getById(paramId)) ??
      (await ports.audits.getBySlug(paramId));

    if (!audit) {
      const leadByDomain = await ports.leads.getByDomain(op.id, paramId);
      if (leadByDomain?.latestAuditId) {
        audit = await ports.audits.getById(leadByDomain.latestAuditId);
      }
    }

    if (!audit) {
      await ports.audits.backfillFromOutputDir();
      audit = await ports.audits.getBySlug(paramId);
      if (!audit) {
        const leadByDomain = await ports.leads.getByDomain(op.id, paramId);
        if (leadByDomain?.latestAuditId) {
          audit = await ports.audits.getById(leadByDomain.latestAuditId);
        }
      }
    }

    if (!audit) {
      return c.json({ error: `Audit "${paramId}" could not be found in SQLite or ./output/` }, 404);
    }

    const lead = await ports.leads.getById(audit.leadId);
    if (!lead || lead.operatorId !== op.id) {
      return c.json({ error: `Audit "${paramId}" not found` }, 404);
    }

    const publicSlug = audit.publicSlug || lead.registrableDomain || audit.id;
    const summary = parseEvidenceSummary(audit.evidenceSummaryJson);
    summary["workflow"] = {
      status: "reviewed",
      note: ((summary["workflow"] as { note?: string } | undefined)?.note) ?? "",
      updatedAt: new Date().toISOString(),
    };

    await ports.audits.markReviewed(audit.id);
    await ports.audits.update(audit.id, {
      micrositeEnabled: true,
      publicSlug,
      evidenceSummaryJson: JSON.stringify(summary),
    });

    let updatedLead = lead;
    if (lead.lifecycleState === "audited") {
      try {
        updatedLead = await transitionLeadState(ports, {
          leadId: lead.id,
          toState: "ready_for_outreach",
        });
      } catch {
        // Leave state as-is if contact/suppression guard fails; microsite is still published
      }
    }
    console.log(`[Magnify Microsite] Published audit ${audit.id} — microsite live at /r/${publicSlug}`);
    return c.json({
      ok: true,
      auditId: audit.id,
      publicSlug,
      micrositeEnabled: true,
      lead: updatedLead,
    });
  });

  app.post("/audits/:id/toggle-microsite", async (c) => {
    const { ports, op } = await resolveOp(c);
    const paramId = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as { enabled?: boolean };

    let audit =
      (await ports.audits.getById(paramId)) ??
      (await ports.audits.getBySlug(paramId));

    if (!audit) {
      const leadByDomain = await ports.leads.getByDomain(op.id, paramId);
      if (leadByDomain?.latestAuditId) {
        audit = await ports.audits.getById(leadByDomain.latestAuditId);
      }
    }
    if (!audit) {
      await ports.audits.backfillFromOutputDir();
      audit = await ports.audits.getBySlug(paramId);
    }
    if (!audit) {
      return c.json({ error: `Audit "${paramId}" not found` }, 404);
    }

    const lead = await ports.leads.getById(audit.leadId);
    if (!lead || lead.operatorId !== op.id) {
      return c.json({ error: `Audit "${paramId}" not found` }, 404);
    }

    const nextEnabled =
      typeof body.enabled === "boolean" ? body.enabled : !audit.micrositeEnabled;
    const publicSlug = audit.publicSlug || lead.registrableDomain || audit.id;

    await ports.audits.update(audit.id, {
      micrositeEnabled: nextEnabled,
      publicSlug,
      ...(nextEnabled && !audit.reviewedByOperatorAt
        ? { reviewedByOperatorAt: new Date().toISOString() }
        : {}),
    });

    return c.json({
      ok: true,
      auditId: audit.id,
      publicSlug,
      micrositeEnabled: nextEnabled,
    });
  });

  app.post("/leads/:id/enroll", zValidator("json", EnrollLeadSchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const leadId = c.req.param("id");
    const { campaignId, contactId } = c.req.valid("json");

    const lead = await ports.leads.getById(leadId);
    if (!lead || lead.operatorId !== op.id) return c.json({ error: "Lead not found" }, 404);
    const campaign = await ports.outreach.getCampaign(campaignId);
    if (!campaign || campaign.operatorId !== op.id) {
      return c.json({ error: "Campaign not found" }, 404);
    }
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
      if (!tpl || tpl.operatorId !== op.id) {
        return c.json({ error: `Template ${step.templateId} not found` }, 400);
      }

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
    await ensureDefaultOutreachSeed(ports, op.id);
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

  app.patch("/templates/:id", zValidator("json", UpdateTemplateSchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const id = c.req.param("id");
    const existing = await ports.outreach.getTemplate(id);
    if (!existing || existing.operatorId !== op.id) {
      return c.json({ error: "Template not found" }, 404);
    }
    const patch = c.req.valid("json");
    const nextSubject = patch.subjectTemplate ?? existing.subjectTemplate;
    const nextBody = patch.bodyTextTemplate ?? existing.bodyTextTemplate;
    const syntax = validateTemplateSyntax(nextSubject, nextBody);
    if (!syntax.valid) {
      return c.json(
        { error: "Unknown template variables", unknownVariables: syntax.unknownVariables },
        400,
      );
    }
    await ports.outreach.updateTemplate(id, patch);
    return c.json({ ok: true });
  });

  app.delete("/templates/:id", async (c) => {
    const { ports, op } = await resolveOp(c);
    const id = c.req.param("id");
    const existing = await ports.outreach.getTemplate(id);
    if (!existing || existing.operatorId !== op.id) {
      return c.json({ error: "Template not found" }, 404);
    }
    await ports.outreach.deleteTemplate(id);
    return c.json({ ok: true });
  });

  app.get("/campaigns", async (c) => {
    const { ports, op } = await resolveOp(c);
    await ensureDefaultOutreachSeed(ports, op.id);
    const campaigns = await ports.outreach.listCampaigns(op.id);
    return c.json({ campaigns });
  });

  app.post("/campaigns", zValidator("json", CreateCampaignSchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const body = c.req.valid("json");
    const conn = await ports.oauth.getById(body.oauthConnectionId);
    if (!conn || conn.operatorId !== op.id) {
      return c.json({ error: "OAuth connection not found" }, 404);
    }
    const campaign = await ports.outreach.createCampaign({
      operatorId: op.id,
      oauthConnectionId: body.oauthConnectionId,
      name: body.name,
      dailyLimit: body.dailyLimit,
      trackOpens: body.trackOpens,
    });
    if (body.steps) {
      for (const s of body.steps) {
        const tpl = await ports.outreach.getTemplate(s.templateId);
        if (!tpl || tpl.operatorId !== op.id) {
          return c.json({ error: `Template ${s.templateId} not found` }, 400);
        }
        await ports.outreach.addCampaignStep({ campaignId: campaign.id, ...s });
      }
    }
    return c.json({ campaign }, 201);
  });

  app.patch("/campaigns/:id", zValidator("json", UpdateCampaignSchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const id = c.req.param("id");
    const existing = await ports.outreach.getCampaign(id);
    if (!existing || existing.operatorId !== op.id) {
      return c.json({ error: "Campaign not found" }, 404);
    }
    const patch = c.req.valid("json");
    await ports.outreach.updateCampaign(id, patch);
    return c.json({ ok: true });
  });

  // --- OUTREACH QUEUE & MANUAL TICK ---
  app.get("/outreach/queue", async (c) => {
    const { ports, op } = await resolveOp(c);
    const [pending, drafting, draftCreated] = await Promise.all([
      ports.outreach.listByStatusForOperator(op.id, "pending_approval", 50),
      ports.outreach.listByStatusForOperator(op.id, "drafting", 50),
      ports.outreach.listByStatusForOperator(op.id, "draft_created", 50),
    ]);
    return c.json({ queue: [...pending, ...drafting, ...draftCreated] });
  });

  app.post("/outreach/:emailId/approve", async (c) => {
    const { ports, op } = await resolveOp(c);
    const emailId = c.req.param("emailId");
    const email = await ports.outreach.getOutreachEmail(emailId);
    if (!email) return c.json({ error: "Outreach email not found" }, 404);
    const lead = await ports.leads.getById(email.leadId);
    if (!lead || lead.operatorId !== op.id) {
      return c.json({ error: "Outreach email not found" }, 404);
    }
    await ports.outreach.updateOutreachEmail(emailId, {
      scheduledFor: new Date().toISOString(),
    });
    return c.json({ ok: true });
  });

  app.post("/outreach/:emailId/skip", async (c) => {
    const { ports, op } = await resolveOp(c);
    const emailId = c.req.param("emailId");
    const email = await ports.outreach.getOutreachEmail(emailId);
    if (!email) return c.json({ error: "Outreach email not found" }, 404);
    const lead = await ports.leads.getById(email.leadId);
    if (!lead || lead.operatorId !== op.id) {
      return c.json({ error: "Outreach email not found" }, 404);
    }
    await ports.outreach.updateOutreachEmail(emailId, {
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
    const { ports, op } = await resolveOp(c);
    const id = c.req.param("id");
    const unread = await ports.notifications.listUnread(op.id);
    if (!unread.some((n) => n.id === id)) {
      return c.json({ error: "Notification not found" }, 404);
    }
    await ports.notifications.markRead(id);
    return c.json({ ok: true });
  });

  // --- INBOX & REPLY DRAFTS ---
  app.get("/inbox", async (c) => {
    const { ports, op } = await resolveOp(c);
    const [outreach, recentEvents] = await Promise.all([
      ports.outreach.listOutreachByOperator(op.id, 300),
      ports.outreach.listEventsByOperator(op.id, 100),
    ]);
    const draftsReady = outreach.filter((e) => e.status === "draft_created").slice(0, 50);
    const sent = outreach.filter((e) => e.status === "sent");
    const replies = sent.filter((e) => Boolean(e.repliedAt));
    const bounces = outreach.filter((e) => e.status === "bounced").slice(0, 50);

    return c.json({
      draftsReady,
      replies,
      bounces,
      events: recentEvents,
    });
  });

  app.post("/inbox/:emailId/classify", zValidator("json", ClassifyReplySchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const emailId = c.req.param("emailId");
    const { classification } = c.req.valid("json");
    const email = await ports.outreach.getOutreachEmail(emailId);
    if (!email) return c.json({ error: "Outreach email not found" }, 404);
    const lead = await ports.leads.getById(email.leadId);
    if (!lead || lead.operatorId !== op.id) {
      return c.json({ error: "Outreach email not found" }, 404);
    }

    await ports.outreach.updateOutreachEmail(emailId, {
      replyClassification: classification as ReplyClassification,
    });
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
    return c.json({ ok: true });
  });

  app.post("/inbox/:emailId/reply", zValidator("json", ReplyDraftSchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const emailId = c.req.param("emailId");
    const body = c.req.valid("json");
    if (!body.bodyText.trim()) return c.json({ error: "bodyText is required" }, 400);

    const orig = await ports.outreach.getOutreachEmail(emailId);
    if (!orig) return c.json({ error: "Outreach email not found" }, 404);
    const lead = await ports.leads.getById(orig.leadId);
    if (!lead || lead.operatorId !== op.id) {
      return c.json({ error: "Outreach email not found" }, 404);
    }
    const conn = await ports.oauth.getById(orig.oauthConnectionId);
    if (!conn || conn.operatorId !== op.id) {
      return c.json({ error: "OAuth connection not found" }, 404);
    }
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
    const lead = await ports.leads.getById(body.leadId);
    if (!lead || lead.operatorId !== op.id) return c.json({ error: "Lead not found" }, 404);
    const deal = await ports.deals.create({ operatorId: op.id, ...body });
    try {
      await transitionLeadState(ports, { leadId: lead.id, toState: body.stage });
    } catch {
      // Allow deal creation even if lead was already in a later stage
    }
    return c.json({ deal }, 201);
  });

  app.patch("/deals/:id", zValidator("json", UpdateDealSchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const id = c.req.param("id");
    const ownedDeals = await ports.deals.listByOperator(op.id);
    if (!ownedDeals.some((d) => d.id === id)) {
      return c.json({ error: "Deal not found" }, 404);
    }
    const patch = c.req.valid("json");
    const deal = await ports.deals.update(id, patch);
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

  app.post("/suppression", zValidator("json", CreateSuppressionSchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const body = c.req.valid("json");
    const entry = await ports.suppression.add(op.id, {
      entryType: body.entryType,
      value: body.value.trim().toLowerCase(),
      reason: body.reason ?? "manual_block",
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

  app.post("/kpis/reset", async (c) => {
    const { ports, op } = await resolveOp(c);
    await ports.leads.resetAll(op.id);
    if (config.onResetAllCleanup) {
      await config.onResetAllCleanup().catch(() => {});
    }
    return c.json({ ok: true });
  });

  return app;
}
