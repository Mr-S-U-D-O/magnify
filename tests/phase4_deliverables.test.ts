import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createLocalStoragePorts } from "../src/adapters/local/local-repositories.js";
import { runDecisionEngine } from "../src/analysis/decision-engine.js";
import { computePageGapDiff } from "../src/analysis/page-gap-diff.js";
import { DEFAULT_BRANDING } from "../src/config/branding.js";
import { buildQuickWinFixPack } from "../src/lead-magnet/fix-pack.js";
import { renderAuditMicrositeHtml } from "../src/lead-magnet/microsite-template.js";
import type { FullAuditReport } from "../src/orchestrator/full-audit.js";
import type { SerpSearchResponse } from "../src/serp/types.js";
import { syncCompletedAuditToPorts, type FullAuditReportLike } from "../src/outreach/crm-sync-logic.js";
import { renderFullDossierHtml } from "../src/pdf/dossier-template.js";
import { computeV3HealthScore } from "../src/scoring/health-score.js";
import { createSessionCookieValue } from "../src/server/middleware/operator-auth.js";
import { createMicrositeRoutes } from "../src/server/routes/microsite.js";
import { createOutreachApiRoutes } from "../src/server/routes/outreach-api.js";
import { lintAndCleanClientCopy } from "../src/synthesis/client-copy-linter.js";
import { packVerifiedEvidence } from "../src/synthesis/evidence-packer.js";
import { buildDeterministicDualNarrative } from "../src/synthesis/fallback-compiler.js";
import {
  containsHallucinatedMetric,
  containsInternalJargon,
} from "../src/synthesis/text-guard.js";
import type {
  BrandReputationData,
  BrowserReconData,
  CruxData,
  DnsHygieneData,
  MdnObservatoryData,
  MultiPageCrawlData,
  OpenPageRankData,
  RdapData,
  SitemapAiReadinessData,
  SocialActivityData,
  Stage1AuditReport,
  Stage1Modules,
  UxCroBrandData,
  VisualCaptureData,
} from "../src/types/audit.js";
import { callGeminiJson } from "../src/utils/gemini-client.js";
import { makeModuleResult } from "../src/utils/http.js";
import { normalizeTargetUrl } from "../src/utils/url.js";

const tempDirs: string[] = [];
const originalFetch = globalThis.fetch;

