import type {
  AuditRecord,
  EmailEventRecord,
  LeadContactRecord,
  LeadRecord,
  OutreachEmailRecord,
  StoragePorts,
} from "../core/ports/repositories.js";

export type KpiWindow = "7d" | "30d" | "90d" | "all";
export type KpiStatus = "healthy" | "warning" | "critical";

export interface KpiQuery {
  operatorId: string;
  window?: KpiWindow;
  campaignId?: string;
  now?: Date;
}

export interface KpiMetric {
  id: string;
  label: string;
  value: number;
  formatted: string;
  target: string;
  status: KpiStatus;
  reliability?: "low_proxy_caveat" | "high_first_party";
  action: string;
  numerator?: number;
  denominator?: number;
}

export interface SoloAgencyKpiReport {
  window: KpiWindow;
  generatedAt: string;
  metrics: KpiMetric[];
  summary: {
    leadsTotal: number;
    auditedCount: number;
    sentCount: number;
    bouncedCount: number;
    replyCount: number;
    positiveReplyCount: number;
    meetingsBooked: number;
    clientsWon: number;
    bookedMrrCents: number;
    oneTimeValueCents: number;
  };
}

function windowCutoffMs(window: KpiWindow, now: Date): number {
  if (window === "all") return 0;
  const days = window === "7d" ? 7 : window === "30d" ? 30 : 90;
  return now.getTime() - days * 86_400_000;
}

function pct(num: number, den: number): number {
  if (den <= 0) return 0;
  return Math.round((num / den) * 1000) / 10;
}

function groupByLeadId<T extends { leadId: string }>(items: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    let list = map.get(item.leadId);
    if (!list) {
      list = [];
      map.set(item.leadId, list);
    }
    list.push(item);
  }
  return map;
}

