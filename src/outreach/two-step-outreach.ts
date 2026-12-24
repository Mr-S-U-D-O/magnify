/**
 * Unified 2-Step Outreach Service (Worker-pure, zero `node:*` imports).
 * Single source of truth for creating Gmail drafts across:
 *   - Email 1 (`email1_brief`): plain-text intro + attached 2-page Executive Brief PDF
 *   - Email 2 (`followup_microsite`): same-thread reply delivering `/r/:slug` Micropage
 *   - Inbox Reply (`inbox_reply`): same-thread reply from Inbox triage
 */
import type {
  AuditRecord,
  LeadContactRecord,
  LeadRecord,
  OperatorRecord,
  OAuthConnectionRecord,
  OutreachEmailRecord,
  StoragePorts,
} from "../core/ports/repositories.js";
import { createSignedUnsubscribeToken } from "../server/routes/tracking-and-unsub.js";
import { newToken, newUlid } from "../utils/id.js";
import { updateAuditCrmOutreach } from "./crm-outreach-state.js";
import {
  fetchWithAbortTimeout,
  getValidGmailAccessToken,
  GmailReauthRequiredError,
} from "./gmail-oauth.js";
import { composeGmailMimeMessage, type MimeAttachment } from "./mime-composer.js";
import { renderAndValidateOutreachEmail } from "./pre-send-gate.js";

export type TwoStepDraftKind = "email1_brief" | "followup_microsite" | "inbox_reply";

export class TwoStepOutreachError extends Error {
  readonly statusCode: number;
  readonly reauthRequired?: boolean;
  readonly errors?: string[];
  readonly lintWarnings?: string[];

  constructor(
    statusCode: number,
    message: string,
    extra?: { reauthRequired?: boolean; errors?: string[]; lintWarnings?: string[] },
  ) {
    super(message);
    this.name = "TwoStepOutreachError";
    this.statusCode = statusCode;
    this.reauthRequired = extra?.reauthRequired;
    this.errors = extra?.errors;
    this.lintWarnings = extra?.lintWarnings;
  }
}

const SYSTEM_CAMPAIGN_NAME = "Magnify 2-Step Outreach";
const ACTIVE_STATUSES = new Set(["pending_approval", "drafting", "draft_created", "sent"]);

export async function ensureTwoStepSystemSequence(
  ports: StoragePorts,
  operatorId: string,
  oauthConnectionId: string,
): Promise<{ campaignId: string; step1Id: string; step2Id: string }> {
  const existingCampaigns = await ports.outreach.listCampaigns(operatorId);
  let campaign = existingCampaigns.find((c) => c.name === SYSTEM_CAMPAIGN_NAME);

  if (!campaign) {
    campaign = await ports.outreach.createCampaign({
      operatorId,
      oauthConnectionId,
      name: SYSTEM_CAMPAIGN_NAME,
      dailyLimit: 50,
      trackOpens: false,
    });
  }

  let steps = await ports.outreach.listCampaignSteps(campaign.id);
  let step1 = steps.find((s) => s.stepOrder === 1);
  let step2 = steps.find((s) => s.stepOrder === 2);

  if (!step1 || !step2) {
    const templates = await ports.outreach.listTemplates(operatorId);
    let tpl1 = templates.find((t) => t.name === "Magnify Email 1 — Brief PDF");
    if (!tpl1) {
      tpl1 = await ports.outreach.createTemplate({
        operatorId,
        name: "Magnify Email 1 — Brief PDF",
        subjectTemplate: "Quick 2-page audit for {{domain}}",
        bodyTextTemplate: "Hi {{first_name | default:\"there\"}}, attached is your 2-page brief for {{domain}}.",
        includeTrackingPixel: false,
      });
    }
    let tpl2 = templates.find((t) => t.name === "Magnify Email 2 — Micropage");
    if (!tpl2) {
      tpl2 = await ports.outreach.createTemplate({
        operatorId,
        name: "Magnify Email 2 — Micropage",
        subjectTemplate: "Re: {{domain}} — full breakdown & quick-win fixes",
        bodyTextTemplate: "Hi {{first_name | default:\"there\"}}, here is your interactive breakdown: {{lead_magnet_url}}",
        includeTrackingPixel: false,
      });
    }

    if (!step1) {
      step1 = await ports.outreach.addCampaignStep({
        campaignId: campaign.id,
        stepOrder: 1,
        delayDays: 0,
        templateId: tpl1.id,
        replyInSameThread: false,
      });
    }
    if (!step2) {
      step2 = await ports.outreach.addCampaignStep({
        campaignId: campaign.id,
        stepOrder: 2,
        delayDays: 2,
        templateId: tpl2.id,
        replyInSameThread: true,
      });
    }
  }

  return { campaignId: campaign.id, step1Id: step1.id, step2Id: step2.id };
}

