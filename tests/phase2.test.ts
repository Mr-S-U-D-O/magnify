import { describe, expect, it } from "vitest";
import { computePageGapDiff, isBoilerplatePath } from "../src/analysis/page-gap-diff.js";
import { isExcludedCompetitorDomain } from "../src/constants/directory-blocklist.js";
import type { CompetitorBenchmarkBundle } from "../src/orchestrator/competitor-benchmark.js";
import { computeHealthScore } from "../src/scoring/health-score.js";
import { normalizeBrightDataResponse } from "../src/serp/brightdata.js";
import { selectCompetitorsFromSerp } from "../src/serp/competitor-finder.js";
import { normalizeSerperResponse } from "../src/serp/serper.js";
import type { ModuleResult, Stage1AuditReport, Stage1Modules } from "../src/types/audit.js";

function makeStub<T>(
  source: string,
  status: ModuleResult<T>["status"],
  data: NoInfer<T> | null = null,
  reason?: string,
): ModuleResult<T> {
  return {
    source,
    status,
    data,
    fetchedAt: new Date().toISOString(),
    durationMs: 10,
    fromCache: false,
    reason,
  };
}

describe("Calibrated Health Score Guardrails", () => {
  it("caps Authority & Freshness weight when OpenPageRank is skipped and penalizes missing DMARC + schema + llms.txt", () => {
    const modules: Stage1Modules = {
      browserRecon: makeStub("browserRecon", "ok", {
        httpStatus: 200,
        finalUrl: "https://smb.co.za/",
        redirected: false,
        headers: {
          server: "nginx",
          xPoweredBy: null,
          cfRay: null,
          xVercelId: null,
          strictTransportSecurity: null,
          contentSecurityPolicy: null,
        },
        cmsAndStack: ["WordPress"],
        trackingPixels: [],
        title: "Local Plumber Johannesburg | Best Plumber",
        titleLength: 41,
        metaDescription: "Reliable plumbing services across Johannesburg and Roodepoort with 24/7 emergency callouts.",
        metaDescriptionLength: 92,
        canonicalUrl: "https://smb.co.za/",
        h1: ["Local Plumber Johannesburg"],
        h1Count: 1,
        h2Count: 4,
        hasViewportMeta: true,
        brokenAssetCount: 0,
        hasMixedContent: false,
        schemaTypes: [], // Missing LocalBusiness/Organization
        navLinks: [{ label: "Home", path: "/" }],
      }),
      pagespeed: makeStub("pagespeed", "skipped", null, "Key unset"),
      crux: makeStub("crux", "skipped", null, "Key unset"),
      dnsHygiene: makeStub("dnsHygiene", "ok", {
        mxRecords: ["10 mail.smb.co.za"],
        emailHost: "cPanel/Custom",
        spfStatus: "valid",
        spfRecord: "v=spf1 +a +mx ~all",
        dmarcStatus: "missing",
        dmarcRecord: null,
        recommendedDmarcRecord: "v=DMARC1; p=quarantine;",
        nameservers: ["ns1.smb.co.za"],
      }),
      mdnObservatory: makeStub("mdnObservatory", "ok", {
        grade: "B",
        score: 70,
        testsPassed: 7,
        testsFailed: 3,
        testsQuantity: 10,
        failedHeaders: [],
      }),
      openPageRank: makeStub("openPageRank", "skipped", null, "Key unset"),
      tranco: makeStub("tranco", "insufficient_data", null, "Unranked"),
      rdap: makeStub("rdap", "insufficient_data", null, "404"),
      crtSubdomains: makeStub("crtSubdomains", "ok", {
        uniqueSubdomainCount: 1,
        notableSubdomains: [],
        sampleSubdomains: [],
      }),
      sitemapAiReadiness: makeStub("sitemapAiReadiness", "ok", {
        robotsTxtFound: true,
        hasLlmsTxt: false,
        aiBotPolicy: {
          gptBot: "unspecified",
          oaiSearchBot: "unspecified",
          googleExtended: "unspecified",
          perplexityBot: "unspecified",
          claudeBot: "unspecified",
          ccBot: "unspecified",
          allBlockedCount: 0,
        },
        sitemapFound: true,
        sitemapUrlsChecked: ["https://smb.co.za/sitemap.xml"],
        totalUrlsSampled: 12,
        newestLastmod: new Date().toISOString(),
        daysSinceLastUpdate: 5,
        internalPaths: ["/", "/contact"],
      }),
    };

    const score = computeHealthScore(modules);
    // Authority & Freshness should only contribute 40% of 15 = 6% (not 15%)
    expect(score.availableWeightPercent).toBe(61);
    // Security & Email: (80*0.5 + 100*0.5) - 30 (missing DMARC) = 60
    expect(score.pillarScores.securityAndEmail.score).toBe(60);
    // AI Search Readiness: 100 - 35 (no schema) - 15 (no llms.txt) = 50
    expect(score.pillarScores.aiSearchReadiness.score).toBe(50);
    // Realistic overall score band (under 75)
    expect(score.overallScore).toBeLessThan(75);
  });
});

