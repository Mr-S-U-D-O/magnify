import { computeAuditDeltaFromSummary } from "../analysis/audit-delta.js";
import { resolveEffectiveSpeedProfile } from "../analysis/speed-waterfall.js";
import type { AuditRecord, LeadRecord, StoragePorts } from "../core/ports/repositories.js";
import { transitionLeadState } from "../core/lifecycle/lead-state-machine.js";
import type { BusinessScope, CompetitorSelectionResult, TargetQueryInfo } from "../serp/types.js";
import type { Stage1AuditReport, V3HealthScoreBreakdown, DecisionEngineResult } from "../types/audit.js";

export interface CompetitorMatrixRowLike {
  domain: string;
  role: string;
  googleRank: number | null;
  mobilePerformance?: { value?: number | null; display?: string } | null;
  mobileLcp?: { value?: string | null; display?: string } | null;
  openPageRank?: { value?: number | null; display?: string } | null;
  securityGrade?: { value?: string | null; display?: string } | null;
  dmarcStatus?: { value?: string | null; display?: string } | null;
  hasLocalOrOrgSchema?: { value?: boolean | null; display?: string } | null;
}

export interface PageGapItemLike {
  topicLabel: string;
  category?: string;
  priority?: string;
  competitorExamples?: Array<{ domain: string; path: string }>;
}
import {
  classifyEmailType,
  extractPhonesFromHtml,
  type DiscoveredContact,
} from "../modules/contact-parser.js";
import { DEFAULT_PROMPTS } from "../prompts/default-prompts.js";
import { computeIcpFitFromReport } from "../scoring/icp-fit.js";
import { newToken } from "../utils/id.js";
import { generateOutreachEmailPair } from "./ai-email-writer.js";
import {
  getCrmOutreachFromAudit,
  parseEvidenceSummary,
  type AiCrmFields,
  type CrmOutreachState,
} from "./crm-outreach-state.js";

export interface FullAuditReportLike {
  stage1: Stage1AuditReport;
  stage2?: {
    query?: Partial<TargetQueryInfo> & {
      primaryQuery?: string;
      city?: string;
      country?: string;
      businessScope?: BusinessScope;
    };
    selection?: Partial<CompetitorSelectionResult>;
    brandReputation?: {
      data?: {
        prospectGbp?: {
          found?: boolean;
          title?: string | null;
          rating?: number | null;
          reviewCount?: number | null;
          phone?: string | null;
        } | null;
        peopleAlsoAsk?: Array<{ question: string }>;
        relatedSearches?: string[];
      } | null;
    };
  };
  stage3?: {
    matrix?: CompetitorMatrixRowLike[];
    pageGapDiff?: { gaps?: PageGapItemLike[] };
  };
  v3HealthScore?: V3HealthScoreBreakdown;
  decisionEngine?: DecisionEngineResult;
  stage4?: {
    bundle?: {
      v3?: {
        clientDisplayName?: string;
        outreachSnippets?: { revenueLeakSummary: string; quickWinFixTitle: string };
      };
    };
    narrative?: {
      headline?: string;
      biggestCompetitiveGap?: string;
      quickSummaryBullets?: string[];
    };
    dualNarrative?: {
      brief?: {
        coverHeadline?: string;
        brandSnapshot?: string;
        executiveVerdict?: string;
        dossierBridgeTeaser?: string;
        topThreeFixes?: Array<{
          title: string;
          effort: string;
          whatWeFound: string;
          whyItMatters: string;
          steps: string[];
        }>;
      };
      dossier?: {
        executiveSummary?: string;
        keyTakeaways?: string[];
        uxTeardownNarrative?: string;
        speedNarrative?: string;
        onlineActivityNarrative?: string;
        competitorShowdownNarrative?: string;
        technicalAndAiNarrative?: string;
        buyerDemandNarrative?: string;
        roadmapIntro?: string;
        roadmapFixes?: Array<{
          priority?: string;
          roadmapPhase?: string;
          effort: string;
          title: string;
          whatWeFound: string;
          whyItMatters: string;
          steps: string[];
          copyPasteSnippet?: string;
        }>;
      };
    };
  };
}

export type { AiCrmFields };

export {
  getCrmOutreachFromAudit,
  parseEvidenceSummary,
  updateAuditCrmOutreach,
  type CrmOutreachState,
  type SheetEmailDraft,
  type SheetEmailStatus,
} from "./crm-outreach-state.js";

