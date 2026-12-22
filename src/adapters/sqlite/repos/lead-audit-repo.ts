import type { AuditArtifactRecord, StoragePorts } from "../../../core/ports/repositories.js";
import { newUlid } from "../../../utils/id.js";
import { appendPagination, type SqlDriver, type SqlParam } from "../driver.js";
import { mapAudit, mapAuditArtifact, mapContact, mapLead } from "../mappers.js";

const ARTIFACT_CHUNK_SIZE = 50;

export function createLeadAuditRepos(
  db: SqlDriver,
  now: () => string,
  backfillFn?: (outputDir?: string) => Promise<number>,
): Pick<StoragePorts, "leads" | "audits"> {
  return {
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
            `UPDATE leads SET normalized_url = ?, company_name = COALESCE(?, company_name), industry_vertical = COALESCE(?, industry_vertical), target_keyword = COALESCE(?, target_keyword), city = COALESCE(?, city), country = COALESCE(?, country), business_scope = COALESCE(?, business_scope), source_type = COALESCE(?, source_type), source_url = COALESCE(?, source_url), updated_at = ? WHERE id = ?`,
            [
              input.normalizedUrl,
              input.companyName ?? null,
              input.industryVertical ?? null,
              input.targetKeyword ?? null,
              input.city ?? null,
              input.country ?? null,
              input.businessScope ?? null,
              input.sourceType ?? null,
              input.sourceUrl ?? null,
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
        sql = appendPagination(sql, params, filter, 1000);
        return (await db.all(sql, params)).map(mapLead);
      },
      async countByOperator(operatorId) {
        const row = await db.first<{ cnt: number }>(
          "SELECT COUNT(*) AS cnt FROM leads WHERE operator_id = ?",
          [operatorId],
        );
        return Number(row?.cnt ?? 0);
      },
      async update(id, patch) {
        const m: Record<string, SqlParam> = {};
        if (patch.normalizedUrl !== undefined) m["normalized_url"] = patch.normalizedUrl;
        if (patch.companyName !== undefined) m["company_name"] = patch.companyName;
        if (patch.industryVertical !== undefined) m["industry_vertical"] = patch.industryVertical;
        if (patch.targetKeyword !== undefined) m["target_keyword"] = patch.targetKeyword;
        if (patch.city !== undefined) m["city"] = patch.city;
        if (patch.country !== undefined) m["country"] = patch.country;
        if (patch.businessScope !== undefined) m["business_scope"] = patch.businessScope;
        if (patch.sourceType !== undefined) m["source_type"] = patch.sourceType;
        if (patch.sourceUrl !== undefined) m["source_url"] = patch.sourceUrl;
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
        await db.batch([
          { sql: "DELETE FROM email_events WHERE lead_id = ?", params: [id] },
          { sql: "DELETE FROM outreach_emails WHERE lead_id = ?", params: [id] },
          { sql: "DELETE FROM deals WHERE lead_id = ?", params: [id] },
          { sql: "DELETE FROM notifications WHERE lead_id = ?", params: [id] },
          { sql: "DELETE FROM jobs WHERE lead_id = ?", params: [id] },
          {
            sql: "DELETE FROM audit_artifacts WHERE audit_id IN (SELECT id FROM audits WHERE lead_id = ?)",
            params: [id],
          },
          { sql: "UPDATE leads SET latest_audit_id = NULL WHERE id = ?", params: [id] },
          { sql: "DELETE FROM audits WHERE lead_id = ?", params: [id] },
          { sql: "DELETE FROM lead_contacts WHERE lead_id = ?", params: [id] },
          { sql: "DELETE FROM leads WHERE id = ?", params: [id] },
        ]);
      },
      async resetAll(operatorId) {
        await db.batch([
          {
            sql: "DELETE FROM email_events WHERE lead_id IN (SELECT id FROM leads WHERE operator_id = ?)",
            params: [operatorId],
          },
          {
            sql: "DELETE FROM outreach_emails WHERE lead_id IN (SELECT id FROM leads WHERE operator_id = ?)",
            params: [operatorId],
          },
          { sql: "DELETE FROM deals WHERE operator_id = ?", params: [operatorId] },
          { sql: "DELETE FROM notifications WHERE operator_id = ?", params: [operatorId] },
          { sql: "DELETE FROM jobs WHERE operator_id = ?", params: [operatorId] },
          {
            sql: "DELETE FROM audit_artifacts WHERE audit_id IN (SELECT id FROM audits WHERE lead_id IN (SELECT id FROM leads WHERE operator_id = ?))",
            params: [operatorId],
          },
          {
            sql: "UPDATE leads SET latest_audit_id = NULL WHERE operator_id = ?",
            params: [operatorId],
          },
          {
            sql: "DELETE FROM audits WHERE lead_id IN (SELECT id FROM leads WHERE operator_id = ?)",
            params: [operatorId],
          },
          {
            sql: "DELETE FROM lead_contacts WHERE lead_id IN (SELECT id FROM leads WHERE operator_id = ?)",
            params: [operatorId],
          },
          { sql: "DELETE FROM leads WHERE operator_id = ?", params: [operatorId] },
        ]);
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
          const nextPrimary =
            input.isPrimary !== undefined ? (input.isPrimary ? 1 : 0) : Number(existing["is_primary"]);
          await db.run(
            `UPDATE lead_contacts SET full_name = COALESCE(?, full_name), first_name = COALESCE(?, first_name), role_title = COALESCE(?, role_title), email_type = COALESCE(?, email_type), verification_status = COALESCE(?, verification_status), verification_provider = COALESCE(?, verification_provider), source_url = COALESCE(?, source_url), linkedin_url = COALESCE(?, linkedin_url), is_primary = ?, updated_at = ? WHERE id = ?`,
            [
              input.fullName ?? null,
              input.firstName ?? null,
              input.roleTitle ?? null,
              input.emailType ?? null,
              input.verificationStatus ?? null,
              input.verificationProvider ?? null,
              input.sourceUrl ?? null,
              input.linkedinUrl ?? null,
              nextPrimary,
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
        if (patch.fullName !== undefined) m["full_name"] = patch.fullName;
        if (patch.firstName !== undefined) m["first_name"] = patch.firstName;
        if (patch.roleTitle !== undefined) m["role_title"] = patch.roleTitle;
        if (patch.email !== undefined) m["email"] = patch.email.trim().toLowerCase();
        if (patch.emailType !== undefined) m["email_type"] = patch.emailType;
        if (patch.verificationStatus !== undefined) m["verification_status"] = patch.verificationStatus;
        if (patch.verificationProvider !== undefined) {
          m["verification_provider"] = patch.verificationProvider;
        }
        if (patch.verifiedAt !== undefined) m["verified_at"] = patch.verifiedAt;
        if (patch.sourceUrl !== undefined) m["source_url"] = patch.sourceUrl;
        if (patch.linkedinUrl !== undefined) m["linkedin_url"] = patch.linkedinUrl;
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
        const isTerminal = input.status === "completed" || input.status === "failed";
        const completedAt = isTerminal ? ts : "";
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
            completedAt,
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
      async listLatestByOperator(operatorId, options) {
        const params: SqlParam[] = [operatorId];
        let sql = `SELECT a.* FROM audits a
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
           ORDER BY a.created_at DESC`;
        sql = appendPagination(sql, params, options, 500);
        const rows = await db.all(sql, params);
        return rows.map(mapAudit);
      },
      async update(id, patch) {
        const m: Record<string, SqlParam> = {};
        if (patch.status !== undefined) m["status"] = patch.status;
        if (patch.v2HealthScore !== undefined) m["v2_health_score"] = patch.v2HealthScore;
        if (patch.v3HealthScore !== undefined) m["v3_health_score"] = patch.v3HealthScore;
        if (patch.confidence !== undefined) m["confidence"] = patch.confidence;
        if (patch.archetypeId !== undefined) m["archetype_id"] = patch.archetypeId;
        if (patch.topCompetitorDomain !== undefined) {
          m["top_competitor_domain"] = patch.topCompetitorDomain;
        }
        if (patch.reportR2Key !== undefined) m["report_r2_key"] = patch.reportR2Key;
        if (patch.evidenceSummaryJson !== undefined) {
          m["evidence_summary_json"] = patch.evidenceSummaryJson;
        }
        if (patch.publicSlug !== undefined) m["public_slug"] = patch.publicSlug;
        if (patch.micrositeEnabled !== undefined) {
          m["microsite_enabled"] = patch.micrositeEnabled ? 1 : 0;
        }
        if (patch.micrositeViewsCount !== undefined) {
          m["microsite_views_count"] = patch.micrositeViewsCount;
        }
        if (patch.micrositeLastViewedAt !== undefined) {
          m["microsite_last_viewed_at"] = patch.micrositeLastViewedAt;
        }
        if (patch.deltaVsPreviousJson !== undefined) {
          m["delta_vs_previous_json"] = patch.deltaVsPreviousJson;
        }
        if (patch.durationMs !== undefined) m["duration_ms"] = patch.durationMs;
        if (patch.reviewedByOperatorAt !== undefined) {
          m["reviewed_by_operator_at"] = patch.reviewedByOperatorAt;
        }
        if (patch.completedAt !== undefined) m["completed_at"] = patch.completedAt;
        const cols = Object.keys(m);
        if (cols.length > 0) {
          await db.run(
            `UPDATE audits SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE id = ?`,
            [...cols.map((c) => m[c]!), id],
          );
        }
      },
      async patchEvidenceSummary(auditId, patch) {
        const res = await db.run(
          `UPDATE audits
           SET evidence_summary_json = json_patch(COALESCE(NULLIF(evidence_summary_json, ''), '{}'), ?)
           WHERE id = ?`,
          [JSON.stringify(patch), auditId],
        );
        if (res.changes === 0) return null;
        const row = await db.first("SELECT * FROM audits WHERE id = ?", [auditId]);
        return row ? mapAudit(row) : null;
      },
      async markReviewed(id) {
        await db.run("UPDATE audits SET reviewed_by_operator_at = ? WHERE id = ?", [now(), id]);
      },
      async recordArtifact(input) {
        const id = newUlid();
        const ts = now();
        await db.run(
          `INSERT INTO audit_artifacts (id, audit_id, kind, r2_key, mime_type, size_bytes, page_count, overflow_count, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(audit_id, kind) DO UPDATE SET
             r2_key = excluded.r2_key,
             mime_type = excluded.mime_type,
             size_bytes = excluded.size_bytes,
             page_count = excluded.page_count,
             overflow_count = excluded.overflow_count,
             created_at = excluded.created_at`,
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
        const row = await db.first(
          "SELECT * FROM audit_artifacts WHERE audit_id = ? AND kind = ?",
          [input.auditId, input.kind],
        );
        return row ? mapAuditArtifact(row) : { ...input, id, createdAt: ts };
      },
      async listArtifacts(auditId) {
        const rows = await db.all("SELECT * FROM audit_artifacts WHERE audit_id = ?", [auditId]);
        return rows.map(mapAuditArtifact);
      },
      async listArtifactsByAuditIds(auditIds) {
        const grouped: Record<string, AuditArtifactRecord[]> = {};
        if (auditIds.length === 0) return grouped;
        const uniqueIds = Array.from(new Set(auditIds));
        for (const id of uniqueIds) grouped[id] = [];

        for (let i = 0; i < uniqueIds.length; i += ARTIFACT_CHUNK_SIZE) {
          const chunk = uniqueIds.slice(i, i + ARTIFACT_CHUNK_SIZE);
          const placeholders = chunk.map(() => "?").join(", ");
          const rows = await db.all(
            `SELECT * FROM audit_artifacts WHERE audit_id IN (${placeholders})`,
            chunk,
          );
          for (const r of rows) {
            const art = mapAuditArtifact(r);
            (grouped[art.auditId] ??= []).push(art);
          }
        }
        return grouped;
      },
      async backfillFromOutputDir(outputDir) {
        return backfillFn ? backfillFn(outputDir) : 0;
      },
    },
  };
}
