/**
 * Sequence 04 — Unified 6-Pillar Scoring, ICP Fit Qualification, Contact Discovery & Vertical Playbooks.
 * See docs/IMPLEMENTATION_PLAN.md (Sequence 04) and ADR-030.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { computeIcpFit } from "../src/scoring/icp-fit.js";
import {
  discoverContactsFromHtml,
  discoverAndVerifyContacts,
  verifyEmailSyntaxAndMx,
} from "../src/modules/contact-discovery.js";
import { computeAuditDelta } from "../src/analysis/audit-delta.js";
import { runDecisionEngine } from "../src/analysis/decision-engine.js";
import { computeV3HealthScore } from "../src/scoring/health-score.js";
import { computePageGapDiff } from "../src/analysis/page-gap-diff.js";
import { runStage1Recon } from "../src/orchestrator/stage1.js";
import { makeModuleResult } from "../src/utils/http.js";
import { setDefaultDnsLookup } from "../src/utils/url.js";
import * as browserReconMod from "../src/modules/browser-recon.js";
import type {
  BrowserReconData,
  Stage1AuditReport,
  Stage1Modules,
  UxCroBrandData,
} from "../src/types/audit.js";

function makeBaseModules(): Stage1Modules {
  const skip = <T>(s: string) => makeModuleResult<T>(s, "skipped", null, Date.now());
  return {
    browserRecon: makeModuleResult<BrowserReconData>(
      "browserRecon",
      "ok",
      {
        httpStatus: 200,
        finalUrl: "https://acme.example/",
        redirected: false,
        headers: {
          server: null,
          xPoweredBy: null,
          cfRay: null,
          xVercelId: null,
          strictTransportSecurity: null,
          contentSecurityPolicy: null,
        },
        cmsAndStack: ["Shopify"],
        trackingPixels: ["Google Ads", "Meta Pixel"],
        title: "Acme Store",
        titleLength: 10,
        metaDescription: "Shop Acme",
        metaDescriptionLength: 9,
        canonicalUrl: null,
        h1: ["Acme"],
        h1Count: 1,
        h2Count: 2,
        hasViewportMeta: true,
        brokenAssetCount: 0,
        hasMixedContent: false,
        schemaTypes: ["Product"],
        navLinks: [{ label: "Shop", path: "/collections/all" }],
        socialLinks: ["https://instagram.com/acme"],
        marketingSignals: ["Klaviyo"],
      },
      Date.now(),
    ),
    pagespeed: makeModuleResult(
      "pagespeed",
      "ok",
      {
        mobile: {
          strategy: "mobile",
          scores: { performance: 38, seo: 82, accessibility: 65, bestPractices: 70 },
          vitals: { lcpMs: 6800, lcpDisplay: "6.8s", cls: 0.12, tbtMs: 420, fcpMs: 2800 },
          topCulprits: [],
        },
        desktop: null,
      },
      Date.now(),
    ),
    crux: skip("crux"),
    dnsHygiene: makeModuleResult(
      "dnsHygiene",
      "ok",
      {
        mxRecords: ["aspmx.l.google.com"],
        emailHost: "Google Workspace",
        spfStatus: "valid",
        spfRecord: "v=spf1 include:_spf.google.com ~all",
        dmarcStatus: "missing",
        dmarcRecord: null,
        recommendedDmarcRecord: "v=DMARC1; p=none; rua=mailto:dmarc@acme.example",
        nameservers: ["ns1.cloudflare.com"],
      },
      Date.now(),
    ),
    mdnObservatory: skip("mdnObservatory"),
    openPageRank: skip("openPageRank"),
    tranco: skip("tranco"),
    rdap: makeModuleResult(
      "rdap",
      "ok",
      {
        registeredAt: "2020-01-01",
        expiresAt: new Date(Date.now() + 25 * 86_400_000).toISOString(),
        domainAgeYears: 6,
        registrar: "Namecheap",
      },
      Date.now(),
    ),
    crtSubdomains: skip("crtSubdomains"),
    sitemapAiReadiness: skip("sitemapAiReadiness"),
    uxCroBrand: makeModuleResult<UxCroBrandData>(
      "uxCroBrand",
      "ok",
      {
        brandProfile: {
          businessName: "Acme Store",
          taglineOrDescription: null,
          logoUrl: null,
          brandColors: [],
          primaryOfferingSummary: null,
        },
        croAudit: {
          hasAboveFoldCtaDesktop: false,
          hasAboveFoldCtaMobile: false,
          primaryCtaText: null,
          hasClickToCall: false,
          phoneNumbersCount: 0,
          hasWhatsAppWidget: false,
          hasLeadOrContactForm: false,
          hasLiveChat: false,
          liveChatProvider: null,
          hasTrustSignals: false,
          trustSignalDetails: [],
          hasPricingOrTransparentOffer: true,
          mobileHorizontalOverflow: false,
          smallTapTargetsCount: 0,
          brokenImagesCount: 0,
        },
        accessibility: {
          totalViolations: 4,
          criticalCount: 2,
          seriousCount: 2,
          topViolations: [
            { id: "button-name", impact: "critical", help: "Buttons need text", nodesCount: 3, sampleSelector: "button.cta" },
          ],
        },
      },
      Date.now(),
    ),
    paidAdSignals: makeModuleResult(
      "paidAdSignals",
      "ok",
      {
        adPixels: ["Google Ads", "Meta Pixel"],
        analyticsTools: [],
        crmAndEmail: ["Klaviyo"],
        conversionTools: [],
        prospectRunningGoogleAdsOnTargetQuery: true,
        competitorsRunningGoogleAds: [],
        googleAdsTransparencyUrl: "https://adstransparency.google.com/?domain=acme.example",
        adSpendLeakWarning: true,
        adSpendLeakReason: "Running Google Ads + Meta Pixel on a 6.8s mobile page with no above-fold CTA",
      },
      Date.now(),
    ),
  };
}

describe("Seq04 — ICP Fit Qualification", () => {
  it("scores an ad-spending leaky Shopify site as 'hot' and an unreachable/brand-new empty domain as 'skip'", () => {
    const modules = makeBaseModules();
    const v3 = computeV3HealthScore({ modules });
    const hot = computeIcpFit({
      modules,
      v3HealthScore: v3,
      pageGapCount: 4,
      prospectGoogleRank: 18,
    });
    expect(hot.tier).toBe("hot");
    expect(hot.score).toBeGreaterThanOrEqual(70);
    expect(hot.abilityToPaySignals.length).toBeGreaterThan(0);

    const deadModules = makeBaseModules();
    deadModules.browserRecon = makeModuleResult<BrowserReconData>(
      "browserRecon",
      "error",
      null,
      Date.now(),
      { reason: "NXDOMAIN" },
    );
    deadModules.paidAdSignals = undefined;
    const skipRes = computeIcpFit({
      modules: deadModules,
      v3HealthScore: computeV3HealthScore({ modules: deadModules }),
    });
    expect(skipRes.tier).toBe("skip");
    expect(skipRes.disqualifierReason).toBeTruthy();
  });
});

describe("Seq04 — Compliant Contact Discovery & Safe Verification", () => {
  afterEach(() => {
    setDefaultDnsLookup(null);
    vi.restoreAllMocks();
  });

  it("extracts named_personal & role_inbox contacts, ignores @2x.png asset names, and verifies via DoH MX", async () => {
    const html = `
      <html>
        <head>
          <script type="application/ld+json">
            {"@type":"Organization","founder":{"@type":"Person","name":"Sarah Nkosi","jobTitle":"Managing Director","email":"sarah@acme.co.za"}}
          </script>
        </head>
        <body>
          <img src="/assets/hero@2x.png" />
          <a href="mailto:info@acme.co.za">Email us</a>
          <p>Sales: sales@acme.co.za | Call +27 21 555 0199</p>
        </body>
      </html>
    `;
    const extracted = discoverContactsFromHtml(html, "https://acme.co.za/contact", "acme.co.za");
    expect(extracted.map((c) => c.email)).toEqual(
      expect.arrayContaining(["sarah@acme.co.za", "sales@acme.co.za", "info@acme.co.za"]),
    );
    expect(extracted.some((c) => c.email.includes("hero@2x.png"))).toBe(false);
    expect(extracted[0]?.email).toBe("sarah@acme.co.za");
    expect(extracted[0]?.emailType).toBe("named_personal");
    expect(extracted[0]?.firstName).toBe("Sarah");

    setDefaultDnsLookup(async () => [{ address: "1.1.1.1", family: 4 }]);
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () =>
        new Response(JSON.stringify({ Status: 0, Answer: [{ data: "10 aspmx.l.google.com." }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );

    const mxCheck = await verifyEmailSyntaxAndMx("sarah@acme.co.za");
    expect(mxCheck.status).toBe("syntax_mx_ok");

    const disposableCheck = await verifyEmailSyntaxAndMx("bob@mailinator.com");
    expect(disposableCheck.status).toBe("invalid");

    const full = await discoverAndVerifyContacts({
      domain: "acme.co.za",
      pages: [{ url: "https://acme.co.za/contact", html }],
    });
    expect(full[0]?.verificationStatus).toBe("syntax_mx_ok");
    expect(full[0]?.isPrimary).toBe(true);
  });
});

describe("Seq04 — Decision Engine Hooks, Vertical Playbooks, Stage 1 V3 Score & Audit Delta", () => {
  afterEach(() => {
    setDefaultDnsLookup(null);
    vi.restoreAllMocks();
  });

  it("produces WCAG/expiry opportunities, observableLeakChain, and primaryOutreachHook", () => {
    const modules = makeBaseModules();
    const v3 = computeV3HealthScore({ modules });
    const decision = runDecisionEngine({
      target: {
        rawInput: "https://acme.example",
        normalizedUrl: "https://acme.example",
        origin: "https://acme.example",
        hostname: "acme.example",
        registrableDomain: "acme.example",
      },
      modules,
      v3HealthScore: v3,
      vertical: "ecommerce_dtc",
    });

    expect(decision.primaryOutreachHook).toBeTruthy();
    expect(decision.observableLeakChain).toBeTruthy();
    expect(decision.opportunities.some((o) => o.id === "opp-accessibility")).toBe(true);
    expect(decision.opportunities.some((o) => o.id === "opp-domain-expiry")).toBe(true);
  });

  it("supports US/UK/AU country location hints in computePageGapDiff", () => {
    const stage1: Stage1AuditReport = {
      schemaVersion: "1.0.0",
      generatedAt: new Date().toISOString(),
      totalDurationMs: 10,
      target: {
        rawInput: "https://prospect.co.uk",
        normalizedUrl: "https://prospect.co.uk",
        origin: "https://prospect.co.uk",
        hostname: "prospect.co.uk",
        registrableDomain: "prospect.co.uk",
      },
      healthScore: {
        overallScore: 50,
        confidence: "medium",
        availableWeightPercent: 50,
        pillarScores: {} as never,
        excludedSignals: [],
      },
      modules: makeBaseModules(),
    };

    const rival = makeBaseModules();
    rival.browserRecon = makeModuleResult<BrowserReconData>(
      "browserRecon",
      "ok",
      {
        ...rival.browserRecon.data!,
        navLinks: [
          { label: "London Emergency Service", path: "/london-emergency-service" },
          { label: "Manchester Plumbing", path: "/manchester-plumbing" },
        ],
      },
      Date.now(),
    );

    const diff = computePageGapDiff(
      stage1,
      [
        {
          candidate: {
            domain: "rival.co.uk",
            sampleUrl: "https://rival.co.uk/",
            googleRank: 1,
            bingRank: null,
            selectionSource: "serp",
          },
          browserRecon: rival.browserRecon,
          pagespeed: rival.pagespeed,
          sitemapAiReadiness: rival.sitemapAiReadiness,
          dnsHygiene: rival.dnsHygiene,
          mdnObservatory: rival.mdnObservatory,
          openPageRank: null,
        },
      ],
      { country: "uk" },
    );

    expect(diff.status).toBe("ok");
    expect(diff.gaps.some((g) => g.category === "location")).toBe(true);
  });

  it("computes v3HealthScore during Stage 1 recon", async () => {
    setDefaultDnsLookup(async () => [{ address: "93.184.216.34", family: 4 }]);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("not found", { status: 404 }));
    vi.spyOn(browserReconMod, "runBrowserRecon").mockResolvedValue(
      makeBaseModules().browserRecon,
    );

    const s1 = await runStage1Recon("https://acme.example", {
      skipVisuals: true,
      keepBrowserOpen: true,
    });
    expect(s1.v3HealthScore).toBeDefined();
    expect(s1.v3HealthScore?.overallScore).toBeGreaterThanOrEqual(0);
  });

  it("computes re-audit delta summary between two audits", () => {
    const prevMods = makeBaseModules();
    const currMods = makeBaseModules();
    currMods.pagespeed.data!.mobile!.vitals.lcpMs = 3200;
    currMods.pagespeed.data!.mobile!.vitals.lcpDisplay = "3.2s";
    currMods.pagespeed.data!.mobile!.scores.performance = 72;
    currMods.dnsHygiene.data!.dmarcStatus = "enforced";

    const prevV3 = computeV3HealthScore({ modules: prevMods });
    const currV3 = computeV3HealthScore({ modules: currMods });

    const delta = computeAuditDelta(
      { v3HealthScore: currV3, modules: currMods, googleRank: 6 },
      { v3HealthScore: prevV3, modules: prevMods, googleRank: 14 },
    );
    expect(delta.healthScoreDelta).toBeGreaterThan(0);
    expect(delta.mobileLcpDeltaMs).toBeLessThan(0);
    expect(delta.dmarcChanged).toBe("missing -> enforced");
    expect(delta.googleRankDelta).toBe(8);
  });
});
