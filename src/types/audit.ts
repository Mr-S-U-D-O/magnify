import { z } from "zod";
import type { DiscoveredContact } from "../modules/contact-parser.js";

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
  socialLinks?: string[];
  marketingSignals?: string[];
  h2Texts?: string[];
  h3Texts?: string[];
  addressTexts?: string[];
  mapsEmbedUrls?: string[];
  imageClues?: string[];
  jsonLdRawAddresses?: Array<Record<string, unknown>>;
  mainBodyExcerpt?: string;
  teamSectionText?: string;
  contactSectionText?: string;
  jsonLdPersons?: Array<{ name: string; jobTitle: string | null }>;
  perfTiming?: PlaywrightPerfTiming;
}

export interface PlaywrightPerfTiming {
  ttfbMs: number | null;
  domContentLoadedMs: number | null;
  loadEventMs: number | null;
  measuredLcpMs: number | null;
  totalTransferKb: number | null;
  imageTransferKb: number | null;
  topHeavyAssets: Array<{ url: string; resourceType: string; sizeKb: number }>;
}

export interface EffectiveSpeedProfile {
  source:
    | "pagespeed_and_crux"
    | "crux_field"
    | "pagespeed_lab"
    | "playwright_live"
    | "unavailable";
  sourceLabel: string;
  effectiveScore: number | null;
  mobileLcpSeconds: number | null;
  mobileLcpDisplay: string;
  lcpRating: "good" | "needs_improvement" | "poor" | "unknown";
  desktopScore: number | null;
  cls: number | null;
  ttfbMs: number | null;
  trend6Months: string | null;
  bottlenecks: Array<{ title: string; asset: string | null; detail: string }>;
}