function readProcessEnv(key: string): string | undefined {
  return typeof process !== "undefined" ? process.env?.[key] : undefined;
}

function resolveOperatorEmail(explicitEmail?: string): string {
  return (
    explicitEmail?.trim() ||
    readProcessEnv("OPERATOR_EMAIL")?.trim() ||
    readProcessEnv("AGENCY_EMAIL")?.trim() ||
    "operator@localhost"
  );
}

function resolveAppBaseUrl(explicitBaseUrl?: string): string {
  return (explicitBaseUrl ?? readProcessEnv("APP_BASE_URL") ?? "http://127.0.0.1:3000").replace(
    /\/+$/,
    "",
  );
}

export function buildAiCrmFields(report: FullAuditReportLike): AiCrmFields {
  const mods = (report.stage1?.modules ?? {}) as Partial<FullAuditReportLike["stage1"]["modules"]>;
  const topComp = report.stage3?.matrix?.find((r) => r.role === "competitor")?.domain ?? null;
  const dualBrief = report.stage4?.dualNarrative?.brief;
  const missingPages = report.stage3?.pageGapDiff?.gaps?.length ?? 0;
  const compRow = report.stage3?.matrix?.find((r) => r.role === "competitor");
  const prospectPsi = mods.pagespeed?.data?.mobile?.scores?.performance ?? null;
  const compPsi = compRow?.mobilePerformance?.value ?? null;

  const topCompGapParts: string[] = [];
  if (topComp) {
    topCompGapParts.push(topComp);
    if (compPsi != null && prospectPsi != null) {
      const diff = compPsi - prospectPsi;
      if (diff > 0) topCompGapParts.push(`+${diff} PSI pts ahead`);
    }
    if (compRow?.googleRank != null) topCompGapParts.push(`Google #${compRow.googleRank}`);
  }
  if (missingPages > 0) topCompGapParts.push(`${missingPages} missing pages`);
  if (report.stage4?.narrative?.biggestCompetitiveGap) {
    topCompGapParts.push(report.stage4.narrative.biggestCompetitiveGap);
  }

  const googleRank = report.stage2?.selection?.prospectRanks?.googleRank ?? null;
  const socialCount =
    mods.socialActivity?.data?.activeChannelsCount ??
    (mods.socialActivity?.data?.channels ?? []).filter((c) => c.status !== "not_detected").length;
  const dmarcStatus = mods.dnsHygiene?.data?.dmarcStatus ?? null;
  const mobilePerf = mods.pagespeed?.data?.mobile?.scores?.performance ?? null;
  const visParts: string[] = [];
  visParts.push(googleRank != null ? `Google #${googleRank}` : "Not in top Google SERP");
  if (mobilePerf != null) visParts.push(`Mobile PSI ${mobilePerf}`);
  if (socialCount > 0) visParts.push(`${socialCount} social channels`);
  if (dmarcStatus && dmarcStatus !== "enforced") visParts.push(`DMARC ${dmarcStatus}`);

  const topFixes = (dualBrief?.topThreeFixes ?? []).map((f) => f.title).filter(Boolean);
  const moduleValues = Object.values(mods) as Array<{ status?: string }>;
  const okModules = moduleValues.filter((m) => m?.status === "ok").length;
  const totalModules = Math.max(1, moduleValues.length);
  const rawPct = Math.round((okModules / totalModules) * 100);
  const confBoost =
    report.v3HealthScore?.confidence === "high"
      ? Math.max(85, rawPct)
      : report.v3HealthScore?.confidence === "medium"
        ? Math.min(84, Math.max(70, rawPct))
        : Math.min(69, Math.max(50, rawPct));

  return {
    topCompetitorAndGap: topCompGapParts.join(" — ") || "No verified competitor gap recorded",
    primaryOutreachGoals:
      report.decisionEngine?.archetype?.label ??
      dualBrief?.dossierBridgeTeaser ??
      "Deliver 2p Brief & book 30-min walkthrough",
    onlineVisibilityAndIssue: visParts.join(" • "),
    angle:
      report.decisionEngine?.primaryOutreachHook ??
      dualBrief?.executiveVerdict ??
      "Lead with highest-impact speed & visibility fix",
    topFindings:
      topFixes.slice(0, 3).join(" | ") ||
      report.stage4?.narrative?.quickSummaryBullets?.slice(0, 2).join(" | ") ||
      "Technical & conversion audit complete",
    auditAccuracyPct: `${confBoost}%`,
  };
}

