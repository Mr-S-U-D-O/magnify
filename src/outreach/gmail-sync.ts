import { transitionLeadState } from "../core/lifecycle/lead-state-machine.js";
import type { OutreachEmailRecord, ReplyClassification, StoragePorts } from "../core/ports/repositories.js";
import { evaluateBounceStopLoss } from "./draft-scheduler.js";
import { getValidGmailAccessToken } from "./gmail-oauth.js";
import { createOperatorNotification } from "./notifications.js";

const MAX_SYNC_MESSAGES_PER_TICK = 15;

export interface SyncTickConfig {
  operatorId: string;
  encryptionKey: string;
  clientId: string;
  clientSecret: string;
  fetchFn?: typeof fetch;
  now?: Date;
}

export interface SyncTickSummary {
  sentDetected: number;
  draftsDiscarded: number;
  repliesDetected: number;
  oooIgnored: number;
  bouncesDetected: number;
  campaignsPaused: number;
  errors: string[];
}

interface GmailHeader {
  name?: string;
  value?: string;
}

interface GmailMessagePayload {
  id: string;
  threadId?: string;
  labelIds?: string[];
  internalDate?: string;
  snippet?: string;
  payload?: { headers?: GmailHeader[] };
}

function getHeader(headers: GmailHeader[] | undefined, name: string): string {
  if (!headers) return "";
  const target = name.toLowerCase();
  return headers.find((h) => h.name?.toLowerCase() === target)?.value ?? "";
}

export function isDsnBounceMessage(headers: GmailHeader[] | undefined, snippet: string): {
  isBounce: boolean;
  failedRecipient?: string;
} {
  const from = getHeader(headers, "From").toLowerCase();
  const contentType = getHeader(headers, "Content-Type").toLowerCase();
  const failedRecipientHeader = getHeader(headers, "X-Failed-Recipients").trim();

  const isMailerDaemon = from.includes("mailer-daemon") || from.includes("postmaster@");
  const isDeliveryReport =
    contentType.includes("multipart/report") || contentType.includes("delivery-status");
  const hasSmtp5xx = /\b5\.\d+\.\d+\b/.test(snippet) || /\b550\b/.test(snippet);

  if (isMailerDaemon || isDeliveryReport || Boolean(failedRecipientHeader) || hasSmtp5xx) {
    const emailMatch =
      failedRecipientHeader.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] ??
      snippet.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0];
    return { isBounce: true, failedRecipient: emailMatch?.toLowerCase() };
  }
  return { isBounce: false };
}

