import type {
  ArtifactStore,
  AuditArtifactRecord,
  AuditRecord,
  CampaignRecord,
  CampaignStepRecord,
  DealRecord,
  EmailEventRecord,
  EmailTemplateRecord,
  JobRecord,
  LeadContactRecord,
  LeadLifecycleState,
  LeadRecord,
  NotificationRecord,
  OAuthConnectionRecord,
  OperatorRecord,
  OutreachEmailRecord,
  OutreachEmailStatus,
  StoragePorts,
  SuppressionRecord,
  UsageQuotaRecord,
} from "../../core/ports/repositories.js";
import type { IcpTier } from "../../scoring/icp-fit.js";
import { newUlid } from "../../utils/id.js";

export type SqlParam = string | number | null;

export interface SqlDriver {
  all<T extends Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]>;
  first<T extends Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T | null>;
  run(sql: string, params?: SqlParam[]): Promise<{ changes: number }>;
  close?(): Promise<void>;
}

const mapOperator = (r: Record<string, unknown>): OperatorRecord => ({
  id: String(r["id"]),
  email: String(r["email"]),
  displayName: String(r["display_name"]),
  agencyName: String(r["agency_name"]),
  agencyTagline: r["agency_tagline"] ? String(r["agency_tagline"]) : null,
  agencyWebsite: r["agency_website"] ? String(r["agency_website"]) : null,
  agencyPhone: r["agency_phone"] ? String(r["agency_phone"]) : null,
  physicalPostalAddress: String(r["physical_postal_address"] ?? ""),
  bookingLink: r["booking_link"] ? String(r["booking_link"]) : null,
  accentColor: String(r["accent_color"]),
  primaryDark: String(r["primary_dark"]),
  logoR2Key: r["logo_r2_key"] ? String(r["logo_r2_key"]) : null,
  dailySendCap: Number(r["daily_send_cap"]),
  sendWindowStartUtc: String(r["send_window_start_utc"]),
  sendWindowEndUtc: String(r["send_window_end_utc"]),
  timezone: String(r["timezone"]),
  createdAt: String(r["created_at"]),
  updatedAt: String(r["updated_at"]),
});

const mapOAuth = (r: Record<string, unknown>): OAuthConnectionRecord => ({
  id: String(r["id"]),
  operatorId: String(r["operator_id"]),
  provider: "gmail",
  senderEmail: String(r["sender_email"]),
  senderName: String(r["sender_name"]),
  accountType: r["account_type"] as OAuthConnectionRecord["accountType"],
  scopes: JSON.parse(String(r["scopes"] || "[]")) as string[],
  accessTokenEnc: String(r["access_token_enc"]),
  refreshTokenEnc: String(r["refresh_token_enc"]),
  tokenExpiresAt: String(r["token_expires_at"]),
  gmailHistoryId: r["gmail_history_id"] ? String(r["gmail_history_id"]) : null,
  lastSyncedAt: r["last_synced_at"] ? String(r["last_synced_at"]) : null,
  status: r["status"] as OAuthConnectionRecord["status"],
  dailySentCount: Number(r["daily_sent_count"]),
  dailySentResetDate: String(r["daily_sent_reset_date"]),
  createdAt: String(r["created_at"]),
  updatedAt: String(r["updated_at"]),
});

const mapLead = (r: Record<string, unknown>): LeadRecord => ({
  id: String(r["id"]),
  operatorId: String(r["operator_id"]),
  registrableDomain: String(r["registrable_domain"]),
  normalizedUrl: String(r["normalized_url"]),
  companyName: r["company_name"] ? String(r["company_name"]) : null,
  industryVertical: r["industry_vertical"] ? String(r["industry_vertical"]) : null,
  targetKeyword: r["target_keyword"] ? String(r["target_keyword"]) : null,
  city: r["city"] ? String(r["city"]) : null,
  country: String(r["country"]),
  businessScope: r["business_scope"] as LeadRecord["businessScope"],
  sourceType: r["source_type"] as LeadRecord["sourceType"],
  sourceUrl: r["source_url"] ? String(r["source_url"]) : null,
  lifecycleState: r["lifecycle_state"] as LeadLifecycleState,
  icpFitScore: r["icp_fit_score"] !== null && r["icp_fit_score"] !== undefined ? Number(r["icp_fit_score"]) : null,
  icpTier: (r["icp_tier"] as IcpTier | null) ?? null,
  latestAuditId: r["latest_audit_id"] ? String(r["latest_audit_id"]) : null,
  latestHealthScore:
    r["latest_health_score"] !== null && r["latest_health_score"] !== undefined
      ? Number(r["latest_health_score"])
      : null,
  latestArchetypeId: r["latest_archetype_id"] ? String(r["latest_archetype_id"]) : null,
  ownerNotes: String(r["owner_notes"] ?? ""),
  tagsJson: String(r["tags_json"] ?? "[]"),
  lastContactedAt: r["last_contacted_at"] ? String(r["last_contacted_at"]) : null,
  lastRepliedAt: r["last_replied_at"] ? String(r["last_replied_at"]) : null,
  createdAt: String(r["created_at"]),
  updatedAt: String(r["updated_at"]),
});

const mapContact = (r: Record<string, unknown>): LeadContactRecord => ({
  id: String(r["id"]),
  leadId: String(r["lead_id"]),
  fullName: r["full_name"] ? String(r["full_name"]) : null,
  firstName: r["first_name"] ? String(r["first_name"]) : null,
  roleTitle: r["role_title"] ? String(r["role_title"]) : null,
  email: String(r["email"]),
  emailType: r["email_type"] as LeadContactRecord["emailType"],
  verificationStatus: r["verification_status"] as LeadContactRecord["verificationStatus"],
  verificationProvider: r["verification_provider"] ? String(r["verification_provider"]) : null,
  verifiedAt: r["verified_at"] ? String(r["verified_at"]) : null,
  sourceUrl: r["source_url"] ? String(r["source_url"]) : null,
  linkedinUrl: r["linkedin_url"] ? String(r["linkedin_url"]) : null,
  isPrimary: Number(r["is_primary"]) === 1,
  doNotContact: Number(r["do_not_contact"]) === 1,
  createdAt: String(r["created_at"]),
  updatedAt: String(r["updated_at"]),
});

