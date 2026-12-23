import type { ContactEmailType, ContactVerificationStatus } from "../../modules/contact-parser.js";
import type { IcpTier } from "../../scoring/icp-fit.js";
import type { BusinessScope } from "../../serp/types.js";

export type LeadLifecycleState =
  | "new"
  | "queued_for_audit"
  | "rejected"
  | "audited"
  | "ready_for_outreach"
  | "in_sequence"
  | "replied_positive"
  | "replied_neutral"
  | "replied_negative"
  | "bounced"
  | "unsubscribed"
  | "tally_submitted"
  | "meeting_booked"
  | "proposal_sent"
  | "client_won"
  | "client_lost"
  | "nurture";

export type OutreachEmailStatus =
  | "pending_approval"
  | "drafting"
  | "draft_created"
  | "sent"
  | "skipped_halted"
  | "failed"
  | "bounced"
  | "draft_discarded";

export type ReplyClassification =
  | "positive"
  | "neutral"
  | "info_request"
  | "objection"
  | "not_now"
  | "ooo"
  | "negative"
  | "unsubscribe"
  | "bounce";

export type EmailEventType =
  | "draft_created"
  | "sent"
  | "pixel_preview_ignored"
  | "pixel_open_likely_human"
  | "pixel_open_proxy_or_bot"
  | "microsite_view"
  | "microsite_scroll_75"
  | "fix_snippet_copied"
  | "pdf_downloaded"
  | "cta_booking_clicked"
  | "reply_received"
  | "bounced"
  | "unsubscribed";

export type DealStage = "meeting_booked" | "proposal_sent" | "client_won" | "client_lost";
export type JobType =
  | "full_deep_audit"
  | "competitor_swap"
  | "recompile_pdfs"
  | "batch_import";
export type JobRunner = "worker_inline" | "github_actions" | "local_cli";
export type JobStatus = "queued" | "dispatched" | "running" | "completed" | "failed" | "cancelled";
export type NotificationKind =
  | "drafts_ready"
  | "reply_received"
  | "bounce"
  | "campaign_paused"
  | "reauth_needed"
  | "high_intent"
  | "unsent_draft_halt";

export interface OperatorRecord {
  id: string;
  email: string;
  displayName: string;
  agencyName: string;
  agencyTagline: string | null;
  agencyWebsite: string | null;
  agencyPhone: string | null;
  physicalPostalAddress: string;
  bookingLink: string | null;
  accentColor: string;
  primaryDark: string;
  logoR2Key: string | null;
  dailySendCap: number;
  sendWindowStartUtc: string;
  sendWindowEndUtc: string;
  timezone: string;
  createdAt: string;
  updatedAt: string;
}

export interface OAuthConnectionRecord {
  id: string;
  operatorId: string;
  provider: "gmail";
  senderEmail: string;
  senderName: string;
  accountType: "gmail_consumer" | "google_workspace";
  scopes: string[];
  accessTokenEnc: string;
  refreshTokenEnc: string;
  tokenExpiresAt: string;
  gmailHistoryId: string | null;
  lastSyncedAt: string | null;
  status: "connected" | "expired_needs_reauth" | "revoked" | "error";
  dailySentCount: number;
  dailySentResetDate: string;
  createdAt: string;
  updatedAt: string;
}