export function buildFullAuditEvidenceSummary(
  report: FullAuditReportLike,
  existingSummary: Record<string, unknown> = {},
  existingCrm: CrmOutreachState = { emailStatus: "not_drafted" },
): Record<string, unknown> {
  const mods = (report.stage1?.modules ?? {}) as Partial<FullAuditReportLike["stage1"]["modules"]>;
  const companyName =
    report.stage4?.bundle?.v3?.clientDisplayName ??
    mods.uxCroBrand?.data?.brandProfile?.businessName ??
    report.stage1.target.registrableDomain;
  const dualBrief = report.stage4?.dualNarrative?.brief;
  const dualDossier = report.stage4?.dualNarrative?.dossier;
  const aiCrmFields = buildAiCrmFields(report);
  const br = mods.browserRecon?.data;
  const dns = mods.dnsHygiene?.data;
  const mdn = mods.mdnObservatory?.data;
  const psiMob = mods.pagespeed?.data?.mobile;
  const psiDesk = mods.pagespeed?.data?.desktop;
  const crux = mods.crux?.data;
  const siteAi = mods.sitemapAiReadiness?.data;
  const crawl = mods.multiPageCrawl?.data;
  const ux = mods.uxCroBrand?.data;
  const soc = mods.socialActivity?.data;
  const ads = mods.paidAdSignals?.data;
  const wb = mods.waybackHistory?.data;
  const brandRep = report.stage2?.brandReputation?.data;
  const gbpPhone = brandRep?.prospectGbp?.phone ?? null;
  const existingPhone =
    typeof existingSummary["phone"] === "string" && existingSummary["phone"].trim()
      ? existingSummary["phone"]
      : null;

  const dossierBreakdown = {
    executiveSummary: dualDossier?.executiveSummary ?? dualBrief?.executiveVerdict ?? null,
    keyTakeaways: dualDossier?.keyTakeaways ?? report.stage4?.narrative?.quickSummaryBullets ?? [],
    primaryBottleneck: report.decisionEngine?.archetype?.primaryBottleneck ?? null,
    cmsAndStack: br?.cmsAndStack ?? [],
    brandColors: ux?.brandProfile?.brandColors ?? [],
    uxTeardownNarrative: dualDossier?.uxTeardownNarrative ?? null,
    croChecklist: ux?.croAudit
      ? [
          { label: "Desktop hero button", pass: ux.croAudit.hasAboveFoldCtaDesktop, detail: ux.croAudit.primaryCtaText || "Missing" },
          { label: "Mobile hero button", pass: ux.croAudit.hasAboveFoldCtaMobile, detail: ux.croAudit.hasAboveFoldCtaMobile ? "Visible" : "Missing" },
          { label: "Click-to-call link", pass: ux.croAudit.hasClickToCall, detail: ux.croAudit.hasClickToCall ? `${ux.croAudit.phoneNumbersCount} link(s)` : "Missing" },
          { label: "WhatsApp quick lead", pass: ux.croAudit.hasWhatsAppWidget, detail: ux.croAudit.hasWhatsAppWidget ? "Active" : "Missing" },
          { label: "Lead or quote form", pass: ux.croAudit.hasLeadOrContactForm, detail: ux.croAudit.hasLeadOrContactForm ? "Detected" : "Missing" },
          { label: "Trust signals", pass: ux.croAudit.hasTrustSignals, detail: (ux.croAudit.trustSignalDetails ?? []).join(", ") || "None detected" },
          { label: "Mobile width fit", pass: !ux.croAudit.mobileHorizontalOverflow, detail: ux.croAudit.mobileHorizontalOverflow ? "Overflows 390px" : "Clean" },
          { label: "Mobile tap targets", pass: ux.croAudit.smallTapTargetsCount <= 2, detail: `${ux.croAudit.smallTapTargetsCount} cramped` },
        ]
      : [],
    accessibilityViolations: ux?.accessibility?.totalViolations ?? 0,
    speedNarrative: dualDossier?.speedNarrative ?? null,
    mobilePerformance:
      psiMob?.scores?.performance ??
      resolveEffectiveSpeedProfile(report.stage1.modules).effectiveScore,
    desktopPerformance: psiDesk?.scores?.performance ?? null,
    mobileLcpDisplay: (() => {
      const eff = resolveEffectiveSpeedProfile(report.stage1.modules);
      return eff.mobileLcpDisplay !== "N/A"
        ? eff.mobileLcpDisplay
        : psiMob?.vitals?.lcpDisplay ?? null;
    })(),
    cruxTrend: crux?.trend6Months ?? null,
    topCulprits: (psiMob?.topCulprits ?? []).slice(0, 5).map((c) => ({
      title: c.title,
      topAsset: c.topAsset ?? "Page-wide",
      savingsSec: c.overallSavingsMs ? (c.overallSavingsMs / 1000).toFixed(2) : null,
      wastedKb: c.wastedBytes ? Math.round(c.wastedBytes / 1024) : null,
    })),
    onlineActivityNarrative: dualDossier?.onlineActivityNarrative ?? null,
    gbp: brandRep?.prospectGbp
      ? {
          found: Boolean(brandRep.prospectGbp.found),
          title: brandRep.prospectGbp.title ?? null,
          rating: brandRep.prospectGbp.rating ?? null,
          reviewCount: brandRep.prospectGbp.reviewCount ?? null,
        }
      : null,
    socialChannels: (soc?.channels ?? []).map((ch) => ({
      platform: ch.platform,
      status: ch.status,
      handle: ch.handle ?? null,
      url: ch.url ?? null,
    })),
    adStack: ads
      ? {
          adPixels: ads.adPixels,
          analyticsTools: ads.analyticsTools,
          crmAndEmail: ads.crmAndEmail,
          conversionTools: ads.conversionTools,
          leakWarning: ads.adSpendLeakWarning ? (ads.adSpendLeakReason ?? null) : null,
        }
      : null,
    wayback: wb
      ? {
          firstArchivedYear: wb.firstArchivedYear,
          totalMonthlyCaptures: wb.totalMonthlyCaptures,
          capturesLast12Months: wb.capturesLast12Months,
          estimatedLastMajorChangeDate: wb.estimatedLastMajorChangeDate,
        }
      : null,
    competitorShowdownNarrative: dualDossier?.competitorShowdownNarrative ?? null,
    googleRank: report.stage2?.selection?.prospectRanks?.googleRank ?? null,
    bingRank: report.stage2?.selection?.prospectRanks?.bingRank ?? null,
    googleLocalPack: Boolean(report.stage2?.selection?.prospectRanks?.googleLocalPackMentioned),
    technicalAndAiNarrative: dualDossier?.technicalAndAiNarrative ?? null,
    crawlSummary: crawl
      ? {
          pagesAudited: crawl.summary.pagesAudited,
          brokenPagesCount: crawl.summary.brokenPagesCount,
          thinPagesCount: crawl.summary.thinContentPages.length,
          missingAltsCount: crawl.summary.totalImgsMissingAlt,
          pages: crawl.pagesCrawled.slice(0, 8).map((p) => ({
            path: p.path,
            statusCode: p.statusCode,
            wordCount: p.wordCount,
            h1Count: p.h1Count,
            imgsMissingAlt: p.imgsMissingAlt,
            shareCardReady: Boolean(p.hasOgTitle && p.hasOgImage),
          })),
        }
      : null,
    securityAndAi: {
      emailHost: dns?.emailHost ?? null,
      spfStatus: dns?.spfStatus ?? null,
      dmarcStatus: dns?.dmarcStatus ?? null,
      mdnGrade: mdn?.grade ?? null,
      mdnFailedTests: mdn?.testsFailed ?? null,
      missingHeaders: (mdn?.failedHeaders ?? []).slice(0, 4),
      schemaTypes: (br?.schemaTypes ?? []).slice(0, 4),
      hasLlmsTxt: Boolean(siteAi?.hasLlmsTxt),
      sitemapFound: Boolean(siteAi?.sitemapFound),
      totalUrlsSampled: siteAi?.totalUrlsSampled ?? null,
    },
    buyerDemandNarrative: dualDossier?.buyerDemandNarrative ?? null,
    peopleAlsoAsk: (brandRep?.peopleAlsoAsk ?? []).slice(0, 6).map((q) => q.question),
    relatedSearches: (brandRep?.relatedSearches ?? []).slice(0, 8),
    discoveryDiagnostics: report.stage1?.discoveryDiagnostics ?? [],
    locationResolution: report.stage1?.locationResolution ?? null,
    decisionMaker: report.stage1?.modules?.contactDiscovery?.data?.decisionMaker ?? null,
    phoneChannels: report.stage1?.modules?.contactDiscovery?.data?.phoneChannels ?? null,
    roadmapIntro: dualDossier?.roadmapIntro ?? null,
    roadmapFixes: (dualDossier?.roadmapFixes ?? []).slice(0, 9).map((f) => ({
      priority: f.priority ?? "HIGH",
      roadmapPhase: f.roadmapPhase ?? "days_1_30",
      effort: f.effort,
      title: f.title,
      whatWeFound: f.whatWeFound,
      whyItMatters: f.whyItMatters,
      steps: f.steps,
      copyPasteSnippet: f.copyPasteSnippet,
    })),
  };

  return {
    ...existingSummary,
    aiCrmFields,
    dossierBreakdown,
    headline:
      dualBrief?.coverHeadline ??
      report.stage4?.narrative?.headline ??
      `${companyName} Growth & Speed Audit`,
    archetypeLabel:
      report.decisionEngine?.archetype?.label ?? report.decisionEngine?.archetype?.id ?? "Growth Audit",
    topThreeFixes: (dualBrief?.topThreeFixes ?? []).map((f) => ({
      title: f.title,
      effort: f.effort,
      whatWeFound: f.whatWeFound,
      whyItMatters: f.whyItMatters,
      steps: f.steps,
    })),
    phone: gbpPhone ?? existingPhone,
    socialLinks: (mods.socialActivity?.data?.channels ?? [])
      .map((ch) => ch.url)
      .filter((u): u is string => Boolean(u)),
    commercialPaths: (br?.navLinks ?? []).map((n) => n.path).filter(Boolean),
    primaryOfferingSummary:
      dualBrief?.brandSnapshot ??
      mods.uxCroBrand?.data?.brandProfile?.primaryOfferingSummary ??
      null,
    title: br?.title ?? null,
    currentTitle: br?.title ?? null,
    metaDescription: br?.metaDescription ?? null,
    currentMetaDescription: br?.metaDescription ?? null,
    topFinding1:
      dualBrief?.topThreeFixes?.[0]?.title ?? report.decisionEngine?.primaryOutreachHook ?? null,
    topFindingEvidence: dualBrief?.topThreeFixes?.[0]?.whatWeFound ?? null,
    mobileLcpSeconds: mods.pagespeed?.data?.mobile?.vitals?.lcpMs
      ? Math.round((mods.pagespeed.data.mobile.vitals.lcpMs / 1000) * 10) / 10
      : null,
    missingPagesCount: report.stage3?.pageGapDiff?.gaps?.length ?? 0,
    dmarcStatus: dns?.dmarcStatus ?? null,
    existingDmarcRecord: dns?.dmarcRecord ?? null,
    recommendedDmarcRecord: dns?.recommendedDmarcRecord ?? null,
    competitorMatrix: report.stage3?.matrix ?? null,
    missingMoneyPages: report.stage3?.pageGapDiff?.gaps ?? null,
    v3ScoreBreakdown:
      report.v3HealthScore?.pillarScores ?? report.stage1?.v3HealthScore?.pillarScores ?? null,
    visualAnnotations: mods.visualCapture?.data?.annotations ?? [],
    outreachSnippets: report.stage4?.bundle?.v3?.outreachSnippets ?? null,
    crmOutreach: existingCrm,
  };
}

