import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import {
  InvalidStateTransitionError,
  transitionLeadState,
} from "../../../core/lifecycle/lead-state-machine.js";
import type {
  LeadLifecycleState,
  LeadRecord,
} from "../../../core/ports/repositories.js";
import { verifyEmailSyntaxAndMx } from "../../../modules/contact-discovery.js";
import { classifyEmailType } from "../../../modules/contact-parser.js";
import { parseEvidenceSummary } from "../../../outreach/crm-outreach-state.js";
import type { IcpTier } from "../../../scoring/icp-fit.js";
import { parseLeadsCsv } from "../../../utils/csv.js";
import { normalizeTargetUrl } from "../../../utils/url.js";
import {
  AddContactSchema,
  PatchContactSchema,
  CreateLeadSchema,
  createOutreachHelpers,
  ImportCsvSchema,
  parseBoundedPagination,
  PatchLeadSchema,
  StateTransitionSchema,
  type OutreachApiConfig,
} from "./shared.js";

export function createLeadsRoutes(config: OutreachApiConfig) {
  const app = new Hono();
  const { resolveOp } = createOutreachHelpers(config);

  app.get("/leads", async (c) => {
    const { ports, op } = await resolveOp(c);
    const state = c.req.query("state") as LeadLifecycleState | undefined;
    const tier = c.req.query("tier") as IcpTier | undefined;
    const q = c.req.query("q") || undefined;
    const { limit, offset } = parseBoundedPagination(c.req.query("limit"), c.req.query("offset"));

    const hasFilters = Boolean(state || tier || q);
    const [allOrPaged, totalAll] = await Promise.all([
      ports.leads.listByOperator(op.id, {
        lifecycleState: state || undefined,
        icpTier: tier || undefined,
        q,
        ...(hasFilters ? {} : { limit, offset }),
      }),
      hasFilters ? Promise.resolve(null) : ports.leads.countByOperator(op.id),
    ]);

    const total = totalAll ?? allOrPaged.length;
    const leads = hasFilters ? allOrPaged.slice(offset, offset + limit) : allOrPaged;
    return c.json({ leads, total, limit, offset });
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

    // Preload existing domains once in a single query instead of N+1 getByDomain lookups
    const existingLeads = await ports.leads.listByOperator(op.id, { limit: 5000 });
    const existingDomains = new Set(existingLeads.map((l) => l.registrableDomain));

    for (const row of parsed.rows) {
      if (existingDomains.has(row.registrableDomain)) {
        duplicateCount += 1;
        continue;
      }
      existingDomains.add(row.registrableDomain);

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
      truncated: parsed.truncated,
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

  app.patch("/leads/:leadId/contacts/:contactId", zValidator("json", PatchContactSchema), async (c) => {
    const { ports, op } = await resolveOp(c);
    const leadId = c.req.param("leadId");
    const contactId = c.req.param("contactId");
    const lead = await ports.leads.getById(leadId);
    if (!lead || lead.operatorId !== op.id) return c.json({ error: "Lead not found" }, 404);
    const contacts = await ports.leads.listContacts(leadId);
    const existing = contacts.find((ct) => ct.id === contactId);
    if (!existing) return c.json({ error: "Contact not found" }, 404);

    const body = c.req.valid("json");
    const nextEmail = body.email !== undefined ? body.email.trim().toLowerCase() : existing.email;
    const nextFullName = body.fullName !== undefined ? (body.fullName.trim() || null) : existing.fullName;
    const nextFirstName =
      body.firstName !== undefined
        ? (body.firstName.trim() || null)
        : body.fullName !== undefined
          ? (nextFullName ? nextFullName.split(/\s+/)[0] ?? null : null)
          : existing.firstName;

    await ports.leads.updateContact(contactId, {
      ...(body.fullName !== undefined ? { fullName: nextFullName, firstName: nextFirstName } : {}),
      ...(body.firstName !== undefined ? { firstName: nextFirstName } : {}),
      ...(body.roleTitle !== undefined ? { roleTitle: body.roleTitle.trim() || null } : {}),
      ...(body.email !== undefined ? { email: nextEmail, emailType: classifyEmailType(nextEmail) } : {}),
      ...(body.isPrimary !== undefined ? { isPrimary: body.isPrimary } : {}),
    });

    const updatedContacts = await ports.leads.listContacts(leadId);
    const updated = updatedContacts.find((ct) => ct.id === contactId) ?? existing;
    return c.json({ contact: updated });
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
      return c.json({ error: `Audit "${paramId}" could not be found in SQLite.` }, 404);
    }

    const lead = await ports.leads.getById(audit.leadId);
    if (!lead || lead.operatorId !== op.id) {
      return c.json({ error: `Audit "${paramId}" not found` }, 404);
    }

    const publicSlug = audit.publicSlug || lead.registrableDomain || audit.id;
    const workflow = {
      status: "reviewed",
      note:
        ((parseEvidenceSummary(audit.evidenceSummaryJson)["workflow"] as { note?: string } | undefined)
          ?.note) ?? "",
      updatedAt: new Date().toISOString(),
    };

    await ports.audits.markReviewed(audit.id);
    await ports.audits.update(audit.id, {
      micrositeEnabled: true,
      publicSlug,
    });
    await ports.audits.patchEvidenceSummary(audit.id, { workflow });

    let updatedLead = lead;
    if (lead.lifecycleState === "audited") {
      try {
        updatedLead = await transitionLeadState(ports, {
          leadId: lead.id,
          toState: "ready_for_outreach",
        });
      } catch (err) {
        if (err instanceof InvalidStateTransitionError) {
          return c.json(
            {
              error: err.message,
              auditId: audit.id,
              publicSlug,
              micrositeEnabled: true,
            },
            400,
          );
        }
        throw err;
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
      return c.json({ error: `Audit "${paramId}" not found` }, 404);
    }
    const lead = await ports.leads.getById(audit.leadId);
    if (!lead || lead.operatorId !== op.id) {
      return c.json({ error: `Audit "${paramId}" not found` }, 404);
    }

    const nextEnabled =
      typeof body.enabled === "boolean" ? body.enabled : !audit.micrositeEnabled;
    await ports.audits.update(audit.id, { micrositeEnabled: nextEnabled });
    return c.json({ ok: true, auditId: audit.id, micrositeEnabled: nextEnabled });
  });

  return app;
}
