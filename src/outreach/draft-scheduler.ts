import type { OutreachEmailRecord, StoragePorts } from "../core/ports/repositories.js";
import { createSignedUnsubscribeToken } from "../server/routes/tracking-and-unsub.js";
import { getValidGmailAccessToken } from "./gmail-oauth.js";
import { composeGmailMimeMessage } from "./mime-composer.js";
import { createOperatorNotification } from "./notifications.js";

const STUCK_DRAFTING_MS = 5 * 60_000;
const DEFAULT_MAX_DRAFTS_PER_TICK = 3;
const HALTED_LEAD_STATES = new Set([
  "replied_positive",
  "replied_neutral",
  "replied_negative",
  "bounced",
  "unsubscribed",
  "meeting_booked",
  "proposal_sent",
  "client_won",
  "client_lost",
]);

export interface SchedulerTickConfig {
  operatorId: string;
  appBaseUrl: string;
  encryptionKey: string;
  clientId: string;
  clientSecret: string;
  tokenSecret: string;
  fetchFn?: typeof fetch;
  now?: Date;
  maxDraftsPerTick?: number;
}

export interface DraftTickSummary {
  reconciledExisting: number;
  requeuedMissing: number;
  campaignsPaused: number;
  draftsCreated: number;
  skippedSuppressed: number;
  errors: string[];
}

export function getLocalDateString(date: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timeZone || "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function evaluateBounceStopLoss(
  emails: OutreachEmailRecord[],
  now: Date = new Date(),
): { shouldPause: boolean; reason?: string; bounced7d: number; sent7d: number; consecutiveBounces: number } {
  const sevenDaysAgo = now.getTime() - 7 * 86_400_000;
  const relevant = emails
    .filter((e) => e.status === "sent" || e.status === "bounced")
    .sort((a, b) => {
      const ta = new Date(a.sentAt ?? a.updatedAt).getTime();
      const tb = new Date(b.sentAt ?? b.updatedAt).getTime();
      return tb - ta;
    });

  let consecutiveBounces = 0;
  for (const e of relevant) {
    if (e.status === "bounced") consecutiveBounces += 1;
    else break;
  }

  const windowRows = relevant.filter((e) => new Date(e.sentAt ?? e.updatedAt).getTime() >= sevenDaysAgo);
  const sent7d = windowRows.length;
  const bounced7d = windowRows.filter((e) => e.status === "bounced").length;

  if (consecutiveBounces >= 3) {
    return {
      shouldPause: true,
      reason: `${consecutiveBounces} consecutive hard bounces detected`,
      bounced7d,
      sent7d,
      consecutiveBounces,
    };
  }
  if (sent7d >= 20 && bounced7d / sent7d >= 0.025) {
    const pct = ((bounced7d / sent7d) * 100).toFixed(1);
    return {
      shouldPause: true,
      reason: `Trailing 7-day bounce rate ${pct}% (${bounced7d}/${sent7d}) reached >= 2.5% threshold`,
      bounced7d,
      sent7d,
      consecutiveBounces,
    };
  }

  return { shouldPause: false, bounced7d, sent7d, consecutiveBounces };
}