describe("Directory Blocklist & Competitor Selector", () => {
  it("excludes global and ZA directories and splits Top 3 + 3 backups", () => {
    expect(isExcludedCompetitorDomain("www.hellopeter.com", ["global", "za"]).excluded).toBe(true);
    expect(isExcludedCompetitorDomain("snupit.co.za", ["global", "za"]).excluded).toBe(true);
    expect(isExcludedCompetitorDomain("jhbplumbing.co.za", ["global", "za"]).excluded).toBe(false);

    const googleSerp = normalizeSerperResponse(
      {
        organic: [
          { position: 1, title: "Snupit", link: "https://www.snupit.co.za/plumbers" },
          { position: 2, title: "Prospect", link: "https://macramos.co.za/" },
          { position: 3, title: "Comp 1", link: "https://comp1.co.za/plumbing" },
          { position: 4, title: "Comp 1 Dup", link: "https://www.comp1.co.za/geyser" },
          { position: 5, title: "HelloPeter", link: "https://www.hellopeter.com/plumber" },
          { position: 6, title: "Comp 2", link: "https://comp2.co.za/" },
          { position: 7, title: "Comp 3", link: "https://comp3.co.za/" },
          { position: 8, title: "Comp 4", link: "https://comp4.co.za/" },
          { position: 9, title: "Comp 5", link: "https://comp5.co.za/" },
          { position: 10, title: "Comp 6", link: "https://comp6.co.za/" },
        ],
        places: [{ position: 1, title: "MacRamos Plumbing", website: "https://macramos.co.za" }],
      },
      { engine: "google", query: "plumber johannesburg", country: "za" },
    );

    const selection = selectCompetitorsFromSerp({
      prospectDomain: "macramos.co.za",
      googleSerp,
      bingSerp: null,
      regions: ["global", "za"],
    });

    expect(selection.prospectRanks.googleRank).toBe(2);
    expect(selection.prospectRanks.googleLocalPackMentioned).toBe(true);
    expect(selection.selectedCompetitors.map((c) => c.domain)).toEqual([
      "comp1.co.za",
      "comp2.co.za",
      "comp3.co.za",
    ]);
    expect(selection.backupCandidates.map((c) => c.domain)).toEqual([
      "comp4.co.za",
      "comp5.co.za",
      "comp6.co.za",
    ]);
    expect(selection.filteredOut.map((f) => f.domain)).toEqual([
      "snupit.co.za",
      "hellopeter.com",
    ]);
  });

  it("normalizes Bright Data payloads cleanly", () => {
    const bd = normalizeBrightDataResponse(
      {
        organic: [
          { rank: 1, title: "Alpha Plumbers", link: "https://alphaplumbers.co.za/services" },
        ],
        snack_pack: [
          { rank: 1, title: "Alpha Plumbers", website: "https://alphaplumbers.co.za", rating: 4.8, reviews_cnt: 52 },
        ],
      },
      { engine: "bing", query: "plumber johannesburg", country: "za" },
    );
    expect(bd.engine).toBe("bing");
    expect(bd.organic[0]?.domain).toBe("alphaplumbers.co.za");
    expect(bd.localPack[0]?.reviews).toBe(52);
  });
});

