import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createLocalStoragePorts } from "../src/adapters/local/local-repositories.js";
import { transitionLeadState } from "../src/core/lifecycle/lead-state-machine.js";
import { classifyEmailType } from "../src/modules/contact-parser.js";
import { selectCommercialPaths } from "../src/modules/multi-page-crawl.js";
import type { FullAuditReport } from "../src/orchestrator/full-audit.js";
import { encryptSecret } from "../src/outreach/crypto-vault.js";
import { createTwoStepGmailDraft } from "../src/outreach/two-step-outreach.js";
import { renderRadarChartSvg } from "../src/pdf/diagrams.js";
import { renderFullDossierHtml } from "../src/pdf/dossier-template.js";
import { createApp } from "../src/server/app.js";
import { createInternalRunnerRoutes } from "../src/server/routes/internal-runner.js";
import { DASHBOARD_CLIENT_JS } from "../src/server/views/client-app.js";
import { DASHBOARD_SHEET_JS } from "../src/server/views/client-sheet.js";
import { DASHBOARD_CSS } from "../src/server/views/styles.js";
import { dedupeSecurityHeaders } from "../src/synthesis/evidence-packer.js";
import type { ClientDualNarrative, VerifiedEvidenceBundle } from "../src/synthesis/types.js";
import { signRunnerPayload } from "../src/utils/hmac.js";

