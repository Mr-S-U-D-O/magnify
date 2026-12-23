import type {
  OutreachEmailStatus,
  StoragePorts,
  UsageQuotaRecord,
} from "../../../core/ports/repositories.js";
import { newUlid } from "../../../utils/id.js";
import { appendPagination, type SqlDriver, type SqlParam } from "../driver.js";
import {
  mapCampaign,
  mapCampaignStep,
  mapDeal,
  mapEmailEvent,
  mapEmailTemplate,
  mapJob,
  mapNotification,
  mapOutreachEmail,
  mapSuppression,
  mapUsageQuota,
} from "../mappers.js";

export function createOutreachCrmRepos(
  db: SqlDriver,
  now: () => string,
): Pick<StoragePorts, "outreach" | "suppression" | "deals" | "quotas" | "jobs" | "notifications"> {
  return {
    outreach: {
      async createTemplate(input) {
        const id = newUlid();
        const ts = now();
        await db.run(
          `INSERT INTO email_templates (id, operator_id, name, archetype_filter, subject_template, body_text_template, body_html_template, include_tracking_pixel, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            input.operatorId,
            input.name,
            input.archetypeFilter ?? null,
            input.subjectTemplate,
            input.bodyTextTemplate,
            input.bodyHtmlTemplate ?? null,
            input.includeTrackingPixel ? 1 : 0,
            ts,
            ts,
          ],
        );
        return {
          id,
          operatorId: input.operatorId,
          name: input.name,
          archetypeFilter: input.archetypeFilter ?? null,
          subjectTemplate: input.subjectTemplate,
          bodyTextTemplate: input.bodyTextTemplate,
          bodyHtmlTemplate: input.bodyHtmlTemplate ?? null,
          includeTrackingPixel: Boolean(input.includeTrackingPixel),
          createdAt: ts,
          updatedAt: ts,
        };
      },
      async listTemplates(operatorId) {
        const rows = await db.all(
          "SELECT * FROM email_templates WHERE operator_id = ? ORDER BY created_at DESC",
          [operatorId],
        );
        return rows.map(mapEmailTemplate);
      },
      async getTemplate(id) {
        const r = await db.first("SELECT * FROM email_templates WHERE id = ?", [id]);
        return r ? mapEmailTemplate(r) : null;
      },
      async updateTemplate(id, patch) {
        const m: Record<string, SqlParam> = {};
        if (patch.name !== undefined) m["name"] = patch.name;
        if (patch.archetypeFilter !== undefined) m["archetype_filter"] = patch.archetypeFilter;
        if (patch.subjectTemplate !== undefined) m["subject_template"] = patch.subjectTemplate;
        if (patch.bodyTextTemplate !== undefined) m["body_text_template"] = patch.bodyTextTemplate;
        if (patch.bodyHtmlTemplate !== undefined) m["body_html_template"] = patch.bodyHtmlTemplate;
        if (patch.includeTrackingPixel !== undefined) {
          m["include_tracking_pixel"] = patch.includeTrackingPixel ? 1 : 0;
        }
        const cols = Object.keys(m);
        if (cols.length > 0) {
          await db.run(
            `UPDATE email_templates SET ${cols.map((c) => `${c} = ?`).join(", ")}, updated_at = ? WHERE id = ?`,
            [...cols.map((c) => m[c]!), now(), id],
          );
        }
      },
      async deleteTemplate(id) {
        const ref = await db.first<{ cnt: number }>(
          "SELECT COUNT(*) AS cnt FROM campaign_steps WHERE template_id = ?",
          [id],
        );
        if (Number(ref?.cnt ?? 0) > 0) {
          throw new Error(
            "Cannot delete template: it is referenced by one or more campaign steps.",
          );
        }
        await db.run("DELETE FROM email_templates WHERE id = ?", [id]);
      },
      async createCampaign(input) {
        const id = newUlid();
        const ts = now();
        await db.run(
          `INSERT INTO campaigns (id, operator_id, oauth_connection_id, name, status, track_opens, daily_limit, created_at, updated_at) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
          [
            id,
            input.operatorId,
            input.oauthConnectionId,
            input.name,
            input.trackOpens ? 1 : 0,
            input.dailyLimit ?? 25,
            ts,
            ts,
          ],
        );
        return mapCampaign((await db.first("SELECT * FROM campaigns WHERE id = ?", [id]))!);
      },
      async listCampaigns(operatorId) {
        const rows = await db.all(
          "SELECT * FROM campaigns WHERE operator_id = ? ORDER BY created_at DESC",
          [operatorId],
        );
        return rows.map(mapCampaign);
      },
      async getCampaign(id) {
        const r = await db.first("SELECT * FROM campaigns WHERE id = ?", [id]);
        return r ? mapCampaign(r) : null;
      },
      async updateCampaign(id, patch) {
        const m: Record<string, SqlParam> = {};
        if (patch.name !== undefined) m["name"] = patch.name;
        if (patch.status !== undefined) m["status"] = patch.status;
        if (patch.trackOpens !== undefined) m["track_opens"] = patch.trackOpens ? 1 : 0;
        if (patch.dailyLimit !== undefined) m["daily_limit"] = patch.dailyLimit;
        const cols = Object.keys(m);
        if (cols.length > 0) {
          await db.run(
            `UPDATE campaigns SET ${cols.map((c) => `${c} = ?`).join(", ")}, updated_at = ? WHERE id = ?`,
            [...cols.map((c) => m[c]!), now(), id],
          );
        }
      },
      async addCampaignStep(input) {
        const id = newUlid();
        await db.run(
          `INSERT INTO campaign_steps (id, campaign_id, step_order, delay_days, reply_in_same_thread, template_id, subject_override) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            input.campaignId,
            input.stepOrder,
            input.delayDays,
            input.replyInSameThread === false ? 0 : 1,
            input.templateId,
            input.subjectOverride ?? null,
          ],
        );
        return {
          id,
          campaignId: input.campaignId,
          stepOrder: input.stepOrder,
          delayDays: input.delayDays,
          replyInSameThread: input.replyInSameThread !== false,
          templateId: input.templateId,
          subjectOverride: input.subjectOverride ?? null,
        };
      },
      async listCampaignSteps(campaignId) {
        const rows = await db.all(
          "SELECT * FROM campaign_steps WHERE campaign_id = ? ORDER BY step_order ASC",
          [campaignId],
        );
        return rows.map(mapCampaignStep);
      },
      async createOutreachEmail(input) {
        const id = newUlid();
        const ts = now();
        await db.run(
          `INSERT INTO outreach_emails (id, campaign_id, step_id, lead_id, contact_id, audit_id, oauth_connection_id, step_order, status, rendered_subject, rendered_text, rendered_html, tracking_token, rfc_message_id, scheduled_for, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            input.campaignId,
            input.stepId,
            input.leadId,
            input.contactId,
            input.auditId ?? null,
            input.oauthConnectionId,
            input.stepOrder,
            input.status,
            input.renderedSubject,
            input.renderedText,
            input.renderedHtml ?? null,
            input.trackingToken,
            input.rfcMessageId ?? null,
            input.scheduledFor ?? null,
            ts,
            ts,
          ],
        );
        return mapOutreachEmail(
          (await db.first("SELECT * FROM outreach_emails WHERE id = ?", [id]))!,
        );
      },
      async getOutreachEmail(id) {
        const row = await db.first("SELECT * FROM outreach_emails WHERE id = ?", [id]);
        return row ? mapOutreachEmail(row) : null;
      },
      async getByTrackingToken(token) {
        const row = await db.first("SELECT * FROM outreach_emails WHERE tracking_token = ?", [
          token,
        ]);
        return row ? mapOutreachEmail(row) : null;
      },
      async listOutreachByLead(leadId) {
        const rows = await db.all(
          "SELECT * FROM outreach_emails WHERE lead_id = ? ORDER BY step_order ASC, created_at ASC",
          [leadId],
        );
        return rows.map(mapOutreachEmail);
      },
      async listOutreachByOperator(operatorId, limit) {
        let sql = `SELECT oe.* FROM outreach_emails oe
           INNER JOIN leads l ON l.id = oe.lead_id
           WHERE l.operator_id = ?
           ORDER BY oe.created_at DESC, oe.id DESC`;
        const params: SqlParam[] = [operatorId];
        if (limit !== undefined) {
          sql += " LIMIT ?";
          params.push(Math.max(1, Math.floor(limit)));
        }
        const rows = await db.all(sql, params);
        return rows.map(mapOutreachEmail);
      },
      async listByStatus(status: OutreachEmailStatus, limit = 50) {
        const rows = await db.all(
          "SELECT * FROM outreach_emails WHERE status = ? ORDER BY scheduled_for ASC, created_at ASC LIMIT ?",
          [status, limit],
        );
        return rows.map(mapOutreachEmail);
      },
      async listByStatusForOperator(operatorId, status, limit = 50) {
        const safeLimit = Math.max(1, Math.floor(limit));
        const rows = await db.all(
          `SELECT oe.* FROM outreach_emails oe
           INNER JOIN campaigns c ON c.id = oe.campaign_id
           WHERE c.operator_id = ? AND oe.status = ?
           ORDER BY oe.scheduled_for ASC, oe.created_at ASC
           LIMIT ?`,
          [operatorId, status, safeLimit],
        );
        return rows.map(mapOutreachEmail);
      },
      async listSentByConnectionRecent(oauthConnectionId, limit = 250) {
        const safeLimit = Math.max(1, Math.floor(limit));
        const rows = await db.all(
          `SELECT * FROM outreach_emails
           WHERE oauth_connection_id = ? AND status = 'sent'
           ORDER BY sent_at DESC, created_at DESC
           LIMIT ?`,
          [oauthConnectionId, safeLimit],
        );
        return rows.map(mapOutreachEmail);
      },
      async updateOutreachEmail(id, patch) {
        const m: Record<string, SqlParam> = {};
        if (patch.status !== undefined) m["status"] = patch.status;
        if (patch.renderedSubject !== undefined) m["rendered_subject"] = patch.renderedSubject;
        if (patch.renderedText !== undefined) m["rendered_text"] = patch.renderedText;
        if (patch.renderedHtml !== undefined) m["rendered_html"] = patch.renderedHtml;
        if (patch.gmailDraftId !== undefined) m["gmail_draft_id"] = patch.gmailDraftId;
        if (patch.gmailMessageId !== undefined) m["gmail_message_id"] = patch.gmailMessageId;
        if (patch.gmailThreadId !== undefined) m["gmail_thread_id"] = patch.gmailThreadId;
        if (patch.rfcMessageId !== undefined) m["rfc_message_id"] = patch.rfcMessageId;
        if (patch.scheduledFor !== undefined) m["scheduled_for"] = patch.scheduledFor;
        if (patch.draftingStartedAt !== undefined) m["drafting_started_at"] = patch.draftingStartedAt;
        if (patch.draftCreatedAt !== undefined) m["draft_created_at"] = patch.draftCreatedAt;
        if (patch.sentAt !== undefined) m["sent_at"] = patch.sentAt;
        if (patch.firstOpenedAt !== undefined) m["first_opened_at"] = patch.firstOpenedAt;
        if (patch.lastOpenedAt !== undefined) m["last_opened_at"] = patch.lastOpenedAt;
        if (patch.openCount !== undefined) m["open_count"] = patch.openCount;
        if (patch.humanLikelyOpenCount !== undefined) {
          m["human_likely_open_count"] = patch.humanLikelyOpenCount;
        }
        if (patch.repliedAt !== undefined) m["replied_at"] = patch.repliedAt;
        if (patch.replyClassification !== undefined) {
          m["reply_classification"] = patch.replyClassification;
        }
        if (patch.replySnippet !== undefined) m["reply_snippet"] = patch.replySnippet;
        if (patch.errorMessage !== undefined) m["error_message"] = patch.errorMessage;
        const cols = Object.keys(m);
        if (cols.length > 0) {
          await db.run(
            `UPDATE outreach_emails SET ${cols.map((c) => `${c} = ?`).join(", ")}, updated_at = ? WHERE id = ?`,
            [...cols.map((c) => m[c]!), now(), id],
          );
        }
      },
      async claimEmailForDrafting(id, nowIso) {
        const res = await db.run(
          `UPDATE outreach_emails SET status = 'drafting', drafting_started_at = ?, updated_at = ? WHERE id = ? AND status = 'pending_approval'`,
          [nowIso, nowIso, id],
        );
        return res.changes === 1;
      },
      async haltLeadPendingEmails(leadId, contactId) {
        const sql = contactId
          ? "UPDATE outreach_emails SET status = 'skipped_halted', updated_at = ? WHERE lead_id = ? AND contact_id = ? AND status IN ('pending_approval', 'drafting')"
          : "UPDATE outreach_emails SET status = 'skipped_halted', updated_at = ? WHERE lead_id = ? AND status IN ('pending_approval', 'drafting')";
        const params: SqlParam[] = contactId ? [now(), leadId, contactId] : [now(), leadId];
        const res = await db.run(sql, params);
        return res.changes;
      },
      async recordEvent(input) {
        const id = newUlid();
        const occurredAt = input.occurredAt ?? now();
        await db.run(
          `INSERT INTO email_events (id, outreach_email_id, lead_id, audit_id, event_type, user_agent, ip_hash, metadata_json, occurred_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            input.outreachEmailId ?? null,
            input.leadId,
            input.auditId ?? null,
            input.eventType,
            input.userAgent ?? null,
            input.ipHash ?? null,
            input.metadataJson ?? null,
            occurredAt,
          ],
        );
        return { ...input, id, occurredAt };
      },
      async listEventsByLead(leadId) {
        const rows = await db.all(
          "SELECT * FROM email_events WHERE lead_id = ? ORDER BY occurred_at DESC",
          [leadId],
        );
        return rows.map(mapEmailEvent);
      },
      async listEventsByOperator(operatorId, limit) {
        let sql = `SELECT ee.* FROM email_events ee
           INNER JOIN leads l ON l.id = ee.lead_id
           WHERE l.operator_id = ?
           ORDER BY ee.occurred_at DESC, ee.id DESC`;
        const params: SqlParam[] = [operatorId];
        if (limit !== undefined) {
          sql += " LIMIT ?";
          params.push(Math.max(1, Math.floor(limit)));
        }
        const rows = await db.all(sql, params);
        return rows.map(mapEmailEvent);
      },
    },

    suppression: {
      async add(operatorId, input) {
        const val = input.value.trim().toLowerCase();
        const existing = await db.first(
          "SELECT * FROM suppression_list WHERE operator_id = ? AND entry_type = ? AND value = ?",
          [operatorId, input.entryType, val],
        );
        if (existing) {
          return mapSuppression(existing);
        }
        const id = newUlid();
        const ts = now();
        await db.run(
          `INSERT INTO suppression_list (id, operator_id, entry_type, value, reason, source_outreach_email_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            operatorId,
            input.entryType,
            val,
            input.reason,
            input.sourceOutreachEmailId ?? null,
            ts,
          ],
        );
        return {
          id,
          operatorId,
          entryType: input.entryType,
          value: val,
          reason: input.reason,
          sourceOutreachEmailId: input.sourceOutreachEmailId ?? null,
          createdAt: ts,
        };
      },
      async isSuppressed(operatorId, email, domain) {
        const hit = await db.first(
          `SELECT id FROM suppression_list WHERE operator_id = ? AND ((entry_type = 'email' AND value = ?) OR (entry_type = 'domain' AND value = ?)) LIMIT 1`,
          [operatorId, email.trim().toLowerCase(), domain.trim().toLowerCase()],
        );
        return hit !== null;
      },
      async list(operatorId, options) {
        const params: SqlParam[] = [operatorId];
        const sql = appendPagination(
          "SELECT * FROM suppression_list WHERE operator_id = ? ORDER BY created_at DESC",
          params,
          options,
          500,
        );
        const rows = await db.all(sql, params);
        return rows.map(mapSuppression);
      },
      async remove(operatorId, id) {
        await db.run("DELETE FROM suppression_list WHERE operator_id = ? AND id = ?", [
          operatorId,
          id,
        ]);
      },
    },

    deals: {
      async create(input) {
        const id = newUlid();
        const ts = now();
        await db.run(
          `INSERT INTO deals (id, operator_id, lead_id, primary_contact_id, attributed_campaign_id, stage, title, one_time_value_cents, mrr_value_cents, currency, meeting_at, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            input.operatorId,
            input.leadId,
            input.primaryContactId ?? null,
            input.attributedCampaignId ?? null,
            input.stage ?? "meeting_booked",
            input.title,
            input.oneTimeValueCents ?? 0,
            input.mrrValueCents ?? 0,
            input.currency ?? "ZAR",
            input.meetingAt ?? ts,
            input.notes ?? "",
            ts,
            ts,
          ],
        );
        return mapDeal((await db.first("SELECT * FROM deals WHERE id = ?", [id]))!);
      },
      async listByOperator(operatorId, options) {
        const params: SqlParam[] = [operatorId];
        const sql = appendPagination(
          "SELECT * FROM deals WHERE operator_id = ? ORDER BY updated_at DESC",
          params,
          options,
          500,
        );
        const rows = await db.all(sql, params);
        return rows.map(mapDeal);
      },
      async update(id, patch) {
        const m: Record<string, SqlParam> = {};
        if (patch.stage !== undefined) m["stage"] = patch.stage;
        if (patch.title !== undefined) m["title"] = patch.title;
        if (patch.oneTimeValueCents !== undefined) m["one_time_value_cents"] = patch.oneTimeValueCents;
        if (patch.mrrValueCents !== undefined) m["mrr_value_cents"] = patch.mrrValueCents;
        if (patch.proposalSentAt !== undefined) m["proposal_sent_at"] = patch.proposalSentAt;
        if (patch.closedAt !== undefined) m["closed_at"] = patch.closedAt;
        if (patch.lossReason !== undefined) m["loss_reason"] = patch.lossReason;
        if (patch.notes !== undefined) m["notes"] = patch.notes;
        const cols = Object.keys(m);
        if (cols.length > 0) {
          await db.run(
            `UPDATE deals SET ${cols.map((c) => `${c} = ?`).join(", ")}, updated_at = ? WHERE id = ?`,
            [...cols.map((c) => m[c]!), now(), id],
          );
        }
        return mapDeal((await db.first("SELECT * FROM deals WHERE id = ?", [id]))!);
      },
    },

    quotas: {
      async increment(operatorId, month, field, amount = 1) {
        const colMap: Record<
          keyof Omit<UsageQuotaRecord, "month" | "operatorId" | "updatedAt">,
          string
        > = {
          brightDataSerp: "bright_data_serp",
          serperSerp: "serper_serp",
          openPageRankDomains: "open_pagerank_domains",
          pagespeedCalls: "pagespeed_calls",
          geminiCalls: "gemini_calls",
          auditsRun: "audits_run",
          emailsSent: "emails_sent",
          ghActionsMinutesEst: "gh_actions_minutes_est",
        };
        const col = colMap[field];
        const ts = now();
        await db.run(
          `INSERT INTO usage_quotas (month, operator_id, ${col}, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(month, operator_id) DO UPDATE SET ${col} = ${col} + ?, updated_at = ?`,
          [month, operatorId, amount, ts, amount, ts],
        );
      },
      async get(operatorId, month) {
        const r = await db.first(
          "SELECT * FROM usage_quotas WHERE month = ? AND operator_id = ?",
          [month, operatorId],
        );
        if (!r) {
          return {
            month,
            operatorId,
            brightDataSerp: 0,
            serperSerp: 0,
            openPageRankDomains: 0,
            pagespeedCalls: 0,
            geminiCalls: 0,
            auditsRun: 0,
            emailsSent: 0,
            ghActionsMinutesEst: 0,
            updatedAt: now(),
          };
        }
        return mapUsageQuota(r);
      },
    },

    jobs: {
      async create(input) {
        const id = newUlid();
        const ts = now();
        await db.run(
          `INSERT INTO jobs (id, operator_id, lead_id, audit_id, job_type, runner, status, stage, message, payload_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'queued', 'queued', '', ?, ?, ?)`,
          [
            id,
            input.operatorId,
            input.leadId ?? null,
            input.auditId ?? null,
            input.jobType,
            input.runner,
            input.payloadJson,
            ts,
            ts,
          ],
        );
        return mapJob((await db.first("SELECT * FROM jobs WHERE id = ?", [id]))!);
      },
      async getById(id) {
        const r = await db.first("SELECT * FROM jobs WHERE id = ?", [id]);
        return r ? mapJob(r) : null;
      },
      async listRecent(operatorId, limit = 50) {
        const rows = await db.all(
          "SELECT * FROM jobs WHERE operator_id = ? ORDER BY created_at DESC LIMIT ?",
          [operatorId, limit],
        );
        return rows.map(mapJob);
      },
      async update(id, patch) {
        const m: Record<string, SqlParam> = {};
        if (patch.auditId !== undefined) m["audit_id"] = patch.auditId;
        if (patch.status !== undefined) m["status"] = patch.status;
        if (patch.stage !== undefined) m["stage"] = patch.stage;
        if (patch.message !== undefined) m["message"] = patch.message;
        if (patch.externalRunId !== undefined) m["external_run_id"] = patch.externalRunId;
        if (patch.eventsJson !== undefined) m["events_json"] = patch.eventsJson;
        if (patch.errorMessage !== undefined) m["error_message"] = patch.errorMessage;
        if (patch.heartbeatAt !== undefined) m["heartbeat_at"] = patch.heartbeatAt;
        if (patch.leaseExpiresAt !== undefined) m["lease_expires_at"] = patch.leaseExpiresAt;
        if (patch.attemptCount !== undefined) m["attempt_count"] = patch.attemptCount;
        if (patch.startedAt !== undefined) m["started_at"] = patch.startedAt;
        if (patch.completedAt !== undefined) m["completed_at"] = patch.completedAt;
        const cols = Object.keys(m);
        if (cols.length > 0) {
          await db.run(
            `UPDATE jobs SET ${cols.map((c) => `${c} = ?`).join(", ")}, updated_at = ? WHERE id = ?`,
            [...cols.map((c) => m[c]!), now(), id],
          );
        }
      },
      async claimLease(jobId, nowIso, leaseExpiresAt) {
        const res = await db.run(
          `UPDATE jobs
           SET status = 'running',
               started_at = COALESCE(started_at, ?),
               heartbeat_at = ?,
               lease_expires_at = ?,
               attempt_count = attempt_count + 1,
               updated_at = ?
           WHERE id = ? AND status IN ('queued', 'dispatched')`,
          [nowIso, nowIso, leaseExpiresAt, nowIso, jobId],
        );
        if (res.changes !== 1) return null;
        const r = await db.first("SELECT * FROM jobs WHERE id = ?", [jobId]);
        return r ? mapJob(r) : null;
      },
      async heartbeat(jobId, nowIso, leaseExpiresAt) {
        const res = await db.run(
          `UPDATE jobs
           SET heartbeat_at = ?,
               lease_expires_at = ?,
               updated_at = ?
           WHERE id = ? AND status = 'running'`,
          [nowIso, leaseExpiresAt, nowIso, jobId],
        );
        return res.changes === 1;
      },
      async reclaimStaleRunningJobs(nowIso, maxAttempts = 2) {
        const stale = await db.all(
          `SELECT id, attempt_count, error_message
           FROM jobs
           WHERE status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at < ?`,
          [nowIso],
        );
        let requeued = 0;
        let failed = 0;
        for (const row of stale) {
          const id = String(row["id"]);
          const attempts = Number(row["attempt_count"] ?? 0);
          const prevErr = typeof row["error_message"] === "string" ? row["error_message"] : "";
          if (attempts < maxAttempts) {
            const nextErr = prevErr
              ? `${prevErr}; Runner lease expired (requeued)`
              : "Runner lease expired (requeued)";
            await db.run(
              `UPDATE jobs
               SET status = 'queued',
                   lease_expires_at = NULL,
                   error_message = ?,
                   updated_at = ?
               WHERE id = ? AND status = 'running'`,
              [nextErr.slice(0, 500), nowIso, id],
            );
            requeued += 1;
          } else {
            await db.run(
              `UPDATE jobs
               SET status = 'failed',
                   stage = 'failed',
                   lease_expires_at = NULL,
                   error_message = 'Runner lease expired after max attempts',
                   completed_at = ?,
                   updated_at = ?
               WHERE id = ? AND status = 'running'`,
              [nowIso, nowIso, id],
            );
            failed += 1;
          }
        }
        return { requeued, failed };
      },
    },

    notifications: {
      async create(input) {
        const id = newUlid();
        const ts = now();
        await db.run(
          `INSERT INTO notifications (id, operator_id, kind, lead_id, outreach_email_id, message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            input.operatorId,
            input.kind,
            input.leadId ?? null,
            input.outreachEmailId ?? null,
            input.message,
            ts,
          ],
        );
        return { ...input, id, readAt: null, createdAt: ts };
      },
      async createIfNotRecent(input, windowHours = 24) {
        const cutoff = new Date(Date.now() - windowHours * 3600_000).toISOString();
        const existing = await db.first(
          input.leadId
            ? `SELECT id FROM notifications WHERE operator_id = ? AND kind = ? AND lead_id = ? AND read_at IS NULL AND created_at >= ? LIMIT 1`
            : `SELECT id FROM notifications WHERE operator_id = ? AND kind = ? AND lead_id IS NULL AND read_at IS NULL AND created_at >= ? LIMIT 1`,
          input.leadId
            ? [input.operatorId, input.kind, input.leadId, cutoff]
            : [input.operatorId, input.kind, cutoff],
        );
        if (existing) return null;
        return this.create(input);
      },
      async listUnread(operatorId, options) {
        const params: SqlParam[] = [operatorId];
        const sql = appendPagination(
          "SELECT * FROM notifications WHERE operator_id = ? AND read_at IS NULL ORDER BY created_at DESC",
          params,
          options,
          200,
        );
        const rows = await db.all(sql, params);
        return rows.map(mapNotification);
      },
      async markRead(id) {
        await db.run("UPDATE notifications SET read_at = ? WHERE id = ?", [now(), id]);
      },
    },
  };
}
