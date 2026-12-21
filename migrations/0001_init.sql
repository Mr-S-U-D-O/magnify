-- Magnify V4 Outreach Platform — Canonical 16-Table SQLite / Cloudflare D1 Schema
-- Drafts-Only / Human-Sends architecture: Magnify creates Gmail drafts, notifies operator,
-- and starts tracking only after Gmail sync confirms SENT.

CREATE TABLE IF NOT EXISTS operators (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  agency_name TEXT NOT NULL DEFAULT 'Magnify',
  agency_tagline TEXT,
  agency_website TEXT,
  agency_phone TEXT,
  physical_postal_address TEXT NOT NULL DEFAULT '',
  booking_link TEXT,
  accent_color TEXT NOT NULL DEFAULT '#FE8C08',
  primary_dark TEXT NOT NULL DEFAULT '#03192A',
  logo_r2_key TEXT,
  daily_send_cap INTEGER NOT NULL DEFAULT 30,
  send_window_start_utc TEXT NOT NULL DEFAULT '07:00',
  send_window_end_utc TEXT NOT NULL DEFAULT '16:00',
  timezone TEXT NOT NULL DEFAULT 'Africa/Johannesburg',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth_connections (
  id TEXT PRIMARY KEY,
  operator_id TEXT NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('gmail')),
  sender_email TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  account_type TEXT NOT NULL CHECK (account_type IN ('gmail_consumer', 'google_workspace')),
  scopes TEXT NOT NULL,
  access_token_enc TEXT NOT NULL,
  refresh_token_enc TEXT NOT NULL,
  token_expires_at TEXT NOT NULL,
  gmail_history_id TEXT,
  last_synced_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('connected', 'expired_needs_reauth', 'revoked', 'error')),
  daily_sent_count INTEGER NOT NULL DEFAULT 0,
  daily_sent_reset_date TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (operator_id, sender_email)
);

CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY,
  operator_id TEXT NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  registrable_domain TEXT NOT NULL,
  normalized_url TEXT NOT NULL,
  company_name TEXT,
  industry_vertical TEXT,
  target_keyword TEXT,
  city TEXT,
  country TEXT NOT NULL DEFAULT 'za',
  business_scope TEXT NOT NULL DEFAULT 'auto' CHECK (business_scope IN ('auto', 'local', 'national_ecommerce')),
  source_type TEXT NOT NULL CHECK (source_type IN ('manual', 'csv_import', 'serp_prospecting', 'inbound')),
  source_url TEXT,
  lifecycle_state TEXT NOT NULL CHECK (lifecycle_state IN (
    'new', 'queued_for_audit', 'rejected', 'audited', 'ready_for_outreach', 'in_sequence',
    'replied_positive', 'replied_neutral', 'replied_negative',
    'bounced', 'unsubscribed', 'tally_submitted', 'meeting_booked', 'proposal_sent',
    'client_won', 'client_lost', 'nurture'
  )),
  icp_fit_score INTEGER,
  icp_tier TEXT CHECK (icp_tier IN ('hot', 'warm', 'cold', 'skip')),
  latest_audit_id TEXT,
  latest_health_score INTEGER,
  latest_archetype_id TEXT,
  owner_notes TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  last_contacted_at TEXT,
  last_replied_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (operator_id, registrable_domain)
);

CREATE INDEX IF NOT EXISTS idx_leads_state ON leads (operator_id, lifecycle_state);
CREATE INDEX IF NOT EXISTS idx_leads_tier ON leads (operator_id, icp_tier, icp_fit_score DESC);
CREATE INDEX IF NOT EXISTS idx_leads_latest_audit ON leads (latest_audit_id);

CREATE TABLE IF NOT EXISTS lead_contacts (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  full_name TEXT,
  first_name TEXT,
  role_title TEXT,
  email TEXT NOT NULL,
  email_type TEXT NOT NULL CHECK (email_type IN ('named_personal', 'role_inbox', 'generic_info')),
  verification_status TEXT NOT NULL CHECK (verification_status IN (
    'unverified', 'syntax_mx_ok', 'verified_deliverable', 'catch_all', 'risky', 'invalid'
  )),
  verification_provider TEXT,
  verified_at TEXT,
  source_url TEXT,
  linkedin_url TEXT,
  is_primary INTEGER NOT NULL DEFAULT 0,
  do_not_contact INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (lead_id, email)
);

CREATE INDEX IF NOT EXISTS idx_contacts_email ON lead_contacts (email);

