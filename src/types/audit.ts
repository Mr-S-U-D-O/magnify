import { z } from "zod";

export const ModuleStatusSchema = z.enum([
  "ok",
  "blocked",
  "insufficient_data",
  "timeout",
  "error",
  "skipped",
]);

export type ModuleStatus = z.infer<typeof ModuleStatusSchema>;

export interface ModuleResult<T> {
  source: string;
  status: ModuleStatus;
  data: T | null;
  fetchedAt: string;
  durationMs: number;
  fromCache: boolean;
  httpStatus?: number;
  reason?: string;
}

export interface NormalizedTarget {
  rawInput: string;
  normalizedUrl: string;
  origin: string;
  hostname: string;
  registrableDomain: string;
}

// 1. Browser Recon (Playwright)
export interface BrowserReconHeaders {
  server: string | null;
  xPoweredBy: string | null;
  cfRay: string | null;
  xVercelId: string | null;
  strictTransportSecurity: string | null;
  contentSecurityPolicy: string | null;
}

export interface BrowserReconNavLink {
  label: string;
  path: string;
}

export interface BrowserReconData {
  httpStatus: number;
  finalUrl: string;
  redirected: boolean;
  headers: BrowserReconHeaders;
  cmsAndStack: string[];
  trackingPixels: string[];
  title: string | null;
  titleLength: number;
  metaDescription: string | null;
  metaDescriptionLength: number;
  canonicalUrl: string | null;
  h1: string[];
  h1Count: number;
  h2Count: number;
  hasViewportMeta: boolean;
  brokenAssetCount: number;
  hasMixedContent: boolean;
  schemaTypes: string[];
  navLinks: BrowserReconNavLink[];
}

// 2. Google PageSpeed Insights v5
export interface SpeedCulprit {
  auditId: string;
  title: string;
  topAsset: string | null;
  overallSavingsMs: number | null;
  wastedBytes: number | null;
}

export interface PsiStrategyResult {
  strategy: "mobile" | "desktop";
  scores: {
    performance: number | null;
    seo: number | null;
    accessibility: number | null;
    bestPractices: number | null;
  };
  vitals: {
    lcpMs: number | null;
    lcpDisplay: string | null;
    cls: number | null;
    tbtMs: number | null;
    fcpMs: number | null;
  };
  topCulprits: SpeedCulprit[];
}

export interface PageSpeedData {
  mobile: PsiStrategyResult | null;
  desktop: PsiStrategyResult | null;
  keylessWarning?: string;
}

// 3. CrUX + CrUX History API
export type VitalRating = "good" | "needs-improvement" | "poor" | "unknown";
export type CruxTrend = "improving" | "stable" | "degrading" | "unknown";

export interface CruxMetric {
  p75: number | null;
  rating: VitalRating;
}

export interface CruxData {
  formFactor: "PHONE";
  origin: string;
  lcp: CruxMetric;
  inp: CruxMetric;
  cls: CruxMetric;
  trend6Months: CruxTrend;
}

// 4. DNS Hygiene (Cloudflare DoH)
export type EmailHost =
  | "Google Workspace"
  | "Microsoft 365"
  | "Zoho"
  | "Mimecast"
  | "cPanel/Custom"
  | "None";

export type SpfStatus = "valid" | "missing" | "multiple";
export type DmarcStatus = "enforced" | "monitoring_only" | "missing";

export interface DnsHygieneData {
  mxRecords: string[];
  emailHost: EmailHost;
  spfStatus: SpfStatus;
  spfRecord: string | null;
  dmarcStatus: DmarcStatus;
  dmarcRecord: string | null;
  recommendedDmarcRecord: string | null;
  nameservers: string[];
}

// 5. MDN HTTP Observatory v2
export interface MdnObservatoryData {
  grade: string;
  score: number;
  testsPassed: number;
  testsFailed: number;
  testsQuantity: number;
  failedHeaders: string[];
}

// 6. Open PageRank
export interface OpenPageRankData {
  domain: string;
  pageRankDecimal: number;
  pageRankInteger: number;
  globalRank: number | null;
}

// 7. Tranco Rank
export interface TrancoData {
  rank: number;
  latestDate: string | null;
  trend: "up" | "down" | "flat";
}

// 8. ICANN RDAP
export interface RdapData {
  registeredAt: string | null;
  domainAgeYears: number | null;
  expiresAt: string | null;
  registrar: string | null;
}

// 9. crt.sh Subdomains
export interface CrtSubdomainsData {
  uniqueSubdomainCount: number;
  notableSubdomains: string[];
  sampleSubdomains: string[];
}

// 10. Sitemap & AI Readiness
export interface AiBotPolicy {
  gptBot: "allowed" | "blocked" | "unspecified";
  oaiSearchBot: "allowed" | "blocked" | "unspecified";
  googleExtended: "allowed" | "blocked" | "unspecified";
  perplexityBot: "allowed" | "blocked" | "unspecified";
  claudeBot: "allowed" | "blocked" | "unspecified";
  ccBot: "allowed" | "blocked" | "unspecified";
  allBlockedCount: number;
}

export interface SitemapAiReadinessData {
  robotsTxtFound: boolean;
  hasLlmsTxt: boolean;
  aiBotPolicy: AiBotPolicy;
  sitemapFound: boolean;
  sitemapUrlsChecked: string[];
  totalUrlsSampled: number;
  newestLastmod: string | null;
  daysSinceLastUpdate: number | null;
  internalPaths: string[];
}

// Health Score
export type PillarKey =
  | "speedAndCwv"
  | "onPageTechnicalSeo"
  | "securityAndEmail"
  | "authorityAndFreshness"
  | "aiSearchReadiness";

export interface PillarScore {
  key: PillarKey;
  label: string;
  baseWeight: number;
  effectiveWeight: number;
  score: number | null; // 0-100, null if excluded
  included: boolean;
  reasons: string[];
}

export interface ExcludedSignal {
  source: string;
  status: ModuleStatus;
  reason: string;
}

export interface HealthScoreBreakdown {
  overallScore: number;
  confidence: "high" | "medium" | "low";
  availableWeightPercent: number;
  pillarScores: Record<PillarKey, PillarScore>;
  excludedSignals: ExcludedSignal[];
}

export interface Stage1Modules {
  browserRecon: ModuleResult<BrowserReconData>;
  pagespeed: ModuleResult<PageSpeedData>;
  crux: ModuleResult<CruxData>;
  dnsHygiene: ModuleResult<DnsHygieneData>;
  mdnObservatory: ModuleResult<MdnObservatoryData>;
  openPageRank: ModuleResult<OpenPageRankData>;
  tranco: ModuleResult<TrancoData>;
  rdap: ModuleResult<RdapData>;
  crtSubdomains: ModuleResult<CrtSubdomainsData>;
  sitemapAiReadiness: ModuleResult<SitemapAiReadinessData>;
}

export interface Stage1AuditReport {
  schemaVersion: "1.0.0";
  generatedAt: string;
  totalDurationMs: number;
  target: NormalizedTarget;
  healthScore: HealthScoreBreakdown;
  modules: Stage1Modules;
}
