import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { serve } from "@hono/node-server";
import { chromium, type Browser } from "playwright";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { createLocalStoragePorts } from "../src/adapters/local/local-repositories.js";
import type { StoragePorts } from "../src/core/ports/repositories.js";
import type { FullAuditReport } from "../src/orchestrator/full-audit.js";
import { computeHealthScore, computeV3HealthScore } from "../src/scoring/health-score.js";
import type { SerpSearchResponse } from "../src/serp/types.js";
import { createApp } from "../src/server/app.js";
import { saveAuditReport } from "../src/server/store.js";
import type {
  CruxData,
  MdnObservatoryData,
  ModuleResult,
  OpenPageRankData,
  RdapData,
  Stage1Modules,
  TrancoData,
} from "../src/types/audit.js";

function makeStub<T>(
  source: string,
  status: ModuleResult<T>["status"],
  data: T | null,
  reason?: string,
): ModuleResult<T> {
  return {
    source,
    status,
    data,
    fetchedAt: "2026-12-16T00:00:00.000Z",
    durationMs: 10,
    fromCache: false,
    ...(reason ? { reason } : {}),
  };
}

function buildSmokeAuditReport(): FullAuditReport {
  const target = {
    rawInput: "https://smileclinic.co.za",
    normalizedUrl: "https://smileclinic.co.za/",
    origin: "https://smileclinic.co.za",
    hostname: "smileclinic.co.za",
    registrableDomain: "smileclinic.co.za",
  };
  const modules: Stage1Modules = {
    browserRecon: makeStub("browserRecon", "ok", {
      httpStatus: 200,
      finalUrl: "https://smileclinic.co.za/",
      redirected: false,
      headers: {
        server: null,
        xPoweredBy: null,
        cfRay: null,
        xVercelId: null,
        strictTransportSecurity: null,
        contentSecurityPolicy: null,
      },
      cmsAndStack: ["WordPress"],
      trackingPixels: ["GA4"],
      title: "Smile Clinic Johannesburg",
      titleLength: 25,
      metaDescription: "Family dentistry in Johannesburg.",
      metaDescriptionLength: 33,
      canonicalUrl: "https://smileclinic.co.za/",
      h1: ["Smile Clinic"],
      h1Count: 1,
      h2Count: 2,
      hasViewportMeta: true,
      brokenAssetCount: 0,
      hasMixedContent: false,
      schemaTypes: ["LocalBusiness"],
      navLinks: [{ label: "Services", path: "/services" }],
    }),
    pagespeed: makeStub("pagespeed", "ok", {
      mobile: {
        strategy: "mobile",
        scores: { performance: 72, seo: 88, accessibility: 84, bestPractices: 79 },
        vitals: { lcpMs: 2800, lcpDisplay: "2.8 s", cls: 0.03, tbtMs: 120, fcpMs: 1300 },
        topCulprits: [],
      },
      desktop: null,
    }),
    crux: makeStub<CruxData>("crux", "insufficient_data", null, "Low traffic"),
    dnsHygiene: makeStub("dnsHygiene", "ok", {
      mxRecords: ["10 mx.google.com"],
      emailHost: "Google Workspace",
      spfStatus: "valid",
      spfRecord: "v=spf1 include:_spf.google.com ~all",
      dmarcStatus: "missing",
      dmarcRecord: null,
      recommendedDmarcRecord: "v=DMARC1; p=none;",
      nameservers: ["ns1.smileclinic.co.za"],
    }),
    mdnObservatory: makeStub<MdnObservatoryData>("mdnObservatory", "ok", {
      grade: "B",
      score: 70,
      testsPassed: 7,
      testsFailed: 3,
      testsQuantity: 10,
      failedHeaders: ["content-security-policy"],
    }),
    openPageRank: makeStub<OpenPageRankData>("openPageRank", "ok", {
      domain: "smileclinic.co.za",
      pageRankDecimal: 2.3,
      pageRankInteger: 2,
      globalRank: null,
      referringDomains: 18,
      authorityTrend: "stable",
      delta12m: 0,
      asOf: "2026-12-01",
    }),
    tranco: makeStub<TrancoData>("tranco", "insufficient_data", null, "Unranked"),
    rdap: makeStub<RdapData>("rdap", "insufficient_data", null, "Not available"),
    crtSubdomains: makeStub("crtSubdomains", "ok", {
      uniqueSubdomainCount: 2,
      notableSubdomains: [],
      sampleSubdomains: [],
    }),
    sitemapAiReadiness: makeStub("sitemapAiReadiness", "ok", {
      robotsTxtFound: true,
      hasLlmsTxt: false,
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
      sitemapUrlsChecked: ["https://smileclinic.co.za/sitemap.xml"],
      totalUrlsSampled: 10,
      newestLastmod: "2026-12-01T00:00:00Z",
      daysSinceLastUpdate: 14,
      internalPaths: ["/", "/services"],
    }),
  };
  const healthScore = computeHealthScore(modules);
  const v3HealthScore = computeV3HealthScore({ modules, prospectGoogleRank: 6 });

  return {
    schemaVersion: "3.0.0",
    generatedAt: "2026-12-16T00:00:00.000Z",
    totalDurationMs: 420,
    stage1: {
      schemaVersion: "1.0.0",
      generatedAt: "2026-12-16T00:00:00.000Z",
      totalDurationMs: 320,
      target,
      healthScore,
      v3HealthScore,
      modules,
    },
    stage2: {
      query: {
        query: "dentist Johannesburg",
        primaryQuery: "dentist Johannesburg",
        queriesUsed: ["dentist Johannesburg"],
        businessScope: "local",
        requestedScope: "local",
        country: "za",
        city: "Johannesburg",
        source: "user",
        confidence: "high",
        rationale: "test",
      },
      googleSerp: makeStub<SerpSearchResponse>("serpGoogle", "skipped", null, "test"),
      bingSerp: makeStub<SerpSearchResponse>("serpBing", "skipped", null, "test"),
      selection: {
        prospectRanks: {
          googleRank: 6,
          googleRankingUrl: "https://smileclinic.co.za/",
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
      pageGapDiff: { status: "ok", gaps: [] },
    },
    v3HealthScore,
  };
}

describe("Seq13 — Complete Anti-Slop SPA & Playwright UI E2E Smoke", () => {
  let ports: StoragePorts;
  let server: ReturnType<typeof serve>;
  let baseUrl: string;
  let browser: Browser;
  let tempDir: string;

  beforeAll(async () => {
    tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "magnify-seq13-"));
    const outputDir = path.join(tempDir, "output");
    ports = await createLocalStoragePorts({
      dbPath: ":memory:",
      outputDir,
      operatorEmail: "mosa@agency.co.za",
    });
    const op = await ports.operators.ensureDefaultOperator("mosa@agency.co.za", "Mosa");
    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "smileclinic.co.za",
      normalizedUrl: "https://smileclinic.co.za",
      companyName: "Smile Clinic",
      sourceType: "manual",
    });
    await ports.leads.addContact({
      leadId: lead.id,
      fullName: "Dr. Thabo Mokoena",
      firstName: "Thabo",
      email: "thabo@smileclinic.co.za",
      emailType: "named_personal",
      verificationStatus: "syntax_mx_ok",
      isPrimary: true,
    });
    const report = buildSmokeAuditReport();
    await saveAuditReport("smileclinic.co.za", report, outputDir);
    const v3Overall = report.v3HealthScore?.overallScore ?? report.stage1.healthScore.overallScore;
    const audit = await ports.audits.create({
      leadId: lead.id,
      tier: "full_deep",
      status: "completed",
      v2HealthScore: report.stage1.healthScore.overallScore,
      v3HealthScore: v3Overall,
      confidence: "high",
      publicSlug: "smileclinic.co.za",
      evidenceSummaryJson: JSON.stringify({
        topFinding1: "DMARC record missing",
        topFindingEvidence: "DMARC record is missing on smileclinic.co.za",
      }),
    });
    await ports.leads.setLatestAudit(
      lead.id,
      audit.id,
      v3Overall,
      "local_service",
    );
    await ports.deals.create({
      operatorId: op.id,
      leadId: lead.id,
      stage: "meeting_booked",
      title: "Smile Clinic Retainer",
      mrrValueCents: 650000,
    });
    await ports.notifications.create({
      operatorId: op.id,
      kind: "high_intent",
      leadId: lead.id,
      outreachEmailId: null,
      message: "Smile Clinic viewed the microsite.",
    });

    const app = createApp({
      ports,
      operatorEmail: "mosa@agency.co.za",
      outputDir,
      brandingPath: path.join(tempDir, "branding.json"),
      customBlocklistPath: path.join(tempDir, "blocklist.json"),
      usagePath: path.join(tempDir, "usage.json"),
      queueStatePath: path.join(tempDir, "queue-state.json"),
    });

    server = serve({ fetch: app.fetch, port: 0 });
    await new Promise<void>((resolve) => {
      server.on("listening", () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    browser = await chromium.launch({ headless: true });
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
    server?.close();
    if (tempDir) {
      await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("renders all 6 SPA routes & interactive U1-U11 flows at 1280x800 with zero errors", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const externalFontRequests: string[] = [];
    const api404s: string[] = [];

    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("response", (res) => {
      if (res.status() === 404 && res.url().includes("/api/")) {
        api404s.push(res.url());
      }
    });
    page.on("request", (req) => {
      if (req.url().includes("fonts.googleapis.com") || req.url().includes("fonts.gstatic.com")) {
        externalFontRequests.push(req.url());
      }
    });

    await page.goto(`${baseUrl}/#/sheet`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#app-view");

    // 1. Check 3 primary nav links exist and retired routes are absent
    for (const nav of ["sheet", "outreach", "settings"]) {
      const el = await page.$(`[data-nav="${nav}"]`);
      expect(el, `Missing nav link for ${nav}`).not.toBeNull();
    }
    for (const removed of ["intake", "dashboard", "inbox", "pipeline"]) {
      const el = await page.$(`[data-nav="${removed}"]`);
      expect(el, `Retired nav link ${removed} should be removed`).toBeNull();
    }

    // 2. Collapsible Setup Checklist + Unified Leads Sheet Bar + Pagination + 2-Step Email Modal
    await page.waitForSelector("#gsheet-table");
    await page.waitForSelector("#sheet-pills");
    await page.waitForSelector("#readiness-strip");
    await page.waitForSelector("#sheet-pagination");
    expect(await page.textContent("#sheet-pagination")).toContain("Showing 1–1 of 1");

    // Verify duplicate sheet toolbar buttons and pre-screen pills are completely removed
    expect(await page.$("#btn-sheet-new-lead")).toBeNull();
    expect(await page.$("#btn-sheet-tick")).toBeNull();
    const pillsText = await page.textContent("#sheet-pills");
    expect(pillsText).not.toContain("Waiting Verdict");
    expect(pillsText).not.toContain("Rejected");

    // Verify AI columns start collapsed by default and toggle open cleanly
    expect(await page.getAttribute("#gsheet-table", "class")).toContain("is-compact");
    await page.click("#btn-toggle-ai-cols");
    expect(await page.getAttribute("#gsheet-table", "class")).not.toContain("is-compact");
    const sheetHeader = (await page.textContent("#gsheet-table thead")) ?? "";
    expect(sheetHeader.toLowerCase()).toContain("top competitor");
    expect(sheetHeader.toLowerCase()).toContain("primary outreach goals");
    expect(sheetHeader.toLowerCase()).toContain("online visibility");
    expect(sheetHeader.toLowerCase()).toContain("angle");
    expect(sheetHeader.toLowerCase()).toContain("top findings");
    expect(sheetHeader.toLowerCase()).toContain("accuracy");
    expect(sheetHeader).not.toContain("Verdict");

    // Open 2-step email modal from Sheet and verify Email 1 PDF + Email 2 Micropage labels
    await page.click("[data-open-email]");
    await page.waitForSelector("#dlg-sheet-email[open]");
    expect(await page.textContent("#tab-em-1")).toContain("Email 1 — Intro + 2-page PDF attached");
    expect(await page.textContent("#tab-em-2")).toContain("Email 2 — Reply with micropage link");
    await page.click("#btn-dlg-em-close");
    await page.waitForSelector("#gsheet-table");

    // Verify topbar + New lead toggles the collapsible top intake panel (collapsed when 1+ leads exist)
    expect(await page.isHidden("#intake-panel")).toBe(true);
    await page.click("#btn-topbar-new-lead");
    expect(await page.isHidden("#intake-panel")).toBe(false);
    await page.fill("#intake-url", "https://example.co.za");

    // Switch to inline Paste list / CSV mode inside the collapsible panel
    await page.click('[data-intake-mode="batch"]');
    await page.fill("#intake-batch-text", "url,company_name\nhttps://example.co.za,Example Co");
    const csvPreview = await page.textContent("#intake-batch-preview");
    expect(csvPreview).toContain("1 valid");
    await page.click("#btn-intake-hide");
    expect(await page.isHidden("#intake-panel")).toBe(true);

    // 3. Visit #/audits/smileclinic.co.za and verify 3 deliverable-focused tabs (2-page dossier, Microsite 8-page, Raw signals)
    await page.goto(`${baseUrl}/#/audits/smileclinic.co.za`);
    await page.waitForSelector(".ws-tabs");
    expect(await page.$("#wf-status")).toBeNull();
    for (const retiredTab of ["overview", "visuals", "brand", "competitors", "edit", "proof", "outreach_prep"]) {
      expect(await page.$(`[data-ws-tab="${retiredTab}"]`)).toBeNull();
    }
    expect(await page.locator("[data-ws-tab]").count()).toBe(3);

    // Tab 1: 2-page dossier
    await page.click('[data-ws-tab="brief"]');
    await page.waitForSelector("#details-edit-brief");

    // Tab 2: Microsite (8-page) — live by default with ?preview=1 iframe, 1-click Copy Link & Unpublish/Publish toggle
    await page.click('[data-ws-tab="microsite"]');
    await page.waitForSelector("#btn-copy-microsite-url");
    await page.waitForSelector("#btn-toggle-microsite");
    expect(await page.textContent("#btn-toggle-microsite")).toContain("Unpublish");
    await page.click("#btn-toggle-microsite");
    await page.waitForSelector("#btn-publish-inline");
    await page.click("#btn-publish-inline");
    await page.waitForSelector("#microsite-iframe");
    expect(await page.getAttribute("#microsite-iframe", "src")).toContain("?preview=1");

    // Tab 3: Raw signals — 5 collapsible <details> sections
    await page.click('[data-ws-tab="signals"]');
    expect(await page.locator("details.ws-collapse").count()).toBe(5);
    const swapDlg = await page.$("#dlg-swap-competitor");
    expect(swapDlg).not.toBeNull();

    // 4. Visit #/outreach and verify 2-step 3-tab Outreach Hub (Replies & inbox, Drafts & activity, Performance & KPIs)
    await page.goto(`${baseUrl}/#/outreach`);
    await page.waitForSelector("#outreach-tabs");
    expect(await page.locator("[data-outreach-tab]").count()).toBe(3);
    expect(await page.$(".kanban-board")).toBeNull();
    expect(await page.$(".kpi-card-v4")).toBeNull();
    await page.click('[data-outreach-tab="drafts"]');
    await page.waitForSelector("#outreach-tab-host");
    await page.click('[data-outreach-tab="kpis"]');
    await page.waitForSelector("#outreach-tab-host");
    expect(await page.textContent("#outreach-tab-host")).toContain("Audits completed");

    // 5. Visit #/settings and verify Personal Setup + Gmail + Agency Branding + Do-Not-Email (no dead send_window inputs)
    await page.goto(`${baseUrl}/#/settings`);
    await page.waitForSelector("#operator-profile-card");
    await page.waitForSelector("#gmail-oauth-card");
    await page.waitForSelector("#frm-branding");
    await page.waitForSelector("#suppression-panel");
    expect(await page.$("#op-win-start")).toBeNull();
    expect(await page.$("#op-win-end")).toBeNull();

    await page.fill("#op-postal", "123 Rivonia Rd, Sandton, 2196");
    await page.click("#btn-op-save");
    await page.waitForTimeout(150);
    const opVerify = await page.evaluate(async () => {
      const r = await fetch("/api/operator");
      return r.json();
    });
    expect(opVerify.operator.physicalPostalAddress).toBe("123 Rivonia Rd, Sandton, 2196");

    await page.fill("#br-name", "Acme Digital ZA");
    await page.click("#btn-br-save");
    await page.waitForTimeout(150);

    await page.fill("#sup-val-inp", "blocked-test.co.za");
    await page.click("#btn-sup-add");
    await page.waitForSelector("[data-sup-del]");
    expect(await page.textContent("#sup-list")).toContain("blocked-test.co.za");
    await page.click("[data-sup-del]");
    await page.waitForFunction(
      () => !document.querySelector("#sup-list")?.textContent?.includes("blocked-test.co.za"),
    );
    expect(await page.textContent("#sup-list")).not.toContain("blocked-test.co.za");

    expect(api404s).toEqual([]);
    expect(externalFontRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);

    await context.close();
  }, 45_000);
});