CREATE TABLE IF NOT EXISTS audits (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  tier TEXT NOT NULL DEFAULT 'full_deep' CHECK (tier IN ('full_deep')),
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  schema_version TEXT NOT NULL DEFAULT '4.0.0',
  v2_health_score INTEGER,
  v3_health_score INTEGER,
  confidence TEXT CHECK (confidence IN ('high', 'medium', 'low')),
  archetype_id TEXT,
  top_competitor_domain TEXT,
  report_r2_key TEXT,
  evidence_summary_json TEXT,
  public_slug TEXT UNIQUE,
  microsite_enabled INTEGER NOT NULL DEFAULT 1,
  microsite_views_count INTEGER NOT NULL DEFAULT 0,
  microsite_last_viewed_at TEXT,
  delta_vs_previous_json TEXT,
  duration_ms INTEGER,
  reviewed_by_operator_at TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audits_lead ON audits (lead_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_artifacts (
  id TEXT PRIMARY KEY,
  audit_id TEXT NOT NULL REFERENCES audits(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN (
    'brief_pdf', 'brief_html', 'dossier_pdf', 'dossier_html',
    'desktop_hero', 'mobile_hero', 'desktop_annotated', 'mobile_annotated',
    'competitor1_desktop', 'competitor1_mobile', 'crop', 'full_json'
  )),
  r2_key TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  page_count INTEGER,
  overflow_count INTEGER DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_artifacts_audit ON audit_artifacts (audit_id, kind);

CREATE TABLE IF NOT EXISTS email_templates (
  id TEXT PRIMARY KEY,
  operator_id TEXT NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  archetype_filter TEXT,
  subject_template TEXT NOT NULL,
  body_text_template TEXT NOT NULL,
  body_html_template TEXT,
  include_tracking_pixel INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY,
  operator_id TEXT NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  oauth_connection_id TEXT NOT NULL REFERENCES oauth_connections(id),
  name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'active', 'paused', 'archived')),
  require_manual_review INTEGER NOT NULL DEFAULT 1,
  stop_on_reply INTEGER NOT NULL DEFAULT 1,
  stop_on_domain_reply INTEGER NOT NULL DEFAULT 1,
  stop_on_bounce INTEGER NOT NULL DEFAULT 1,
  track_opens INTEGER NOT NULL DEFAULT 0,
  track_microsite_clicks INTEGER NOT NULL DEFAULT 1,
  daily_limit INTEGER NOT NULL DEFAULT 25,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS campaign_steps (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  step_order INTEGER NOT NULL,
  delay_days INTEGER NOT NULL DEFAULT 0,
  reply_in_same_thread INTEGER NOT NULL DEFAULT 1,
  template_id TEXT NOT NULL REFERENCES email_templates(id),
  subject_override TEXT,
  UNIQUE (campaign_id, step_order)
);

CREATE TABLE IF NOT EXISTS outreach_emails (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  step_id TEXT NOT NULL REFERENCES campaign_steps(id),
  lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  contact_id TEXT NOT NULL REFERENCES lead_contacts(id) ON DELETE CASCADE,
  audit_id TEXT REFERENCES audits(id) ON DELETE SET NULL,
  oauth_connection_id TEXT NOT NULL REFERENCES oauth_connections(id),
  step_order INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN (
    'pending_approval', 'drafting', 'draft_created', 'sent',
    'skipped_halted', 'failed', 'bounced', 'draft_discarded'
  )),
  rendered_subject TEXT NOT NULL,
  rendered_text TEXT NOT NULL,
  rendered_html TEXT,
  tracking_token TEXT NOT NULL UNIQUE,
  gmail_draft_id TEXT,
  gmail_message_id TEXT,
  gmail_thread_id TEXT,
  rfc_message_id TEXT,
  scheduled_for TEXT,
  drafting_started_at TEXT,
  draft_created_at TEXT,
  sent_at TEXT,
  first_opened_at TEXT,
  last_opened_at TEXT,
  open_count INTEGER NOT NULL DEFAULT 0,
  human_likely_open_count INTEGER NOT NULL DEFAULT 0,
  replied_at TEXT,
  reply_classification TEXT CHECK (reply_classification IN (
    'positive', 'neutral', 'info_request', 'objection', 'not_now', 'ooo', 'negative', 'unsubscribe', 'bounce'
  )),
  reply_snippet TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_outreach_due ON outreach_emails (status, scheduled_for);
CREATE INDEX IF NOT EXISTS idx_outreach_drafting ON outreach_emails (status, drafting_started_at);
CREATE INDEX IF NOT EXISTS idx_outreach_thread ON outreach_emails (gmail_thread_id);
CREATE INDEX IF NOT EXISTS idx_outreach_lead ON outreach_emails (lead_id, step_order);

CREATE TABLE IF NOT EXISTS email_events (
  id TEXT PRIMARY KEY,
  outreach_email_id TEXT REFERENCES outreach_emails(id) ON DELETE CASCADE,
  lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  audit_id TEXT REFERENCES audits(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'draft_created', 'sent', 'pixel_preview_ignored',
    'pixel_open_likely_human', 'pixel_open_proxy_or_bot',
    'microsite_view', 'microsite_scroll_75', 'fix_snippet_copied',
    'pdf_downloaded', 'cta_booking_clicked', 'reply_received',
    'bounced', 'unsubscribed'
  )),
  user_agent TEXT,
  ip_hash TEXT,
  metadata_json TEXT,
  occurred_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_lead ON email_events (lead_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_type_time ON email_events (event_type, occurred_at);

CREATE TABLE IF NOT EXISTS suppression_list (
  id TEXT PRIMARY KEY,
  operator_id TEXT NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('email', 'domain')),
  value TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN (
    'unsubscribed', 'hard_bounce', 'negative_reply', 'manual_block', 'competitor_or_client'
  )),
  source_outreach_email_id TEXT REFERENCES outreach_emails(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  UNIQUE (operator_id, entry_type, value)
);

CREATE TABLE IF NOT EXISTS deals (
  id TEXT PRIMARY KEY,
  operator_id TEXT NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  primary_contact_id TEXT REFERENCES lead_contacts(id) ON DELETE SET NULL,
  attributed_campaign_id TEXT REFERENCES campaigns(id) ON DELETE SET NULL,
  stage TEXT NOT NULL CHECK (stage IN ('meeting_booked', 'proposal_sent', 'client_won', 'client_lost')),
  title TEXT NOT NULL,
  one_time_value_cents INTEGER NOT NULL DEFAULT 0,
  mrr_value_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'ZAR',
  meeting_at TEXT,
  proposal_sent_at TEXT,
  closed_at TEXT,
  loss_reason TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_deals_stage ON deals (operator_id, stage);

CREATE TABLE IF NOT EXISTS usage_quotas (
  month TEXT NOT NULL,
  operator_id TEXT NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  bright_data_serp INTEGER NOT NULL DEFAULT 0,
  serper_serp INTEGER NOT NULL DEFAULT 0,
  open_pagerank_domains INTEGER NOT NULL DEFAULT 0,
  pagespeed_calls INTEGER NOT NULL DEFAULT 0,
  gemini_calls INTEGER NOT NULL DEFAULT 0,
  audits_run INTEGER NOT NULL DEFAULT 0,
  emails_sent INTEGER NOT NULL DEFAULT 0,
  gh_actions_minutes_est INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (month, operator_id)
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  operator_id TEXT NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  lead_id TEXT REFERENCES leads(id) ON DELETE SET NULL,
  audit_id TEXT REFERENCES audits(id) ON DELETE SET NULL,
  job_type TEXT NOT NULL CHECK (job_type IN (
    'full_deep_audit', 'competitor_swap', 'recompile_pdfs', 'batch_import'
  )),
  runner TEXT NOT NULL CHECK (runner IN ('worker_inline', 'github_actions', 'local_cli')),
  status TEXT NOT NULL CHECK (status IN ('queued', 'dispatched', 'running', 'completed', 'failed', 'cancelled')),
  stage TEXT NOT NULL DEFAULT 'queued',
  message TEXT NOT NULL DEFAULT '',
  external_run_id TEXT,
  payload_json TEXT NOT NULL,
  events_json TEXT NOT NULL DEFAULT '[]',
  error_message TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  completed_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs (status, created_at DESC);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  operator_id TEXT NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN (
    'drafts_ready', 'reply_received', 'bounce', 'campaign_paused', 'reauth_needed', 'high_intent', 'unsent_draft_halt'
  )),
  lead_id TEXT REFERENCES leads(id) ON DELETE CASCADE,
  outreach_email_id TEXT REFERENCES outreach_emails(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  read_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notifications_unread ON notifications (operator_id, read_at, created_at DESC);
