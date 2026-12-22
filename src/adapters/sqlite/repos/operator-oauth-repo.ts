import type { StoragePorts } from "../../../core/ports/repositories.js";
import { newUlid } from "../../../utils/id.js";
import type { SqlDriver, SqlParam } from "../driver.js";
import { mapOAuth, mapOperator } from "../mappers.js";

export function createOperatorOAuthRepos(
  db: SqlDriver,
  now: () => string,
): Pick<StoragePorts, "operators" | "oauth"> {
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
        if (patch.physicalPostalAddress !== undefined) {
          mapping["physical_postal_address"] = patch.physicalPostalAddress;
        }
        if (patch.bookingLink !== undefined) mapping["booking_link"] = patch.bookingLink;
        if (patch.accentColor !== undefined) mapping["accent_color"] = patch.accentColor;
        if (patch.primaryDark !== undefined) mapping["primary_dark"] = patch.primaryDark;
        if (patch.logoR2Key !== undefined) mapping["logo_r2_key"] = patch.logoR2Key;
        if (patch.dailySendCap !== undefined) mapping["daily_send_cap"] = patch.dailySendCap;
        if (patch.sendWindowStartUtc !== undefined) {
          mapping["send_window_start_utc"] = patch.sendWindowStartUtc;
        }
        if (patch.sendWindowEndUtc !== undefined) {
          mapping["send_window_end_utc"] = patch.sendWindowEndUtc;
        }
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
        const rows = await db.all("SELECT * FROM oauth_connections WHERE operator_id = ?", [
          operatorId,
        ]);
        return rows.map(mapOAuth);
      },
      async update(id, patch) {
        const mapping: Record<string, SqlParam> = {};
        if (patch.senderName !== undefined) mapping["sender_name"] = patch.senderName;
        if (patch.accountType !== undefined) mapping["account_type"] = patch.accountType;
        if (patch.scopes !== undefined) mapping["scopes"] = JSON.stringify(patch.scopes);
        if (patch.accessTokenEnc !== undefined) mapping["access_token_enc"] = patch.accessTokenEnc;
        if (patch.refreshTokenEnc !== undefined) mapping["refresh_token_enc"] = patch.refreshTokenEnc;
        if (patch.tokenExpiresAt !== undefined) mapping["token_expires_at"] = patch.tokenExpiresAt;
        if (patch.gmailHistoryId !== undefined) mapping["gmail_history_id"] = patch.gmailHistoryId;
        if (patch.lastSyncedAt !== undefined) mapping["last_synced_at"] = patch.lastSyncedAt;
        if (patch.status !== undefined) mapping["status"] = patch.status;
        if (patch.dailySentCount !== undefined) mapping["daily_sent_count"] = patch.dailySentCount;
        if (patch.dailySentResetDate !== undefined) {
          mapping["daily_sent_reset_date"] = patch.dailySentResetDate;
        }
        const cols = Object.keys(mapping);
        if (cols.length > 0) {
          await db.run(
            `UPDATE oauth_connections SET ${cols.map((c) => `${c} = ?`).join(", ")}, updated_at = ? WHERE id = ?`,
            [...cols.map((c) => mapping[c]!), now(), id],
          );
        }
      },
    },
  };
}
