import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  addCustomBlockedDomain,
  isExcludedCompetitorDomain,
  listCustomBlockedDomains,
  removeCustomBlockedDomain,
} from "../src/constants/directory-blocklist.js";
import type { FullAuditReport } from "../src/orchestrator/full-audit.js";
import { createApp } from "../src/server/app.js";
import { assertSafeAuditId, PathTraversalError, saveAuditReport } from "../src/server/store.js";
import {
  cleanAssetPath,
  formatBytesHuman,
  formatMsHuman,
  packVerifiedEvidence,
} from "../src/synthesis/evidence-packer.js";
import { buildDeterministicNarrative } from "../src/synthesis/fallback-compiler.js";
import type { ModuleResult, Stage1Modules } from "../src/types/audit.js";
import { closeBrowser } from "../src/utils/browser.js";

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

function buildSampleReport(domain = "sample.co.za"): FullAuditReport {
  const modules: Stage1Modules = {
    browserRecon: makeStub("browserRecon", "ok", {
      httpStatus: 200,
      finalUrl: `https://${domain}/`,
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
      trackingPixels: ["GA4"],
      title: "Sample Service Johannesburg",
      titleLength: 27,
      metaDescription: "Trusted local service across Johannesburg and Sandton.",
      metaDescriptionLength: 54,
      canonicalUrl: `https://${domain}/`,
      h1: ["Sample Service"],
      h1Count: 1,
      h2Count: 3,
      hasViewportMeta: true,
      brokenAssetCount: 0,
      hasMixedContent: false,
      schemaTypes: ["LocalBusiness"],
      navLinks: [{ label: "Home", path: "/" }],
    }),
    pagespeed: makeStub("pagespeed", "ok", {
      mobile: {
        strategy: "mobile",
        scores: { performance: 65, seo: 90, accessibility: 88, bestPractices: 92 },
        vitals: { lcpMs: 3800, lcpDisplay: "3.8 s", cls: 0.02, tbtMs: 210, fcpMs: 1800 },
        topCulprits: [
          {
            auditId: "unused-css-rules",
            title: "Reduce unused CSS",
            topAsset: `https://${domain}/wp-content/plugins/pagelayer/css/combined.css?ver=2.2.4`,
            overallSavingsMs: 1840,
            wastedBytes: 38220,
          },
        ],
      },
      desktop: null,
    }),
    crux: makeStub("crux", "insufficient_data"),
    dnsHygiene: makeStub("dnsHygiene", "ok", {
      mxRecords: ["10 mail.sample.co.za"],
      emailHost: "cPanel/Custom",
      spfStatus: "valid",
      spfRecord: "v=spf1 +a +mx ~all",
      dmarcStatus: "missing",
      dmarcRecord: null,
      recommendedDmarcRecord: `v=DMARC1; p=quarantine; rua=mailto:dmarc@${domain}`,
      nameservers: ["ns1.host.co.za"],
    }),
    mdnObservatory: makeStub("mdnObservatory", "ok", {
      grade: "D",
      score: 30,
      testsPassed: 5,
      testsFailed: 5,
      testsQuantity: 10,
      failedHeaders: [],
    }),
    openPageRank: makeStub("openPageRank", "skipped"),
    tranco: makeStub("tranco", "insufficient_data"),
    rdap: makeStub("rdap", "insufficient_data"),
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
      sitemapUrlsChecked: [],
      totalUrlsSampled: 18,
      newestLastmod: new Date().toISOString(),
      daysSinceLastUpdate: 10,
      internalPaths: ["/"],
    }),
  };

  const base: FullAuditReport = {
    schemaVersion: "3.0.0",
    generatedAt: new Date().toISOString(),
    totalDurationMs: 900,
    stage1: {
      schemaVersion: "1.0.0",
      generatedAt: new Date().toISOString(),
      totalDurationMs: 800,
      target: {
        rawInput: `https://${domain}`,
        normalizedUrl: `https://${domain}`,
        origin: `https://${domain}`,
        hostname: domain,
        registrableDomain: domain,
      },
      healthScore: {
        overallScore: 74,
        confidence: "high",
        availableWeightPercent: 91,
        pillarScores: {
          speedAndCwv: {
            key: "speedAndCwv",
            label: "Speed & Core Web Vitals",
            baseWeight: 30,
            effectiveWeight: 33,
            score: 65,
            included: true,
            reasons: [],
          },
          onPageTechnicalSeo: {
            key: "onPageTechnicalSeo",
            label: "On-Page & Technical SEO",
            baseWeight: 25,
            effectiveWeight: 27.5,
            score: 92,
            included: true,
            reasons: [],
          },
          securityAndEmail: {
            key: "securityAndEmail",
            label: "Security & Email Hygiene",
            baseWeight: 15,
            effectiveWeight: 16.5,
            score: 43,
            included: true,
            reasons: [],
          },
          authorityAndFreshness: {
            key: "authorityAndFreshness",
            label: "Authority & Freshness",
            baseWeight: 15,
            effectiveWeight: 6.6,
            score: 100,
            included: true,
            reasons: [],
          },
          aiSearchReadiness: {
            key: "aiSearchReadiness",
            label: "AI Search Readiness",
            baseWeight: 15,
            effectiveWeight: 16.5,
            score: 85,
            included: true,
            reasons: [],
          },
        },
        excludedSignals: [],
      },
      modules,
    },
    stage2: {
      query: {
        query: "plumber Johannesburg",
        primaryQuery: "plumber Johannesburg",
        queriesUsed: ["plumber Johannesburg"],
        businessScope: "local",
        requestedScope: "auto",
        country: "za",
        city: "Johannesburg",
        source: "user",
        confidence: "high",
        rationale: "User-supplied",
      },
      googleSerp: makeStub("serpGoogle", "skipped"),
      bingSerp: makeStub("serpBing", "skipped"),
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
    },
    stage3: {
      matrix: [
        {
          domain,
          role: "prospect",
          googleRank: null,
          bingRank: null,
          mobilePerformance: { value: 65, display: "65/100", status: "ok" },
          mobileLcp: { value: "3.8 s", display: "3.8 s", status: "ok" },
          openPageRank: { value: null, display: "N/A (skipped)", status: "skipped" },
          securityGrade: { value: "D", display: "D", status: "ok" },
          dmarcStatus: { value: "missing", display: "missing", status: "ok" },
          cms: { value: "WordPress", display: "WordPress", status: "ok" },
          hasLocalOrOrgSchema: { value: true, display: "Yes", status: "ok" },
          daysSinceLastUpdate: { value: 10, display: "10d", status: "ok" },
          sitemapUrlCount: { value: 18, display: "18", status: "ok" },
          navLinkCount: { value: 1, display: "1", status: "ok" },
        },
      ],
      competitors: [],
      pageGapDiff: { status: "insufficient_data", reason: "None", gaps: [] },
    },
  };

  const bundle = packVerifiedEvidence(base);
  const narrative = buildDeterministicNarrative(bundle);
  base.stage4 = { bundle, narrative, warnings: [] };
  return base;
}