const mapAudit = (r: Record<string, unknown>): AuditRecord => ({
  id: String(r["id"]),
  leadId: String(r["lead_id"]),
  tier: r["tier"] as AuditRecord["tier"],
  status: r["status"] as AuditRecord["status"],
  schemaVersion: String(r["schema_version"]),
  v2HealthScore: r["v2_health_score"] !== null && r["v2_health_score"] !== undefined ? Number(r["v2_health_score"]) : null,
  v3HealthScore: r["v3_health_score"] !== null && r["v3_health_score"] !== undefined ? Number(r["v3_health_score"]) : null,
  confidence: (r["confidence"] as AuditRecord["confidence"]) ?? null,
  archetypeId: r["archetype_id"] ? String(r["archetype_id"]) : null,
  topCompetitorDomain: r["top_competitor_domain"] ? String(r["top_competitor_domain"]) : null,
  reportR2Key: r["report_r2_key"] ? String(r["report_r2_key"]) : null,
  evidenceSummaryJson: r["evidence_summary_json"] ? String(r["evidence_summary_json"]) : null,
  publicSlug: r["public_slug"] ? String(r["public_slug"]) : null,
  micrositeEnabled: Number(r["microsite_enabled"]) === 1,
  micrositeViewsCount: Number(r["microsite_views_count"]),
  micrositeLastViewedAt: r["microsite_last_viewed_at"] ? String(r["microsite_last_viewed_at"]) : null,
  deltaVsPreviousJson: r["delta_vs_previous_json"] ? String(r["delta_vs_previous_json"]) : null,
  durationMs: r["duration_ms"] !== null && r["duration_ms"] !== undefined ? Number(r["duration_ms"]) : null,
  reviewedByOperatorAt: r["reviewed_by_operator_at"] ? String(r["reviewed_by_operator_at"]) : null,
  createdAt: String(r["created_at"]),
  completedAt: String(r["completed_at"]),
});

const mapOutreachEmail = (r: Record<string, unknown>): OutreachEmailRecord => ({
  id: String(r["id"]),
  campaignId: String(r["campaign_id"]),
  stepId: String(r["step_id"]),
  leadId: String(r["lead_id"]),
  contactId: String(r["contact_id"]),
  auditId: r["audit_id"] ? String(r["audit_id"]) : null,
  oauthConnectionId: String(r["oauth_connection_id"]),
  stepOrder: Number(r["step_order"]),
  status: r["status"] as OutreachEmailStatus,
  renderedSubject: String(r["rendered_subject"]),
  renderedText: String(r["rendered_text"]),
  renderedHtml: r["rendered_html"] ? String(r["rendered_html"]) : null,
  trackingToken: String(r["tracking_token"]),
  gmailDraftId: r["gmail_draft_id"] ? String(r["gmail_draft_id"]) : null,
  gmailMessageId: r["gmail_message_id"] ? String(r["gmail_message_id"]) : null,
  gmailThreadId: r["gmail_thread_id"] ? String(r["gmail_thread_id"]) : null,
  rfcMessageId: r["rfc_message_id"] ? String(r["rfc_message_id"]) : null,
  scheduledFor: r["scheduled_for"] ? String(r["scheduled_for"]) : null,
  draftingStartedAt: r["drafting_started_at"] ? String(r["drafting_started_at"]) : null,
  draftCreatedAt: r["draft_created_at"] ? String(r["draft_created_at"]) : null,
  sentAt: r["sent_at"] ? String(r["sent_at"]) : null,
  firstOpenedAt: r["first_opened_at"] ? String(r["first_opened_at"]) : null,
  lastOpenedAt: r["last_opened_at"] ? String(r["last_opened_at"]) : null,
  openCount: Number(r["open_count"]),
  humanLikelyOpenCount: Number(r["human_likely_open_count"]),
  repliedAt: r["replied_at"] ? String(r["replied_at"]) : null,
  replyClassification: (r["reply_classification"] as OutreachEmailRecord["replyClassification"]) ?? null,
  replySnippet: r["reply_snippet"] ? String(r["reply_snippet"]) : null,
  errorMessage: r["error_message"] ? String(r["error_message"]) : null,
  createdAt: String(r["created_at"]),
  updatedAt: String(r["updated_at"]),
});

const mapEmailEvent = (r: Record<string, unknown>): EmailEventRecord => ({
  id: String(r["id"]),
  outreachEmailId: r["outreach_email_id"] ? String(r["outreach_email_id"]) : null,
  leadId: String(r["lead_id"]),
  auditId: r["audit_id"] ? String(r["audit_id"]) : null,
  eventType: r["event_type"] as EmailEventRecord["eventType"],
  userAgent: r["user_agent"] ? String(r["user_agent"]) : null,
  ipHash: r["ip_hash"] ? String(r["ip_hash"]) : null,
  metadataJson: r["metadata_json"] ? String(r["metadata_json"]) : null,
  occurredAt: String(r["occurred_at"]),
});

