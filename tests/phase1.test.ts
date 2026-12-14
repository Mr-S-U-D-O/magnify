import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { detectWafChallenge } from "../src/modules/browser-recon.js";
import { computeHealthScore } from "../src/scoring/health-score.js";
import type { ModuleResult, Stage1Modules } from "../src/types/audit.js";
import { getCached, setCached } from "../src/utils/cache.js";
import { normalizeInternalPath, normalizeTargetUrl } from "../src/utils/url.js";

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

describe("URL & tldts Normalization", () => {
  it("parses multi-part ccTLDs like .co.za and .co.uk accurately", () => {
    const za = normalizeTargetUrl("https://www.plumbers-jhb.co.za/services/?utm_source=google&fbclid=123#top");
    expect(za.registrableDomain).toBe("plumbers-jhb.co.za");
    expect(za.hostname).toBe("www.plumbers-jhb.co.za");
    expect(za.normalizedUrl).toBe("https://www.plumbers-jhb.co.za/services/");

    const uk = normalizeTargetUrl("app.example.co.uk");
    
    expect(uk.registrableDomain).toBe("example.co.uk");
    expect(uk.normalizedUrl).toBe("https://app.example.co.uk");
  });

  it("normalizes internal paths and rejects external links", () => {
    expect(normalizeInternalPath("/about-us/", "https://site.co.za", "site.co.za")).toBe("/about-us");
    expect(normalizeInternalPath("https://blog.site.co.za/posts/", "https://site.co.za", "site.co.za")).toBe("/posts");
    expect(normalizeInternalPath("https://google.com/search", "https://site.co.za", "site.co.za")).toBeNull();
    expect(normalizeInternalPath("mailto:info@site.co.za", "https://site.co.za", "site.co.za")).toBeNull();
  });
});

describe("WAF & Bot Challenge Detection", () => {
  it("detects Cloudflare challenge pages as blocked", () => {
    const res = detectWafChallenge(
      403,
      "<html><head><title>Just a moment...</title></head><body><div class='cf-turnstile'></div></body></html>",
      { server: "cloudflare" },
    );
    expect(res.blocked).toBe(true);
    expect(res.reason).toContain("Cloudflare");
  });

  it("detects Sucuri 403 blocks", () => {
    const res = detectWafChallenge(
      403,
      "<html><body>Access Denied - Sucuri Website Firewall</body></html>",
      {},
    );
    expect(res.blocked).toBe(true);
    expect(res.reason).toContain("Sucuri");
  });

  it("allows normal 200 HTML responses", () => {
    const res = detectWafChallenge(200, "<html><body><h1>Welcome</h1></body></html>", {
      server: "nginx",
    });
    expect(res.blocked).toBe(false);
  });
});

describe("Dynamic Health Score Re-weighting", () => {
  it("excludes blocked/skipped pillars without assigning 0 and re-normalizes weights", () => {
    const modules: Stage1Modules = {
      browserRecon: makeStub("browserRecon", "blocked", null, "Cloudflare 403"),
      pagespeed: makeStub("pagespeed", "ok", {
        mobile: {
          strategy: "mobile",
          scores: { performance: 80, seo: 90, accessibility: 90, bestPractices: 90 },
          vitals: { lcpMs: 2000, lcpDisplay: "2.0 s", cls: 0.05, tbtMs: 100, fcpMs: 1200 },
          topCulprits: [],
        },
        desktop: null,
      }),
      crux: makeStub("crux", "insufficient_data", null, "404 low traffic"),
      dnsHygiene: makeStub("dnsHygiene", "ok", {
        mxRecords: ["10 aspmx.l.google.com"],
        emailHost: "Google Workspace",
        spfStatus: "valid",
        spfRecord: "v=spf1 include:_spf.google.com ~all",
        dmarcStatus: "enforced",
        dmarcRecord: "v=DMARC1; p=reject;",
        recommendedDmarcRecord: null,
        nameservers: ["ns1.example.com"],
      }),
      mdnObservatory: makeStub("mdnObservatory", "skipped", null, "Rate limited"),
      openPageRank: makeStub("openPageRank", "skipped", null, "Key unset"),
      tranco: makeStub("tranco", "insufficient_data", null, "Unranked"),
      rdap: makeStub("rdap", "ok", {
        registeredAt: "2020-01-01T00:00:00Z",
        domainAgeYears: 6.9,
        expiresAt: null,
        registrar: "Test",
      }),
      crtSubdomains: makeStub("crtSubdomains", "ok", {
        uniqueSubdomainCount: 2,
        notableSubdomains: [],
        sampleSubdomains: [],
      }),
      sitemapAiReadiness: makeStub("sitemapAiReadiness", "blocked", null, "WAF 403"),
    };

    const score = computeHealthScore(modules);
    // Available pillars: speedAndCwv (30%) = 80, securityAndEmail (7.5% since MDN skipped) = 100
    // Total available base weight = 37.5% -> confidence "low"
    expect(score.availableWeightPercent).toBe(37.5);
    expect(score.confidence).toBe("low");
    expect(score.pillarScores.onPageTechnicalSeo.included).toBe(false);
    expect(score.pillarScores.onPageTechnicalSeo.score).toBeNull();
    expect(score.pillarScores.speedAndCwv.effectiveWeight).toBeCloseTo(80, 1);
    expect(score.pillarScores.securityAndEmail.effectiveWeight).toBeCloseTo(20, 1);
    // Weighted average: (80*30 + 100*7.5)/37.5 = 84
    expect(score.overallScore).toBe(84);
    expect(score.excludedSignals.some((e) => e.source === "browserRecon" && e.status === "blocked")).toBe(true);
  });
});

describe("Atomic JSON Cache & TTL Expiration", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("writes atomically, reads within TTL, expires after TTL, and respects bypassCache", async () => {
    const cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), "auditforge-cache-"));
    tempDirs.push(cacheDir);

    const t0 = 1_700_000_000_000;
    await setCached("testSource", "https://example.co.za", { ok: true }, { cacheDir, nowMs: t0 });

    const hit = await getCached<{ ok: boolean }>("testSource", "https://example.co.za", 60_000, {
      cacheDir,
      nowMs: t0 + 30_000,
    });
    expect(hit).toEqual({ ok: true });

    const bypassed = await getCached<{ ok: boolean }>(
      "testSource",
      "https://example.co.za",
      60_000,
      { cacheDir, nowMs: t0 + 30_000, bypassCache: true },
    );
    expect(bypassed).toBeNull();

    const expired = await getCached<{ ok: boolean }>(
      "testSource",
      "https://example.co.za",
      60_000,
      { cacheDir, nowMs: t0 + 61_000 },
    );
    expect(expired).toBeNull();
  });
});