export interface CreateTwoStepDraftParams {
  ports: StoragePorts;
  operator: OperatorRecord;
  lead: LeadRecord;
  contact: LeadContactRecord;
  audit?: AuditRecord | null;
  connection: OAuthConnectionRecord;
  kind: TwoStepDraftKind;
  subject: string;
  bodyText: string;
  appBaseUrl: string;
  tokenSecret: string;
  encryptionKey: string;
  clientId: string;
  clientSecret: string;
  replyToOutreachEmail?: OutreachEmailRecord | null;
  loadBriefPdfBytes?: (audit: AuditRecord, lead: LeadRecord) => Promise<Uint8Array | null>;
  fetchFn?: typeof fetch;
}

export interface CreateTwoStepDraftResult {
  gmailDraftId: string;
  gmailMessageId: string | null;
  gmailThreadId: string | null;
  rfcMessageId: string;
  outreachEmailId: string | null;
  lintWarnings: string[];
}

export async function createTwoStepGmailDraft(
  params: CreateTwoStepDraftParams,
): Promise<CreateTwoStepDraftResult> {
  const { ports, operator, lead, contact, connection, kind } = params;

  // 1. Hard Safety Gates (no bypasses on ANY draft kind)
  if (lead.lifecycleState === "unsubscribed") {
    throw new TwoStepOutreachError(409, `Lead ${lead.registrableDomain} is unsubscribed.`);
  }
  if (contact.doNotContact) {
    throw new TwoStepOutreachError(
      409,
      `Contact ${contact.email} is marked Do Not Contact.`,
    );
  }
  const suppressed = await ports.suppression.isSuppressed(
    operator.id,
    contact.email,
    lead.registrableDomain,
  );
  if (suppressed) {
    throw new TwoStepOutreachError(
      409,
      `Contact ${contact.email} or domain ${lead.registrableDomain} is on the suppression list.`,
    );
  }
  if (operator.physicalPostalAddress.trim().length < 8) {
    throw new TwoStepOutreachError(
      400,
      "Physical postal address (>= 8 chars) is required in Settings before creating Gmail drafts.",
    );
  }

  const base = params.appBaseUrl.replace(/\/+$/, "");
  const trackingToken = newToken(16);
  let unsubscribeUrl: string;
  if (kind === "email1_brief" || kind === "followup_microsite") {
    unsubscribeUrl = `${base}/u/${trackingToken}`;
  } else {
    const unsubToken = await createSignedUnsubscribeToken(
      { leadId: lead.id, contactId: contact.id, email: contact.email, operatorId: operator.id },
      params.tokenSecret,
    );
    unsubscribeUrl = `${base}/unsubscribe/${unsubToken}`;
  }
  const leadMagnetUrl = params.audit?.publicSlug ? `${base}/r/${params.audit.publicSlug}` : null;

  const gate = renderAndValidateOutreachEmail({
    subjectTemplate: params.subject,
    bodyTextTemplate: params.bodyText,
    context: {
      first_name: contact.firstName ?? null,
      company_name: lead.companyName ?? null,
      domain: lead.registrableDomain,
      lead_magnet_url: leadMagnetUrl,
      unsubscribe_url: unsubscribeUrl,
    },
    physicalPostalAddress: operator.physicalPostalAddress,
    requirePostalAddress: true,
    requireRealUnsubscribeUrl: true,
  });

  if (!gate.ok) {
    throw new TwoStepOutreachError(400, gate.errors.join("; "), {
      errors: gate.errors,
      lintWarnings: gate.lintWarnings,
    });
  }

  // 2. Prevent duplicate active Step 1 / Step 2 drafts or sends
  const existingLeadEmails = await ports.outreach.listOutreachByLead(lead.id);
  const stepOrder = kind === "followup_microsite" ? 2 : 1;

  if (kind === "email1_brief" || kind === "followup_microsite") {
    const duplicate = existingLeadEmails.find(
      (e) => e.stepOrder === stepOrder && ACTIVE_STATUSES.has(e.status),
    );
    if (duplicate) {
      throw new TwoStepOutreachError(
        409,
        `Step ${stepOrder} outreach already exists (${duplicate.status}) for ${lead.registrableDomain}.`,
      );
    }
  }

  // 3. Step 1 PDF Attachment or Step 2 / Reply Threading
  const attachments: MimeAttachment[] = [];
  let threadId: string | null = null;
  let inReplyToMessageId: string | null = null;
  const referencesMessageIds: string[] = [];

  if (kind === "email1_brief") {
    if (!params.audit) {
      throw new TwoStepOutreachError(
        409,
        "Run or complete an audit for this lead before creating Email 1 draft.",
      );
    }
    let pdfBytes: Uint8Array | null = null;
    const artifacts = await ports.audits.listArtifacts(params.audit.id);
    const briefArtifact = artifacts.find((a) => a.kind === "brief_pdf");
    if (briefArtifact) {
      const stored = await ports.artifacts.get(briefArtifact.r2Key);
      if (stored && stored.data.byteLength > 0) {
        pdfBytes = stored.data;
      }
    }
    if (!pdfBytes && params.loadBriefPdfBytes) {
      pdfBytes = await params.loadBriefPdfBytes(params.audit, lead);
    }
    if (!pdfBytes || pdfBytes.byteLength === 0) {
      throw new TwoStepOutreachError(
        409,
        "2-page Executive Brief PDF not found — run or compile the audit before creating Email 1 draft.",
      );
    }
    attachments.push({
      filename: `${lead.registrableDomain}-executive-brief.pdf`,
      contentType: "application/pdf",
      data: pdfBytes,
    });
  } else if (kind === "followup_microsite") {
    if (params.audit && !params.audit.micrositeEnabled && params.audit.status === "completed" && params.audit.publicSlug) {
      await ports.audits.update(params.audit.id, { micrositeEnabled: true });
    }
    const step1Row = existingLeadEmails.find(
      (e) => e.stepOrder === 1 && (e.status === "sent" || e.status === "draft_created"),
    );
    if (step1Row) {
      threadId = step1Row.gmailThreadId ?? null;
      inReplyToMessageId = step1Row.rfcMessageId ?? null;
      if (step1Row.rfcMessageId) referencesMessageIds.push(step1Row.rfcMessageId);
    }
  } else if (kind === "inbox_reply" && params.replyToOutreachEmail) {
    const orig = params.replyToOutreachEmail;
    threadId = orig.gmailThreadId ?? null;
    inReplyToMessageId = orig.rfcMessageId ?? null;
    if (orig.rfcMessageId) referencesMessageIds.push(orig.rfcMessageId);
  }

  // 4. Pre-persist outreach_emails row (for Step 1 / Step 2) with rfcMessageId before calling Gmail
  const outreachEmailId = newUlid();
  const mime = composeGmailMimeMessage({
    outreachEmailId,
    fromName: connection.senderName || operator.displayName,
    fromEmail: connection.senderEmail,
    toEmail: contact.email,
    subject: gate.renderedSubject,
    bodyText: gate.renderedText,
    unsubscribeUrl,
    trackOpens: false,
    inReplyToMessageId,
    referencesMessageIds,
    threadId,
    attachments,
  });

  let persistedRowId: string | null = null;
  if (kind === "email1_brief" || kind === "followup_microsite") {
    const seq = await ensureTwoStepSystemSequence(ports, operator.id, connection.id);
    const stepId = stepOrder === 1 ? seq.step1Id : seq.step2Id;
    const createdRow = await ports.outreach.createOutreachEmail({
      campaignId: seq.campaignId,
      stepId,
      leadId: lead.id,
      contactId: contact.id,
      auditId: params.audit?.id ?? null,
      oauthConnectionId: connection.id,
      stepOrder,
      status: "drafting",
      renderedSubject: gate.renderedSubject,
      renderedText: gate.renderedText,
      renderedHtml: null,
      trackingToken,
      rfcMessageId: mime.rfcMessageId,
    });
    persistedRowId = createdRow.id;
  }

  // 5. Get valid Gmail token & create draft via fetchWithAbortTimeout
  let accessToken: string;
  try {
    accessToken = await getValidGmailAccessToken({
      ports,
      connection,
      encryptionKey: params.encryptionKey,
      clientId: params.clientId,
      clientSecret: params.clientSecret,
      fetchFn: params.fetchFn,
    });
  } catch (err) {
    if (persistedRowId) {
      await ports.outreach.updateOutreachEmail(persistedRowId, { status: "failed" });
    }
    if (err instanceof GmailReauthRequiredError) {
      throw new TwoStepOutreachError(401, err.message, { reauthRequired: true });
    }
    throw err;
  }

  const draftPayload: { message: { raw: string; threadId?: string } } = {
    message: { raw: mime.rawBase64Url },
  };
  if (mime.threadId) draftPayload.message.threadId = mime.threadId;

  const res = await fetchWithAbortTimeout(
    "https://gmail.googleapis.com/gmail/v1/users/me/drafts",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(draftPayload),
    },
    15_000,
    params.fetchFn ?? globalThis.fetch,
  );

  if (!res.ok) {
    if (persistedRowId) {
      await ports.outreach.updateOutreachEmail(persistedRowId, { status: "failed" });
    }
    const errText = await res.text().catch(() => "");
    throw new TwoStepOutreachError(
      502,
      `Gmail drafts.create failed (${res.status}): ${errText.slice(0, 160)}`,
    );
  }

  const created = (await res.json().catch(() => null)) as {
    id?: string;
    message?: { id?: string; threadId?: string };
  } | null;

  if (!created?.id) {
    if (persistedRowId) {
      await ports.outreach.updateOutreachEmail(persistedRowId, { status: "failed" });
    }
    throw new TwoStepOutreachError(502, "Gmail drafts.create returned invalid response.");
  }

  const gmailDraftId = created.id;
  const gmailMessageId = created.message?.id ?? null;
  const gmailThreadId = created.message?.threadId ?? threadId;

  if (persistedRowId) {
    await ports.outreach.updateOutreachEmail(persistedRowId, {
      status: "draft_created",
      gmailDraftId,
      gmailMessageId,
      gmailThreadId,
    });
    await ports.outreach.recordEvent({
      outreachEmailId: persistedRowId,
      leadId: lead.id,
      auditId: params.audit?.id ?? null,
      eventType: "draft_created",
      userAgent: null,
      ipHash: null,
      metadataJson: JSON.stringify({
        gmailDraftId,
        stepOrder,
        hasPdfAttachment: attachments.length > 0,
      }),
    });
  }

  if (params.audit && (kind === "email1_brief" || kind === "followup_microsite")) {
    await updateAuditCrmOutreach(ports, params.audit, (prev) => {
      const draft = {
        subject: gate.renderedSubject,
        bodyText: gate.renderedText,
        generatedAt: prev[kind === "email1_brief" ? "email1" : "followUp"]?.generatedAt ?? new Date().toISOString(),
        sentAt: null,
        usedAi: prev[kind === "email1_brief" ? "email1" : "followUp"]?.usedAi ?? false,
      };
      if (kind === "email1_brief") {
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
  }

  return {
    gmailDraftId,
    gmailMessageId,
    gmailThreadId,
    rfcMessageId: mime.rfcMessageId,
    outreachEmailId: persistedRowId,
    lintWarnings: gate.lintWarnings,
  };
}
