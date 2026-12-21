import type { AuditRecord, StoragePorts } from "../core/ports/repositories.js";

export type SheetEmailStatus =
  | "not_drafted"
  | "email_1_ready"
  | "email_1_sent"
  | "replied"
  | "followup_ready"
  | "followup_sent"
  | "bounced";

export interface SheetEmailDraft {
  subject: string;
  bodyText: string;
  generatedAt: string;
  sentAt: string | null;
  usedAi?: boolean;
}

export interface CrmOutreachState {
  emailStatus: SheetEmailStatus;
  email1?: SheetEmailDraft | null;
  followUp?: SheetEmailDraft | null;
  repliedAt?: string | null;
}

export interface AiCrmFields {
  topCompetitorAndGap: string;
  primaryOutreachGoals: string;
  onlineVisibilityAndIssue: string;
  angle: string;
  topFindings: string;
  auditAccuracyPct: string;
}

export function parseEvidenceSummary(jsonStr: string | null | undefined): Record<string, unknown> {
  if (!jsonStr) return {};
  try {
    return JSON.parse(jsonStr) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function getCrmOutreachFromAudit(audit: AuditRecord | null | undefined): CrmOutreachState {
  if (!audit?.evidenceSummaryJson) return { emailStatus: "not_drafted" };
  const parsed = parseEvidenceSummary(audit.evidenceSummaryJson);
  const crm = parsed["crmOutreach"] as CrmOutreachState | undefined;
  if (!crm || !crm.emailStatus) return { emailStatus: "not_drafted" };
  return crm;
}

export async function updateAuditCrmOutreach(
  ports: StoragePorts,
  audit: AuditRecord,
  updater: (prev: CrmOutreachState) => CrmOutreachState,
): Promise<CrmOutreachState> {
  const parsed = parseEvidenceSummary(audit.evidenceSummaryJson);
  const prev = getCrmOutreachFromAudit(audit);
  const next = updater(prev);
  parsed["crmOutreach"] = next;
  await ports.audits.update(audit.id, {
    evidenceSummaryJson: JSON.stringify(parsed),
  });
  return next;
}