async function makeTempPorts() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "magnify-phase4-"));
  tempDirs.push(dir);
  return createLocalStoragePorts({
    dbPath: ":memory:",
    outputDir: path.join(dir, "output"),
    operatorEmail: "op@agency.test",
  });
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeMinimalReport(overrides?: {
  crawlStatus?: "ok" | "error";
  brandStatus?: "ok" | "error";
}): FullAuditReport {
  const modules: Stage1Modules = {
    browserRecon: makeModuleResult<BrowserReconData>(
      "browserRecon",
      "ok",
      {
        httpStatus: 200,
        finalUrl: "https://plumber.co.za/",
        redirected: false,
        headers: {
          server: "cloudflare",
          xPoweredBy: null,
          cfRay: "123",
          xVercelId: null,
          strictTransportSecurity: null,
          contentSecurityPolicy: null,
        },
        cmsAndStack: ["WordPress"],
        trackingPixels: [],
        title: "Cape Town Plumber",
        titleLength: 17,
        metaDescription: "Reliable plumbing repairs and emergency geyser installations in Cape Town.",
        metaDescriptionLength: 74,
        canonicalUrl: "https://plumber.co.za/",
        h1: ["Cape Town Plumber"],
        h1Count: 1,
        h2Count: 2,
        hasViewportMeta: true,
        brokenAssetCount: 0,
        hasMixedContent: false,
        schemaTypes: ["Plumber"],
        navLinks: [{ label: "Contact", path: "/contact" }],
        socialLinks: ["https://facebook.com/capetownplumber"],
        marketingSignals: [],
      },
      Date.now(),
    ),
    pagespeed: makeModuleResult(
      "pagespeed",
      "ok",
      {
        mobile: {
          strategy: "mobile",
          scores: { performance: 48, seo: 80, accessibility: 75, bestPractices: 75 },
          vitals: { lcpMs: 4200, lcpDisplay: "4.2s", cls: 0.05, tbtMs: 250, fcpMs: 1800 },
          topCulprits: [],
        },
        desktop: null,
      },
      Date.now(),
    ),
    crux: makeModuleResult<CruxData>("crux", "skipped", null, Date.now()),
    dnsHygiene: makeModuleResult<DnsHygieneData>(
      "dnsHygiene",
      "ok",
      {
        mxRecords: ["10 aspmx.l.google.com"],
        emailHost: "Google Workspace",
        spfStatus: "valid",
        spfRecord: "v=spf1 include:_spf.google.com ~all",
        dmarcStatus: "missing",
        dmarcRecord: null,
        recommendedDmarcRecord: "v=DMARC1; p=none; rua=mailto:dmarc@plumber.co.za; adkim=r; aspf=r",
        nameservers: ["ns1.plumber.co.za"],
      },
      Date.now(),
    ),
    rdap: makeModuleResult<RdapData>("rdap", "skipped", null, Date.now()),
    openPageRank: makeModuleResult<OpenPageRankData>("openPageRank", "skipped", null, Date.now()),
    mdnObservatory: makeModuleResult<MdnObservatoryData>(
      "mdnObservatory",
      "ok",
      {
        grade: "D",
        score: 35,
        testsPassed: 5,
        testsFailed: 5,
        testsQuantity: 10,
        failedHeaders: ["content-security-policy", "strict-transport-security"],
      },
      Date.now(),
    ),
    sitemapAiReadiness: makeModuleResult<SitemapAiReadinessData>(
      "sitemapAiReadiness",
      "ok",
      {
        robotsTxtFound: true,
        aiBotPolicy: {
          gptBot: "allowed",
          oaiSearchBot: "allowed",
          googleExtended: "allowed",
          perplexityBot: "allowed",
          claudeBot: "allowed",
          ccBot: "allowed",
          allBlockedCount: 0,
        },
        sitemapFound: true,
        sitemapUrlsChecked: ["https://plumber.co.za/sitemap.xml"],
        totalUrlsSampled: 12,
        hasLlmsTxt: false,
        newestLastmod: null,
        daysSinceLastUpdate: 10,
        internalPaths: ["/contact"],
      },
      Date.now(),
    ),
    multiPageCrawl: makeModuleResult<MultiPageCrawlData>(
      "multiPageCrawl",
      overrides?.crawlStatus ?? "ok",
      overrides?.crawlStatus === "error"
        ? null
        : {
            pagesCrawled: [],
            summary: {
              pagesAudited: 3,
              brokenPagesCount: 0,
              thinContentPages: [],
              duplicateTitleGroups: [],
              duplicateMetaGroups: [],
              missingH1Pages: [],
              totalImgsMissingAlt: 2,
              missingOgShareCardPagesCount: 1,
              redirectChainsCount: 0,
              avgWordCount: 400,
            },
          },
      Date.now(),
      overrides?.crawlStatus === "error" ? { reason: "Navigation timeout" } : undefined,
    ),
    uxCroBrand: makeModuleResult<UxCroBrandData>(
      "uxCroBrand",
      "ok",
      {
        brandProfile: {
          businessName: "Cape Town Plumber",
          taglineOrDescription: "Emergency geyser & plumbing repairs",
          primaryOfferingSummary: "24/7 residential & commercial plumbing",
          brandColors: ["#0F172A"],
          logoUrl: null,
        },
        croAudit: {
          hasAboveFoldCtaDesktop: false,
          hasAboveFoldCtaMobile: false,
          primaryCtaText: null,
          hasClickToCall: true,
          phoneNumbersCount: 1,
          hasWhatsAppWidget: true,
          hasLeadOrContactForm: true,
          hasLiveChat: false,
          liveChatProvider: null,
          hasTrustSignals: true,
          trustSignalDetails: [],
          hasPricingOrTransparentOffer: false,
          mobileHorizontalOverflow: false,
          smallTapTargetsCount: 1,
          brokenImagesCount: 0,
        },
        accessibility: {
          totalViolations: 3,
          criticalCount: 1,
          seriousCount: 2,
          topViolations: [
            {
              id: "color-contrast",
              impact: "serious",
              help: "Low contrast",
              nodesCount: 4,
              sampleSelector: ".btn",
            },
          ],
        },
      },
      Date.now(),
    ),
    socialActivity: makeModuleResult<SocialActivityData>(
      "socialActivity",
      "ok",
      {
        channels: [
          {
            platform: "Facebook",
            status: "linked_unverified",
            url: "https://facebook.com/capetownplumber",
            handle: "capetownplumber",
          },
        ],
        activeChannelsCount: 0,
        missingCoreChannels: ["Instagram", "LinkedIn"],
        brokenSocialLinks: [],
      },
      Date.now(),
    ),
    visualCapture: makeModuleResult<VisualCaptureData>("visualCapture", "skipped", null, Date.now()),
  };

  const normalized = normalizeTargetUrl("https://plumber.co.za/");
  const stage1: Stage1AuditReport = {
    schemaVersion: "1.0.0",
    generatedAt: "2026-06-01T10:00:00.000Z",
    totalDurationMs: 1000,
    target: normalized,
    healthScore: {
      overallScore: 52,
      confidence: "medium",
      availableWeightPercent: 100,
      pillarScores: {} as Stage1AuditReport["healthScore"]["pillarScores"],
      excludedSignals: [],
    },
    modules,
  };
  const v3HealthScore = computeV3HealthScore({
    modules,
    prospectGoogleRank: undefined,
    pageGapCount: 0,
  });
  const pageGapDiff = computePageGapDiff(stage1, [], { country: "za" });
  const decisionEngine = runDecisionEngine({
    target: normalized,
    modules,
    v3HealthScore,
    pageGapDiff,
    competitorCount: 0,
    prospectGoogleRank: null,
  });

  return {
    schemaVersion: "3.0.0",
    generatedAt: "2026-06-01T10:00:00.000Z",
    totalDurationMs: 1200,
    stage1,
    stage2: {
      query: {
        query: "plumber Cape Town",
        primaryQuery: "plumber Cape Town",
        queriesUsed: ["plumber Cape Town"],
        businessScope: "local",
        requestedScope: "auto",
        city: "Cape Town",
        country: "ZA",
        source: "inferred_heuristic",
        confidence: "high",
        rationale: "Local service query",
      },
      googleSerp: makeModuleResult<SerpSearchResponse>("serp", "skipped", null, Date.now()),
      bingSerp: makeModuleResult<SerpSearchResponse>("serp", "skipped", null, Date.now()),
      selection: {
        prospectRanks: {
          googleRank: null,
          googleRankingUrl: null,
          bingRank: null,
          bingRankingUrl: null,
          googleLocalPackMentioned: false,
        },
        selectedCompetitors: [],
        backupCandidates: [],
        filteredOut: [],
      },
      brandReputation: makeModuleResult<BrandReputationData>(
        "brandReputation",
        overrides?.brandStatus ?? "error",
        null,
        Date.now(),
        { reason: "SERP quota exceeded" },
      ),
    },
    stage3: {
      matrix: [],
      competitors: [],
      pageGapDiff,
    },
    v3HealthScore,
    decisionEngine,
  };
}