async function reconcileStuckDrafting(
  ports: StoragePorts,
  input: {
    operatorId: string;
    now: Date;
    encryptionKey: string;
    clientId: string;
    clientSecret: string;
    fetchFn: typeof fetch;
  },
): Promise<{ reconciledExisting: number; requeuedMissing: number }> {
  let reconciledExisting = 0;
  let requeuedMissing = 0;

  const stuckRows = await ports.outreach.listByStatusForOperator(input.operatorId, "drafting", 50);
  for (const row of stuckRows) {
    const startedMs = row.draftingStartedAt ? new Date(row.draftingStartedAt).getTime() : 0;
    if (!startedMs || input.now.getTime() - startedMs < STUCK_DRAFTING_MS) continue;

    let foundMessage: { id: string; threadId?: string } | null = null;
    if (row.rfcMessageId) {
      const conn = await ports.oauth.getById(row.oauthConnectionId);
      if (conn) {
        try {
          const accessToken = await getValidGmailAccessToken({
            ports,
            connection: conn,
            encryptionKey: input.encryptionKey,
            clientId: input.clientId,
            clientSecret: input.clientSecret,
            fetchFn: input.fetchFn,
          });
          const q = encodeURIComponent(`rfc822msgid:${row.rfcMessageId}`);
          const res = await input.fetchFn(
            `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${q}&includeSpamTrash=true`,
            { headers: { Authorization: `Bearer ${accessToken}` } },
          );
          if (res.ok) {
            const data = (await res.json()) as { messages?: Array<{ id: string; threadId?: string }> };
            if (data.messages && data.messages.length > 0) {
              foundMessage = data.messages[0]!;
            }
          }
        } catch {
          // If Gmail lookup fails transiently, leave it for next tick
          continue;
        }
      }
    }

    if (foundMessage) {
      await ports.outreach.updateOutreachEmail(row.id, {
        status: "draft_created",
        gmailMessageId: foundMessage.id,
        gmailThreadId: foundMessage.threadId ?? row.gmailThreadId,
        draftCreatedAt: input.now.toISOString(),
      });
      reconciledExisting += 1;
    } else {
      await ports.outreach.updateOutreachEmail(row.id, {
        status: "pending_approval",
        draftingStartedAt: null,
      });
      requeuedMissing += 1;
    }
  }

  return { reconciledExisting, requeuedMissing };
}