export interface LeadRecord {
  id: string;
  operatorId: string;
  registrableDomain: string;
  normalizedUrl: string;
  companyName: string | null;
  industryVertical: string | null;
  targetKeyword: string | null;
  city: string | null;
  country: string;
  businessScope: BusinessScope;
  sourceType: "manual" | "csv_import" | "serp_prospecting" | "inbound";
  sourceUrl: string | null;
  lifecycleState: LeadLifecycleState;
  icpFitScore: number | null;
  icpTier: IcpTier | null;
  latestAuditId: string | null;
  latestHealthScore: number | null;
  latestArchetypeId: string | null;
  ownerNotes: string;
  tagsJson: string;
  lastContactedAt: string | null;
  lastRepliedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LeadContactRecord {
  id: string;
  leadId: string;
  fullName: string | null;
  firstName: string | null;
  roleTitle: string | null;
  email: string;
  emailType: ContactEmailType;
  verificationStatus: ContactVerificationStatus;
  verificationProvider: string | null;
  verifiedAt: string | null;
  sourceUrl: string | null;
  linkedinUrl: string | null;
  isPrimary: boolean;
  doNotContact: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AuditRecord {
  id: string;
  leadId: string;
  tier: "full_deep";
  status: "queued" | "running" | "completed" | "failed";
  schemaVersion: string;
  v2HealthScore: number | null;
  v3HealthScore: number | null;
  confidence: "high" | "medium" | "low" | null;
  archetypeId: string | null;
  topCompetitorDomain: string | null;
  reportR2Key: string | null;
  evidenceSummaryJson: string | null;
  publicSlug: string | null;
  micrositeEnabled: boolean;
  micrositeViewsCount: number;
  micrositeLastViewedAt: string | null;
  deltaVsPreviousJson: string | null;
  durationMs: number | null;
  reviewedByOperatorAt: string | null;
  createdAt: string;
  completedAt: string;
}

export interface AuditArtifactRecord {
  id: string;
  auditId: string;
  kind:
    | "brief_pdf"
    | "brief_html"
    | "dossier_pdf"
    | "dossier_html"
    | "desktop_hero"
    | "mobile_hero"
    | "desktop_annotated"
    | "mobile_annotated"
    | "competitor1_desktop"
    | "competitor1_mobile"
    | "crop"
    | "full_json";
  r2Key: string;
  mimeType: string;
  sizeBytes: number;
  pageCount: number | null;
  overflowCount: number;
  createdAt: string;
}

export interface EmailTemplateRecord {
  id: string;
  operatorId: string;
  name: string;
  archetypeFilter: string | null;
  subjectTemplate: string;
  bodyTextTemplate: string;
  bodyHtmlTemplate: string | null;
  includeTrackingPixel: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CampaignRecord {
  id: string;
  operatorId: string;
  oauthConnectionId: string;
  name: string;
  status: "draft" | "active" | "paused" | "archived";
  requireManualReview: boolean;
  stopOnReply: boolean;
  stopOnDomainReply: boolean;
  stopOnBounce: boolean;
  trackOpens: boolean;
  trackMicrositeClicks: boolean;
  dailyLimit: number;
  createdAt: string;
  updatedAt: string;
}

export interface CampaignStepRecord {
  id: string;
  campaignId: string;
  stepOrder: number;
  delayDays: number;
  replyInSameThread: boolean;
  templateId: string;
  subjectOverride: string | null;
}

export interface OutreachEmailRecord {
  id: string;
  campaignId: string;
  stepId: string;
  leadId: string;
  contactId: string;
  auditId: string | null;
  oauthConnectionId: string;
  stepOrder: number;
  status: OutreachEmailStatus;
  renderedSubject: string;
  renderedText: string;
  renderedHtml: string | null;
  trackingToken: string;
  gmailDraftId: string | null;
  gmailMessageId: string | null;
  gmailThreadId: string | null;
  rfcMessageId: string | null;
  scheduledFor: string | null;
  draftingStartedAt: string | null;
  draftCreatedAt: string | null;
  sentAt: string | null;
  firstOpenedAt: string | null;
  lastOpenedAt: string | null;
  openCount: number;
  humanLikelyOpenCount: number;
  repliedAt: string | null;
  replyClassification: ReplyClassification | null;
  replySnippet: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EmailEventRecord {
  id: string;
  outreachEmailId: string | null;
  leadId: string;
  auditId: string | null;
  eventType: EmailEventType;
  userAgent: string | null;
  ipHash: string | null;
  metadataJson: string | null;
  occurredAt: string;
}

export interface SuppressionRecord {
  id: string;
  operatorId: string;
  entryType: "email" | "domain";
  value: string;
  reason: "unsubscribed" | "hard_bounce" | "negative_reply" | "manual_block" | "competitor_or_client";
  sourceOutreachEmailId: string | null;
  createdAt: string;
}

export interface DealRecord {
  id: string;
  operatorId: string;
  leadId: string;
  primaryContactId: string | null;
  attributedCampaignId: string | null;
  stage: DealStage;
  title: string;
  oneTimeValueCents: number;
  mrrValueCents: number;
  currency: string;
  meetingAt: string | null;
  proposalSentAt: string | null;
  closedAt: string | null;
  lossReason: string | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface UsageQuotaRecord {
  month: string;
  operatorId: string;
  brightDataSerp: number;
  serperSerp: number;
  openPageRankDomains: number;
  pagespeedCalls: number;
  geminiCalls: number;
  auditsRun: number;
  emailsSent: number;
  ghActionsMinutesEst: number;
  updatedAt: string;
}

export interface JobRecord {
  id: string;
  operatorId: string;
  leadId: string | null;
  auditId: string | null;
  jobType: JobType;
  runner: JobRunner;
  status: JobStatus;
  stage: string;
  message: string;
  externalRunId: string | null;
  payloadJson: string;
  eventsJson: string;
  errorMessage: string | null;
  heartbeatAt: string | null;
  leaseExpiresAt: string | null;
  attemptCount: number;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
}

export interface NotificationRecord {
  id: string;
  operatorId: string;
  kind: NotificationKind;
  leadId: string | null;
  outreachEmailId: string | null;
  message: string;
  readAt: string | null;
  createdAt: string;
}

export interface ArtifactStore {
  put(key: string, data: Uint8Array | string, contentType: string): Promise<{ sizeBytes: number }>;
  get(key: string): Promise<{ data: Uint8Array; contentType?: string } | null>;
  getStream?(
    key: string,
  ): Promise<{ body: ReadableStream; contentType?: string; size?: number } | null>;
  deletePrefix(prefix: string): Promise<void>;
}

export interface StoragePorts {
  operators: {
    ensureDefaultOperator(email: string, displayName?: string): Promise<OperatorRecord>;
    getById(id: string): Promise<OperatorRecord | null>;
    update(id: string, patch: Partial<OperatorRecord>): Promise<OperatorRecord>;
  };
  oauth: {
    upsertConnection(input: {
      operatorId: string;
      provider: "gmail";
      senderEmail: string;
      senderName: string;
      accountType: "gmail_consumer" | "google_workspace";
      scopes: string[];
      accessTokenEnc: string;
      refreshTokenEnc: string;
      tokenExpiresAt: string;
      gmailHistoryId?: string | null;
      status?: OAuthConnectionRecord["status"];
      dailySentResetDate: string;
    }): Promise<OAuthConnectionRecord>;
    getById(id: string): Promise<OAuthConnectionRecord | null>;
    listByOperator(operatorId: string): Promise<OAuthConnectionRecord[]>;
    update(id: string, patch: Partial<OAuthConnectionRecord>): Promise<void>;
  };
  leads: {
    upsertByDomain(
      operatorId: string,
      input: {
        registrableDomain: string;
        normalizedUrl: string;
        companyName?: string | null;
        industryVertical?: string | null;
        targetKeyword?: string | null;
        city?: string | null;
        country?: string;
        businessScope?: BusinessScope;
        sourceType: LeadRecord["sourceType"];
        sourceUrl?: string | null;
      },
    ): Promise<LeadRecord>;
    getById(id: string): Promise<LeadRecord | null>;
    getByDomain(operatorId: string, registrableDomain: string): Promise<LeadRecord | null>;
    listByOperator(
      operatorId: string,
      filter?: {
        lifecycleState?: LeadLifecycleState;
        icpTier?: IcpTier;
        q?: string;
        limit?: number;
        offset?: number;
      },
    ): Promise<LeadRecord[]>;
    countByOperator(operatorId: string): Promise<number>;
    update(id: string, patch: Partial<LeadRecord>): Promise<LeadRecord>;
    delete(id: string): Promise<void>;
    resetAll(operatorId: string): Promise<void>;
    setLatestAudit(leadId: string, auditId: string, healthScore: number | null, archetypeId: string | null): Promise<void>;
    addContact(input: {
      leadId: string;
      fullName?: string | null;
      firstName?: string | null;
      roleTitle?: string | null;
      email: string;
      emailType: ContactEmailType;
      verificationStatus?: ContactVerificationStatus;
      verificationProvider?: string | null;
      sourceUrl?: string | null;
      linkedinUrl?: string | null;
      isPrimary?: boolean;
    }): Promise<LeadContactRecord>;
    listContacts(leadId: string): Promise<LeadContactRecord[]>;
    listContactsByOperator(operatorId: string): Promise<LeadContactRecord[]>;
    updateContact(contactId: string, patch: Partial<LeadContactRecord>): Promise<void>;
  };
  audits: {
    create(input: {
      leadId: string;
      tier: "full_deep";
      status: AuditRecord["status"];
      v2HealthScore?: number | null;
      v3HealthScore?: number | null;
      confidence?: AuditRecord["confidence"];
      archetypeId?: string | null;
      topCompetitorDomain?: string | null;
      reportR2Key?: string | null;
      evidenceSummaryJson?: string | null;
      publicSlug?: string | null;
      deltaVsPreviousJson?: string | null;
      durationMs?: number | null;
    }): Promise<AuditRecord>;
    getById(id: string): Promise<AuditRecord | null>;
    getBySlug(slug: string): Promise<AuditRecord | null>;
    listByLead(leadId: string): Promise<AuditRecord[]>;
    listLatestByOperator(
      operatorId: string,
      options?: { limit?: number; offset?: number },
    ): Promise<AuditRecord[]>;
    update(id: string, patch: Partial<AuditRecord>): Promise<void>;
    patchEvidenceSummary(
      auditId: string,
      patch: Record<string, unknown>,
    ): Promise<AuditRecord | null>;
    markReviewed(id: string): Promise<void>;
    recordArtifact(input: Omit<AuditArtifactRecord, "id" | "createdAt">): Promise<AuditArtifactRecord>;
    listArtifacts(auditId: string): Promise<AuditArtifactRecord[]>;
    listArtifactsByAuditIds(auditIds: string[]): Promise<Record<string, AuditArtifactRecord[]>>;
    backfillFromOutputDir(outputDir?: string): Promise<number>;
  };
  outreach: {
    createTemplate(input: {
      operatorId: string;
      name: string;
      archetypeFilter?: string | null;
      subjectTemplate: string;
      bodyTextTemplate: string;
      bodyHtmlTemplate?: string | null;
      includeTrackingPixel?: boolean;
    }): Promise<EmailTemplateRecord>;
    listTemplates(operatorId: string): Promise<EmailTemplateRecord[]>;
    getTemplate(id: string): Promise<EmailTemplateRecord | null>;
    updateTemplate(id: string, patch: Partial<EmailTemplateRecord>): Promise<void>;
    deleteTemplate(id: string): Promise<void>;
    createCampaign(input: {
      operatorId: string;
      oauthConnectionId: string;
      name: string;
      dailyLimit?: number;
      trackOpens?: boolean;
    }): Promise<CampaignRecord>;
    listCampaigns(operatorId: string): Promise<CampaignRecord[]>;
    getCampaign(id: string): Promise<CampaignRecord | null>;
    updateCampaign(id: string, patch: Partial<CampaignRecord>): Promise<void>;
    addCampaignStep(input: {
      campaignId: string;
      stepOrder: number;
      delayDays: number;
      templateId: string;
      replyInSameThread?: boolean;
      subjectOverride?: string | null;
    }): Promise<CampaignStepRecord>;
    listCampaignSteps(campaignId: string): Promise<CampaignStepRecord[]>;
    createOutreachEmail(input: {
      campaignId: string;
      stepId: string;
      leadId: string;
      contactId: string;
      auditId?: string | null;
      oauthConnectionId: string;
      stepOrder: number;
      status: OutreachEmailStatus;
      renderedSubject: string;
      renderedText: string;
      renderedHtml?: string | null;
      trackingToken: string;
      rfcMessageId?: string | null;
      scheduledFor?: string | null;
    }): Promise<OutreachEmailRecord>;
    getOutreachEmail(id: string): Promise<OutreachEmailRecord | null>;
    getByTrackingToken(token: string): Promise<OutreachEmailRecord | null>;
    listOutreachByLead(leadId: string): Promise<OutreachEmailRecord[]>;
    listOutreachByOperator(operatorId: string, limit?: number): Promise<OutreachEmailRecord[]>;
    listByStatus(status: OutreachEmailStatus, limit?: number): Promise<OutreachEmailRecord[]>;
    listByStatusForOperator(
      operatorId: string,
      status: OutreachEmailStatus,
      limit?: number,
    ): Promise<OutreachEmailRecord[]>;
    listSentByConnectionRecent(
      oauthConnectionId: string,
      limit?: number,
    ): Promise<OutreachEmailRecord[]>;
    updateOutreachEmail(id: string, patch: Partial<OutreachEmailRecord>): Promise<void>;
    claimEmailForDrafting(id: string, nowIso: string): Promise<boolean>;
    haltLeadPendingEmails(leadId: string, contactId?: string): Promise<number>;
    recordEvent(input: Omit<EmailEventRecord, "id" | "occurredAt"> & { occurredAt?: string }): Promise<EmailEventRecord>;
    listEventsByLead(leadId: string): Promise<EmailEventRecord[]>;
    listEventsByOperator(operatorId: string, limit?: number): Promise<EmailEventRecord[]>;
  };
  suppression: {
    add(
      operatorId: string,
      input: {
        entryType: "email" | "domain";
        value: string;
        reason: SuppressionRecord["reason"];
        sourceOutreachEmailId?: string | null;
      },
    ): Promise<SuppressionRecord>;
    isSuppressed(operatorId: string, email: string, domain: string): Promise<boolean>;
    list(operatorId: string, options?: { limit?: number; offset?: number }): Promise<SuppressionRecord[]>;
    remove(operatorId: string, id: string): Promise<void>;
  };
  deals: {
    create(input: {
      operatorId: string;
      leadId: string;
      primaryContactId?: string | null;
      attributedCampaignId?: string | null;
      stage?: DealStage;
      title: string;
      oneTimeValueCents?: number;
      mrrValueCents?: number;
      currency?: string;
      meetingAt?: string | null;
      notes?: string;
    }): Promise<DealRecord>;
    listByOperator(
      operatorId: string,
      options?: { limit?: number; offset?: number },
    ): Promise<DealRecord[]>;
    update(id: string, patch: Partial<DealRecord>): Promise<DealRecord>;
  };
  quotas: {
    increment(operatorId: string, month: string, field: keyof Omit<UsageQuotaRecord, "month" | "operatorId" | "updatedAt">, amount?: number): Promise<void>;
    get(operatorId: string, month: string): Promise<UsageQuotaRecord>;
  };
  jobs: {
    create(input: {
      operatorId: string;
      leadId?: string | null;
      auditId?: string | null;
      jobType: JobType;
      runner: JobRunner;
      payloadJson: string;
    }): Promise<JobRecord>;
    getById(id: string): Promise<JobRecord | null>;
    listRecent(operatorId: string, limit?: number): Promise<JobRecord[]>;
    update(id: string, patch: Partial<JobRecord>): Promise<void>;
    claimLease(jobId: string, nowIso: string, leaseExpiresAt: string): Promise<JobRecord | null>;
    heartbeat(jobId: string, nowIso: string, leaseExpiresAt: string): Promise<boolean>;
    reclaimStaleRunningJobs(
      nowIso: string,
      maxAttempts?: number,
    ): Promise<{ requeued: number; failed: number }>;
  };
  notifications: {
    create(input: Omit<NotificationRecord, "id" | "readAt" | "createdAt">): Promise<NotificationRecord>;
    createIfNotRecent(
      input: Omit<NotificationRecord, "id" | "readAt" | "createdAt">,
      windowHours?: number,
    ): Promise<NotificationRecord | null>;
    listUnread(
      operatorId: string,
      options?: { limit?: number; offset?: number },
    ): Promise<NotificationRecord[]>;
    markRead(id: string): Promise<void>;
  };
  artifacts: ArtifactStore;
  close?(): Promise<void>;
}