export interface SaLocalCitationItem {
  platform: string;
  status: "verified" | "linked" | "missing";
  detail: string;
  url: string | null;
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

// 6. Open PageRank (Keywords Everywhere v1)
export type AuthorityTrend = "rising" | "stable" | "declining" | "unknown";

export interface OpenPageRankData {
  domain: string;
  pageRankDecimal: number;
  pageRankInteger: number;
  globalRank: number | null;
  referringDomains?: number | null;
  authorityTrend?: AuthorityTrend;
  delta12m?: number | null;
  asOf?: string | null;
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

export interface DecisionMakerProfile {
  fullName: string;
  firstName: string;
  roleTitle: string | null;
  confidence: "high" | "medium" | "low";
  source:
    | "popia_officer"
    | "jsonld_person"
    | "site_team_about"
    | "personal_email"
    | "contact_attribution"
    | "linkedin_serp";
  evidenceQuote: string;
  sourceUrl: string;
  linkedinUrl: string | null;
}

export interface SaPhoneChannels {
  whatsappClickableUrl: string | null;
  whatsappTextNumber: string | null;
  mobileNumbers: string[];
  landlineNumbers: string[];
  primaryOutreachPhone: string | null;
  primaryOutreachChannel: "whatsapp_clickable" | "whatsapp_text" | "mobile" | "landline" | null;
}

export interface ContactDiscoveryData {
  contacts: DiscoveredContact[];
  phones: string[];
  whatsappUrl: string | null;
  pagesScanned: number;
  decisionMaker?: DecisionMakerProfile | null;
  emailGateway?: string | null;
  phoneChannels?: SaPhoneChannels;
  contactDiagnostics?: DiscoveryDiagnostic[];
}

export interface Stage1Modules {
  browserRecon: ModuleResult<BrowserReconData>;
  pagespeed: ModuleResult<PageSpeedData>;
  crux: ModuleResult<CruxData>;
  dnsHygiene: ModuleResult<DnsHygieneData>;
  mdnObservatory: ModuleResult<MdnObservatoryData>;
  openPageRank: ModuleResult<OpenPageRankData>;
  tranco?: ModuleResult<TrancoData>;
  rdap: ModuleResult<RdapData>;
  crtSubdomains?: ModuleResult<CrtSubdomainsData>;
  sitemapAiReadiness: ModuleResult<SitemapAiReadinessData>;
  // V3.0 Deep Intelligence Modules (optional for V1/V2 backward compatibility)
  uxCroBrand?: ModuleResult<UxCroBrandData>;
  visualCapture?: ModuleResult<VisualCaptureData>;
  multiPageCrawl?: ModuleResult<MultiPageCrawlData>;
  socialActivity?: ModuleResult<SocialActivityData>;
  paidAdSignals?: ModuleResult<PaidAdSignalsData>;
  waybackHistory?: ModuleResult<WaybackHistoryData>;
  contactDiscovery?: ModuleResult<ContactDiscoveryData>;
}

// 11. UX, CRO, Brand & Accessibility (@axe-core/playwright)
export interface BrandProfileData {
  businessName: string;
  taglineOrDescription: string | null;
  logoUrl: string | null;
  brandColors: string[];
  primaryOfferingSummary: string | null;
}

export interface CroAuditData {
  hasAboveFoldCtaDesktop: boolean;
  hasAboveFoldCtaMobile: boolean;
  primaryCtaText: string | null;
  hasClickToCall: boolean;
  phoneNumbersCount: number;
  hasWhatsAppWidget: boolean;
  hasLeadOrContactForm: boolean;
  hasLiveChat: boolean;
  liveChatProvider: string | null;
  hasTrustSignals: boolean;
  trustSignalDetails: string[];
  hasPricingOrTransparentOffer: boolean;
  mobileHorizontalOverflow: boolean;
  smallTapTargetsCount: number;
  brokenImagesCount: number;
}

export interface AxeViolationSummary {
  id: string;
  impact: string;
  help: string;
  nodesCount: number;
  sampleSelector: string | null;
}

export interface AccessibilityAuditData {
  totalViolations: number;
  criticalCount: number;
  seriousCount: number;
  topViolations: AxeViolationSummary[];
}

export interface UxCroBrandData {
  brandProfile: BrandProfileData;
  croAudit: CroAuditData;
  accessibility: AccessibilityAuditData;
}

// 12. Visual Capture & Annotated Screenshots
export interface VisualAnnotation {
  pinNumber: number;
  viewport: "desktop" | "mobile";
  severity: "critical" | "warning" | "positive";
  label: string;
  detail: string;
  elementSelector?: string;
  cropFilename?: string;
}

export interface VisualAssetFile {
  filename: string;
  sizeBytes: number;
  width?: number;
  height?: number;
}

export interface VisualCaptureData {
  assetsDir: string;
  desktopHero?: VisualAssetFile;
  mobileHero?: VisualAssetFile;
  desktopAnnotated?: VisualAssetFile;
  mobileAnnotated?: VisualAssetFile;
  competitor1Desktop?: VisualAssetFile;
  competitor1Mobile?: VisualAssetFile;
  crops: VisualAssetFile[];
  annotations: VisualAnnotation[];
  captureWarning?: string;
}

// 13. Multi-Page Deep Site Crawl (6-8 commercial pages)
export interface CrawledPageDiagnostic {
  url: string;
  path: string;
  statusCode: number;
  redirectedTo: string | null;
  title: string | null;
  titleLength: number;
  metaDescription: string | null;
  metaLength: number;
  h1Count: number;
  wordCount: number;
  imgCount: number;
  imgsMissingAlt: number;
  hasOgTitle: boolean;
  hasOgImage: boolean;
  internalLinksCount: number;
}

export interface MultiPageCrawlSummary {
  pagesAudited: number;
  brokenPagesCount: number;
  redirectChainsCount: number;
  thinContentPages: string[];
  duplicateTitleGroups: string[][];
  duplicateMetaGroups: string[][];
  missingH1Pages: string[];
  totalImgsMissingAlt: number;
  missingOgShareCardPagesCount: number;
  avgWordCount: number;
}

export interface MultiPageCrawlData {
  pagesCrawled: CrawledPageDiagnostic[];
  summary: MultiPageCrawlSummary;
}

// 14. Brand Reputation, GBP Reviews & Buyer Questions
export interface CompetitorReviewComparison {
  domain: string;
  title: string;
  rating: number | null;
  reviewCount: number | null;
}

export interface BrandReputationData {
  brandQuery: string;
  prospectGbp: {
    found: boolean;
    title: string | null;
    rating: number | null;
    reviewCount: number | null;
    address: string | null;
    phone: string | null;
    category: string | null;
    hasKnowledgePanel: boolean;
  };
  competitorReviews: CompetitorReviewComparison[];
  thirdPartyReviewSites: Array<{ platform: string; url: string; title: string }>;
  brandSerpOwnership: {
    holdsRank1: boolean;
    prospectRank: number | null;
    competitorsBiddingOnBrand: string[];
  };
  indexCoverage: {
    indexedPagesEstimate: number | null;
    sitemapUrlCount: number | null;
    status: "healthy" | "under_indexed" | "index_bloat_risk" | "unknown";
  };
  peopleAlsoAsk: Array<{ question: string; snippet?: string }>;
  relatedSearches: string[];
  discoveredSocialUrls: string[];
}

// 15. Social Activity & Channel Footprint
export type SocialChannelPlatform =
  | "Instagram"
  | "Facebook"
  | "LinkedIn"
  | "TikTok"
  | "YouTube"
  | "X"
  | "WhatsApp";

export type SocialChannelStatus =
  | "linked_and_found"
  | "found_in_serp_not_linked"
  | "broken_link"
  | "linked_unverified"
  | "not_detected";

export interface SocialChannelRecord {
  platform: SocialChannelPlatform;
  status: SocialChannelStatus;
  url: string | null;
  handle: string | null;
  httpStatus?: number;
  serpSnippet?: string | null;
}

export interface SocialActivityData {
  channels: SocialChannelRecord[];
  activeChannelsCount: number;
  missingCoreChannels: SocialChannelPlatform[];
  brokenSocialLinks: string[];
}

// 16. Paid Ads & Marketing Stack Signals
export interface PaidAdSignalsData {
  adPixels: string[];
  analyticsTools: string[];
  crmAndEmail: string[];
  conversionTools: string[];
  prospectRunningGoogleAdsOnTargetQuery: boolean;
  competitorsRunningGoogleAds: Array<{ domain: string; adTitle: string }>;
  adSpendLeakWarning: boolean;
  adSpendLeakReason: string | null;
  googleAdsTransparencyUrl: string;
}

// 17. Wayback Machine Historical Activity & Redesign Cadence
export interface WaybackMonthlyPoint {
  month: string; // YYYY-MM
  captures: number;
  avgBytes: number;
}

export interface WaybackHistoryData {
  firstArchivedYear: number | null;
  latestSnapshotDate: string | null;
  totalMonthlyCaptures: number;
  capturesLast12Months: number;
  estimatedLastMajorChangeDate: string | null;
  monthlyTimeline: WaybackMonthlyPoint[];
}

// 18. V3.0 6-Pillar Scoring & Decision Engine
export type V3PillarKey =
  | "speedAndMobile"
  | "uxAndConversion"
  | "searchAndMultiPageSeo"
  | "onlineActivityBrandSocial"
  | "authorityAndCompetitive"
  | "securityEmailAiReadiness";

export interface V3PillarScore {
  key: V3PillarKey;
  label: string;
  baseWeight: number;
  effectiveWeight: number;
  score: number | null;
  included: boolean;
  reasons: string[];
}

export interface V3HealthScoreBreakdown {
  overallScore: number;
  confidence: "high" | "medium" | "low";
  availableWeightPercent: number;
  pillarScores: Record<V3PillarKey, V3PillarScore>;
  excludedSignals: ExcludedSignal[];
}

export type StrategicArchetypeId =
  | "paying_for_clicks_leaky_site"
  | "invisible_on_search_solid_site"
  | "outpaced_by_faster_rivals"
  | "trust_and_deliverability_risk"
  | "growth_optimization_ready";

export interface StrategicArchetype {
  id: StrategicArchetypeId;
  label: string;
  summary: string;
  primaryBottleneck: string;
}

export type DecisionQuadrant = "quick_win" | "major_project" | "fill_in" | "long_term";
export type RoadmapPhase = "days_1_30" | "days_31_60" | "days_61_90";

export interface DecisionOpportunity {
  id: string;
  pillar: V3PillarKey;
  title: string;
  evidence: string;
  clientImpact: string;
  impactScore: number; // 1-10
  effortScore: number; // 1-10
  commercialTier?: 1 | 2 | 3;
  painConsequence?: string;
  fixOutcome?: string;
  quadrant: DecisionQuadrant;
  roadmapPhase: RoadmapPhase;
  estimatedTime: string;
  copyPasteSnippet?: string;
}

export type IndustryVertical =
  | "local_trades"
  | "ecommerce_dtc"
  | "b2b_services"
  | "clinic_hospitality"
  | "general";

export interface DecisionEngineResult {
  archetype: StrategicArchetype;
  opportunities: DecisionOpportunity[];
  primaryOutreachHook?: string;
  observableLeakChain?: string;
}

export type DiscoveryDiagnosticCode =
  | "TEMPLATE_JSONLD_POISON"
  | "TEMPLATE_META_PLACEHOLDER"
  | "MISSING_LOCATION_SIGNALS"
  | "MISSING_ADDRESS_ELEMENT"
  | "AGENCY_FOOTER_GEO_CONFLICT"
  | "VAGUE_HOMEPAGE_OFFER"
  | "MISSING_GBP_PROFILE"
  | "SUBURB_ESCALATED_TO_METRO"
  | "WHATSAPP_TEXT_ONLY"
  | "PERSONAL_EMAIL_ON_BUSINESS_SITE"
  | "NO_PUBLIC_EMAIL_FOUND";

export interface DiscoveryDiagnostic {
  code: DiscoveryDiagnosticCode;
  severity: "critical" | "high" | "medium" | "info";
  clientTitle: string;
  verifiedEvidence: string;
  businessImpact: string;
  recommendedFix: string;
}

export interface JsonLdAddressCandidate {
  rawText: string;
  streetAddress?: string;
  addressLocality?: string;
  addressRegion?: string;
  postalCode?: string;
  addressCountry?: string;
  poisoned: boolean;
  poisonReason?: string;
}

export interface MultiZoneEvidenceBag {
  zone1CommercialSlugs: string[];
  zone1PageTitles: string[];
  zone2H2Texts: string[];
  zone2H3Texts: string[];
  zone2NavLabels: string[];
  zone3AddressTexts: string[];
  zone3MapsEmbedUrls: string[];
  zone3ContactPageText: string;
  zone3Phones: string[];
  zone4ImageClues: string[];
  zone5GbpCategory: string | null;
  zone5GbpAddress: string | null;
  zone6MainBodyExcerpt: string;
  jsonLdAddresses: JsonLdAddressCandidate[];
  quarantinedAgencyCredits: string[];
}

export interface LocationResolutionResult {
  suburb: string | null;
  city: string;
  metro: string;
  province: string | null;
  country: string;
  confidence: "high" | "medium" | "low";
  source:
    | "site_evidence"
    | "gbp_verified"
    | "operator_fallback"
    | "landline_fallback"
    | "country_default";
  evidenceBreakdown: string[];
  typedCityConflict?: string;
}

export interface Stage1AuditReport {
  schemaVersion: "1.0.0";
  generatedAt: string;
  totalDurationMs: number;
  target: NormalizedTarget;
  healthScore: HealthScoreBreakdown;
  v3HealthScore?: V3HealthScoreBreakdown;
  modules: Stage1Modules;
  evidenceBag?: MultiZoneEvidenceBag;
  discoveryDiagnostics?: DiscoveryDiagnostic[];
  locationResolution?: LocationResolutionResult;
}
