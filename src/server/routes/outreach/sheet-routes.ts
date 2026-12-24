import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import {
  InvalidStateTransitionError,
  transitionLeadState,
} from "../../../core/lifecycle/lead-state-machine.js";
import type {
  AuditRecord,
  DealRecord,
  LeadContactRecord,
  LeadLifecycleState,
  OutreachEmailRecord,
} from "../../../core/ports/repositories.js";
import { generateOutreachEmailPair } from "../../../outreach/ai-email-writer.js";
import {
  getCrmOutreachFromAudit,
  parseEvidenceSummary,
  updateAuditCrmOutreach,
  type AiCrmFields,
  type SheetEmailStatus,
} from "../../../outreach/crm-outreach-state.js";
import {
  createTwoStepGmailDraft,
  TwoStepOutreachError,
} from "../../../outreach/two-step-outreach.js";
import {
  buildWhatsAppOutreachMessage,
  buildWhatsAppOutreachUrl,
} from "../../../outreach/whatsapp-helper.js";
import type { IcpTier } from "../../../scoring/icp-fit.js";
import {
  createOutreachHelpers,
  GenerateSheetEmailSchema,
  groupByLeadId,
  parseBoundedPagination,
  SheetBulkSchema,
  SheetEmailStatusSchema,
  SheetGmailDraftSchema,
  type OutreachApiConfig,
} from "./shared.js";