export interface SyncCompletedAuditOptions {
  operatorEmail?: string;
  companyName?: string;
  contactName?: string;
  contactEmail?: string;
  outputDir?: string;
  appBaseUrl?: string;
  generateEmail1?: boolean;
  geminiApiKey?: string;
  geminiModel?: string;
  onGeminiUsage?: (units: number) => Promise<void> | void;
  email1PromptTemplate?: string | null;
  fetchFn?: typeof fetch;
}

export async function syncCompletedAuditToPorts(
  ports: StoragePorts,
  report: FullAuditReportLike,
  options: SyncCompletedAuditOptions = {},
): Promise<{ lead: LeadRecord; audit: AuditRecord }> {
  const domain = report.stage1.target.registrableDomain;
  const opEmail = resolveOperatorEmail(options.operatorEmail);
  const op = await ports.operators.ensureDefaultOperator(opEmail);

  const companyName =
    options.companyName?.trim() ||
    report.stage4?.bundle?.v3?.clientDisplayName ||
    report.stage1.modules.uxCroBrand?.data?.brandProfile?.businessName ||
    domain;

  const lead = await ports.leads.upsertByDomain(op.id, {
    registrableDomain: domain,
    normalizedUrl: report.stage1.target.normalizedUrl,
    companyName,
    targetKeyword: report.stage2?.query?.primaryQuery ?? null,
    city: report.stage2?.query?.city ?? null,
    country: report.stage2?.query?.country ?? "za",
    businessScope: report.stage2?.query?.businessScope ?? "auto",
    sourceType: "manual",
  });

  const existingContacts = await ports.leads.listContacts(lead.id);
  const existingEmails = new Set(existingContacts.map((c) => c.email.toLowerCase()));

  if (options.contactEmail?.trim()) {
    const manualEmail = options.contactEmail.trim().toLowerCase();
    if (!existingEmails.has(manualEmail)) {
      const fullName = options.contactName?.trim() || null;
      await ports.leads.addContact({
        leadId: lead.id,
        fullName,
        firstName: fullName ? fullName.split(/\s+/)[0] ?? null : null,
        roleTitle: null,
        email: manualEmail,
        emailType: classifyEmailType(manualEmail),
        verificationStatus: "syntax_mx_ok",
        verificationProvider: "manual_intake",
        sourceUrl: report.stage1.target.normalizedUrl,
        isPrimary: existingEmails.size === 0,
      });
      existingEmails.add(manualEmail);
    }
  }
  const discovered = report.stage1.modules.contactDiscovery?.data?.contacts ?? [];
  const dm = report.stage1.modules.contactDiscovery?.data?.decisionMaker ?? null;

  for (const dc of discovered.slice(0, 5)) {
    const emailLower = dc.email.trim().toLowerCase();
    if (!emailLower || existingEmails.has(emailLower)) continue;
    const isPrim = existingEmails.size === 0 && dc.isPrimary;
    await ports.leads.addContact({
      leadId: lead.id,
      fullName: dc.fullName ?? (isPrim && dm ? dm.fullName : null),
      firstName: dc.firstName ?? (isPrim && dm ? dm.firstName : null),
      roleTitle: dc.roleTitle ?? (isPrim && dm ? dm.roleTitle : null),
      linkedinUrl: isPrim && dm ? dm.linkedinUrl : null,
      email: emailLower,
      emailType: dc.emailType,
      verificationStatus: dc.verificationStatus,
      verificationProvider: dc.verificationProvider,
      sourceUrl: dc.sourceUrl,
      isPrimary: isPrim,
    });
    existingEmails.add(emailLower);
  }

  const contactsNow = await ports.leads.listContacts(lead.id);
  const primaryContact = contactsNow.find((c) => c.isPrimary) ?? contactsNow[0] ?? null;

  const icp = computeIcpFitFromReport(report);

  const score = report.v3HealthScore?.overallScore ?? report.stage1.healthScore?.overallScore ?? null;
  const archetypeId = report.decisionEngine?.archetype?.id ?? null;
  const topComp = report.stage3?.matrix?.find((r) => r.role === "competitor")?.domain ?? null;

  const existingAudit = lead.latestAuditId ? await ports.audits.getById(lead.latestAuditId) : null;
  const existingCrm = getCrmOutreachFromAudit(existingAudit);
  const existingSummary = parseEvidenceSummary(existingAudit?.evidenceSummaryJson ?? null);
  const summaryObj = buildFullAuditEvidenceSummary(report, existingSummary, existingCrm);

  const base = resolveAppBaseUrl(options.appBaseUrl);
  const slugCandidate = existingAudit?.publicSlug ?? domain;

  if (options.generateEmail1 !== false && !existingCrm.email1) {
    const email1 = await generateOutreachEmailPair({
      mode: "email1_brief",
      domain,
      companyName,
      firstName: primaryContact?.firstName ?? null,
      micrositeUrl: `${base}/r/${slugCandidate}`,
      senderName: op.displayName || "Mosa",
      senderAgency: op.agencyName || "Magnify",
      report,
      promptTemplate: options.email1PromptTemplate ?? DEFAULT_PROMPTS["05-outreach-email1.txt"],
      ...(options.geminiApiKey !== undefined ? { apiKey: options.geminiApiKey } : {}),
      ...(options.geminiModel !== undefined ? { model: options.geminiModel } : {}),
      ...(options.onGeminiUsage ? { onUsage: options.onGeminiUsage } : {}),
      ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
    });
    summaryObj["crmOutreach"] = {
      ...existingCrm,
      emailStatus: existingCrm.emailStatus === "not_drafted" ? "email_1_ready" : existingCrm.emailStatus,
      email1: {
        subject: email1.subject,
        bodyText: email1.bodyText,
        generatedAt: new Date().toISOString(),
        sentAt: null,
        usedAi: email1.usedAi,
      },
    } satisfies CrmOutreachState;
  }

  const nowIso = new Date().toISOString();
  let audit: AuditRecord;
  if (existingAudit) {
    const prevV3 = existingAudit.v3HealthScore ?? existingAudit.v2HealthScore;
    const currMobLcpMs =
      report.stage1.modules.pagespeed.status === "ok"
        ? report.stage1.modules.pagespeed.data?.mobile?.vitals.lcpMs ?? null
        : null;
    const currDmarc =
      report.stage1.modules.dnsHygiene.status === "ok"
        ? report.stage1.modules.dnsHygiene.data?.dmarcStatus ?? null
        : null;
    const delta =
      score !== null
        ? computeAuditDeltaFromSummary(
            {
              v3HealthScore: score,
              mobileLcpMs: currMobLcpMs,
              dmarcStatus: currDmarc,
              googleRank: report.stage2?.selection?.prospectRanks?.googleRank ?? null,
            },
            {
              v3HealthScore: prevV3,
              evidenceSummaryJson: existingAudit.evidenceSummaryJson,
            },
          )
        : null;

    await ports.audits.update(existingAudit.id, {
      tier: "full_deep",
      v2HealthScore: report.stage1.healthScore?.overallScore ?? null,
      v3HealthScore: report.v3HealthScore?.overallScore ?? null,
      confidence: report.v3HealthScore?.confidence ?? null,
      archetypeId,
      topCompetitorDomain: topComp,
      evidenceSummaryJson: JSON.stringify(summaryObj),
      ...(delta ? { deltaVsPreviousJson: JSON.stringify(delta) } : {}),
      micrositeEnabled: existingAudit.micrositeEnabled ?? true,
      reviewedByOperatorAt: existingAudit.reviewedByOperatorAt ?? nowIso,
    });
    audit = (await ports.audits.getById(existingAudit.id))!;
  } else {
    const slugBase = domain.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "audit";
    const publicSlug = `${slugBase}-${newToken(8)}`;
    audit = await ports.audits.create({
      leadId: lead.id,
      tier: "full_deep",
      status: "completed",
      v2HealthScore: report.stage1.healthScore?.overallScore ?? null,
      v3HealthScore: report.v3HealthScore?.overallScore ?? null,
      confidence: report.v3HealthScore?.confidence ?? null,
      archetypeId,
      topCompetitorDomain: topComp,
      reportR2Key: `${domain}-full.json`,
      evidenceSummaryJson: JSON.stringify(summaryObj),
      publicSlug,
    });
  }

  await ports.leads.setLatestAudit(lead.id, audit.id, score, archetypeId);
  let updatedLead = await ports.leads.update(lead.id, {
    companyName,
    icpFitScore: icp.score,
    icpTier: icp.tier,
  });
  if (
    updatedLead.lifecycleState === "new" ||
    updatedLead.lifecycleState === "queued_for_audit" ||
    updatedLead.lifecycleState === "rejected"
  ) {
    updatedLead = await transitionLeadState(ports, {
      leadId: lead.id,
      toState: "audited",
    });
  }

  console.log(
    `[Magnify CRM Sync] Synced ${domain} (${companyName}, ${icp.tier.toUpperCase()} ${icp.score}) -> Leads Sheet`,
  );
  return { lead: updatedLead, audit };
}

export function extractPhoneFromReport(report: FullAuditReportLike): string | null {
  const gbpPhone = report.stage2?.brandReputation?.data?.prospectGbp?.phone;
  if (gbpPhone && gbpPhone.trim()) return gbpPhone.trim();
  const discoveredPhone = report.stage1.modules.contactDiscovery?.data?.phones?.[0];
  if (discoveredPhone && discoveredPhone.trim()) return discoveredPhone.trim();
  const socialWa = report.stage1.modules.socialActivity?.data?.channels?.find(
    (c) => c.platform === "WhatsApp" && c.url,
  )?.url;
  if (socialWa) {
    const parsed = extractPhonesFromHtml(`<a href="${socialWa}">WhatsApp</a>`);
    if (parsed.phones[0]) return parsed.phones[0];
  }
  return null;
}
