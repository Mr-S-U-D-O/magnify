import { z } from "zod";
import type { PageGapItem } from "../analysis/page-gap-diff.js";
import type { CompetitorMatrixRow } from "../orchestrator/competitor-benchmark.js";
import type {
  BrandProfileData,
  BrandReputationData,
  CroAuditData,
  DecisionEngineResult,
  DiscoveryDiagnostic,
  EffectiveSpeedProfile,
  HealthScoreBreakdown,
  LocationResolutionResult,
  ModuleStatus,
  MultiPageCrawlSummary,
  PaidAdSignalsData,
  SaLocalCitationItem,
  SocialActivityData,
  SpeedCulprit,
  V3HealthScoreBreakdown,
  VisualAnnotation,
  WaybackHistoryData,
} from "../types/audit.js";

export const ActionableFixSchema = z.object({
  id: z.string().min(1),
  priority: z.enum(["CRITICAL", "HIGH", "QUICK_WIN"]),
  effort: z.string().min(1),
  category: z.enum(["Speed", "SEO & Pages", "Security & Email", "AI Visibility", "Technical"]),
  title: z.string().min(1),
  verifiedEvidence: z.string().min(1),
  businessImpact: z.string().min(1),
  steps: z.array(z.string().min(1)).min(2).max(3),
  copyPasteSnippet: z.string().optional(),
});

export const CompiledReportNarrativeSchema = z.object({
  source: z.enum(["gemini", "deterministic_fallback"]),
  modelUsed: z.string().optional(),
  headline: z.string().min(1),
  executiveVerdict: z.string().min(1),
  biggestCompetitiveGap: z.string().min(1),
  priorityFixes: z.array(ActionableFixSchema).length(4),
  quickSummaryBullets: z.array(z.string().min(1)).length(3),
});

export type ActionableFix = z.infer<typeof ActionableFixSchema>;
export type CompiledReportNarrative = z.infer<typeof CompiledReportNarrativeSchema>;

export interface FormattedSpeedCulprit {
  auditId: string;
  title: string;
  topAsset: string | null;
  overallSavingsMs: number | null;
  savingsFormatted: string | null;
  wastedBytes: number | null;
  wastedFormatted: string | null;
}

export interface VerifiedEvidenceBundle {
  prospectDomain: string;
  normalizedUrl: string;
  targetQuery: string;
  city?: string;
  country: string;
  generatedAt: string;
  healthScore: HealthScoreBreakdown;
  verifiedFacts: {
    speed?: {
      mobilePerformance: number | null;
      desktopPerformance: number | null;
      mobileLcpDisplay: string | null;
      mobileCls: number | null;
      topCulprits: FormattedSpeedCulprit[];
    };
    crux?: {
      lcpP75: number | null;
      lcpRating: string;
      inpP75: number | null;
      inpRating: string;
      clsP75: number | null;
      clsRating: string;
      trend6Months: string;
    };
    securityAndEmail: {
      mdnGrade: string | null;
      mdnFailedTests: number | null;
      missingSecurityHeaders: string[];
      emailHost: string | null;
      spfStatus: string | null;
      dmarcStatus: string | null;
      recommendedDmarcRecord: string | null;
    };
    onPageAndAi: {
      cmsAndStack: string[];
      trackingPixels: string[];
      title: string | null;
      titleLength: number | null;
      metaDescriptionLength: number | null;
      h1Count: number | null;
      hasViewportMeta: boolean | null;
      schemaTypes: string[];
      hasLocalOrOrgSchema: boolean | null;
      hasLlmsTxt: boolean | null;
      blockedAiBots: string[];
      sitemapFound: boolean | null;
      totalUrlsSampled: number | null;
      daysSinceLastUpdate: number | null;
      domainAgeYears: number | null;
      notableSubdomains: string[];
    };
    authorityAndLinks?: {
      openPageRank: number;
      referringDomainsLabel: string;
      referringDomains: number | null;
      authorityTrend: string;
      delta12m: number | null;
    };
    serpAndCompetitors: {
      googleRank: number | null;
      bingRank: number | null;
      googleLocalPackMentioned: boolean;
      competitorMatrix: CompetitorMatrixRow[];
      missingMoneyPages: PageGapItem[];
    };
  };
  unavailableSignals: Array<{
    source: string;
    status: ModuleStatus;
    label: string;
  }>;
  // V3.0 Deep Intelligence (optional for V2.1 backward compatibility)
  v3?: {
    clientDisplayName: string;
    brandProfile?: BrandProfileData;
    croAudit?: CroAuditData;
    accessibilityViolations?: number;
    accessibilityDetail?: {
      criticalCount: number;
      seriousCount: number;
      topViolations: Array<{ id: string; impact: string; help: string }>;
    };
    visualAnnotations: VisualAnnotation[];
    multiPageSummary?: MultiPageCrawlSummary;
    problematicPages?: Array<{
      path: string;
      statusCode: number;
      h1Count: number;
      metaLength: number;
      wordCount: number;
    }>;
    brandReputation?: BrandReputationData;
    socialActivity?: SocialActivityData;
    paidAdSignals?: PaidAdSignalsData;
    waybackHistory?: WaybackHistoryData;
    v3HealthScore?: V3HealthScoreBreakdown;
    decisionEngine?: DecisionEngineResult;
    effectiveSpeed?: EffectiveSpeedProfile;
    localCitations?: SaLocalCitationItem[];
    discoveryDiagnostics?: DiscoveryDiagnostic[];
    locationResolution?: LocationResolutionResult;
    outreachSnippets?: {
      revenueLeakSummary: string;
      quickWinFixTitle: string;
    };
  };
}

