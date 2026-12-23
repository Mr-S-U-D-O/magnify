import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { computeSoloAgencyKpis, type KpiWindow } from "../../../analysis/kpi-engine.js";
import { transitionLeadState } from "../../../core/lifecycle/lead-state-machine.js";
import type {
  LeadLifecycleState,
  ReplyClassification,
} from "../../../core/ports/repositories.js";
import { runGmailInboxSyncTick } from "../../../outreach/gmail-sync.js";
import {
  createTwoStepGmailDraft,
  TwoStepOutreachError,
} from "../../../outreach/two-step-outreach.js";
import {
  ClassifyReplySchema,
  CreateDealSchema,
  createOutreachHelpers,
  CreateSuppressionSchema,
  ReplyDraftSchema,
  UpdateDealSchema,
  type OutreachApiConfig,
} from "./shared.js";

export function createInboxCrmRoutes(config: OutreachApiConfig) {
  const app = new Hono();
  const { resolveOp } = createOutreachHelpers(config);

  app.post("/outreach/tick", async (c) => {
    const { ports, op } = await resolveOp(c);
    const sync = await runGmailInboxSyncTick(ports, {
      operatorId: op.id,
      encryptionKey: config.getEncryptionKey(c.env),
      clientId: config.getClientId(c.env),
      clientSecret: config.getClientSecret(c.env),
      fetchFn: config.fetchFn,
    });
    return c.json({ sync });
  });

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
    if (lead.lifecycleState === "ready_for_outreach" || lead.lifecycleState === "audited") {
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

    try {
      const res = await createTwoStepGmailDraft({
        ports,
        operator: op,
        lead,
        contact,
        connection: conn,
        kind: "inbox_reply",
        subject: body.subject ?? `Re: ${orig.renderedSubject}`,
        bodyText: body.bodyText,
        appBaseUrl: config.getAppBaseUrl(c.env),
        tokenSecret: config.getTokenSecret(c.env),
        encryptionKey: config.getEncryptionKey(c.env),
        clientId: config.getClientId(c.env),
        clientSecret: config.getClientSecret(c.env),
        replyToOutreachEmail: orig,
        fetchFn: config.fetchFn,
      });
      return c.json({
        ok: true,
        gmailDraftId: res.gmailDraftId,
        lintWarnings: res.lintWarnings,
      });
    } catch (err) {
      if (err instanceof TwoStepOutreachError) {
        return c.json(
          {
            error: err.message,
            ...(err.reauthRequired ? { reauthRequired: true } : {}),
            ...(err.errors ? { errors: err.errors } : {}),
          },
          err.statusCode as 400 | 401 | 404 | 409 | 502,
        );
      }
      throw err;
    }
  });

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
      try {
        await config.onResetAllCleanup(c.env);
      } catch (err) {
        console.warn(
          `[KPI WARN] onResetAllCleanup failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return c.json({ ok: true });
  });

  return app;
}