describe("Pre-Phase-4 Polish Fixes", () => {
  it("formats speed culprits into human KB/MB, ms/s, and clean 3-segment asset paths", () => {
    expect(formatBytesHuman(37327)).toBe("36 KB");
    expect(formatBytesHuman(1_500_000)).toBe("1.4 MB");
    expect(formatMsHuman(850)).toBe("850ms");
    expect(formatMsHuman(1840)).toBe("1.8s");
    expect(
      cleanAssetPath("https://macramos.co.za/wp-content/plugins/pagelayer/css/combined.css?ver=2.2.4"),
    ).toBe("pagelayer/css/combined.css");

    const report = buildSampleReport();
    const bundle = packVerifiedEvidence(report);
    const culprit = bundle.verifiedFacts.speed?.topCulprits[0];
    expect(culprit?.topAsset).toBe("pagelayer/css/combined.css");
    expect(culprit?.savingsFormatted).toBe("1.8s");
    expect(culprit?.wastedFormatted).toBe("37 KB");
  });

  it("blocks medical directories and persists custom blocked domains atomically", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "auditforge-bl-"));
    const customPath = path.join(tmpDir, "custom-blocklist.json");

    try {
      expect(isExcludedCompetitorDomain("medpages.info", ["global", "za"], customPath).excluded).toBe(true);
      expect(isExcludedCompetitorDomain("recomed.co.za", ["global", "za"], customPath).excluded).toBe(true);
      expect(isExcludedCompetitorDomain("zocdoc.com", ["global", "za"], customPath).excluded).toBe(true);

      expect(isExcludedCompetitorDomain("junkdir.co.za", ["global", "za"], customPath).excluded).toBe(false);
      await addCustomBlockedDomain("https://www.junkdir.co.za/listing", customPath);
      expect(listCustomBlockedDomains(customPath)).toEqual(["junkdir.co.za"]);
      expect(isExcludedCompetitorDomain("junkdir.co.za", ["global", "za"], customPath).excluded).toBe(true);

      await removeCustomBlockedDomain("junkdir.co.za", customPath);
      expect(listCustomBlockedDomains(customPath)).toEqual([]);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("Phase 4 Hono Review-Gate API", () => {
  const tempDirs: string[] = [];

  afterAll(async () => {
    await closeBrowser();
    for (const d of tempDirs.splice(0)) {
      await fs.rm(d, { recursive: true, force: true });
    }
  });

  it("lists audits, rejects path traversal, enforces narrative limits + recompiles PDF, and manages blocklist", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "auditforge-api-"));
    tempDirs.push(tmpDir);
    const outDir = path.join(tmpDir, "output");
    const blPath = path.join(tmpDir, "custom-blocklist.json");

    const sample = buildSampleReport("sample.co.za");
    await saveAuditReport("sample.co.za", sample, outDir);

    const app = createApp({ outputDir: outDir, customBlocklistPath: blPath });

    // 1. UI Home
    const homeRes = await app.request("/");
    expect(homeRes.status).toBe(200);
    const homeHtml = await homeRes.text();
    expect(homeHtml).toContain("Magnify");

    // 2. List & Get Audit
    const listRes = await app.request("/api/audits");
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { audits: Array<{ id: string }> };
    expect(listJson.audits.map((a) => a.id)).toEqual(["sample.co.za"]);

    const getRes = await app.request("/api/audits/sample.co.za");
    expect(getRes.status).toBe(200);

    // 3. Path traversal rejection (400)
    expect(() => assertSafeAuditId("../package.json")).toThrow(PathTraversalError);
    const travRes = await app.request("/api/audits/..%5Csecret");
    expect(travRes.status).toBe(400);

    // 4. PATCH dual-narrative -> char-limit enforcement + 2-page & 8-page PDF recompile
    const longHeadline =
      "sample.co.za: 3.8s Mobile Load & Missing DMARC Holding Back Local Search Visibility Extra Words Beyond Budget";
    const patchRes = await app.request("/api/audits/sample.co.za/dual-narrative", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ brief: { coverHeadline: longHeadline } }),
    });
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as {
      ok: boolean;
      pdfArtifacts: { brief: { pageCount: number; overflowWarnings: string[] } };
      dualNarrative: { brief: { coverHeadline: string } };
      report: FullAuditReport;
    };
    expect(patchJson.ok).toBe(true);
    expect(patchJson.pdfArtifacts.brief.pageCount).toBe(2);
    expect(patchJson.pdfArtifacts.brief.overflowWarnings).toEqual([]);
    expect(patchJson.dualNarrative.brief.coverHeadline.length).toBeLessThanOrEqual(96);
    expect(patchJson.report.stage4?.dualNarrative?.brief.coverHeadline.length).toBeLessThanOrEqual(96);

    // 5. Blocklist API + CSV Parser API
    const postBl = await app.request("/api/blocklist", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ domain: "directoryx.co.za" }),
    });
    expect(postBl.status).toBe(200);

    const getBl = await app.request("/api/blocklist");
    expect(((await getBl.json()) as { domains: string[] }).domains).toEqual(["directoryx.co.za"]);

    const delBl = await app.request("/api/blocklist/directoryx.co.za", { method: "DELETE" });
    expect(((await delBl.json()) as { domains: string[] }).domains).toEqual([]);

    const csvRes = await app.request("/api/audits/parse-csv", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        csvText: "website,category,city\nhttps://a.co.za,plumber,Johannesburg",
        defaultCountry: "za",
      }),
    });
    expect(csvRes.status).toBe(200);
    const csvJson = (await csvRes.json()) as { leads: Array<{ url: string; keyword: string }> };
    expect(csvJson.leads[0]?.keyword).toBe("plumber");
  }, 35_000);
});
