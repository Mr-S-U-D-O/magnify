import { transitionLeadState } from "../core/lifecycle/lead-state-machine.js";
import type {
  OutreachEmailRecord,
  ReplyClassification,
  StoragePorts,
} from "../core/ports/repositories.js";
import { updateAuditCrmOutreach } from "./crm-outreach-state.js";
import { fetchWithAbortTimeout, getValidGmailAccessToken } from "./gmail-oauth.js";
import { createOperatorNotification } from "./notifications.js";

export const MAX_DRAFTS_CHECKED_PER_TICK = 8;
export const MAX_SYNC_MESSAGES_PER_TICK = 10;
const MAX_HTTP_SUBREQUESTS_PER_TICK = 25;
const GMAIL_TIMEOUT_MS = 12_000;

export interface SyncTickConfig {
  operatorId: string;
  encryptionKey: string;
  clientId: string;
  clientSecret: string;
  fetchFn?: typeof fetch;
  now?: Date;
}

export interface SyncTickSummary {
  connectionsChecked: number;
  sentDetected: number;
  draftsDiscarded: number;
  repliesDetected: number;
  oooIgnored: number;
  bouncesDetected: number;
  campaignsPaused: number;
  httpSubrequests: number;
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

function evaluateBounceStopLoss(
  campaignHistory: OutreachEmailRecord[],
  now: Date,
): { shouldPause: boolean; reason: string | null } {
  const cutoff24h = now.getTime() - 24 * 3600_000;
  const recent = campaignHistory.filter((e) => {
    const t = Date.parse(e.sentAt ?? e.updatedAt);
    return Number.isFinite(t) && t >= cutoff24h;
  });
  const totalRecent = recent.length;
  const bouncesRecent = recent.filter((e) => e.status === "bounced").length;
  if (bouncesRecent >= 2 && totalRecent >= 10 && bouncesRecent / totalRecent > 0.05) {
    return {
      shouldPause: true,
      reason: `24h bounce rate ${(bouncesRecent / totalRecent * 100).toFixed(1)}% (${bouncesRecent}/${totalRecent}) exceeded 5%`,
    };
  }
  return { shouldPause: false, reason: null };
}

export function isDsnBounceMessage(headers: GmailHeader[] | undefined, snippet: string): {
  isBounce: boolean;
  failedRecipient?: string;
} {
  const from = getHeader(headers, "From").toLowerCase();
  const contentType = getHeader(headers, "Content-Type").toLowerCase();
  const failedRecipientHeader = getHeader(headers, "X-Failed-Recipients").trim();
  const lowerSnippet = snippet.toLowerCase();

  // Explicitly ignore transient 4xx delay notices (not hard bounces)
  if (
    /\b4\.\d+\.\d+\b/.test(snippet) ||
    /\b(delivery delayed|temporarily deferred|will keep trying|action:\s*delayed)\b/i.test(snippet)
  ) {
    return { isBounce: false };
  }

  const isBounceSender =
    from.includes("mailer-daemon") ||
    from.includes("postmaster@") ||
    from.includes("mail-delivery-subsystem") ||
    /\bbounce\b/.test(from);
  const isDeliveryReport =
    contentType.includes("multipart/report") || contentType.includes("delivery-status");
  const hasPermanent5xx =
    /\b5\.\d+\.\d+\b/.test(snippet) ||
    /\b55[0-4]\b/.test(snippet) ||
    /\b(address not found|user unknown|recipient rejected|mailbox unavailable)\b/i.test(lowerSnippet);

  const isPermanentBounce =
    Boolean(failedRecipientHeader) ||
    ((isBounceSender || isDeliveryReport) && hasPermanent5xx);

  if (isPermanentBounce) {
    const emailMatch =
      failedRecipientHeader.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] ??
      snippet.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0];
    return { isBounce: true, failedRecipient: emailMatch?.toLowerCase() };
  }
  return { isBounce: false };
}