export function classifyReplyMessage(
  headers: GmailHeader[] | undefined,
  snippet: string,
): ReplyClassification {
  const autoSubmitted = getHeader(headers, "Auto-Submitted").toLowerCase();
  const autoReply = getHeader(headers, "X-Autoreply").toLowerCase();
  const precedence = getHeader(headers, "Precedence").toLowerCase();
  const subject = getHeader(headers, "Subject").toLowerCase();
  const text = `${subject} ${snippet}`.toLowerCase();

  if (
    (autoSubmitted && autoSubmitted !== "no") ||
    autoReply === "yes" ||
    precedence === "bulk" ||
    precedence === "auto_reply" ||
    /\b(out of office|automatic reply|auto-reply|on leave|vacation)\b/i.test(text)
  ) {
    return "ooo";
  }

  if (/\b(unsubscribe|remove me|stop emailing|opt out)\b/i.test(text)) {
    return "unsubscribe";
  }
  if (/\b(not interested|no thanks|pass|don't contact|do not contact)\b/i.test(text)) {
    return "negative";
  }
  if (/\b(later|next quarter|not now|busy right now)\b/i.test(text)) {
    return "not_now";
  }
  if (/\b(yes|sure|let's chat|interested|book|call|schedule|sounds good|send over)\b/i.test(text)) {
    return "positive";
  }
  if (/\b(price|pricing|cost|how much|more info|details)\b/i.test(text)) {
    return "info_request";
  }
  return "neutral";
}

export async function runGmailInboxSyncTick(
  ports: StoragePorts,
  config: SyncTickConfig,
): Promise<SyncTickSummary> {
  const now = config.now ?? new Date();
  const fetchFn = config.fetchFn ?? fetch;
  const summary: SyncTickSummary = {
    sentDetected: 0,
    draftsDiscarded: 0,
    repliesDetected: 0,
    oooIgnored: 0,
    bouncesDetected: 0,
    campaignsPaused: 0,
    errors: [],
  };

  const connections = await ports.oauth.listByOperator(config.operatorId);
  const activeConns = connections.filter((c) => c.status === "connected");
  if (activeConns.length === 0) return summary;

  for (const conn of activeConns) {
    let accessToken: string;
    try {
      accessToken = await getValidGmailAccessToken({
        ports,
        connection: conn,
        encryptionKey: config.encryptionKey,
        clientId: config.clientId,
        clientSecret: config.clientSecret,
        fetchFn,
      });
    } catch (err) {
      summary.errors.push(err instanceof Error ? err.message : String(err));
      continue;
    }

    // 1. Sent-Detection for draft_created rows (clock starts only after human clicks Send in Gmail)
    const draftCreatedRows = (await ports.outreach.listByStatus("draft_created", 15)).filter(
      (r) => r.oauthConnectionId === conn.id,
    );

    for (const row of draftCreatedRows) {
      let msg: GmailMessagePayload | null = null;
      if (row.gmailMessageId) {
        const res = await fetchFn(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(row.gmailMessageId)}?format=minimal`,
          { headers: { Authorization: `Bearer ${accessToken}` } },
        );
        if (res.ok) {
          msg = (await res.json()) as GmailMessagePayload;
        }
      }
      if (!msg && row.rfcMessageId) {
        const q = encodeURIComponent(`rfc822msgid:${row.rfcMessageId}`);
        const res = await fetchFn(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${q}&includeSpamTrash=true`,
          { headers: { Authorization: `Bearer ${accessToken}` } },
        );
        if (res.ok) {
          const list = (await res.json()) as { messages?: Array<{ id: string }> };
          if (list.messages && list.messages.length > 0) {
            const msgRes = await fetchFn(
              `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(list.messages[0]!.id)}?format=minimal`,
              { headers: { Authorization: `Bearer ${accessToken}` } },
            );
            if (msgRes.ok) msg = (await msgRes.json()) as GmailMessagePayload;
          }
        }
      }

      if (msg?.labelIds?.includes("SENT")) {
        const sentAt = msg.internalDate
          ? new Date(Number(msg.internalDate)).toISOString()
          : now.toISOString();
        await ports.outreach.updateOutreachEmail(row.id, {
          status: "sent",
          sentAt,
          gmailMessageId: msg.id,
          gmailThreadId: msg.threadId ?? row.gmailThreadId,
        });
        await ports.outreach.recordEvent({
          outreachEmailId: row.id,
          leadId: row.leadId,
          auditId: row.auditId,
          eventType: "sent",
          userAgent: null,
          ipHash: null,
          metadataJson: JSON.stringify({ gmailMessageId: msg.id }),
          occurredAt: sentAt,
        });
        const lead = await ports.leads.getById(row.leadId);
        if (lead && (lead.lifecycleState === "ready_for_outreach" || lead.lifecycleState === "audited")) {
          await transitionLeadState(ports, { leadId: lead.id, toState: "in_sequence" });
          await ports.leads.update(lead.id, { lastContactedAt: sentAt });
        }
        summary.sentDetected += 1;
        continue;
      }

      if (!msg && row.gmailDraftId) {
        const draftRes = await fetchFn(
          `https://gmail.googleapis.com/gmail/v1/users/me/drafts/${encodeURIComponent(row.gmailDraftId)}`,
          { headers: { Authorization: `Bearer ${accessToken}` } },
        );
        if (draftRes.status === 404) {
          await ports.outreach.updateOutreachEmail(row.id, { status: "draft_discarded" });
          summary.draftsDiscarded += 1;
        }
      }
    }

    // 2. Incremental history.list Sync (strictly capped at 15 message GETs per tick)
    const messageIdsToFetch: string[] = [];
    let latestHistoryId = conn.gmailHistoryId;

    if (conn.gmailHistoryId) {
      const histUrl = `https://gmail.googleapis.com/gmail/v1/users/me/history?startHistoryId=${encodeURIComponent(
        conn.gmailHistoryId,
      )}&historyTypes=messageAdded&historyTypes=labelAdded&maxResults=${MAX_SYNC_MESSAGES_PER_TICK}`;
      const histRes = await fetchFn(histUrl, { headers: { Authorization: `Bearer ${accessToken}` } });

      if (histRes.ok) {
        const histData = (await histRes.json()) as {
          historyId?: string;
          history?: Array<{ messagesAdded?: Array<{ message?: { id?: string } }> }>;
        };
        if (histData.historyId) latestHistoryId = histData.historyId;
        for (const h of histData.history ?? []) {
          for (const added of h.messagesAdded ?? []) {
            if (added.message?.id && messageIdsToFetch.length < MAX_SYNC_MESSAGES_PER_TICK) {
              if (!messageIdsToFetch.includes(added.message.id)) {
                messageIdsToFetch.push(added.message.id);
              }
            }
          }
        }
      } else if (histRes.status === 404) {
        // Fallback on expired historyId
        const listRes = await fetchFn(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${encodeURIComponent("newer_than:2d")}&maxResults=${MAX_SYNC_MESSAGES_PER_TICK}`,
          { headers: { Authorization: `Bearer ${accessToken}` } },
        );
        if (listRes.ok) {
          const listData = (await listRes.json()) as { messages?: Array<{ id: string }> };
          for (const m of listData.messages ?? []) {
            if (messageIdsToFetch.length < MAX_SYNC_MESSAGES_PER_TICK) {
              messageIdsToFetch.push(m.id);
            }
          }
        }
      }
    }

    const sentPool = await ports.outreach.listByStatus("sent", 250);
    const byThread = new Map<string, OutreachEmailRecord>();
    for (const s of sentPool) {
      if (s.gmailThreadId) byThread.set(s.gmailThreadId, s);
    }

    for (const msgId of messageIdsToFetch) {
      const msgRes = await fetchFn(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(msgId)}?format=metadata`,
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      if (!msgRes.ok) continue;
      const msg = (await msgRes.json()) as GmailMessagePayload;
      const headers = msg.payload?.headers;
      const fromHeader = getHeader(headers, "From").toLowerCase();

      // Ignore messages sent by the operator themselves
      if (fromHeader.includes(conn.senderEmail.toLowerCase()) && !isDsnBounceMessage(headers, msg.snippet ?? "").isBounce) {
        continue;
      }

      const trackedEmail = msg.threadId ? byThread.get(msg.threadId) : undefined;
      if (!trackedEmail) continue;

      const dsn = isDsnBounceMessage(headers, msg.snippet ?? "");
      if (dsn.isBounce) {
        await ports.outreach.updateOutreachEmail(trackedEmail.id, {
          status: "bounced",
          replyClassification: "bounce",
          replySnippet: (msg.snippet ?? "").slice(0, 300),
        });
        await ports.outreach.recordEvent({
          outreachEmailId: trackedEmail.id,
          leadId: trackedEmail.leadId,
          auditId: trackedEmail.auditId,
          eventType: "bounced",
          userAgent: null,
          ipHash: null,
          metadataJson: JSON.stringify({ failedRecipient: dsn.failedRecipient ?? null }),
          occurredAt: now.toISOString(),
        });

        const contacts = await ports.leads.listContacts(trackedEmail.leadId);
        const bouncedContact = contacts.find((c) => c.id === trackedEmail.contactId);
        if (bouncedContact) {
          await ports.leads.updateContact(bouncedContact.id, {
            verificationStatus: "invalid",
            doNotContact: true,
          });
          await ports.suppression.add(config.operatorId, {
            entryType: "email",
            value: bouncedContact.email.toLowerCase(),
            reason: "hard_bounce",
            sourceOutreachEmailId: trackedEmail.id,
          });
        }

        await ports.outreach.haltLeadPendingEmails(trackedEmail.leadId, trackedEmail.contactId);

        const alternate = contacts.find(
          (c) =>
            c.id !== trackedEmail.contactId &&
            !c.doNotContact &&
            c.verificationStatus !== "invalid",
        );
        const lead = await ports.leads.getById(trackedEmail.leadId);
        if (lead) {
          const targetState = alternate ? "ready_for_outreach" : "bounced";
          await transitionLeadState(ports, {
            leadId: lead.id,
            toState: targetState,
            bouncedContactId: trackedEmail.contactId,
            bouncedOutreachEmailId: trackedEmail.id,
          });
        }

        await createOperatorNotification(ports, {
          operatorId: config.operatorId,
          kind: "bounce",
          leadId: trackedEmail.leadId,
          outreachEmailId: trackedEmail.id,
          message: `Hard bounce detected for ${bouncedContact?.email ?? "contact"}`,
        });

        // Re-evaluate Bounce Stop-Loss
        const [campSent, campBounced] = await Promise.all([
          ports.outreach.listByStatus("sent", 250),
          ports.outreach.listByStatus("bounced", 250),
        ]);
        const campHistory = [...campSent, ...campBounced].filter(
          (e) => e.campaignId === trackedEmail.campaignId,
        );
        const stopLoss = evaluateBounceStopLoss(campHistory, now);
        if (stopLoss.shouldPause) {
          await ports.outreach.updateCampaign(trackedEmail.campaignId, { status: "paused" });
          await createOperatorNotification(ports, {
            operatorId: config.operatorId,
            kind: "campaign_paused",
            message: `Campaign auto-paused after bounce: ${stopLoss.reason}`,
          });
          summary.campaignsPaused += 1;
        }

        summary.bouncesDetected += 1;
        continue;
      }

      // Reply classification
      const classification = classifyReplyMessage(headers, msg.snippet ?? "");
      if (classification === "ooo") {
        await ports.outreach.recordEvent({
          outreachEmailId: trackedEmail.id,
          leadId: trackedEmail.leadId,
          auditId: trackedEmail.auditId,
          eventType: "reply_received",
          userAgent: null,
          ipHash: null,
          metadataJson: JSON.stringify({ classification: "ooo", gmailMessageId: msg.id }),
          occurredAt: now.toISOString(),
        });
        summary.oooIgnored += 1;
        continue;
      }

      // Human reply -> halt sequence immediately
      await ports.outreach.updateOutreachEmail(trackedEmail.id, {
        repliedAt: now.toISOString(),
        replyClassification: classification,
        replySnippet: (msg.snippet ?? "").slice(0, 300),
      });
      await ports.outreach.recordEvent({
        outreachEmailId: trackedEmail.id,
        leadId: trackedEmail.leadId,
        auditId: trackedEmail.auditId,
        eventType: "reply_received",
        userAgent: null,
        ipHash: null,
        metadataJson: JSON.stringify({ classification, gmailMessageId: msg.id }),
        occurredAt: now.toISOString(),
      });

      await ports.outreach.haltLeadPendingEmails(trackedEmail.leadId);

      const lead = await ports.leads.getById(trackedEmail.leadId);
      if (lead) {
        const nextState =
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
        await transitionLeadState(ports, {
          leadId: lead.id,
          toState: nextState,
        });
        await ports.leads.update(lead.id, { lastRepliedAt: now.toISOString() });
      }

      if (classification === "unsubscribe") {
        const contacts = await ports.leads.listContacts(trackedEmail.leadId);
        const contact = contacts.find((c) => c.id === trackedEmail.contactId);
        if (contact) {
          await ports.suppression.add(config.operatorId, {
            entryType: "email",
            value: contact.email.toLowerCase(),
            reason: "unsubscribed",
            sourceOutreachEmailId: trackedEmail.id,
          });
        }
      }

      await createOperatorNotification(ports, {
        operatorId: config.operatorId,
        kind: "reply_received",
        leadId: trackedEmail.leadId,
        outreachEmailId: trackedEmail.id,
        message: `Reply (${classification}) received from ${fromHeader}`,
      });

      summary.repliesDetected += 1;
    }

    await ports.oauth.update(conn.id, {
      gmailHistoryId: latestHistoryId,
      lastSyncedAt: now.toISOString(),
    });
  }

  return summary;
}
