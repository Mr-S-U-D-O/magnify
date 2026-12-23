-- Phase 5B: Unified 2-step outreach indexes (D1-safe additive migration)

-- Prevent duplicate active drafts/sends for the same lead + step while allowing redrafts after draft_discarded/failed
CREATE UNIQUE INDEX IF NOT EXISTS idx_outreach_active_lead_step
  ON outreach_emails(lead_id, step_order)
  WHERE status IN ('pending_approval', 'drafting', 'draft_created', 'sent');

-- Covering index for per-connection recent sent-email lookups in Gmail sync
CREATE INDEX IF NOT EXISTS idx_outreach_conn_status_sent
  ON outreach_emails(oauth_connection_id, status, sent_at DESC, created_at DESC);
