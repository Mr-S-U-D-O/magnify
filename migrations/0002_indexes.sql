-- Magnify V4 Additive Indexes for O(1) Batched Operator Queries
-- Safe to apply on existing D1 / SQLite databases after 0001_init.sql.

CREATE INDEX IF NOT EXISTS idx_leads_op_updated ON leads (operator_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_contacts_lead_primary ON lead_contacts (lead_id, is_primary DESC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_templates_op_created ON email_templates (operator_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_campaigns_op_created ON campaigns (operator_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_outreach_campaign_status ON outreach_emails (campaign_id, status);
