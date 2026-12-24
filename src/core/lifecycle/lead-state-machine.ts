import type { LeadLifecycleState, LeadRecord, StoragePorts } from "../ports/repositories.js";

export class InvalidStateTransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidStateTransitionError";
  }
}

const ALLOWED_TRANSITIONS: Record<LeadLifecycleState, LeadLifecycleState[]> = {
  new: ["queued_for_audit", "audited", "rejected", "nurture"],
  queued_for_audit: ["audited", "new", "rejected"],
  rejected: ["queued_for_audit", "audited", "nurture"],
  audited: ["ready_for_outreach", "in_sequence", "nurture", "queued_for_audit", "rejected", "unsubscribed"],
  ready_for_outreach: ["in_sequence", "nurture", "queued_for_audit", "tally_submitted", "meeting_booked", "unsubscribed"],
  in_sequence: [
    "replied_positive",
    "replied_neutral",
    "replied_negative",
    "ready_for_outreach",
    "bounced",
    "unsubscribed",
    "tally_submitted",
    "meeting_booked",
    "nurture",
  ],
  replied_positive: [
    "replied_neutral",
    "replied_negative",
    "tally_submitted",
    "meeting_booked",
    "proposal_sent",
    "nurture",
    "client_lost",
  ],
  replied_neutral: ["replied_positive", "replied_negative", "tally_submitted", "meeting_booked", "nurture"],
  replied_negative: ["replied_positive", "replied_neutral", "unsubscribed", "nurture"],
  bounced: ["ready_for_outreach", "queued_for_audit", "nurture"],
  unsubscribed: [],
  tally_submitted: ["meeting_booked", "proposal_sent", "client_won", "client_lost", "nurture"],
  meeting_booked: ["proposal_sent", "client_won", "client_lost", "nurture"],
  proposal_sent: ["client_won", "client_lost", "nurture"],
  client_won: ["nurture"],
  client_lost: ["nurture"],
  nurture: ["queued_for_audit", "ready_for_outreach"],
};

export interface StateTransitionInput {
  leadId: string;
  toState: LeadLifecycleState;
  bouncedContactId?: string;
  bouncedOutreachEmailId?: string;
  dealTitle?: string;
  manualOperatorOverride?: boolean;
  lastContactedAt?: string;
}

const DELIVERABLE_STATUSES = new Set(["syntax_mx_ok", "verified_deliverable"]);

/**
 * Enforces every state transition and outreach safety guard from Spec Section 3.2
 * before committing to the database.
 */