export async function computeSoloAgencyKpis(
  ports: StoragePorts,
  query: KpiQuery,
): Promise<SoloAgencyKpiReport> {
  const window: KpiWindow = query.window ?? "30d";
  const now = query.now ?? new Date();
  const cutoff = windowCutoffMs(window, now);
  const monthKey = now.toISOString().slice(0, 7);

  // O(1) batched operator-scoped queries (zero N+1 per-lead queries)
  const [leads, deals, quota, latestAudits, allContacts, outreachRows, eventRows] =
    await Promise.all([
      ports.leads.listByOperator(query.operatorId),
      ports.deals.listByOperator(query.operatorId),
      ports.quotas.get(query.operatorId, monthKey),
      ports.audits.listLatestByOperator(query.operatorId),
      ports.leads.listContactsByOperator(query.operatorId),
      ports.outreach.listOutreachByOperator(query.operatorId, 1000),
      ports.outreach.listEventsByOperator(query.operatorId, 1000),
    ]);

  const inWindow = (iso: string | null | undefined): boolean =>
    !cutoff || (Boolean(iso) && new Date(iso!).getTime() >= cutoff);

  const windowLeads = leads.filter((l) => inWindow(l.createdAt));

  const auditsByLead = groupByLeadId<AuditRecord>(latestAudits);
  const contactsByLead = groupByLeadId<LeadContactRecord>(allContacts);
  const eventsByLead = groupByLeadId<EmailEventRecord>(eventRows);

  let auditedCompleted = 0;
  let auditedTotal = 0;
  let leadsWithVerifiedContact = 0;
  const micrositeEngagedLeadIds = new Set<string>();

  for (const lead of windowLeads) {
    const audits = auditsByLead.get(lead.id) ?? [];
    for (const a of audits) {
      if (a.status === "completed") auditedCompleted += 1;
      if (a.status === "completed" || a.status === "failed") auditedTotal += 1;
    }

    const contacts = contactsByLead.get(lead.id) ?? [];
    if (
      contacts.some(
        (c) =>
          !c.doNotContact &&
          (c.verificationStatus === "verified_deliverable" ||
            c.verificationStatus === "syntax_mx_ok"),
      )
    ) {
      leadsWithVerifiedContact += 1;
    }

    const events = eventsByLead.get(lead.id) ?? [];
    if (
      events.some(
        (ev: EmailEventRecord) =>
          inWindow(ev.occurredAt) &&
          (ev.eventType === "microsite_view" ||
            ev.eventType === "microsite_scroll_75" ||
            ev.eventType === "fix_snippet_copied" ||
            ev.eventType === "pdf_downloaded" ||
            ev.eventType === "cta_booking_clicked"),
      )
    ) {
      micrositeEngagedLeadIds.add(lead.id);
    }
  }

  const filterEmail = (e: OutreachEmailRecord) =>
    (!query.campaignId || e.campaignId === query.campaignId) && inWindow(e.sentAt ?? e.updatedAt);

  const sentRows = outreachRows.filter((e) => e.status === "sent");
  const bouncedRows = outreachRows.filter((e) => e.status === "bounced");
  const draftCreatedRows = outreachRows.filter((e) => e.status === "draft_created");

  const sentInWindow = sentRows.filter(filterEmail);
  const bouncedInWindow = bouncedRows.filter(filterEmail);
  const totalAttempted = sentInWindow.length + bouncedInWindow.length;

  const humanLikelyOpens = sentInWindow.filter((e) => e.humanLikelyOpenCount > 0).length;
  const replies = sentInWindow.filter(
    (e) => Boolean(e.repliedAt) && e.replyClassification !== "ooo" && e.replyClassification !== "bounce",
  );
  const positiveReplies = replies.filter(
    (e) => e.replyClassification === "positive" || e.replyClassification === "info_request",
  );

  const windowDeals = deals.filter(
    (d) => (!query.campaignId || d.attributedCampaignId === query.campaignId) && inWindow(d.createdAt),
  );
  const dealBookedLeadIds = new Set(
    windowDeals
      .filter((d) => d.stage === "meeting_booked" || d.stage === "proposal_sent" || d.stage === "client_won")
      .map((d) => d.leadId),
  );
  const tallySubmittedLeadIds = new Set(
    windowLeads
      .filter((l) => l.lifecycleState === "tally_submitted" && !dealBookedLeadIds.has(l.id))
      .map((l) => l.id),
  );
  const meetingsBooked = dealBookedLeadIds.size + tallySubmittedLeadIds.size;
  const wonDeals = windowDeals.filter((d) => d.stage === "client_won");
  const bookedMrrCents = wonDeals.reduce((sum, d) => sum + (d.mrrValueCents || 0), 0);
  const oneTimeValueCents = wonDeals.reduce((sum, d) => sum + (d.oneTimeValueCents || 0), 0);

  const qualifiedLeads = windowLeads.filter(
    (l: LeadRecord) => l.icpTier === "hot" || l.icpTier === "warm",
  ).length;
  const auditedLeadsCount = windowLeads.filter((l) => Boolean(l.latestAuditId)).length;

  const auditSuccessRate = pct(auditedCompleted, auditedTotal);
  const qualRate = pct(qualifiedLeads, auditedLeadsCount);
  const contactVerifyRate = pct(leadsWithVerifiedContact, windowLeads.length);
  const bounceRate = pct(bouncedInWindow.length, totalAttempted);
  const openRate = pct(humanLikelyOpens, sentInWindow.length);
  const micrositeRate = pct(
    micrositeEngagedLeadIds.size,
    Math.max(sentInWindow.length, auditedLeadsCount),
  );
  const replyRate = pct(replies.length, sentInWindow.length);
  const positiveReplyRate = pct(positiveReplies.length, sentInWindow.length);
  const meetingRate = pct(meetingsBooked, positiveReplies.length);
  const closeRate = pct(wonDeals.length, Math.max(meetingsBooked, windowDeals.length));

  const maxBurnRatio = Math.max(
    quota.brightDataSerp / 5000,
    quota.serperSerp / 2500,
    quota.ghActionsMinutesEst / 2000,
    quota.emailsSent / 600,
  );
  const maxBurnPct = Math.round(maxBurnRatio * 1000) / 10;

  const metrics: KpiMetric[] = [
    {
      id: "audits_success_rate",
      label: "Audits Run & Success Rate",
      value: auditSuccessRate,
      formatted: `${auditSuccessRate}%`,
      target: ">= 90%",
      status:
        auditedTotal === 0 || auditSuccessRate >= 90
          ? "healthy"
          : auditSuccessRate >= 75
            ? "warning"
            : "critical",
      action:
        auditSuccessRate < 90 && auditedTotal > 0
          ? "Check failed audits for WAF blocks and run npm run worker:poll."
          : "Pipeline healthy.",
      numerator: auditedCompleted,
      denominator: auditedTotal,
    },
    {
      id: "lead_qualification_rate",
      label: "Lead Qualification Rate (Hot + Warm)",
      value: qualRate,
      formatted: `${qualRate}%`,
      target: "30-50%",
      status:
        auditedLeadsCount === 0 || qualRate >= 30
          ? "healthy"
          : qualRate >= 15
            ? "warning"
            : "critical",
      action:
        qualRate < 30 && auditedLeadsCount > 0
          ? "Tighten ICP vertical/keyword targeting before batch import."
          : "Qualification on target.",
      numerator: qualifiedLeads,
      denominator: auditedLeadsCount,
    },
    {
      id: "contact_verification_rate",
      label: "Contact Verification Rate",
      value: contactVerifyRate,
      formatted: `${contactVerifyRate}%`,
      target: ">= 75%",
      status:
        windowLeads.length === 0 || contactVerifyRate >= 75
          ? "healthy"
          : contactVerifyRate >= 50
            ? "warning"
            : "critical",
      action:
        contactVerifyRate < 75 && windowLeads.length > 0
          ? "Run contact discovery/verification on leads missing personal emails."
          : "Contact coverage healthy.",
      numerator: leadsWithVerifiedContact,
      denominator: windowLeads.length,
    },
    {
      id: "delivery_bounce_rate",
      label: "Delivery & Bounce Rate (Stop-Loss)",
      value: bounceRate,
      formatted: `${bounceRate}%`,
      target: "< 2.0%",
      status: bounceRate >= 2.5 ? "critical" : bounceRate >= 2.0 ? "warning" : "healthy",
      action:
        bounceRate >= 2.5
          ? "Stop-loss threshold reached; verify domain list and SPF/DMARC."
          : "Deliverability healthy.",
      numerator: bouncedInWindow.length,
      denominator: totalAttempted,
    },
    {
      id: "directional_open_rate",
      label: "Directional Open Rate",
      value: openRate,
      formatted: `${openRate}%`,
      target: "Directional only",
      status: "healthy",
      reliability: "low_proxy_caveat",
      action:
        "Treat as directional signal only; prioritize 1st-party microsite clicks and replies.",
      numerator: humanLikelyOpens,
      denominator: sentInWindow.length,
    },
    {
      id: "microsite_engagement_rate",
      label: "1st-Party Microsite View & Click Rate",
      value: micrositeRate,
      formatted: `${micrositeRate}%`,
      target: ">= 8-15%",
      status: micrositeRate >= 8 ? "healthy" : sentInWindow.length === 0 ? "healthy" : "warning",
      reliability: "high_first_party",
      action:
        micrositeRate < 8 && sentInWindow.length > 0
          ? "Sharpen Email 1 CTA linking to the 1-click Fix Pack."
          : "Strong 1st-party engagement.",
      numerator: micrositeEngagedLeadIds.size,
      denominator: Math.max(sentInWindow.length, auditedLeadsCount),
    },
    {
      id: "reply_rate",
      label: "Reply Rate",
      value: replyRate,
      formatted: `${replyRate}%`,
      target: "4-10%",
      status:
        sentInWindow.length === 0 || replyRate >= 4
          ? "healthy"
          : replyRate >= 2
            ? "warning"
            : "critical",
      action:
        replyRate < 4 && sentInWindow.length > 0
          ? "Review Email 1 subject lines and opening hook specificity."
          : "Reply velocity healthy.",
      numerator: replies.length,
      denominator: sentInWindow.length,
    },
    {
      id: "positive_reply_rate",
      label: "Positive Reply Rate",
      value: positiveReplyRate,
      formatted: `${positiveReplyRate}%`,
      target: "1.5-4.0%",
      status:
        sentInWindow.length === 0 || positiveReplyRate >= 1.5 ? "healthy" : "warning",
      action:
        positiveReplyRate < 1.5 && sentInWindow.length > 0
          ? "Focus outreach on Hot ICP leads with concrete revenue leaks."
          : "Positive reply rate on target.",
      numerator: positiveReplies.length,
      denominator: sentInWindow.length,
    },
    {
      id: "meeting_booked_rate",
      label: "Meeting Booked Rate",
      value: meetingRate,
      formatted: `${meetingRate}%`,
      target: ">= 50% of positive",
      status: positiveReplies.length === 0 || meetingRate >= 50 ? "healthy" : "warning",
      action:
        meetingRate < 50 && positiveReplies.length > 0
          ? "Follow up within 2h on positive replies with direct Calendly link."
          : "Booking conversion healthy.",
      numerator: meetingsBooked,
      denominator: positiveReplies.length,
    },
    {
      id: "close_rate_and_mrr",
      label: "Close Rate & Booked MRR",
      value: closeRate,
      formatted: `${closeRate}% ($${(bookedMrrCents / 100).toFixed(0)} MRR)`,
      target: ">= 20% close",
      status: wonDeals.length > 0 || meetingsBooked === 0 ? "healthy" : "warning",
      action:
        wonDeals.length === 0 && meetingsBooked > 0
          ? "Send tailored 8-page Dossier before discovery calls."
          : "Pipeline converting.",
      numerator: wonDeals.length,
      denominator: Math.max(meetingsBooked, windowDeals.length),
    },
    {
      id: "free_tier_quota_burn",
      label: "Free-Tier Quota Burn",
      value: maxBurnPct,
      formatted: `${maxBurnPct}% peak`,
      target: "< 80% monthly",
      status: maxBurnPct >= 90 ? "critical" : maxBurnPct >= 75 ? "warning" : "healthy",
      action: `SERP ${quota.brightDataSerp}/5000, Serper ${quota.serperSerp}/2500, Actions ${quota.ghActionsMinutesEst}/2000m, Drafts ${draftCreatedRows.length + sentInWindow.length}.`,
    },
  ];

  return {
    window,
    generatedAt: now.toISOString(),
    metrics,
    summary: {
      leadsTotal: windowLeads.length,
      auditedCount: auditedLeadsCount,
      sentCount: sentInWindow.length,
      bouncedCount: bouncedInWindow.length,
      replyCount: replies.length,
      positiveReplyCount: positiveReplies.length,
      meetingsBooked,
      clientsWon: wonDeals.length,
      bookedMrrCents,
      oneTimeValueCents,
    },
  };
}
