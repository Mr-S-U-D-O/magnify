import { z } from "zod";
import type { PageGapItem } from "../analysis/page-gap-diff.js";
import type { CompetitorMatrixRow } from "../orchestrator/competitor-benchmark.js";
import type { HealthScoreBreakdown, ModuleStatus, SpeedCulprit } from "../types/audit.js";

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
      topCulprits: SpeedCulprit[];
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
}