export async function runOutreachDraftTick(
  ports: StoragePorts,
  config: SchedulerTickConfig,
): Promise<DraftTickSummary> {
  const now = config.now ?? new Date();
  const fetchFn = config.fetchFn ?? fetch;
  const maxDrafts = config.maxDraftsPerTick ?? DEFAULT_MAX_DRAFTS_PER_TICK;
  const summary: DraftTickSummary = {
    reconciledExisting: 0,
    requeuedMissing: 0,
    campaignsPaused: 0,
    draftsCreated: 0,
    skippedSuppressed: 0,
    errors: [],
  };

  const operator = await ports.operators.getById(config.operatorId);
  if (!operator) return summary;

  const reconciled = await reconcileStuckDrafting(ports, {
    operatorId: config.operatorId,
    now,
    encryptionKey: config.encryptionKey,
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    fetchFn,
  });
  summary.reconciledExisting += reconciled.reconciledExisting;
  summary.requeuedMissing += reconciled.requeuedMissing;

  const campaigns = await ports.outreach.listCampaigns(config.operatorId);
  const activeCampaigns = campaigns.filter((c) => c.status === "active");
  if (activeCampaigns.length === 0) return summary;

  const [sentRows, bouncedRows, pendingRows] = await Promise.all([
    ports.outreach.listByStatusForOperator(config.operatorId, "sent", 250),
    ports.outreach.listByStatusForOperator(config.operatorId, "bounced", 250),
    ports.outreach.listByStatusForOperator(config.operatorId, "pending_approval", 100),
  ]);

  const localDate = getLocalDateString(now, operator.timezone);
  const monthKey = localDate.slice(0, 7);
  const postalAddress = (operator.physicalPostalAddress ?? "").trim();
  let notifiedMissingPostal = false;

  for (const campaign of activeCampaigns) {
    if (summary.draftsCreated >= maxDrafts) break;

    const campaignHistory = [...sentRows, ...bouncedRows].filter((e) => e.campaignId === campaign.id);
    const stopLoss = evaluateBounceStopLoss(campaignHistory, now);
    if (stopLoss.shouldPause) {
      await ports.outreach.updateCampaign(campaign.id, { status: "paused" });
      await createOperatorNotification(ports, {
        operatorId: config.operatorId,
        kind: "campaign_paused",
        message: `Campaign "${campaign.name}" auto-paused: ${stopLoss.reason}`,
      });
      summary.campaignsPaused += 1;
      continue;
    }

    const dueEmails = pendingRows
      .filter((e) => e.campaignId === campaign.id)
      .filter((e) => !e.scheduledFor || new Date(e.scheduledFor).getTime() <= now.getTime())
      .sort((a, b) => a.stepOrder - b.stepOrder);

    if (dueEmails.length === 0) continue;

    if (postalAddress.length < 8) {
      if (!notifiedMissingPostal) {
        notifiedMissingPostal = true;
        await createOperatorNotification(ports, {
          operatorId: config.operatorId,
          kind: "unsent_draft_halt",
          message:
            "Draft scheduler paused: set your physical postal address (>= 8 chars) in Branding & Settings before creating Gmail drafts.",
        });
        summary.errors.push(
          "Physical postal address is required in Settings before creating Gmail drafts.",
        );
      }
      continue;
    }

    const conn = await ports.oauth.getById(campaign.oauthConnectionId);
    if (!conn || conn.status !== "connected") continue;

    let dailyCount = conn.dailySentCount;
    if (conn.dailySentResetDate !== localDate) {
      dailyCount = 0;
      await ports.oauth.update(conn.id, { dailySentCount: 0, dailySentResetDate: localDate });
    }

    const effectiveCap = Math.min(operator.dailySendCap, campaign.dailyLimit);
    if (dailyCount >= effectiveCap) continue;

    let accessToken: string;
    try {
      accessToken = await getValidGmailAccessToken({
        ports,
        connection: { ...conn, dailySentCount: dailyCount, dailySentResetDate: localDate },
        encryptionKey: config.encryptionKey,
        clientId: config.clientId,
        clientSecret: config.clientSecret,
        fetchFn,
      });
    } catch (err) {
      summary.errors.push(err instanceof Error ? err.message : String(err));
      continue;
    }

    const steps = await ports.outreach.listCampaignSteps(campaign.id);
    const stepById = new Map(steps.map((s) => [s.id, s]));

    for (const email of dueEmails) {
      if (summary.draftsCreated >= maxDrafts || dailyCount >= effectiveCap) break;

      const lead = await ports.leads.getById(email.leadId);
      if (!lead || HALTED_LEAD_STATES.has(lead.lifecycleState)) {
        await ports.outreach.updateOutreachEmail(email.id, { status: "skipped_halted" });
        summary.skippedSuppressed += 1;
        continue;
      }

      const contacts = await ports.leads.listContacts(email.leadId);
      const contact = contacts.find((c) => c.id === email.contactId);
      if (!contact || contact.doNotContact) {
        await ports.outreach.updateOutreachEmail(email.id, { status: "skipped_halted" });
        summary.skippedSuppressed += 1;
        continue;
      }

      const suppressed = await ports.suppression.isSuppressed(
        config.operatorId,
        contact.email,
        lead.registrableDomain,
      );
      if (suppressed) {
        await ports.outreach.updateOutreachEmail(email.id, { status: "skipped_halted" });
        summary.skippedSuppressed += 1;
        continue;
      }

      const step = stepById.get(email.stepId);
      let priorEmail: OutreachEmailRecord | undefined;
      if (email.stepOrder > 1) {
        const leadEmails = await ports.outreach.listOutreachByLead(email.leadId);
        priorEmail = leadEmails.find(
          (e) => e.campaignId === campaign.id && e.stepOrder === email.stepOrder - 1,
        );
        if (!priorEmail || priorEmail.status !== "sent" || !priorEmail.sentAt) {
          continue;
        }
        const delayMs = (step?.delayDays ?? 0) * 86_400_000;
        if (new Date(priorEmail.sentAt).getTime() + delayMs > now.getTime()) {
          continue;
        }
      }

      // Atomic claim before calling Gmail drafts.create
      await ports.outreach.updateOutreachEmail(email.id, {
        status: "drafting",
        draftingStartedAt: now.toISOString(),
      });

      try {
        const unsubToken = await createSignedUnsubscribeToken(
          {
            leadId: lead.id,
            contactId: contact.id,
            email: contact.email,
            operatorId: config.operatorId,
          },
          config.tokenSecret,
        );
        const base = config.appBaseUrl.replace(/\/+$/, "");
        const unsubscribeUrl = `${base}/unsubscribe/${unsubToken}`;
        const trackingPixelUrl = `${base}/t/o/${email.trackingToken}.gif`;
        const bodyWithPostal = email.renderedText.includes(postalAddress)
          ? email.renderedText
          : `${email.renderedText}\n\n${postalAddress}`;

        const mime = composeGmailMimeMessage({
          outreachEmailId: email.id,
          fromName: conn.senderName || operator.displayName,
          fromEmail: conn.senderEmail,
          toEmail: contact.email,
          subject: email.renderedSubject,
          bodyText: bodyWithPostal,
          unsubscribeUrl,
          trackOpens: campaign.trackOpens,
          trackingPixelUrl,
          inReplyToMessageId:
            email.stepOrder > 1 && step?.replyInSameThread ? priorEmail?.rfcMessageId ?? null : null,
          referencesMessageIds:
            email.stepOrder > 1 && step?.replyInSameThread && priorEmail?.rfcMessageId
              ? [priorEmail.rfcMessageId]
              : [],
          threadId:
            email.stepOrder > 1 && step?.replyInSameThread ? priorEmail?.gmailThreadId ?? null : null,
        });

        const draftPayload: { message: { raw: string; threadId?: string } } = {
          message: { raw: mime.rawBase64Url },
        };
        if (mime.threadId) draftPayload.message.threadId = mime.threadId;

        const res = await fetchFn("https://gmail.googleapis.com/gmail/v1/users/me/drafts", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(draftPayload),
        });

        if (!res.ok) {
          const errBody = await res.text();
          await ports.outreach.updateOutreachEmail(email.id, {
            status: "failed",
            errorMessage: `Gmail drafts.create ${res.status}: ${errBody.slice(0, 300)}`,
          });
          summary.errors.push(`Draft failed for ${email.id}: ${res.status}`);
          continue;
        }

        const created = (await res.json()) as {
          id: string;
          message?: { id?: string; threadId?: string };
        };

        await ports.outreach.updateOutreachEmail(email.id, {
          status: "draft_created",
          gmailDraftId: created.id,
          gmailMessageId: created.message?.id ?? null,
          gmailThreadId: created.message?.threadId ?? mime.threadId ?? null,
          rfcMessageId: mime.rfcMessageId,
          draftCreatedAt: now.toISOString(),
        });

        await ports.outreach.recordEvent({
          outreachEmailId: email.id,
          leadId: lead.id,
          auditId: email.auditId,
          eventType: "draft_created",
          userAgent: null,
          ipHash: null,
          metadataJson: JSON.stringify({ gmailDraftId: created.id, stepOrder: email.stepOrder }),
          occurredAt: now.toISOString(),
        });

        await createOperatorNotification(ports, {
          operatorId: config.operatorId,
          kind: "drafts_ready",
          leadId: lead.id,
          outreachEmailId: email.id,
          message: `Draft ready for ${lead.companyName || lead.registrableDomain} (Step ${email.stepOrder})`,
        });

        dailyCount += 1;
        await ports.oauth.update(conn.id, {
          dailySentCount: dailyCount,
          dailySentResetDate: localDate,
        });
        await ports.quotas.increment(config.operatorId, monthKey, "emailsSent", 1);

        summary.draftsCreated += 1;
      } catch (err) {
        await ports.outreach.updateOutreachEmail(email.id, {
          status: "failed",
          errorMessage: err instanceof Error ? err.message : String(err),
        });
        summary.errors.push(err instanceof Error ? err.message : String(err));
      }
    }
  }

  return summary;
}