export interface ClientFixCard {
  id: string;
  priority: "CRITICAL" | "HIGH" | "QUICK_WIN";
  roadmapPhase: "days_1_30" | "days_31_60" | "days_61_90";
  pillarLabel: string;
  effort: string;
  impactScore: number;
  effortScore: number;
  title: string;
  whatWeFound: string;
  whyItMatters: string;
  whyItHurts?: string;
  whatFixingMeans?: string;
  steps: string[];
  copyPasteSnippet?: string;
}

export interface ClientDualNarrative {
  source: "gemini" | "deterministic_fallback";
  modelUsed?: string;
  brief: {
    coverHeadline: string;
    brandSnapshot: string;
    executiveVerdict: string;
    competitorTakeaway: string;
    topThreeFixes: ClientFixCard[];
    dossierBridgeTeaser: string;
  };
  dossier: {
    executiveSummary: string;
    keyTakeaways: string[];
    uxTeardownNarrative: string;
    speedNarrative: string;
    onlineActivityNarrative: string;
    competitorShowdownNarrative: string;
    technicalAndAiNarrative: string;
    buyerDemandNarrative: string;
    roadmapIntro: string;
    roadmapFixes: ClientFixCard[];
  };
}

export const ClientFixCardSchema = z.object({
  id: z.string().min(1),
  priority: z.enum(["CRITICAL", "HIGH", "QUICK_WIN"]),
  roadmapPhase: z.enum(["days_1_30", "days_31_60", "days_61_90"]),
  pillarLabel: z.string().min(1),
  effort: z.string().min(1),
  impactScore: z.number().min(1).max(10),
  effortScore: z.number().min(1).max(10),
  title: z.string().min(1),
  whatWeFound: z.string().min(1),
  whyItMatters: z.string().min(1),
  whyItHurts: z.string().nullable().optional().transform((v) => v ?? undefined),
  whatFixingMeans: z.string().nullable().optional().transform((v) => v ?? undefined),
  steps: z.array(z.string().min(1)).min(2).max(3),
  copyPasteSnippet: z.string().nullable().optional().transform((v) => v ?? undefined),
});

export const ClientDualNarrativeSchema = z.object({
  brief: z.object({
    coverHeadline: z.string().min(1),
    brandSnapshot: z.string().min(1),
    executiveVerdict: z.string().min(1),
    competitorTakeaway: z.string().min(1),
    topThreeFixes: z.array(ClientFixCardSchema).length(3),
    dossierBridgeTeaser: z.string().min(1),
  }),
  dossier: z.object({
    executiveSummary: z.string().min(1),
    keyTakeaways: z.array(z.string().min(1)).length(3),
    uxTeardownNarrative: z.string().min(1),
    speedNarrative: z.string().min(1),
    onlineActivityNarrative: z.string().min(1),
    competitorShowdownNarrative: z.string().min(1),
    technicalAndAiNarrative: z.string().min(1),
    buyerDemandNarrative: z.string().min(1),
    roadmapIntro: z.string().min(1),
    roadmapFixes: z.array(ClientFixCardSchema).min(3).max(8),
  }),
});