export function createSheetRoutes(config: OutreachApiConfig) {
  const app = new Hono();
  const { resolveOp, resolvePromptTemplate, resolveGeminiHooks } = createOutreachHelpers(config);

  app.get("/sheet", async (c) => {
    const { ports, op } = await resolveOp(c);
    const state = c.req.query("state") as LeadLifecycleState | undefined;
    const tier = c.req.query("tier") as IcpTier | undefined;
    const q = c.req.query("q") || undefined;
    const { limit, offset } = parseBoundedPagination(c.req.query("limit"), c.req.query("offset"));

    const hasFilters = Boolean(state || tier || q);
    const [
      pagedOrFilteredLeads,
      totalAll,
      deals,
      conns,
      allContacts,
      latestAudits,
      allOutreach,
    ] = await Promise.all([
      ports.leads.listByOperator(op.id, {
        lifecycleState: state || undefined,
        icpTier: tier || undefined,
        q,
        ...(hasFilters ? {} : { limit, offset }),
      }),
      hasFilters ? Promise.resolve(null) : ports.leads.countByOperator(op.id),
      ports.deals.listByOperator(op.id),
      ports.oauth.listByOperator(op.id),
      ports.leads.listContactsByOperator(op.id),
      ports.audits.listLatestByOperator(op.id),
      ports.outreach.listOutreachByOperator(op.id, 1000),
    ]);

    const total = totalAll ?? pagedOrFilteredLeads.length;
    const pagedLeads = hasFilters
      ? pagedOrFilteredLeads.slice(offset, offset + limit)
      : pagedOrFilteredLeads;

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
      const dossierBreakdown =
        (summary["dossierBreakdown"] as Record<string, unknown> | undefined) ?? null;
      const phoneChannels =
        (dossierBreakdown?.["phoneChannels"] as
          | {
              primaryOutreachPhone?: string | null;
              primaryOutreachChannel?: string | null;
            }
          | undefined) ?? null;
      const dmBreakdown =
        (dossierBreakdown?.["decisionMaker"] as
          | {
              fullName?: string;
              firstName?: string;
              roleTitle?: string | null;
              source?: string;
              linkedinUrl?: string | null;
            }
          | undefined) ?? null;
      const whatsappNumber = phoneChannels?.primaryOutreachPhone ?? null;
      const whatsappSource = phoneChannels?.primaryOutreachChannel ?? null;
      const waMsgInput = {
        firstName: primaryContact?.firstName ?? dmBreakdown?.firstName ?? null,
        businessName: lead.companyName,
        domain: lead.registrableDomain,
        topFinding: aiCrmFields?.topFindings ?? null,
        operatorName: op.displayName || "Magnify",
      };
      const whatsappOutreachUrl =
        whatsappSource && whatsappSource !== "landline"
          ? buildWhatsAppOutreachUrl(whatsappNumber, waMsgInput)
          : null;
      const whatsappOutreachMessage = whatsappOutreachUrl
        ? buildWhatsAppOutreachMessage(waMsgInput)
        : null;
      const decisionMaker = primaryContact?.fullName || dmBreakdown?.fullName
        ? {
            fullName: primaryContact?.fullName ?? dmBreakdown?.fullName ?? "",
            firstName: primaryContact?.firstName ?? dmBreakdown?.firstName ?? "",
            roleTitle: primaryContact?.roleTitle ?? dmBreakdown?.roleTitle ?? null,
            source: dmBreakdown?.source ?? "site",
            linkedinUrl: primaryContact?.linkedinUrl ?? dmBreakdown?.linkedinUrl ?? null,
          }
        : null;

      return {
        lead,
        primaryContact,
        decisionMaker,
        whatsappNumber,
        whatsappSource,
        whatsappOutreachUrl,
        whatsappOutreachMessage,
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

    return c.json({ rows, total, limit, offset, gmailConnections: conns });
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
          try {
            await config.onDeleteLeadCleanup(lead.registrableDomain, slugs, c.env);
          } catch (err) {
            console.warn(
              `[Sheet WARN] onDeleteLeadCleanup failed for ${lead.registrableDomain}: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
      } else if (body.action === "run_full_audit") {
        const updated = await transitionLeadState(ports, {
          leadId: id,
          toState: "queued_for_audit",
        });
        if (config.onRunFullAudit) {
          const started = await config.onRunFullAudit(updated, op, c.env);
          if (started) startedJobs.push(started);
        }
      } else if (body.action === "set_stage" && body.stage) {
        try {
          await transitionLeadState(ports, {
            leadId: id,
            toState: body.stage,
            manualOperatorOverride: true,
          });
        } catch (err) {
          if (err instanceof InvalidStateTransitionError) {
            return c.json({ error: err.message }, 400);
          }
          throw err;
        }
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
          pagespeed: summary["mobilePerformance"]
            ? {
                data: {
                  mobile: {
                    vitals: { lcpDisplay: (summary["mobileLcp"] as string | null) ?? null },
                  },
                },
              }
            : undefined,
        },
      },
      decisionEngine: {
        primaryOutreachHook:
          (summary["topFinding1"] as string | null) ??
          (summary["headline"] as string | null) ??
          null,
      },
      stage4: {
        dualNarrative: {
          brief: {
            topThreeFixes: summary["topThreeFixes"] ?? [],
          },
        },
      },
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
        emailStatus:
          prev.emailStatus === "replied" || prev.emailStatus === "not_drafted"
            ? "followup_ready"
            : prev.emailStatus,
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
      if (lead.lifecycleState === "audited" || lead.lifecycleState === "ready_for_outreach") {
        await transitionLeadState(ports, {
          leadId: lead.id,
          toState: "in_sequence",
          lastContactedAt: nowIso,
        });
      } else {
        await ports.leads.update(lead.id, { lastContactedAt: nowIso });
      }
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
      await transitionLeadState(ports, {
        leadId: lead.id,
        toState: "replied_positive",
        manualOperatorOverride: true,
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

    const audits = await ports.audits.listByLead(lead.id);
    const audit =
      (lead.latestAuditId ? audits.find((a) => a.id === lead.latestAuditId) : undefined) ?? audits[0] ?? null;

    const conns = await ports.oauth.listByOperator(op.id);
    const conn = conns.find((cn) => cn.status === "connected");
    if (!conn) return c.json({ error: "Connect your Gmail account in Settings first" }, 400);

    try {
      const res = await createTwoStepGmailDraft({
        ports,
        operator: op,
        lead,
        contact,
        audit,
        connection: conn,
        kind: body.mode,
        subject: body.subject,
        bodyText: body.bodyText,
        appBaseUrl: config.getAppBaseUrl(c.env),
        tokenSecret: config.getTokenSecret(c.env),
        encryptionKey: config.getEncryptionKey(c.env),
        clientId: config.getClientId(c.env),
        clientSecret: config.getClientSecret(c.env),
        loadBriefPdfBytes: config.loadBriefPdfBytes,
        fetchFn: config.fetchFn,
      });

      return c.json({
        ok: true,
        gmailDraftId: res.gmailDraftId,
        gmailMessageId: res.gmailMessageId,
        gmailThreadId: res.gmailThreadId,
        outreachEmailId: res.outreachEmailId,
        rfcMessageId: res.rfcMessageId,
        lintWarnings: res.lintWarnings,
      });
    } catch (err) {
      if (err instanceof TwoStepOutreachError) {
        return c.json(
          {
            error: err.message,
            ...(err.reauthRequired ? { reauthRequired: true } : {}),
            ...(err.errors ? { errors: err.errors } : {}),
            ...(err.lintWarnings ? { lintWarnings: err.lintWarnings } : {}),
          },
          err.statusCode as 400 | 401 | 404 | 409 | 502,
        );
      }
      throw err;
    }
  });

  return app;
}
