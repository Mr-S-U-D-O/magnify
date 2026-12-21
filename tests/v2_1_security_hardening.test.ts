import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { DEFAULT_BRANDING } from "../src/config/branding.js";
import type { FullAuditReport } from "../src/orchestrator/full-audit.js";
import { renderExecutiveBriefHtml } from "../src/pdf/brief-template.js";
import { renderAuditPdf } from "../src/pdf/renderer.js";
import {
  assertSafeAuditId,
  PathTraversalError,
  resolveAuditPaths,
} from "../src/server/store.js";
import { packVerifiedEvidence } from "../src/synthesis/evidence-packer.js";
import { buildDeterministicDualNarrative } from "../src/synthesis/fallback-compiler.js";
import type { ModuleResult, Stage1Modules } from "../src/types/audit.js";
import { closeBrowser } from "../src/utils/browser.js";
import { redactSecrets } from "../src/utils/http.js";
import {
  assertSafePublicUrl,
  normalizeTargetUrl,
  UnsafeUrlError,
} from "../src/utils/url.js";

function makeStub<T>(
  source: string,
  status: ModuleResult<T>["status"],
  data: NoInfer<T> | null = null,
): ModuleResult<T> {
  return {
    source,
    status,
    data,
    fetchedAt: new Date().toISOString(),
    durationMs: 5,
    fromCache: false,
  };
}

describe("V2.1 SSRF & Unsafe Protocol Protection", () => {
  it("rejects loopback, cloud metadata, private RFC-1918, and non-HTTP schemes", () => {
    const blocked = [
      "http://127.0.0.1:3000",
      "http://localhost/admin",
      "http://169.254.169.254/latest/meta-data",
      "http://192.168.1.1",
      "http://10.0.0.5",
      "http://172.16.0.1",
      "http://[::1]:3000",
      "http://[::ffff:127.0.0.1]/",
      "file:///C:/Windows/win.ini",
      "javascript:alert(1)",
    ];

    for (const bad of blocked) {
      expect(() => assertSafePublicUrl(bad)).toThrow(UnsafeUrlError);
      expect(() => normalizeTargetUrl(bad)).toThrow(UnsafeUrlError);
    }

    expect(assertSafePublicUrl("https://macramos.co.za/services").hostname).toBe("macramos.co.za");
    expect(normalizeTargetUrl("https://shopdivinitycosmetics.co.za").registrableDomain).toBe(
      "shopdivinitycosmetics.co.za",
    );
  });
});

describe("V2.1 Secret Redaction", () => {
  const origPsi = process.env["GOOGLE_PAGESPEED_API_KEY"];

  afterEach(() => {
    if (origPsi === undefined) delete process.env["GOOGLE_PAGESPEED_API_KEY"];
    else process.env["GOOGLE_PAGESPEED_API_KEY"] = origPsi;
  });

  it("scrubs query-string key=, Bearer tokens, and loaded .env values", () => {
    process.env["GOOGLE_PAGESPEED_API_KEY"] = "AIzaSySecretTestKey999";
    const raw =
      "Fetch failed for https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=https://x.com&key=AIzaSySecretTestKey999 with Authorization: Bearer opr_live_secret123";
    const clean = redactSecrets(raw);

    expect(clean).not.toContain("AIzaSySecretTestKey999");
    expect(clean).not.toContain("opr_live_secret123");
    expect(clean).toContain("key=[REDACTED]");
    expect(clean).toContain("Bearer [REDACTED]");
  });
});

describe("V2.1 Path Traversal & File Containment", () => {
  it("rejects traversal IDs in assertSafeAuditId and resolveAuditPaths", () => {
    for (const bad of ["../package.json", "foo/bar", "..\\secret", "a..b", ""]) {
      expect(() => assertSafeAuditId(bad)).toThrow(PathTraversalError);
      expect(() => resolveAuditPaths(bad)).toThrow(PathTraversalError);
    }

    const ok = resolveAuditPaths("macramos.co.za", path.join(os.tmpdir(), "magnify-out"));
    expect(ok.briefPdfPath.endsWith("macramos.co.za-executive-brief.pdf")).toBe(true);
    expect(ok.dossierPdfPath.endsWith("macramos.co.za-full-dossier.pdf")).toBe(true);
  });
});