export async function transitionLeadState(
  ports: StoragePorts,
  input: StateTransitionInput,
): Promise<LeadRecord> {
  const lead = await ports.leads.getById(input.leadId);
  if (!lead) {
    throw new InvalidStateTransitionError(`Lead "${input.leadId}" not found.`);
  }

  // Strictly terminal: unsubscribed can never be escaped (even via manualOperatorOverride)
  if (lead.lifecycleState === "unsubscribed") {
    throw new InvalidStateTransitionError(
      `Illegal transition "${lead.lifecycleState}" -> "${input.toState}" for lead ${lead.registrableDomain}.`,
    );
  }

  // Idempotent self-transition for non-terminal states
  if (lead.lifecycleState === input.toState) {
    if (input.lastContactedAt) {
      return ports.leads.update(lead.id, { lastContactedAt: input.lastContactedAt });
    }
    return lead;
  }

  if (!input.manualOperatorOverride) {
    const allowed = ALLOWED_TRANSITIONS[lead.lifecycleState] ?? [];
    if (!allowed.includes(input.toState)) {
      throw new InvalidStateTransitionError(
        `Illegal transition "${lead.lifecycleState}" -> "${input.toState}" for lead ${lead.registrableDomain}.`,
      );
    }
  }

  // Guard 1: Entering ready_for_outreach (or in_sequence from audited) requires audit + deliverable + unsuppressed.
  // Even under manualOperatorOverride, moving to ready_for_outreach or in_sequence always checks suppression.
  const needsFullOutreachGuard =
    !input.manualOperatorOverride &&
    (input.toState === "ready_for_outreach" ||
      (input.toState === "in_sequence" && lead.lifecycleState === "audited"));
  const needsSuppressionCheck =
    input.toState === "ready_for_outreach" || input.toState === "in_sequence";

  if (needsFullOutreachGuard) {
    if (!lead.latestAuditId) {
      throw new InvalidStateTransitionError("Cannot mark ready_for_outreach without a completed audit.");
    }
    const audit = await ports.audits.getById(lead.latestAuditId);
    if (!audit) {
      throw new InvalidStateTransitionError("Cannot mark ready_for_outreach without a completed audit.");
    }
    const contacts = await ports.leads.listContacts(lead.id);
    const deliverable = contacts.filter(
      (c) => !c.doNotContact && DELIVERABLE_STATUSES.has(c.verificationStatus),
    );
    if (deliverable.length === 0) {
      throw new InvalidStateTransitionError(
        "Lead has zero deliverable contacts (syntax_mx_ok or verified_deliverable).",
      );
    }
    for (const c of deliverable) {
      if (await ports.suppression.isSuppressed(lead.operatorId, c.email, lead.registrableDomain)) {
        throw new InvalidStateTransitionError(
          `Lead or contact (${c.email} / ${lead.registrableDomain}) is on the suppression list.`,
        );
      }
    }
  } else if (needsSuppressionCheck) {
    const contacts = await ports.leads.listContacts(lead.id);
    if (contacts.length === 0) {
      if (await ports.suppression.isSuppressed(lead.operatorId, "", lead.registrableDomain)) {
        throw new InvalidStateTransitionError(
          `Lead domain (${lead.registrableDomain}) is on the suppression list.`,
        );
      }
    } else {
      for (const c of contacts) {
        if (await ports.suppression.isSuppressed(lead.operatorId, c.email, lead.registrableDomain)) {
          throw new InvalidStateTransitionError(
            `Lead or contact (${c.email} / ${lead.registrableDomain}) is on the suppression list.`,
          );
        }
      }
    }
  }

  // Guard 2: Contact-isolated bounce fallback
  if (input.toState === "bounced") {
    if (input.bouncedContactId) {
      await ports.leads.updateContact(input.bouncedContactId, {
        verificationStatus: "invalid",
      });
      await ports.outreach.haltLeadPendingEmails(lead.id, input.bouncedContactId);
    } else {
      await ports.outreach.haltLeadPendingEmails(lead.id);
    }
    if (input.bouncedOutreachEmailId) {
      await ports.outreach.updateOutreachEmail(input.bouncedOutreachEmailId, {
        status: "bounced",
        replyClassification: "bounce",
      });
    }

    const remainingContacts = await ports.leads.listContacts(lead.id);
    const hasAlternateDeliverable = remainingContacts.some(
      (c) =>
        c.id !== input.bouncedContactId &&
        !c.doNotContact &&
        DELIVERABLE_STATUSES.has(c.verificationStatus),
    );
    if (hasAlternateDeliverable) {
      return ports.leads.update(lead.id, { lifecycleState: "ready_for_outreach" });
    }
    return ports.leads.update(lead.id, { lifecycleState: "bounced" });
  }

  // Guard 3: Replies & Unsubscribes immediately halt pending/drafting steps & warn on unsent Gmail drafts
  if (
    input.toState === "replied_positive" ||
    input.toState === "replied_neutral" ||
    input.toState === "replied_negative" ||
    input.toState === "unsubscribed"
  ) {
    await ports.outreach.haltLeadPendingEmails(lead.id);
    const emails = await ports.outreach.listOutreachByLead(lead.id);
    const unsentDrafts = emails.filter((e) => e.status === "draft_created");
    if (unsentDrafts.length > 0) {
      await ports.notifications.create({
        operatorId: lead.operatorId,
        kind: "unsent_draft_halt",
        leadId: lead.id,
        outreachEmailId: unsentDrafts[0]!.id,
        message: `${lead.registrableDomain} transitioned to ${input.toState}; please discard ${unsentDrafts.length} unsent Gmail draft(s).`,
      });
    }

    if (input.toState === "unsubscribed") {
      const contacts = await ports.leads.listContacts(lead.id);
      for (const c of contacts) {
        await ports.suppression.add(lead.operatorId, {
          entryType: "email",
          value: c.email.toLowerCase(),
          reason: "unsubscribed",
          sourceOutreachEmailId: null,
        });
      }
    }
  }

  const nowIso = new Date().toISOString();
  const patch: Partial<LeadRecord> = { lifecycleState: input.toState };
  if (input.lastContactedAt) {
    patch.lastContactedAt = input.lastContactedAt;
  }
  if (
    input.toState === "replied_positive" ||
    input.toState === "replied_neutral" ||
    input.toState === "replied_negative"
  ) {
    patch.lastRepliedAt = nowIso;
  }
  if (input.toState === "meeting_booked") {
    await ports.deals.create({
      operatorId: lead.operatorId,
      leadId: lead.id,
      stage: "meeting_booked",
      title: input.dealTitle ?? `${lead.companyName ?? lead.registrableDomain} — Growth Retainer`,
    });
  }

  return ports.leads.update(lead.id, patch);
}