function stripQuotedReplyText(raw: string): string {
  const withoutOnWrote = raw.replace(/\r?\nOn\s+[\s\S]{1,120}?\s+wrote:[\s\S]*$/i, "");
  return withoutOnWrote
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith(">"))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export function classifyReplyMessage(
  headers: GmailHeader[] | undefined,
  snippet: string,
): ReplyClassification {
  const autoSubmitted = getHeader(headers, "Auto-Submitted").toLowerCase();
  const autoReply = getHeader(headers, "X-Autoreply").toLowerCase();
  const autoSuppress = getHeader(headers, "X-Auto-Response-Suppress").toLowerCase();
  const precedence = getHeader(headers, "Precedence").toLowerCase();
  const subject = getHeader(headers, "Subject").toLowerCase();
  const cleanSnippet = stripQuotedReplyText(snippet).toLowerCase();
  const text = `${subject} ${cleanSnippet}`.trim();

  if (
    (autoSubmitted && autoSubmitted !== "no") ||
    autoReply === "yes" ||
    Boolean(autoSuppress) ||
    precedence === "bulk" ||
    precedence === "auto_reply" ||
    /\b(out of office|out of the office|annual leave|on leave|away from my desk|automatic reply|auto-reply|vacation|ooo)\b/i.test(
      text,
    )
  ) {
    return "ooo";
  }

  // Check negative/opt-out phrases BEFORE positive phrases
  if (/\b(unsubscribe|remove me|stop emailing|opt out)\b/i.test(text)) {
    return "unsubscribe";
  }
  if (/\b(not interested|aren't interested|are not interested|no thanks|pass|don't contact|do not contact|do not call)\b/i.test(text)) {
    return "negative";
  }
  if (/\b(later|next quarter|not now|busy right now)\b/i.test(text)) {
    return "not_now";
  }
  if (/\b(yes|sure|let's chat|interested|book|call|schedule|sounds good|send over|send the)\b/i.test(text)) {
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
  const baseFetch = config.fetchFn ?? globalThis.fetch;
  const summary: SyncTickSummary = {
    connectionsChecked: 0,
    sentDetected: 0,
    draftsDiscarded: 0,
    repliesDetected: 0,
    oooIgnored: 0,
    bouncesDetected: 0,
    campaignsPaused: 0,
    httpSubrequests: 0,
    errors: [],
  };

  const trackedFetch: typeof fetch = async (input, init) => {
    if (summary.httpSubrequests >= MAX_HTTP_SUBREQUESTS_PER_TICK) {
      throw new Error("Cron subrequest budget reached");
    }
    summary.httpSubrequests += 1;
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    return fetchWithAbortTimeout(url, init ?? {}, GMAIL_TIMEOUT_MS, baseFetch);
  };

  const connections = await ports.oauth.listByOperator(config.operatorId);
  const activeConns = connections.filter((c) => c.status === "connected");
  if (activeConns.length === 0) return summary;

  for (const conn of activeConns) {
    if (summary.httpSubrequests >= MAX_HTTP_SUBREQUESTS_PER_TICK) break;
    summary.connectionsChecked += 1;

    let accessToken: string;
    try {
      accessToken = await getValidGmailAccessToken({
        ports,
        connection: conn,
        encryptionKey: config.encryptionKey,
        clientId: config.clientId,
        clientSecret: config.clientSecret,
        fetchFn: trackedFetch,
      });
    } catch (err) {
      summary.errors.push(err instanceof Error ? err.message : String(err));
      continue;
    }

    // 1. Sent-Detection for draft_created rows
    const draftCreatedRows = (
      await ports.outreach.listByStatusForOperator(
        config.operatorId,
        "draft_created",
        MAX_DRAFTS_CHECKED_PER_TICK,
      )
    ).filter((r) => r.oauthConnectionId === conn.id);

    for (const row of draftCreatedRows) {
      if (summary.httpSubrequests >= MAX_HTTP_SUBREQUESTS_PER_TICK) break;
      try {
        let msg: GmailMessagePayload | null = null;
        if (row.gmailMessageId) {
          const res = await trackedFetch(
            `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(row.gmailMessageId)}?format=minimal`,
            { headers: { Authorization: `Bearer ${accessToken}` } },
          );
          if (res.ok) {
            msg = (await res.json().catch(() => null)) as GmailMessagePayload | null;
          }
        }
        if (!msg && row.rfcMessageId && summary.httpSubrequests < MAX_HTTP_SUBREQUESTS_PER_TICK) {
          const q = encodeURIComponent(`rfc822msgid:${row.rfcMessageId}`);
          const res = await trackedFetch(
            `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${q}&includeSpamTrash=true`,
            { headers: { Authorization: `Bearer ${accessToken}` } },
          );
          if (res.ok) {
            const list = (await res.json().catch(() => null)) as {
              messages?: Array<{ id: string }>;
            } | null;
            if (list?.messages && list.messages.length > 0 && summary.httpSubrequests < MAX_HTTP_SUBREQUESTS_PER_TICK) {
              const msgRes = await trackedFetch(
                `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(list.messages[0]!.id)}?format=minimal`,
                { headers: { Authorization: `Bearer ${accessToken}` } },
              );
              if (msgRes.ok) {
                msg = (await msgRes.json().catch(() => null)) as GmailMessagePayload | null;
              }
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
          await ports.quotas.increment(config.operatorId, sentAt.slice(0, 7), "emailsSent", 1);

          const lead = await ports.leads.getById(row.leadId);
          if (lead && (lead.lifecycleState === "ready_for_outreach" || lead.lifecycleState === "audited")) {
            await transitionLeadState(ports, { leadId: lead.id, toState: "in_sequence" });
            await ports.leads.update(lead.id, { lastContactedAt: sentAt });
          }

          if (row.auditId) {
            const audit = await ports.audits.getById(row.auditId);
            if (audit) {
              await updateAuditCrmOutreach(ports, audit, (prev) => ({
                ...prev,
                emailStatus: row.stepOrder === 2 ? "followup_sent" : "email_1_sent",
                ...(row.stepOrder === 2 && prev.followUp
                  ? { followUp: { ...prev.followUp, sentAt } }
                  : prev.email1
                    ? { email1: { ...prev.email1, sentAt } }
                    : {}),
              }));
            }
          }

          summary.sentDetected += 1;
          continue;
        }

        if (!msg && row.gmailDraftId && summary.httpSubrequests < MAX_HTTP_SUBREQUESTS_PER_TICK) {
          const draftRes = await trackedFetch(
            `https://gmail.googleapis.com/gmail/v1/users/me/drafts/${encodeURIComponent(row.gmailDraftId)}`,
            { headers: { Authorization: `Bearer ${accessToken}` } },
          );
          if (draftRes.status === 404) {
            await ports.outreach.updateOutreachEmail(row.id, { status: "draft_discarded" });
            summary.draftsDiscarded += 1;
          }
        }
      } catch (err) {
        summary.errors.push(
          `Draft check failed (${row.id}): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    // 2. Incremental history.list Sync (bounded by MAX_SYNC_MESSAGES_PER_TICK & budget)
    const messageIdsToFetch: string[] = [];
    let latestHistoryId = conn.gmailHistoryId;
    let shouldAdvanceHistoryCursor = true;

    const runHistoryFallback = async () => {
      if (summary.httpSubrequests >= MAX_HTTP_SUBREQUESTS_PER_TICK) {
        shouldAdvanceHistoryCursor = false;
        return;
      }
      const profileRes = await trackedFetch(
        "https://gmail.googleapis.com/gmail/v1/users/me/profile",
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      if (profileRes.ok) {
        const profile = (await profileRes.json().catch(() => null)) as {
          historyId?: string;
        } | null;
        if (profile?.historyId) {
          latestHistoryId = profile.historyId;
        }
      }
      if (summary.httpSubrequests < MAX_HTTP_SUBREQUESTS_PER_TICK) {
        const listRes = await trackedFetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${encodeURIComponent("newer_than:2d")}&maxResults=${MAX_SYNC_MESSAGES_PER_TICK}`,
          { headers: { Authorization: `Bearer ${accessToken}` } },
        );
        if (listRes.ok) {
          const listData = (await listRes.json().catch(() => null)) as {
            messages?: Array<{ id: string }>;
          } | null;
          for (const m of listData?.messages ?? []) {
            if (messageIdsToFetch.length < MAX_SYNC_MESSAGES_PER_TICK && !messageIdsToFetch.includes(m.id)) {
              messageIdsToFetch.push(m.id);
            }
          }
        }
      }
    };

    try {
      if (conn.gmailHistoryId && summary.httpSubrequests < MAX_HTTP_SUBREQUESTS_PER_TICK) {
        const histUrl = `https://gmail.googleapis.com/gmail/v1/users/me/history?startHistoryId=${encodeURIComponent(
          conn.gmailHistoryId,
        )}&historyTypes=messageAdded&historyTypes=labelAdded&maxResults=${MAX_SYNC_MESSAGES_PER_TICK}`;
        const histRes = await trackedFetch(histUrl, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });

        if (histRes.ok) {
          const histData = (await histRes.json().catch(() => null)) as {
            historyId?: string;
            nextPageToken?: string;
            history?: Array<{ messagesAdded?: Array<{ message?: { id?: string } }> }>;
          } | null;
          const allAddedIds: string[] = [];
          for (const h of histData?.history ?? []) {
            for (const added of h.messagesAdded ?? []) {
              if (added.message?.id && !allAddedIds.includes(added.message.id)) {
                allAddedIds.push(added.message.id);
              }
            }
          }
          if (histData?.nextPageToken || allAddedIds.length > MAX_SYNC_MESSAGES_PER_TICK) {
            shouldAdvanceHistoryCursor = false;
          } else if (histData?.historyId) {
            latestHistoryId = histData.historyId;
          }
          for (const id of allAddedIds.slice(0, MAX_SYNC_MESSAGES_PER_TICK)) {
            messageIdsToFetch.push(id);
          }
        } else if (histRes.status === 404) {
          await runHistoryFallback();
        } else {
          shouldAdvanceHistoryCursor = false;
          summary.errors.push(`history.list returned HTTP ${histRes.status}`);
        }
      } else if (!conn.gmailHistoryId) {
        await runHistoryFallback();
      }
    } catch (err) {
      shouldAdvanceHistoryCursor = false;
      summary.errors.push(
        `History discovery failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const sentPool = await ports.outreach.listSentByConnectionRecent(conn.id, 250);
    const byThread = new Map<string, OutreachEmailRecord>();
    for (const s of sentPool) {
      if (s.gmailThreadId) byThread.set(s.gmailThreadId, s);
    }

    for (const msgId of messageIdsToFetch) {
      if (summary.httpSubrequests >= MAX_HTTP_SUBREQUESTS_PER_TICK) {
        shouldAdvanceHistoryCursor = false;
        break;
      }

      try {
        const msgRes = await trackedFetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(msgId)}?format=metadata`,
          { headers: { Authorization: `Bearer ${accessToken}` } },
        );
        if (!msgRes.ok) continue;
        const msg = (await msgRes.json().catch(() => null)) as GmailMessagePayload | null;
        if (!msg) continue;

        const headers = msg.payload?.headers;
        const fromHeader = getHeader(headers, "From").toLowerCase();
        const dsn = isDsnBounceMessage(headers, msg.snippet ?? "");

        // Ignore messages sent by the operator themselves unless it's a bounce report
        if (fromHeader.includes(conn.senderEmail.toLowerCase()) && !dsn.isBounce) {
          continue;
        }

        const trackedEmail = msg.threadId ? byThread.get(msg.threadId) : undefined;
        if (!trackedEmail) continue;

        // Deduplicate already-processed reply/bounce message IDs
        const existingEvents = await ports.outreach.listEventsByLead(trackedEmail.leadId);
        if (existingEvents.some((ev) => ev.metadataJson?.includes(msg.id))) {
          continue;
        }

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
            metadataJson: JSON.stringify({
              failedRecipient: dsn.failedRecipient ?? null,
              gmailMessageId: msg.id,
            }),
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

          const [campSent, campBounced] = await Promise.all([
            ports.outreach.listSentByConnectionRecent(conn.id, 250),
            ports.outreach.listByStatusForOperator(config.operatorId, "bounced", 250),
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
              message: `Outreach auto-paused after bounce: ${stopLoss.reason}`,
            });
            summary.campaignsPaused += 1;
          }

          summary.bouncesDetected += 1;
          continue;
        }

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

        const repliedAt = now.toISOString();
        await ports.outreach.updateOutreachEmail(trackedEmail.id, {
          repliedAt,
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
          occurredAt: repliedAt,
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
          if (lead.lifecycleState === "ready_for_outreach" || lead.lifecycleState === "audited") {
            await transitionLeadState(ports, { leadId: lead.id, toState: "in_sequence" });
          }
          await transitionLeadState(ports, {
            leadId: lead.id,
            toState: nextState,
          });
          await ports.leads.update(lead.id, { lastRepliedAt: repliedAt });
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
        } else if (
          trackedEmail.auditId &&
          (classification === "positive" || classification === "neutral" || classification === "info_request")
        ) {
          const audit = await ports.audits.getById(trackedEmail.auditId);
          if (audit) {
            await updateAuditCrmOutreach(ports, audit, (prev) => ({
              ...prev,
              emailStatus: "replied",
              repliedAt: prev.repliedAt ?? repliedAt,
            }));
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
      } catch (err) {
        summary.errors.push(
          `Message sync failed (${msgId}): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    await ports.oauth.update(conn.id, {
      ...(shouldAdvanceHistoryCursor ? { gmailHistoryId: latestHistoryId } : {}),
      lastSyncedAt: now.toISOString(),
    });
  }

  return summary;
}
