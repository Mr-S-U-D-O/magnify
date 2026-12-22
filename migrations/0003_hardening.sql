-- Phase 1B Hardening Migration: job lease columns, unique artifact key, and composite indexes

ALTER TABLE jobs ADD COLUMN heartbeat_at TEXT;
ALTER TABLE jobs ADD COLUMN lease_expires_at TEXT;
ALTER TABLE jobs ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0;

DELETE FROM audit_artifacts
WHERE EXISTS (
  SELECT 1 FROM audit_artifacts a2
  WHERE a2.audit_id = audit_artifacts.audit_id
    AND a2.kind = audit_artifacts.kind
    AND (
      a2.created_at > audit_artifacts.created_at
      OR (a2.created_at = audit_artifacts.created_at AND a2.rowid > audit_artifacts.rowid)
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_artifacts_audit_kind_unique ON audit_artifacts(audit_id, kind);
CREATE INDEX IF NOT EXISTS idx_jobs_op_created ON jobs(operator_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_status_lease ON jobs(status, lease_expires_at);
CREATE INDEX IF NOT EXISTS idx_deals_op_updated ON deals(operator_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_outreach_camp_status_sched ON outreach_emails(campaign_id, status, scheduled_for ASC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_outreach_lead_created ON outreach_emails(lead_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_suppression_op_created ON suppression_list(operator_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audits_lead_created ON audits(lead_id, created_at DESC, id DESC);