export function buildSqlStoragePorts(
  db: SqlDriver,
  artifacts: ArtifactStore,
  backfillFn?: (outputDir?: string) => Promise<number>,
): StoragePorts {
  const now = () => new Date().toISOString();

  return {
    operators: {
      async ensureDefaultOperator(email, displayName = "Operator") {
        const cleanEmail = email.trim().toLowerCase();
        const existing = await db.first("SELECT * FROM operators WHERE email = ?", [cleanEmail]);
        if (existing) return mapOperator(existing);
        const id = newUlid();
        const ts = now();
        await db.run(
          `INSERT INTO operators (id, email, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
          [id, cleanEmail, displayName, ts, ts],
        );
        return mapOperator((await db.first("SELECT * FROM operators WHERE id = ?", [id]))!);
      },
      async getById(id) {
        const row = await db.first("SELECT * FROM operators WHERE id = ?", [id]);
        return row ? mapOperator(row) : null;
      },
      async update(id, patch) {
        const ts = now();
        const mapping: Record<string, SqlParam> = {};
        if (patch.displayName !== undefined) mapping["display_name"] = patch.displayName;
        if (patch.agencyName !== undefined) mapping["agency_name"] = patch.agencyName;
        if (patch.agencyTagline !== undefined) mapping["agency_tagline"] = patch.agencyTagline;
        if (patch.agencyWebsite !== undefined) mapping["agency_website"] = patch.agencyWebsite;
        if (patch.agencyPhone !== undefined) mapping["agency_phone"] = patch.agencyPhone;
        if (patch.physicalPostalAddress !== undefined) mapping["physical_postal_address"] = patch.physicalPostalAddress;
        if (patch.bookingLink !== undefined) mapping["booking_link"] = patch.bookingLink;
        if (patch.accentColor !== undefined) mapping["accent_color"] = patch.accentColor;
        if (patch.primaryDark !== undefined) mapping["primary_dark"] = patch.primaryDark;
        if (patch.logoR2Key !== undefined) mapping["logo_r2_key"] = patch.logoR2Key;
        if (patch.dailySendCap !== undefined) mapping["daily_send_cap"] = patch.dailySendCap;
        if (patch.sendWindowStartUtc !== undefined) mapping["send_window_start_utc"] = patch.sendWindowStartUtc;
        if (patch.sendWindowEndUtc !== undefined) mapping["send_window_end_utc"] = patch.sendWindowEndUtc;
        if (patch.timezone !== undefined) mapping["timezone"] = patch.timezone;
        const cols = Object.keys(mapping);
        if (cols.length > 0) {
          const sets = cols.map((c) => `${c} = ?`).join(", ");
          await db.run(`UPDATE operators SET ${sets}, updated_at = ? WHERE id = ?`, [
            ...cols.map((c) => mapping[c]!),
            ts,
            id,
          ]);
        }
        return mapOperator((await db.first("SELECT * FROM operators WHERE id = ?", [id]))!);
      },
    },

    oauth: {
      async upsertConnection(input) {
        const cleanEmail = input.senderEmail.trim().toLowerCase();
        const existing = await db.first(
          "SELECT * FROM oauth_connections WHERE operator_id = ? AND sender_email = ?",
          [input.operatorId, cleanEmail],
        );
        const ts = now();
        if (existing) {
          const id = String(existing["id"]);
          await db.run(
            `UPDATE oauth_connections SET sender_name = ?, account_type = ?, scopes = ?, access_token_enc = ?, refresh_token_enc = ?, token_expires_at = ?, gmail_history_id = COALESCE(?, gmail_history_id), status = ?, updated_at = ? WHERE id = ?`,
            [
              input.senderName,
              input.accountType,
              JSON.stringify(input.scopes),
              input.accessTokenEnc,
              input.refreshTokenEnc,
              input.tokenExpiresAt,
              input.gmailHistoryId ?? null,
              input.status ?? "connected",
              ts,
              id,
            ],
          );
          return mapOAuth((await db.first("SELECT * FROM oauth_connections WHERE id = ?", [id]))!);
        }
        const id = newUlid();
        await db.run(
          `INSERT INTO oauth_connections (id, operator_id, provider, sender_email, sender_name, account_type, scopes, access_token_enc, refresh_token_enc, token_expires_at, gmail_history_id, status, daily_sent_count, daily_sent_reset_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
          [
            id,
            input.operatorId,
            input.provider,
            cleanEmail,
            input.senderName,
            input.accountType,
            JSON.stringify(input.scopes),
            input.accessTokenEnc,
            input.refreshTokenEnc,
            input.tokenExpiresAt,
            input.gmailHistoryId ?? null,
            input.status ?? "connected",
            input.dailySentResetDate,
            ts,
            ts,
          ],
        );
        return mapOAuth((await db.first("SELECT * FROM oauth_connections WHERE id = ?", [id]))!);
      },
      async getById(id) {
        const row = await db.first("SELECT * FROM oauth_connections WHERE id = ?", [id]);
        return row ? mapOAuth(row) : null;
      },
      async listByOperator(operatorId) {
        const rows = await db.all("SELECT * FROM oauth_connections WHERE operator_id = ?", [operatorId]);
        return rows.map(mapOAuth);
      },
      async update(id, patch) {
        const mapping: Record<string, SqlParam> = {};
        if (patch.accessTokenEnc !== undefined) mapping["access_token_enc"] = patch.accessTokenEnc;
        if (patch.refreshTokenEnc !== undefined) mapping["refresh_token_enc"] = patch.refreshTokenEnc;
        if (patch.tokenExpiresAt !== undefined) mapping["token_expires_at"] = patch.tokenExpiresAt;
        if (patch.gmailHistoryId !== undefined) mapping["gmail_history_id"] = patch.gmailHistoryId;
        if (patch.lastSyncedAt !== undefined) mapping["last_synced_at"] = patch.lastSyncedAt;
        if (patch.status !== undefined) mapping["status"] = patch.status;
        if (patch.dailySentCount !== undefined) mapping["daily_sent_count"] = patch.dailySentCount;
        if (patch.dailySentResetDate !== undefined) mapping["daily_sent_reset_date"] = patch.dailySentResetDate;
        const cols = Object.keys(mapping);
        if (cols.length > 0) {
          await db.run(
            `UPDATE oauth_connections SET ${cols.map((c) => `${c} = ?`).join(", ")}, updated_at = ? WHERE id = ?`,
            [...cols.map((c) => mapping[c]!), now(), id],
          );
        }
      },
    },

    leads: {
      async upsertByDomain(operatorId, input) {
        const domain = input.registrableDomain.trim().toLowerCase();
        const existing = await db.first(
          "SELECT * FROM leads WHERE operator_id = ? AND registrable_domain = ?",
          [operatorId, domain],
        );
        const ts = now();
        if (existing) {
          const id = String(existing["id"]);
          await db.run(
            `UPDATE leads SET normalized_url = ?, company_name = COALESCE(?, company_name), industry_vertical = COALESCE(?, industry_vertical), target_keyword = COALESCE(?, target_keyword), city = COALESCE(?, city), country = COALESCE(?, country), updated_at = ? WHERE id = ?`,
            [
              input.normalizedUrl,
              input.companyName ?? null,
              input.industryVertical ?? null,
              input.targetKeyword ?? null,
              input.city ?? null,
              input.country ?? null,
              ts,
              id,
            ],
          );
          return mapLead((await db.first("SELECT * FROM leads WHERE id = ?", [id]))!);
        }
        const id = newUlid();
        await db.run(
          `INSERT INTO leads (id, operator_id, registrable_domain, normalized_url, company_name, industry_vertical, target_keyword, city, country, business_scope, source_type, source_url, lifecycle_state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)`,
          [
            id,
            operatorId,
            domain,
            input.normalizedUrl,
            input.companyName ?? null,
            input.industryVertical ?? null,
            input.targetKeyword ?? null,
            input.city ?? null,
            input.country ?? "za",
            input.businessScope ?? "auto",
            input.sourceType,
            input.sourceUrl ?? null,
            ts,
            ts,
          ],
        );
        return mapLead((await db.first("SELECT * FROM leads WHERE id = ?", [id]))!);
      },
      async getById(id) {
        const row = await db.first("SELECT * FROM leads WHERE id = ?", [id]);
        return row ? mapLead(row) : null;
      },
      async getByDomain(operatorId, registrableDomain) {
        const row = await db.first(
          "SELECT * FROM leads WHERE operator_id = ? AND registrable_domain = ?",
          [operatorId, registrableDomain.trim().toLowerCase()],
        );
        return row ? mapLead(row) : null;
      },
      async listByOperator(operatorId, filter) {
        let sql = "SELECT * FROM leads WHERE operator_id = ?";
        const params: SqlParam[] = [operatorId];
        if (filter?.lifecycleState) {
          sql += " AND lifecycle_state = ?";
          params.push(filter.lifecycleState);
        }
        if (filter?.icpTier) {
          sql += " AND icp_tier = ?";
          params.push(filter.icpTier);
        }
        const q = filter?.q?.trim().toLowerCase();
        if (q) {
          const like = `%${q}%`;
          sql +=
            " AND (LOWER(registrable_domain) LIKE ? OR LOWER(COALESCE(company_name, '')) LIKE ? OR LOWER(COALESCE(target_keyword, '')) LIKE ? OR LOWER(COALESCE(city, '')) LIKE ?)";
          params.push(like, like, like, like);
        }
        sql += " ORDER BY updated_at DESC";
        if (filter?.limit !== undefined) {
          const safeLimit = Math.max(1, Math.min(1000, Math.floor(filter.limit)));
          sql += " LIMIT ?";
          params.push(safeLimit);
          if (filter.offset !== undefined) {
            sql += " OFFSET ?";
            params.push(Math.max(0, Math.floor(filter.offset)));
          }
        } else if (filter?.offset !== undefined) {
          sql += " LIMIT -1 OFFSET ?";
          params.push(Math.max(0, Math.floor(filter.offset)));
        }
        return (await db.all(sql, params)).map(mapLead);
      },
      async update(id, patch) {
        const m: Record<string, SqlParam> = {};
        if (patch.companyName !== undefined) m["company_name"] = patch.companyName;
        if (patch.industryVertical !== undefined) m["industry_vertical"] = patch.industryVertical;
        if (patch.targetKeyword !== undefined) m["target_keyword"] = patch.targetKeyword;
        if (patch.city !== undefined) m["city"] = patch.city;
        if (patch.country !== undefined) m["country"] = patch.country;
        if (patch.lifecycleState !== undefined) m["lifecycle_state"] = patch.lifecycleState;
        if (patch.icpFitScore !== undefined) m["icp_fit_score"] = patch.icpFitScore;
        if (patch.icpTier !== undefined) m["icp_tier"] = patch.icpTier;
        if (patch.latestAuditId !== undefined) m["latest_audit_id"] = patch.latestAuditId;
        if (patch.latestHealthScore !== undefined) m["latest_health_score"] = patch.latestHealthScore;
        if (patch.latestArchetypeId !== undefined) m["latest_archetype_id"] = patch.latestArchetypeId;
        if (patch.ownerNotes !== undefined) m["owner_notes"] = patch.ownerNotes;
        if (patch.tagsJson !== undefined) m["tags_json"] = patch.tagsJson;
        if (patch.lastContactedAt !== undefined) m["last_contacted_at"] = patch.lastContactedAt;
        if (patch.lastRepliedAt !== undefined) m["last_replied_at"] = patch.lastRepliedAt;
        const cols = Object.keys(m);
        if (cols.length > 0) {
          await db.run(
            `UPDATE leads SET ${cols.map((c) => `${c} = ?`).join(", ")}, updated_at = ? WHERE id = ?`,
            [...cols.map((c) => m[c]!), now(), id],
          );
        }
        return mapLead((await db.first("SELECT * FROM leads WHERE id = ?", [id]))!);
      },
      async delete(id) {
        await db.run("DELETE FROM email_events WHERE lead_id = ?", [id]);
        await db.run("DELETE FROM outreach_emails WHERE lead_id = ?", [id]);
        await db.run("DELETE FROM deals WHERE lead_id = ?", [id]);
        await db.run("DELETE FROM notifications WHERE lead_id = ?", [id]);
        await db.run(
          "DELETE FROM audit_artifacts WHERE audit_id IN (SELECT id FROM audits WHERE lead_id = ?)",
          [id],
        );
        await db.run("DELETE FROM audits WHERE lead_id = ?", [id]);
        await db.run("DELETE FROM lead_contacts WHERE lead_id = ?", [id]);
        await db.run("DELETE FROM leads WHERE id = ?", [id]);
      },
      async resetAll(operatorId) {
        await db.run(
          "DELETE FROM email_events WHERE lead_id IN (SELECT id FROM leads WHERE operator_id = ?)",
          [operatorId],
        );
        await db.run(
          "DELETE FROM outreach_emails WHERE lead_id IN (SELECT id FROM leads WHERE operator_id = ?)",
          [operatorId],
        );
        await db.run("DELETE FROM deals WHERE operator_id = ?", [operatorId]);
        await db.run("DELETE FROM notifications WHERE operator_id = ?", [operatorId]);
        await db.run(
          "DELETE FROM audit_artifacts WHERE audit_id IN (SELECT id FROM audits WHERE lead_id IN (SELECT id FROM leads WHERE operator_id = ?))",
          [operatorId],
        );
        await db.run(
          "DELETE FROM audits WHERE lead_id IN (SELECT id FROM leads WHERE operator_id = ?)",
          [operatorId],
        );
        await db.run(
          "DELETE FROM lead_contacts WHERE lead_id IN (SELECT id FROM leads WHERE operator_id = ?)",
          [operatorId],
        );
        await db.run("DELETE FROM leads WHERE operator_id = ?", [operatorId]);
      },
      async setLatestAudit(leadId, auditId, healthScore, archetypeId) {
        await db.run(
          "UPDATE leads SET latest_audit_id = ?, latest_health_score = ?, latest_archetype_id = ?, updated_at = ? WHERE id = ?",
          [auditId, healthScore, archetypeId, now(), leadId],
        );
      },
      async addContact(input) {
        const cleanEmail = input.email.trim().toLowerCase();
        const existing = await db.first(
          "SELECT * FROM lead_contacts WHERE lead_id = ? AND email = ?",
          [input.leadId, cleanEmail],
        );
        const ts = now();
        if (existing) {
          const id = String(existing["id"]);
          await db.run(
            `UPDATE lead_contacts SET full_name = COALESCE(?, full_name), first_name = COALESCE(?, first_name), role_title = COALESCE(?, role_title), verification_status = COALESCE(?, verification_status), verification_provider = COALESCE(?, verification_provider), is_primary = ?, updated_at = ? WHERE id = ?`,
            [
              input.fullName ?? null,
              input.firstName ?? null,
              input.roleTitle ?? null,
              input.verificationStatus ?? null,
              input.verificationProvider ?? null,
              input.isPrimary ? 1 : Number(existing["is_primary"]),
              ts,
              id,
            ],
          );
          return mapContact((await db.first("SELECT * FROM lead_contacts WHERE id = ?", [id]))!);
        }
        const id = newUlid();
        await db.run(
          `INSERT INTO lead_contacts (id, lead_id, full_name, first_name, role_title, email, email_type, verification_status, verification_provider, source_url, linkedin_url, is_primary, do_not_contact, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
          [
            id,
            input.leadId,
            input.fullName ?? null,
            input.firstName ?? null,
            input.roleTitle ?? null,
            cleanEmail,
            input.emailType,
            input.verificationStatus ?? "unverified",
            input.verificationProvider ?? null,
            input.sourceUrl ?? null,
            input.linkedinUrl ?? null,
            input.isPrimary ? 1 : 0,
            ts,
            ts,
          ],
        );
        return mapContact((await db.first("SELECT * FROM lead_contacts WHERE id = ?", [id]))!);
      },
      async listContacts(leadId) {
        const rows = await db.all(
          "SELECT * FROM lead_contacts WHERE lead_id = ? ORDER BY is_primary DESC, created_at ASC",
          [leadId],
        );
        return rows.map(mapContact);
      },
      async listContactsByOperator(operatorId) {
        const rows = await db.all(
          `SELECT lc.* FROM lead_contacts lc
           INNER JOIN leads l ON l.id = lc.lead_id
           WHERE l.operator_id = ?
           ORDER BY lc.lead_id ASC, lc.is_primary DESC, lc.created_at ASC`,
          [operatorId],
        );
        return rows.map(mapContact);
      },
      async updateContact(contactId, patch) {
        const m: Record<string, SqlParam> = {};
        if (patch.verificationStatus !== undefined) m["verification_status"] = patch.verificationStatus;
        if (patch.verificationProvider !== undefined) m["verification_provider"] = patch.verificationProvider;
        if (patch.verifiedAt !== undefined) m["verified_at"] = patch.verifiedAt;
        if (patch.isPrimary !== undefined) m["is_primary"] = patch.isPrimary ? 1 : 0;
        if (patch.doNotContact !== undefined) m["do_not_contact"] = patch.doNotContact ? 1 : 0;
        const cols = Object.keys(m);
        if (cols.length > 0) {
          await db.run(
            `UPDATE lead_contacts SET ${cols.map((c) => `${c} = ?`).join(", ")}, updated_at = ? WHERE id = ?`,
            [...cols.map((c) => m[c]!), now(), contactId],
          );
        }
      },
    },

    audits: {
      async create(input) {
        const id = newUlid();
        const ts = now();
        const reviewedAt = input.status === "completed" ? ts : null;
        await db.run(
          `INSERT INTO audits (id, lead_id, tier, status, v2_health_score, v3_health_score, confidence, archetype_id, top_competitor_domain, report_r2_key, evidence_summary_json, public_slug, microsite_enabled, delta_vs_previous_json, duration_ms, reviewed_by_operator_at, created_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            input.leadId,
            input.tier,
            input.status,
            input.v2HealthScore ?? null,
            input.v3HealthScore ?? null,
            input.confidence ?? null,
            input.archetypeId ?? null,
            input.topCompetitorDomain ?? null,
            input.reportR2Key ?? null,
            input.evidenceSummaryJson ?? null,
            input.publicSlug ?? null,
            1,
            input.deltaVsPreviousJson ?? null,
            input.durationMs ?? null,
            reviewedAt,
            ts,
            ts,
          ],
        );
        return mapAudit((await db.first("SELECT * FROM audits WHERE id = ?", [id]))!);
      },
      async getById(id) {
        const row = await db.first("SELECT * FROM audits WHERE id = ?", [id]);
        return row ? mapAudit(row) : null;
      },
      async getBySlug(slug) {
        const row = await db.first("SELECT * FROM audits WHERE public_slug = ?", [slug]);
        return row ? mapAudit(row) : null;
      },
      async listByLead(leadId) {
        const rows = await db.all(
          "SELECT * FROM audits WHERE lead_id = ? ORDER BY created_at DESC",
          [leadId],
        );
        return rows.map(mapAudit);
      },
      async listLatestByOperator(operatorId) {
        const rows = await db.all(
          `SELECT a.* FROM audits a
           INNER JOIN leads l ON l.id = a.lead_id
           WHERE l.operator_id = ?
             AND (
               l.latest_audit_id = a.id
               OR (
                 l.latest_audit_id IS NULL
                 AND a.id = (
                   SELECT a2.id FROM audits a2
                   WHERE a2.lead_id = l.id
                   ORDER BY a2.created_at DESC, a2.id DESC
                   LIMIT 1
                 )
               )
             )
           ORDER BY a.created_at DESC`,
          [operatorId],
        );
        return rows.map(mapAudit);
      },
      async update(id, patch) {
        const m: Record<string, SqlParam> = {};
        if (patch.status !== undefined) m["status"] = patch.status;
        if (patch.v2HealthScore !== undefined) m["v2_health_score"] = patch.v2HealthScore;
        if (patch.v3HealthScore !== undefined) m["v3_health_score"] = patch.v3HealthScore;
        if (patch.confidence !== undefined) m["confidence"] = patch.confidence;
        if (patch.archetypeId !== undefined) m["archetype_id"] = patch.archetypeId;
        if (patch.topCompetitorDomain !== undefined) m["top_competitor_domain"] = patch.topCompetitorDomain;
        if (patch.reportR2Key !== undefined) m["report_r2_key"] = patch.reportR2Key;
        if (patch.evidenceSummaryJson !== undefined) m["evidence_summary_json"] = patch.evidenceSummaryJson;
        if (patch.publicSlug !== undefined) m["public_slug"] = patch.publicSlug;
        if (patch.micrositeEnabled !== undefined) m["microsite_enabled"] = patch.micrositeEnabled ? 1 : 0;
        if (patch.micrositeViewsCount !== undefined) m["microsite_views_count"] = patch.micrositeViewsCount;
        if (patch.micrositeLastViewedAt !== undefined) m["microsite_last_viewed_at"] = patch.micrositeLastViewedAt;
        if (patch.deltaVsPreviousJson !== undefined) m["delta_vs_previous_json"] = patch.deltaVsPreviousJson;
        if (patch.durationMs !== undefined) m["duration_ms"] = patch.durationMs;
        if (patch.reviewedByOperatorAt !== undefined) m["reviewed_by_operator_at"] = patch.reviewedByOperatorAt;
        if (patch.completedAt !== undefined) m["completed_at"] = patch.completedAt;
        const cols = Object.keys(m);
        if (cols.length > 0) {
          await db.run(
            `UPDATE audits SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE id = ?`,
            [...cols.map((c) => m[c]!), id],
          );
        }
      },
      async markReviewed(id) {
        await db.run("UPDATE audits SET reviewed_by_operator_at = ? WHERE id = ?", [now(), id]);
      },
      async recordArtifact(input) {
        const id = newUlid();
        const ts = now();
        await db.run(
          `INSERT INTO audit_artifacts (id, audit_id, kind, r2_key, mime_type, size_bytes, page_count, overflow_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id,
            input.auditId,
            input.kind,
            input.r2Key,
            input.mimeType,
            input.sizeBytes,
            input.pageCount ?? null,
            input.overflowCount ?? 0,
            ts,
          ],
        );
        return { ...input, id, createdAt: ts };
      },
      async listArtifacts(auditId) {
        const rows = await db.all("SELECT * FROM audit_artifacts WHERE audit_id = ?", [auditId]);
        return rows.map((r) => ({
          id: String(r["id"]),
          auditId: String(r["audit_id"]),
          kind: r["kind"] as AuditArtifactRecord["kind"],
          r2Key: String(r["r2_key"]),
          mimeType: String(r["mime_type"]),
          sizeBytes: Number(r["size_bytes"]),
          pageCount: r["page_count"] !== null ? Number(r["page_count"]) : null,
          overflowCount: Number(r["overflow_count"] ?? 0),
          createdAt: String(r["created_at"]),
        }));
      },
      async backfillFromOutputDir(outputDir) {
        return backfillFn ? backfillFn(outputDir) : 0;
      },
    },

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
        const rows = await db.all("SELECT * FROM email_templates WHERE operator_id = ? ORDER BY created_at DESC", [operatorId]);
        return rows.map((r) => ({
          id: String(r["id"]),
          operatorId: String(r["operator_id"]),
          name: String(r["name"]),
          archetypeFilter: r["archetype_filter"] ? String(r["archetype_filter"]) : null,
          subjectTemplate: String(r["subject_template"]),
          bodyTextTemplate: String(r["body_text_template"]),
          bodyHtmlTemplate: r["body_html_template"] ? String(r["body_html_template"]) : null,
          includeTrackingPixel: Number(r["include_tracking_pixel"]) === 1,
          createdAt: String(r["created_at"]),
          updatedAt: String(r["updated_at"]),
        }));
      },
      async getTemplate(id) {
        const r = await db.first("SELECT * FROM email_templates WHERE id = ?", [id]);
        if (!r) return null;
        return {
          id: String(r["id"]),
          operatorId: String(r["operator_id"]),
          name: String(r["name"]),
          archetypeFilter: r["archetype_filter"] ? String(r["archetype_filter"]) : null,
          subjectTemplate: String(r["subject_template"]),
          bodyTextTemplate: String(r["body_text_template"]),
          bodyHtmlTemplate: r["body_html_template"] ? String(r["body_html_template"]) : null,
          includeTrackingPixel: Number(r["include_tracking_pixel"]) === 1,
          createdAt: String(r["created_at"]),
          updatedAt: String(r["updated_at"]),
        };
      },
      async updateTemplate(id, patch) {
        const m: Record<string, SqlParam> = {};
        if (patch.name !== undefined) m["name"] = patch.name;
        if (patch.archetypeFilter !== undefined) m["archetype_filter"] = patch.archetypeFilter;
        if (patch.subjectTemplate !== undefined) m["subject_template"] = patch.subjectTemplate;
        if (patch.bodyTextTemplate !== undefined) m["body_text_template"] = patch.bodyTextTemplate;
        if (patch.bodyHtmlTemplate !== undefined) m["body_html_template"] = patch.bodyHtmlTemplate;
        if (patch.includeTrackingPixel !== undefined) m["include_tracking_pixel"] = patch.includeTrackingPixel ? 1 : 0;
        const cols = Object.keys(m);
        if (cols.length > 0) {
          await db.run(
            `UPDATE email_templates SET ${cols.map((c) => `${c} = ?`).join(", ")}, updated_at = ? WHERE id = ?`,
            [...cols.map((c) => m[c]!), now(), id],
          );
        }
      },
      async deleteTemplate(id) {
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
        const r = (await db.first("SELECT * FROM campaigns WHERE id = ?", [id]))!;
        return {
          id: String(r["id"]),
          operatorId: String(r["operator_id"]),
          oauthConnectionId: String(r["oauth_connection_id"]),
          name: String(r["name"]),
          status: r["status"] as CampaignRecord["status"],
          requireManualReview: Number(r["require_manual_review"]) === 1,
          stopOnReply: Number(r["stop_on_reply"]) === 1,
          stopOnDomainReply: Number(r["stop_on_domain_reply"]) === 1,
          stopOnBounce: Number(r["stop_on_bounce"]) === 1,
          trackOpens: Number(r["track_opens"]) === 1,
          trackMicrositeClicks: Number(r["track_microsite_clicks"]) === 1,
          dailyLimit: Number(r["daily_limit"]),
          createdAt: String(r["created_at"]),
          updatedAt: String(r["updated_at"]),
        };
      },
      async listCampaigns(operatorId) {
        const rows = await db.all("SELECT * FROM campaigns WHERE operator_id = ? ORDER BY created_at DESC", [operatorId]);
        return rows.map((r) => ({
          id: String(r["id"]),
          operatorId: String(r["operator_id"]),
          oauthConnectionId: String(r["oauth_connection_id"]),
          name: String(r["name"]),
          status: r["status"] as CampaignRecord["status"],
          requireManualReview: Number(r["require_manual_review"]) === 1,
          stopOnReply: Number(r["stop_on_reply"]) === 1,
          stopOnDomainReply: Number(r["stop_on_domain_reply"]) === 1,
          stopOnBounce: Number(r["stop_on_bounce"]) === 1,
          trackOpens: Number(r["track_opens"]) === 1,
          trackMicrositeClicks: Number(r["track_microsite_clicks"]) === 1,
          dailyLimit: Number(r["daily_limit"]),
          createdAt: String(r["created_at"]),
          updatedAt: String(r["updated_at"]),
        }));
      },
      async getCampaign(id) {
        const r = await db.first("SELECT * FROM campaigns WHERE id = ?", [id]);
        if (!r) return null;
        return {
          id: String(r["id"]),
          operatorId: String(r["operator_id"]),
          oauthConnectionId: String(r["oauth_connection_id"]),
          name: String(r["name"]),
          status: r["status"] as CampaignRecord["status"],
          requireManualReview: Number(r["require_manual_review"]) === 1,
          stopOnReply: Number(r["stop_on_reply"]) === 1,
          stopOnDomainReply: Number(r["stop_on_domain_reply"]) === 1,
          stopOnBounce: Number(r["stop_on_bounce"]) === 1,
          trackOpens: Number(r["track_opens"]) === 1,
          trackMicrositeClicks: Number(r["track_microsite_clicks"]) === 1,
          dailyLimit: Number(r["daily_limit"]),
          createdAt: String(r["created_at"]),
          updatedAt: String(r["updated_at"]),
        };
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
        const rows = await db.all("SELECT * FROM campaign_steps WHERE campaign_id = ? ORDER BY step_order ASC", [campaignId]);
        return rows.map((r) => ({
          id: String(r["id"]),
          campaignId: String(r["campaign_id"]),
          stepOrder: Number(r["step_order"]),
          delayDays: Number(r["delay_days"]),
          replyInSameThread: Number(r["reply_in_same_thread"]) === 1,
          templateId: String(r["template_id"]),
          subjectOverride: r["subject_override"] ? String(r["subject_override"]) : null,
        }));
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
        return mapOutreachEmail((await db.first("SELECT * FROM outreach_emails WHERE id = ?", [id]))!);
      },
      async getOutreachEmail(id) {
        const row = await db.first("SELECT * FROM outreach_emails WHERE id = ?", [id]);
        return row ? mapOutreachEmail(row) : null;
      },
      async getByTrackingToken(token) {
        const row = await db.first("SELECT * FROM outreach_emails WHERE tracking_token = ?", [token]);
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
        if (patch.humanLikelyOpenCount !== undefined) m["human_likely_open_count"] = patch.humanLikelyOpenCount;
        if (patch.repliedAt !== undefined) m["replied_at"] = patch.repliedAt;
        if (patch.replyClassification !== undefined) m["reply_classification"] = patch.replyClassification;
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
          return {
            id: String(existing["id"]),
            operatorId,
            entryType: input.entryType,
            value: val,
            reason: existing["reason"] as SuppressionRecord["reason"],
            sourceOutreachEmailId: existing["source_outreach_email_id"] ? String(existing["source_outreach_email_id"]) : null,
            createdAt: String(existing["created_at"]),
          };
        }
        const id = newUlid();
        const ts = now();
        await db.run(
          `INSERT INTO suppression_list (id, operator_id, entry_type, value, reason, source_outreach_email_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [id, operatorId, input.entryType, val, input.reason, input.sourceOutreachEmailId ?? null, ts],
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
      async list(operatorId) {
        const rows = await db.all(
          "SELECT * FROM suppression_list WHERE operator_id = ? ORDER BY created_at DESC",
          [operatorId],
        );
        return rows.map((r) => ({
          id: String(r["id"]),
          operatorId: String(r["operator_id"]),
          entryType: r["entry_type"] as SuppressionRecord["entryType"],
          value: String(r["value"]),
          reason: r["reason"] as SuppressionRecord["reason"],
          sourceOutreachEmailId: r["source_outreach_email_id"] ? String(r["source_outreach_email_id"]) : null,
          createdAt: String(r["created_at"]),
        }));
      },
      async remove(operatorId, id) {
        await db.run("DELETE FROM suppression_list WHERE operator_id = ? AND id = ?", [operatorId, id]);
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
        const r = (await db.first("SELECT * FROM deals WHERE id = ?", [id]))!;
        return {
          id: String(r["id"]),
          operatorId: String(r["operator_id"]),
          leadId: String(r["lead_id"]),
          primaryContactId: r["primary_contact_id"] ? String(r["primary_contact_id"]) : null,
          attributedCampaignId: r["attributed_campaign_id"] ? String(r["attributed_campaign_id"]) : null,
          stage: r["stage"] as DealRecord["stage"],
          title: String(r["title"]),
          oneTimeValueCents: Number(r["one_time_value_cents"]),
          mrrValueCents: Number(r["mrr_value_cents"]),
          currency: String(r["currency"]),
          meetingAt: r["meeting_at"] ? String(r["meeting_at"]) : null,
          proposalSentAt: r["proposal_sent_at"] ? String(r["proposal_sent_at"]) : null,
          closedAt: r["closed_at"] ? String(r["closed_at"]) : null,
          lossReason: r["loss_reason"] ? String(r["loss_reason"]) : null,
          notes: String(r["notes"] ?? ""),
          createdAt: String(r["created_at"]),
          updatedAt: String(r["updated_at"]),
        };
      },
      async listByOperator(operatorId) {
        const rows = await db.all("SELECT * FROM deals WHERE operator_id = ? ORDER BY updated_at DESC", [operatorId]);
        return rows.map((r) => ({
          id: String(r["id"]),
          operatorId: String(r["operator_id"]),
          leadId: String(r["lead_id"]),
          primaryContactId: r["primary_contact_id"] ? String(r["primary_contact_id"]) : null,
          attributedCampaignId: r["attributed_campaign_id"] ? String(r["attributed_campaign_id"]) : null,
          stage: r["stage"] as DealRecord["stage"],
          title: String(r["title"]),
          oneTimeValueCents: Number(r["one_time_value_cents"]),
          mrrValueCents: Number(r["mrr_value_cents"]),
          currency: String(r["currency"]),
          meetingAt: r["meeting_at"] ? String(r["meeting_at"]) : null,
          proposalSentAt: r["proposal_sent_at"] ? String(r["proposal_sent_at"]) : null,
          closedAt: r["closed_at"] ? String(r["closed_at"]) : null,
          lossReason: r["loss_reason"] ? String(r["loss_reason"]) : null,
          notes: String(r["notes"] ?? ""),
          createdAt: String(r["created_at"]),
          updatedAt: String(r["updated_at"]),
        }));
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
        const r = (await db.first("SELECT * FROM deals WHERE id = ?", [id]))!;
        return {
          id: String(r["id"]),
          operatorId: String(r["operator_id"]),
          leadId: String(r["lead_id"]),
          primaryContactId: r["primary_contact_id"] ? String(r["primary_contact_id"]) : null,
          attributedCampaignId: r["attributed_campaign_id"] ? String(r["attributed_campaign_id"]) : null,
          stage: r["stage"] as DealRecord["stage"],
          title: String(r["title"]),
          oneTimeValueCents: Number(r["one_time_value_cents"]),
          mrrValueCents: Number(r["mrr_value_cents"]),
          currency: String(r["currency"]),
          meetingAt: r["meeting_at"] ? String(r["meeting_at"]) : null,
          proposalSentAt: r["proposal_sent_at"] ? String(r["proposal_sent_at"]) : null,
          closedAt: r["closed_at"] ? String(r["closed_at"]) : null,
          lossReason: r["loss_reason"] ? String(r["loss_reason"]) : null,
          notes: String(r["notes"] ?? ""),
          createdAt: String(r["created_at"]),
          updatedAt: String(r["updated_at"]),
        };
      },
    },

    quotas: {
      async increment(operatorId, month, field, amount = 1) {
        const colMap: Record<keyof Omit<UsageQuotaRecord, "month" | "operatorId" | "updatedAt">, string> = {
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
        const r = await db.first("SELECT * FROM usage_quotas WHERE month = ? AND operator_id = ?", [month, operatorId]);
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
        return {
          month: String(r["month"]),
          operatorId: String(r["operator_id"]),
          brightDataSerp: Number(r["bright_data_serp"]),
          serperSerp: Number(r["serper_serp"]),
          openPageRankDomains: Number(r["open_pagerank_domains"]),
          pagespeedCalls: Number(r["pagespeed_calls"]),
          geminiCalls: Number(r["gemini_calls"]),
          auditsRun: Number(r["audits_run"]),
          emailsSent: Number(r["emails_sent"]),
          ghActionsMinutesEst: Number(r["gh_actions_minutes_est"]),
          updatedAt: String(r["updated_at"]),
        };
      },
    },

    jobs: {
      async create(input) {
        const id = newUlid();
        const ts = now();
        await db.run(
          `INSERT INTO jobs (id, operator_id, lead_id, audit_id, job_type, runner, status, stage, message, payload_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'queued', 'queued', '', ?, ?, ?)`,
          [id, input.operatorId, input.leadId ?? null, input.auditId ?? null, input.jobType, input.runner, input.payloadJson, ts, ts],
        );
        const r = (await db.first("SELECT * FROM jobs WHERE id = ?", [id]))!;
        return {
          id: String(r["id"]),
          operatorId: String(r["operator_id"]),
          leadId: r["lead_id"] ? String(r["lead_id"]) : null,
          auditId: r["audit_id"] ? String(r["audit_id"]) : null,
          jobType: r["job_type"] as JobRecord["jobType"],
          runner: r["runner"] as JobRecord["runner"],
          status: r["status"] as JobRecord["status"],
          stage: String(r["stage"]),
          message: String(r["message"]),
          externalRunId: r["external_run_id"] ? String(r["external_run_id"]) : null,
          payloadJson: String(r["payload_json"]),
          eventsJson: String(r["events_json"]),
          errorMessage: r["error_message"] ? String(r["error_message"]) : null,
          createdAt: String(r["created_at"]),
          startedAt: r["started_at"] ? String(r["started_at"]) : null,
          completedAt: r["completed_at"] ? String(r["completed_at"]) : null,
          updatedAt: String(r["updated_at"]),
        };
      },
      async getById(id) {
        const r = await db.first("SELECT * FROM jobs WHERE id = ?", [id]);
        if (!r) return null;
        return {
          id: String(r["id"]),
          operatorId: String(r["operator_id"]),
          leadId: r["lead_id"] ? String(r["lead_id"]) : null,
          auditId: r["audit_id"] ? String(r["audit_id"]) : null,
          jobType: r["job_type"] as JobRecord["jobType"],
          runner: r["runner"] as JobRecord["runner"],
          status: r["status"] as JobRecord["status"],
          stage: String(r["stage"]),
          message: String(r["message"]),
          externalRunId: r["external_run_id"] ? String(r["external_run_id"]) : null,
          payloadJson: String(r["payload_json"]),
          eventsJson: String(r["events_json"]),
          errorMessage: r["error_message"] ? String(r["error_message"]) : null,
          createdAt: String(r["created_at"]),
          startedAt: r["started_at"] ? String(r["started_at"]) : null,
          completedAt: r["completed_at"] ? String(r["completed_at"]) : null,
          updatedAt: String(r["updated_at"]),
        };
      },
      async listRecent(operatorId, limit = 50) {
        const rows = await db.all(
          "SELECT * FROM jobs WHERE operator_id = ? ORDER BY created_at DESC LIMIT ?",
          [operatorId, limit],
        );
        return rows.map((r) => ({
          id: String(r["id"]),
          operatorId: String(r["operator_id"]),
          leadId: r["lead_id"] ? String(r["lead_id"]) : null,
          auditId: r["audit_id"] ? String(r["audit_id"]) : null,
          jobType: r["job_type"] as JobRecord["jobType"],
          runner: r["runner"] as JobRecord["runner"],
          status: r["status"] as JobRecord["status"],
          stage: String(r["stage"]),
          message: String(r["message"]),
          externalRunId: r["external_run_id"] ? String(r["external_run_id"]) : null,
          payloadJson: String(r["payload_json"]),
          eventsJson: String(r["events_json"]),
          errorMessage: r["error_message"] ? String(r["error_message"]) : null,
          createdAt: String(r["created_at"]),
          startedAt: r["started_at"] ? String(r["started_at"]) : null,
          completedAt: r["completed_at"] ? String(r["completed_at"]) : null,
          updatedAt: String(r["updated_at"]),
        }));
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
    },

    notifications: {
      async create(input) {
        const id = newUlid();
        const ts = now();
        await db.run(
          `INSERT INTO notifications (id, operator_id, kind, lead_id, outreach_email_id, message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [id, input.operatorId, input.kind, input.leadId ?? null, input.outreachEmailId ?? null, input.message, ts],
        );
        return { ...input, id, readAt: null, createdAt: ts };
      },
      async listUnread(operatorId) {
        const rows = await db.all(
          "SELECT * FROM notifications WHERE operator_id = ? AND read_at IS NULL ORDER BY created_at DESC",
          [operatorId],
        );
        return rows.map((r) => ({
          id: String(r["id"]),
          operatorId: String(r["operator_id"]),
          kind: r["kind"] as NotificationRecord["kind"],
          leadId: r["lead_id"] ? String(r["lead_id"]) : null,
          outreachEmailId: r["outreach_email_id"] ? String(r["outreach_email_id"]) : null,
          message: String(r["message"]),
          readAt: null,
          createdAt: String(r["created_at"]),
        }));
      },
      async markRead(id) {
        await db.run("UPDATE notifications SET read_at = ? WHERE id = ?", [now(), id]);
      },
    },

    artifacts,
    async close() {
      await db.close?.();
    },
  };
}