describe("V2.1 XSS Escaping & Playwright PDF Network Isolation", () => {
  const tempDirs: string[] = [];

  afterAll(async () => {
    await closeBrowser();
    for (const d of tempDirs.splice(0)) {
      await fs.rm(d, { recursive: true, force: true });
    }
  });

  it("escapes <script> payloads in PDF HTML and blocks outbound network calls during PDF render", async () => {
    const outDir = await fs.mkdtemp(path.join(os.tmpdir(), "magnify-sec-pdf-"));
    tempDirs.push(outDir);

    const xssPayload = `<script>alert(1)</script><img src="http://127.0.0.1:3000/api/steal" onerror="fetch('http://127.0.0.1:3000')" />`;

    const modules: Stage1Modules = {
      browserRecon: makeStub("browserRecon", "ok", {
        httpStatus: 200,
        finalUrl: "https://xss-test.co.za/",
        redirected: false,
        headers: {
          server: null,
          xPoweredBy: null,
          cfRay: null,
          xVercelId: null,
          strictTransportSecurity: null,
          contentSecurityPolicy: null,
        },
        cmsAndStack: [xssPayload],
        trackingPixels: [],
        title: xssPayload,
        titleLength: xssPayload.length,
        metaDescription: xssPayload,
        metaDescriptionLength: xssPayload.length,
        canonicalUrl: null,
        h1: [xssPayload],
        h1Count: 1,
        h2Count: 0,
        hasViewportMeta: true,
        brokenAssetCount: 0,
        hasMixedContent: false,
        schemaTypes: [],
        navLinks: [],
      }),
      pagespeed: makeStub("pagespeed", "skipped"),
      crux: makeStub("crux", "insufficient_data"),
      dnsHygiene: makeStub("dnsHygiene", "skipped"),
      mdnObservatory: makeStub("mdnObservatory", "skipped"),
      openPageRank: makeStub("openPageRank", "skipped"),
      tranco: makeStub("tranco", "insufficient_data"),
      rdap: makeStub("rdap", "insufficient_data"),
      crtSubdomains: makeStub("crtSubdomains", "skipped"),
      sitemapAiReadiness: makeStub("sitemapAiReadiness", "skipped"),
    };

    const report: FullAuditReport = {
      schemaVersion: "3.0.0",
      generatedAt: new Date().toISOString(),
      totalDurationMs: 100,
      stage1: {
        schemaVersion: "1.0.0",
        generatedAt: new Date().toISOString(),
        totalDurationMs: 80,
        target: normalizeTargetUrl("https://xss-test.co.za"),
        healthScore: {
          overallScore: 70,
          confidence: "low",
          availableWeightPercent: 25,
          pillarScores: {
            speedAndCwv: { key: "speedAndCwv", label: "Speed & Core Web Vitals", baseWeight: 30, effectiveWeight: 0, score: null, included: false, reasons: [] },
            onPageTechnicalSeo: { key: "onPageTechnicalSeo", label: "On-Page & Technical SEO", baseWeight: 25, effectiveWeight: 100, score: 70, included: true, reasons: [] },
            securityAndEmail: { key: "securityAndEmail", label: "Security & Email Hygiene", baseWeight: 15, effectiveWeight: 0, score: null, included: false, reasons: [] },
            authorityAndFreshness: { key: "authorityAndFreshness", label: "Authority & Freshness", baseWeight: 15, effectiveWeight: 0, score: null, included: false, reasons: [] },
            aiSearchReadiness: { key: "aiSearchReadiness", label: "AI Search Readiness", baseWeight: 15, effectiveWeight: 0, score: null, included: false, reasons: [] },
          },
          excludedSignals: [],
        },
        modules,
      },
      stage2: {
        query: {
          query: xssPayload,
          primaryQuery: xssPayload,
          queriesUsed: [xssPayload],
          businessScope: "local",
          requestedScope: "auto",
          country: "za",
          source: "user",
          confidence: "high",
          rationale: "test",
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
        matrix: [],
        competitors: [],
        pageGapDiff: { status: "insufficient_data", gaps: [] },
      },
    };

    const bundle = packVerifiedEvidence(report);
    const dual = buildDeterministicDualNarrative(bundle);
    const html = renderExecutiveBriefHtml({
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

    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");

    // Even with an injected external image tag inside Page 1, Playwright aborts outbound network calls and still compiles a 2-page PDF
    const injectedHtml = html.replace(
      '<div class="page-body">',
      '<div class="page-body"><img src="https://example.invalid/should-be-aborted.png" width="1" height="1" alt="" />',
    );
    const pdfRes = await renderAuditPdf({
      html: injectedHtml,
      pdfPath: path.join(outDir, "sec.pdf"),
      htmlPath: path.join(outDir, "sec.html"),
    });

    expect(pdfRes.pageCount).toBe(2);
    expect(pdfRes.overflowWarnings).toEqual([]);
  }, 30_000);
});