describe("Live-Run Polish Pass Regression Tests", () => {
  let tempDir = "";

  afterAll(async () => {
    if (tempDir) {
      await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("1. Short /u/:token unsubscribe: GET does not mutate, POST suppresses + unsubscribes, and createTwoStepGmailDraft writes short /u/<token>", async () => {
    tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "magnify-polish-"));
    const ports = await createLocalStoragePorts({
      dbPath: ":memory:",
      outputDir: path.join(tempDir, "out"),
      operatorEmail: "op@agency.co.za",
    });
    const op = await ports.operators.ensureDefaultOperator("op@agency.co.za", "Mosa");
    await ports.operators.update(op.id, {
      physicalPostalAddress: "62 Leeuwpoort St, Boksburg, 1459",
    });
    const updatedOp = (await ports.operators.getById(op.id))!;

    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "theroofco.co.za",
      normalizedUrl: "https://theroofco.co.za/",
      sourceType: "manual",
    });
    const contact = await ports.leads.addContact({
      leadId: lead.id,
      fullName: "Info",
      email: "info@theroofco.co.za",
      emailType: classifyEmailType("info@theroofco.co.za"),
      verificationStatus: "syntax_mx_ok",
      isPrimary: true,
    });
    const audit = await ports.audits.create({
      leadId: lead.id,
      tier: "full_deep",
      status: "completed",
      v3HealthScore: 68,
      publicSlug: "theroofco-co-za-1234",
    });
    await ports.leads.update(lead.id, { latestAuditId: audit.id });
    await transitionLeadState(ports, { leadId: lead.id, toState: "audited" });
    await transitionLeadState(ports, { leadId: lead.id, toState: "ready_for_outreach" });

    // Store fake brief PDF artifact
    const pdfKey = `audits/${audit.id}/brief_pdf.pdf`;
    await ports.artifacts.put(pdfKey, new Uint8Array([37, 80, 68, 70]), "application/pdf");
    await ports.audits.recordArtifact({
      auditId: audit.id,
      kind: "brief_pdf",
      r2Key: pdfKey,
      mimeType: "application/pdf",
      sizeBytes: 4,
      pageCount: 2,
      overflowCount: 0,
    });

    const encKey = Buffer.alloc(32, 9).toString("base64");
    const refreshEnc = await encryptSecret("rt-123", encKey, `${op.id}:op@agency.co.za`);
    const conn = await ports.oauth.upsertConnection({
      operatorId: op.id,
      provider: "gmail",
      senderEmail: "op@agency.co.za",
      senderName: "Mosa",
      accountType: "google_workspace",
      scopes: ["gmail.compose"],
      accessTokenEnc: await encryptSecret("at-123", encKey, `${op.id}:op@agency.co.za`),
      refreshTokenEnc: refreshEnc,
      tokenExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      status: "connected",
      dailySentResetDate: "2026-12-24",
    });

    let capturedRawMime = "";
    const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const bodyObj = JSON.parse(String(init?.body ?? "{}")) as { message?: { raw?: string } };
      if (bodyObj.message?.raw) {
        capturedRawMime = Buffer.from(bodyObj.message.raw, "base64url").toString("utf8");
      }
      return new Response(
        JSON.stringify({ id: "dr_1", message: { id: "msg_1", threadId: "th_1" } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const draftRes = await createTwoStepGmailDraft({
      ports,
      operator: updatedOp,
      lead,
      contact,
      audit,
      connection: conn,
      kind: "email1_brief",
      subject: "Quick note on theroofco.co.za",
      bodyText: "Hi there,\n\nAttached is a 2-page snapshot.\n\nBest,\nMosa",
      appBaseUrl: "https://magnify.workers.dev",
      tokenSecret: "secret-123",
      encryptionKey: encKey,
      clientId: "cid",
      clientSecret: "csec",
      fetchFn: fakeFetch,
    });

    const savedRow = await ports.outreach.getOutreachEmail(draftRes.outreachEmailId!);
    const renderedText = savedRow?.renderedText ?? "";
    const urlMatch = renderedText.match(/https:\/\/magnify\.workers\.dev\/u\/[A-Za-z0-9_-]+/);
    expect(urlMatch).not.toBeNull();
    expect(urlMatch![0]!.length).toBeLessThan(100);
    expect(renderedText).not.toContain("/unsubscribe/eyJ");
    expect(capturedRawMime).toContain("Content-Type: application/pdf");

    const shortPath = new URL(urlMatch![0]!).pathname;
    const app = createApp({
      ports,
      operatorEmail: "op@agency.co.za",
      outputDir: path.join(tempDir, "out"),
    });

    // GET /u/:token returns confirmation form without mutating lead
    const getRes = await app.request(shortPath);
    expect(getRes.status).toBe(200);
    expect(await getRes.text()).toContain("Confirm unsubscribe");
    expect((await ports.leads.getById(lead.id))?.lifecycleState).toBe("ready_for_outreach");

    // POST /u/:token suppresses contact & transitions lead to unsubscribed
    const postRes = await app.request(shortPath, { method: "POST" });
    expect(postRes.status).toBe(200);
    expect(await postRes.text()).toContain("You are unsubscribed");
    expect((await ports.leads.getById(lead.id))?.lifecycleState).toBe("unsubscribed");
    expect(await ports.suppression.isSuppressed(op.id, "info@theroofco.co.za", "theroofco.co.za")).toBe(true);
  });

  it("2. selectCommercialPaths deduplicates / and /index.html into a single homepage entry", () => {
    const paths = selectCommercialPaths(
      [
        { label: "Home", path: "/" },
        { label: "Home Index", path: "/index.html" },
        { label: "Index PHP", path: "/Index.PHP" },
        { label: "Services", path: "/services" },
      ],
      ["/index.htm", "/contact"],
      8,
    );
    expect(paths.filter((p) => p === "/" || p.toLowerCase().includes("index"))).toEqual(["/"]);
    expect(paths).toContain("/services");
    expect(paths).toContain("/contact");
  });

  it("3. dedupeSecurityHeaders normalizes and deduplicates headers case-insensitively", () => {
    const res = dedupeSecurityHeaders([
      "Strict-Transport-Security",
      "Content-Security-Policy",
      "content-security-policy",
      "strict-transport-security",
      "x-frame-options",
      "X-FRAME-OPTIONS",
    ]);
    expect(res).toEqual([
      "Strict-Transport-Security",
      "Content-Security-Policy",
      "X-Frame-Options",
    ]);
  });

  it("4. Radar SVG has widened horizontal viewBox and Dossier Page 8 aligns matrix dots with displayed cards", () => {
    const svg = renderRadarChartSvg(
      [
        { label: "Speed", score: 70 },
        { label: "UX & conversion", score: 85 },
        { label: "Content", score: 60 },
        { label: "Search", score: 65 },
        { label: "Authority", score: 50 },
        { label: "Security & AI", score: 38 },
      ],
      null,
      "#FE8C08",
    );
    expect(svg).toContain('viewBox="0 0 420 264"');
    expect(svg).toContain("UX &amp; conversion (85)");
    expect(svg).toContain("Security &amp; AI (38)");

    const makeFix = (id: string, phase: "days_1_30" | "days_31_60" | "days_61_90", idx: number) => ({
      id,
      priority: "HIGH" as const,
      roadmapPhase: phase,
      pillarLabel: "Speed",
      effort: "30 mins",
      impactScore: 8,
      effortScore: 3,
      title: `Fix ${idx}`,
      whatWeFound: "Evidence",
      whyItMatters: "Impact",
      steps: ["Step 1", "Step 2"],
    });
    const dual: ClientDualNarrative = {
      source: "deterministic_fallback",
      brief: {
        coverHeadline: "theroofco.co.za — 68/100",
        brandSnapshot: "Roofing contractor",
        executiveVerdict: "Needs speed and DMARC.",
        competitorTakeaway: "Rivals rank higher.",
        topThreeFixes: [makeFix("f1", "days_1_30", 1), makeFix("f2", "days_1_30", 2), makeFix("f3", "days_1_30", 3)],
        dossierBridgeTeaser: "More inside",
      },
      dossier: {
        executiveSummary: "Summary",
        keyTakeaways: ["T1", "T2", "T3"],
        uxTeardownNarrative: "UX",
        speedNarrative: "Speed",
        onlineActivityNarrative: "Activity",
        competitorShowdownNarrative: "Competitors",
        technicalAndAiNarrative: "Tech",
        buyerDemandNarrative: "Demand",
        roadmapIntro: "Intro",
        roadmapFixes: [
          makeFix("f1", "days_1_30", 1),
          makeFix("f2", "days_1_30", 2),
          makeFix("f3", "days_1_30", 3),
          makeFix("f4", "days_1_30", 4),
          makeFix("f5", "days_31_60", 5),
        ],
      },
    };
    const emptyPillar = (key: "speedAndCwv" | "onPageTechnicalSeo" | "securityAndEmail" | "authorityAndFreshness" | "aiSearchReadiness", label: string, baseWeight: number) => ({
      key,
      label,
      baseWeight,
      effectiveWeight: baseWeight,
      score: 68,
      included: true,
      reasons: [],
    });
    const bundle: VerifiedEvidenceBundle = {
      generatedAt: "2026-12-24T00:00:00.000Z",
      prospectDomain: "theroofco.co.za",
      normalizedUrl: "https://theroofco.co.za/",
      targetQuery: "roofing",
      country: "za",
      healthScore: {
        overallScore: 68,
        confidence: "high",
        availableWeightPercent: 100,
        pillarScores: {
          speedAndCwv: emptyPillar("speedAndCwv", "Speed & CWV", 30),
          onPageTechnicalSeo: emptyPillar("onPageTechnicalSeo", "On-Page SEO", 25),
          securityAndEmail: emptyPillar("securityAndEmail", "Security", 15),
          authorityAndFreshness: emptyPillar("authorityAndFreshness", "Authority", 15),
          aiSearchReadiness: emptyPillar("aiSearchReadiness", "AI Search", 15),
        },
        excludedSignals: [],
      },
      verifiedFacts: {
        speed: {
          mobilePerformance: 65,
          desktopPerformance: 82,
          mobileLcpDisplay: "3.1 s",
          mobileCls: 0.02,
          topCulprits: [],
        },
        securityAndEmail: {
          mdnGrade: "C",
          mdnFailedTests: 2,
          missingSecurityHeaders: ["Strict-Transport-Security"],
          emailHost: "Google Workspace",
          spfStatus: "valid",
          dmarcStatus: "missing",
          recommendedDmarcRecord: "v=DMARC1; p=none;",
        },
        onPageAndAi: {
          cmsAndStack: ["WordPress"],
          trackingPixels: [],
          title: "The Roof Co",
          titleLength: 11,
          metaDescriptionLength: 40,
          h1Count: 1,
          hasViewportMeta: true,
          schemaTypes: [],
          hasLocalOrOrgSchema: false,
          hasLlmsTxt: false,
          blockedAiBots: [],
          sitemapFound: false,
          totalUrlsSampled: null,
          daysSinceLastUpdate: null,
          domainAgeYears: 5,
          notableSubdomains: [],
        },
        serpAndCompetitors: {
          googleRank: null,
          bingRank: null,
          googleLocalPackMentioned: false,
          competitorMatrix: [],
          missingMoneyPages: [],
        },
      },
      unavailableSignals: [],
      v3: {
        clientDisplayName: "The Roof Co",
        visualAnnotations: [],
        decisionEngine: {
          archetype: { id: "growth_optimization_ready", label: "Growth", primaryBottleneck: "Speed", summary: "Summary" },
          opportunities: Array.from({ length: 5 }, (_, i) => ({
            id: `f${i + 1}`,
            title: `Fix ${i + 1}`,
            pillar: "speedAndMobile" as const,
            impactScore: 8,
            effortScore: 3,
            quadrant: "quick_win" as const,
            roadmapPhase: (i < 4 ? "days_1_30" : "days_31_60") as "days_1_30" | "days_31_60",
            estimatedTime: "30 mins",
            evidence: "Ev",
            clientImpact: "Imp",
          })),
        },
      },
    };

    const report: FullAuditReport = {
      schemaVersion: "3.0.0",
      generatedAt: "2026-12-24T00:00:00.000Z",
      totalDurationMs: 100,
      stage1: {
        schemaVersion: "1.0.0",
        generatedAt: "2026-12-24T00:00:00.000Z",
        totalDurationMs: 100,
        target: {
          rawInput: "https://theroofco.co.za",
          normalizedUrl: "https://theroofco.co.za/",
          origin: "https://theroofco.co.za",
          hostname: "theroofco.co.za",
          registrableDomain: "theroofco.co.za",
        },
        healthScore: bundle.healthScore,
        modules: {
          browserRecon: { source: "browserRecon", status: "skipped", data: null, fetchedAt: "2026-12-24T00:00:00.000Z", durationMs: 0, fromCache: false },
          pagespeed: { source: "pagespeed", status: "skipped", data: null, fetchedAt: "2026-12-24T00:00:00.000Z", durationMs: 0, fromCache: false },
          crux: { source: "crux", status: "skipped", data: null, fetchedAt: "2026-12-24T00:00:00.000Z", durationMs: 0, fromCache: false },
          dnsHygiene: { source: "dnsHygiene", status: "skipped", data: null, fetchedAt: "2026-12-24T00:00:00.000Z", durationMs: 0, fromCache: false },
          mdnObservatory: { source: "mdnObservatory", status: "skipped", data: null, fetchedAt: "2026-12-24T00:00:00.000Z", durationMs: 0, fromCache: false },
          openPageRank: { source: "openPageRank", status: "skipped", data: null, fetchedAt: "2026-12-24T00:00:00.000Z", durationMs: 0, fromCache: false },
          rdap: { source: "rdap", status: "skipped", data: null, fetchedAt: "2026-12-24T00:00:00.000Z", durationMs: 0, fromCache: false },
          sitemapAiReadiness: { source: "sitemapAiReadiness", status: "skipped", data: null, fetchedAt: "2026-12-24T00:00:00.000Z", durationMs: 0, fromCache: false },
        },
      },
      stage2: {
        query: {
          query: "roofing",
          primaryQuery: "roofing",
          queriesUsed: ["roofing"],
          businessScope: "local",
          requestedScope: "local",
          country: "za",
          source: "user",
          confidence: "high",
          rationale: "test",
        },
        googleSerp: { source: "googleSerp", status: "skipped", data: null, fetchedAt: "2026-12-24T00:00:00.000Z", durationMs: 0, fromCache: false },
        bingSerp: { source: "bingSerp", status: "skipped", data: null, fetchedAt: "2026-12-24T00:00:00.000Z", durationMs: 0, fromCache: false },
        selection: {
          prospectRanks: { googleRank: null, googleRankingUrl: null, bingRank: null, bingRankingUrl: null, googleLocalPackMentioned: false },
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

    const html = renderFullDossierHtml({
      report,
      bundle,
      dual,
      branding: {
        agencyName: "Magnify",
        agencyTagline: "Audits",
        agencyWebsite: "",
        agencyEmail: "",
        agencyPhone: "",
        accentColor: "#FE8C08",
        primaryDark: "#03192A",
        briefCtaHeading: "Next",
        briefCtaBody: "Reply",
        dossierCtaHeading: "Next",
        dossierCtaBody: "Book",
      },
      logoDataUri: null,
      assets: {
        desktopHero: null,
        mobileHero: null,
        desktopAnnotated: null,
        mobileAnnotated: null,
        competitor1Desktop: null,
        competitor1Mobile: null,
        crop1: null,
        crop2: null,
      },
    });

    // Only 4 cards are shown (3 in Phase 1 + 1 in Phase 2), so matrix should plot dots 1..4 (NOT 5)
    expect(html).toContain(">4</text>");
    expect(html).not.toContain(">5</text>");
  });

  it("5. Heartbeat persists job stage, Sheet renders widened email cell & Save feedback, and Settings buttons hide until dirty", async () => {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), "magnify-hb-"));
    try {
      const ports = await createLocalStoragePorts({
        dbPath: ":memory:",
        outputDir: tmp,
        operatorEmail: "op@agency.co.za",
      });
      const op = await ports.operators.ensureDefaultOperator("op@agency.co.za");
      const job = await ports.jobs.create({
        operatorId: op.id,
        leadId: null,
        auditId: null,
        jobType: "full_deep_audit",
        runner: "github_actions",
        payloadJson: JSON.stringify({ url: "https://theroofco.co.za" }),
      });
      const nowIso = new Date().toISOString();
      await ports.jobs.claimLease(job.id, nowIso, new Date(Date.now() + 300_000).toISOString());

      const secret = "runner-secret-xyz";
      const router = createInternalRunnerRoutes({
        getPorts: () => ports,
        getCallbackSecret: () => secret,
        getOperatorEmail: () => op.email,
      });

      const hbPath = `/${job.id}/heartbeat`;
      const hbBody = JSON.stringify({ stage: "stage2_serp", message: "Finding local competitors" });
      const ts = Math.floor(Date.now() / 1000);
      const sig = await signRunnerPayload(secret, ts, "POST", hbPath, hbBody);

      const res = await router.request(hbPath, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Magnify-Timestamp": String(ts),
          "X-Magnify-Signature": sig,
        },
        body: hbBody,
      });
      expect(res.status).toBe(200);
      const reloaded = await ports.jobs.getById(job.id);
      expect(reloaded?.stage).toBe("stage2_serp");
    } finally {
      await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
    }

    expect(DASHBOARD_CSS).toContain("min-width: 240px");
    expect(DASHBOARD_CSS).toContain("min-width: 175px");
    expect(DASHBOARD_CSS).toContain("right: 20px");
    expect(DASHBOARD_SHEET_JS).toContain("col-cemail");
    expect(DASHBOARD_SHEET_JS).toContain("gsheet-cemail-input");
    expect(DASHBOARD_SHEET_JS).toContain("btn.textContent = 'Saving...'");
    expect(DASHBOARD_SHEET_JS).toContain("btn.classList.add('is-saved')");
    expect(DASHBOARD_CLIENT_JS).toContain('id="btn-op-save" hidden');
    expect(DASHBOARD_CLIENT_JS).toContain('id="btn-br-save" hidden');
  });
});