describe("Phase 4 Deliverables, Guards, Gemini, PDFs & Microsite", () => {
  it("1. Text guards allow normal 'r' + digit prose and Stage 4 load shedding while catching real hallucinations & jargon (R2-01)", () => {
    const safeProse = [
      "for 30 days",
      "your 3 top pages",
      "under 2.5s",
      "over 50% faster",
      "Competitor 1",
      "Tier 1",
      "year 2026",
      "3 clicks to checkout",
      "25% higher mobile score",
    ];
    for (const phrase of safeProse) {
      expect(containsHallucinatedMetric(phrase), `false positive on "${phrase}"`).toBe(false);
    }

    const hallucinated = [
      "R 15,000",
      "R15000",
      "$4,500",
      "USD 500",
      "12.5k monthly searches",
      "35% uplift",
      "3x more leads",
    ];
    for (const phrase of hallucinated) {
      expect(containsHallucinatedMetric(phrase), `missed "${phrase}"`).toBe(true);
    }

    expect(containsInternalJargon("Stage 4 load shedding")).toBe(false);
    expect(containsInternalJargon("MDN Observatory")).toBe(true);
    expect(containsInternalJargon("Open PageRank")).toBe(true);

    const properNoun = lintAndCleanClientCopy("Serving Beacon Bay and Magic Carpet Cleaners", {
      allowTrailingPeriod: true,
    });
    expect(properNoun.cleaned).toContain("Beacon Bay");
    expect(properNoun.cleaned).toContain("Magic Carpet");

    const inflected = lintAndCleanClientCopy("We are elevating and unlocking results.", {
      allowTrailingPeriod: true,
    });
    expect(inflected.slopHits).toEqual(["unlocking", "elevating"]);
  });

  it("2. Gemini client sends maxOutputTokens, retries once on Zod failure, and Worker forwards env.GEMINI_MODEL (R2-02)", async () => {
    let calls = 0;
    let capturedBody: Record<string, unknown> | null = null;
    const mockFetch: typeof fetch = async (_input, init) => {
      calls += 1;
      capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      const text =
        calls === 1
          ? JSON.stringify({ wrongField: 123 })
          : JSON.stringify({ subject: "Quick fix", bodyText: "Hello there" });
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const result = await callGeminiJson({
      apiKey: "test-key-123456",
      model: "gemini-custom-test",
      prompt: "Write JSON",
      schema: z.object({ subject: z.string(), bodyText: z.string() }),
      fetchFn: mockFetch,
      retryDelaysMs: [1],
    });

    expect(result.ok).toBe(true);
    expect(calls).toBe(2);
    const genCfg = capturedBody?.["generationConfig"] as Record<string, unknown> | undefined;
    expect(genCfg?.["maxOutputTokens"]).toBe(4096);

    const ports = await makeTempPorts();
    const op = await ports.operators.ensureDefaultOperator("op@agency.test", "Mosa");
    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "plumber.co.za",
      normalizedUrl: "https://plumber.co.za/",
      companyName: "Cape Town Plumber",
      sourceType: "manual",
    });
    await ports.leads.update(lead.id, { lifecycleState: "audited" });
    await ports.leads.addContact({
      leadId: lead.id,
      email: "owner@plumber.co.za",
      emailType: "named_personal",
      isPrimary: true,
    });
    await ports.audits.create({
      leadId: lead.id,
      tier: "full_deep",
      status: "completed",
      v3HealthScore: 52,
      evidenceSummaryJson: JSON.stringify({
        headline: "Slow mobile site",
        topThreeFixes: [{ title: "Fix DMARC", effort: "10 min", whatWeFound: "Missing", whyItMatters: "Trust" }],
      }),
    });

    let requestedGeminiUrl = "";
    globalThis.fetch = (async (input) => {
      requestedGeminiUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      subject: "plumber.co.za quick win",
                      bodyText: "Hi there, quick note on your mobile speed.",
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const apiApp = createOutreachApiRoutes({
      getPorts: () => ports,
      getOperatorEmail: () => "op@agency.test",
      getAppBaseUrl: () => "https://app.magnify.test",
      getEncryptionKey: () => "enc-key-123",
      getClientId: () => "client-id",
      getClientSecret: () => "client-secret",
      getTokenSecret: () => "tok-secret",
      getGeminiApiKey: () => "test-key-123456",
      getGeminiModel: (env) => (env as { GEMINI_MODEL?: string }).GEMINI_MODEL,
    });
    const rootApp = new Hono();
    rootApp.route("/api", apiApp);

    const res = await rootApp.request(
      `/api/sheet/${lead.id}/generate-email`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "email1_brief" }),
      },
      { GEMINI_MODEL: "gemini-worker-override" },
    );
    expect(res.status).toBe(200);
    expect(requestedGeminiUrl).toContain("gemini-worker-override");
  });

  it("3. Evidence packer surfaces unavailable signals + a11y details; Dossier & Microsite never fake failed crawl or render stars (R2-12, R2-13, R5-08)", () => {
    const report = makeMinimalReport({ crawlStatus: "error", brandStatus: "error" });
    const bundle = packVerifiedEvidence(report);

    expect(bundle.unavailableSignals.some((s) => s.source === "brandReputation")).toBe(true);
    expect(bundle.v3?.accessibilityDetail?.criticalCount).toBe(1);
    expect(bundle.v3?.accessibilityDetail?.seriousCount).toBe(2);
    expect(bundle.verifiedFacts.securityAndEmail.missingSecurityHeaders).toContain(
      "Content-Security-Policy",
    );

    const dual = buildDeterministicDualNarrative(bundle);
    const dossierHtml = renderFullDossierHtml({
      report,
      bundle,
      dual,
      branding: DEFAULT_BRANDING,
      logoDataUri: null,
      assets: {
        desktopHero: null,
        mobileHero: null,
        desktopAnnotated: null,
        mobileAnnotated: null,
        crop1: null,
        crop2: null,
        competitor1Desktop: null,
        competitor1Mobile: null,
      },
    });

    expect(dossierHtml).toContain("Multi-page crawl unavailable");
    expect(dossierHtml).not.toContain("Broken: 0 · Thin: 0");
    expect(dossierHtml).not.toContain("★");
    expect(dossierHtml).toContain("Linked (unverified)");

    const fixPack = buildQuickWinFixPack({
      domain: "plumber.co.za",
      origin: "https://plumber.co.za",
      businessName: "Cape Town Plumber",
      city: "Cape Town",
      country: "ZA",
    });

    const micrositeHtml = renderAuditMicrositeHtml({
      slug: "plumber-co-za-abc12345",
      domain: "plumber.co.za",
      companyName: "Cape Town Plumber",
      healthScore: 52,
      country: "ZA",
      headline: dual.brief.coverHeadline,
      archetypeLabel: "Slow Mobile Funnel",
      topThreeFixes: [],
      fixPack,
      agencyName: "Acme Digital",
      tallyFormUrl: "javascript:alert(1)",
      dossierBreakdown: {
        gbp: { found: true, title: "Cape Town Plumber", rating: 4.8, reviewCount: 42 },
        crawlSummary: {
          pagesAudited: 0,
          brokenPagesCount: 0,
          thinPagesCount: 0,
          missingAltsCount: 0,
          pages: [],
        },
      },
    });

    expect(micrositeHtml).toContain("Multi-page site crawl: Unavailable");
    expect(micrositeHtml).not.toContain("★");
    expect(micrositeHtml).not.toContain("javascript:alert(1)");
    expect(micrositeHtml).toContain("https://tally.so/r/J12rNJ");
  });

  it("4. Microsite enforces unguessable slugs, completed status, safe detail, preview suppression, and Tally lead transition (R1-12, R3-08, R4-12)", async () => {
    const ports = await makeTempPorts();
    const op = await ports.operators.ensureDefaultOperator("op@agency.test", "Mosa");

    const baseReport = makeMinimalReport();
    const reportLike: FullAuditReportLike = {
      stage1: baseReport.stage1,
      stage2: { brandReputation: baseReport.stage2.brandReputation },
      v3HealthScore: baseReport.v3HealthScore,
      decisionEngine: baseReport.decisionEngine,
    };

    const synced = await syncCompletedAuditToPorts(ports, reportLike, {
      operatorEmail: op.email,
      contactEmail: "owner@plumber.co.za",
    });
    expect(synced.audit.publicSlug).toMatch(/^plumber-co-za-[a-zA-Z0-9_-]{8}$/);

    // Queued audit should 404 on microsite
    const queuedLead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "queued.co.za",
      normalizedUrl: "https://queued.co.za/",
      companyName: "Queued Co",
      sourceType: "manual",
    });
    const queuedAudit = await ports.audits.create({
      leadId: queuedLead.id,
      tier: "full_deep",
      status: "queued",
      publicSlug: "queued-co-za-12345678",
    });

    const secret = "test-session-secret";
    const app = new Hono();
    app.route(
      "/r",
      createMicrositeRoutes({
        getPorts: () => ports,
        getIpSalt: () => secret,
        getSessionSecret: () => secret,
      }),
    );

    const queuedRes = await app.request(`/r/${queuedAudit.publicSlug}`);
    expect(queuedRes.status).toBe(404);

    // ?preview=1 and valid mag_session cookie do not increment micrositeViewsCount
    const previewRes = await app.request(`/r/${synced.audit.publicSlug}?preview=1`);
    expect(previewRes.status).toBe(200);
    expect(previewRes.headers.get("x-robots-tag")).toContain("noindex");
    const cookieVal = await createSessionCookieValue("op@agency.test", secret);
    const cookieRes = await app.request(`/r/${synced.audit.publicSlug}`, {
      headers: { Cookie: `mag_session=${cookieVal}` },
    });
    expect(cookieRes.status).toBe(200);

    const previewEventRes = await app.request(`/r/${synced.audit.publicSlug}/event?preview=1`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventType: "microsite_view", detail: 12345 }),
    });
    expect(previewEventRes.status).toBe(200);
    const afterPreview = await ports.audits.getById(synced.audit.id);
    expect(afterPreview?.micrositeViewsCount).toBe(0);

    // Public event with non-string detail does not throw 500
    const publicEventRes = await app.request(`/r/${synced.audit.publicSlug}/event`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventType: "microsite_view", detail: 12345 }),
    });
    expect(publicEventRes.status).toBe(200);
    const afterPublicView = await ports.audits.getById(synced.audit.id);
    expect(afterPublicView?.micrositeViewsCount).toBe(1);

    // tally_submitted creates high_intent notification & transitions lead
    const tallyRes = await app.request(`/r/${synced.audit.publicSlug}/event`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventType: "tally_submitted", detail: "sub-999" }),
    });
    expect(tallyRes.status).toBe(200);

    const updatedLead = await ports.leads.getById(synced.lead.id);
    expect(updatedLead?.lifecycleState).toBe("tally_submitted");
    const notifications = await ports.notifications.listUnread(op.id);
    expect(notifications.some((n) => n.kind === "high_intent")).toBe(true);
  });
});