describe("Sitemap & Nav Page-Gap Diff", () => {
  it("filters boilerplate, clusters cross-competitor gaps, and guards blocked prospects", () => {
    expect(isBoilerplatePath("/privacy-policy")).toBe(true);
    expect(isBoilerplatePath("/2023/05/old-post")).toBe(true);
    expect(isBoilerplatePath("/services/geyser-repairs")).toBe(false);

    const blockedProspect = {
      schemaVersion: "1.0.0",
      generatedAt: "",
      totalDurationMs: 0,
      target: {
        rawInput: "https://prospect.co.za",
        normalizedUrl: "https://prospect.co.za",
        origin: "https://prospect.co.za",
        hostname: "prospect.co.za",
        registrableDomain: "prospect.co.za",
      },
      healthScore: {} as Stage1AuditReport["healthScore"],
      modules: {
        browserRecon: makeStub("browserRecon", "blocked", null, "403"),
        sitemapAiReadiness: makeStub("sitemapAiReadiness", "ok", {
          robotsTxtFound: false,
          hasLlmsTxt: false,
          aiBotPolicy: {
            gptBot: "unspecified",
            oaiSearchBot: "unspecified",
            googleExtended: "unspecified",
            perplexityBot: "unspecified",
            claudeBot: "unspecified",
            ccBot: "unspecified",
            allBlockedCount: 0,
          },
          sitemapFound: false,
          sitemapUrlsChecked: [],
          totalUrlsSampled: 0,
          newestLastmod: null,
          daysSinceLastUpdate: null,
          internalPaths: [],
        }),
      } as unknown as Stage1Modules,
    } satisfies Stage1AuditReport;

    const compBundle: CompetitorBenchmarkBundle = {
      candidate: {
        domain: "comp1.co.za",
        sampleUrl: "https://comp1.co.za",
        googleRank: 1,
        bingRank: null,
        selectionSource: "serp",
      },
      browserRecon: makeStub("browserRecon", "ok", {
        httpStatus: 200,
        finalUrl: "https://comp1.co.za/",
        redirected: false,
        headers: {
          server: null,
          xPoweredBy: null,
          cfRay: null,
          xVercelId: null,
          strictTransportSecurity: null,
          contentSecurityPolicy: null,
        },
        cmsAndStack: [],
        trackingPixels: [],
        title: "Comp 1",
        titleLength: 6,
        metaDescription: null,
        metaDescriptionLength: 0,
        canonicalUrl: null,
        h1: ["Comp 1"],
        h1Count: 1,
        h2Count: 0,
        hasViewportMeta: true,
        brokenAssetCount: 0,
        hasMixedContent: false,
        schemaTypes: [],
        navLinks: [
          { label: "Geyser Repairs", path: "/geyser-repairs" },
          { label: "Privacy Policy", path: "/privacy-policy" },
        ],
      }),
      pagespeed: makeStub("pagespeed", "skipped"),
      sitemapAiReadiness: makeStub("sitemapAiReadiness", "ok", {
        robotsTxtFound: true,
        hasLlmsTxt: false,
        aiBotPolicy: {
          gptBot: "unspecified",
          oaiSearchBot: "unspecified",
          googleExtended: "unspecified",
          perplexityBot: "unspecified",
          claudeBot: "unspecified",
          ccBot: "unspecified",
          allBlockedCount: 0,
        },
        sitemapFound: true,
        sitemapUrlsChecked: [],
        totalUrlsSampled: 2,
        newestLastmod: null,
        daysSinceLastUpdate: null,
        internalPaths: ["/geyser-repairs", "/leak-detection"],
      }),
      dnsHygiene: makeStub("dnsHygiene", "skipped"),
      mdnObservatory: makeStub("mdnObservatory", "skipped"),
      openPageRank: null,
    };

    const blockedDiff = computePageGapDiff(blockedProspect, [compBundle]);
    expect(blockedDiff.status).toBe("insufficient_data");

    // Now unblock prospect with only /drain-cleaning
    blockedProspect.modules.browserRecon = makeStub("browserRecon", "ok", {
      ...compBundle.browserRecon.data!,
      navLinks: [{ label: "Drain Cleaning", path: "/drain-cleaning" }],
    });

    const comp2: CompetitorBenchmarkBundle = {
      ...compBundle,
      candidate: { ...compBundle.candidate, domain: "comp2.co.za" },
      browserRecon: makeStub("browserRecon", "ok", {
        ...compBundle.browserRecon.data!,
        navLinks: [{ label: "Emergency Geyser Repair", path: "/services/geyser-repair" }],
      }),
      sitemapAiReadiness: makeStub("sitemapAiReadiness", "ok", {
        ...compBundle.sitemapAiReadiness.data!,
        internalPaths: ["/services/geyser-repair"],
      }),
    };

    const okDiff = computePageGapDiff(blockedProspect, [compBundle, comp2]);
    expect(okDiff.status).toBe("ok");
    expect(okDiff.gaps[0]?.topicLabel).toContain("Geyser");
    expect(okDiff.gaps[0]?.foundInCompetitorCount).toBe(2);
    expect(okDiff.gaps[0]?.priority).toBe("high");
  });
});
