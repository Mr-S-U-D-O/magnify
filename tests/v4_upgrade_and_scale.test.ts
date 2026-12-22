import fsSync from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { runPreflightChecks, WORKER_FREE_BUNDLE_LIMIT_BYTES } from "../scripts/preflight-check.js";
import type {
  D1DatabaseLike,
  D1PreparedStatementLike,
  R2BucketLike,
} from "../src/adapters/cloudflare/d1-repositories.js";
import { createLocalStoragePorts } from "../src/adapters/local/local-repositories.js";
import { LocalArtifactStore } from "../src/adapters/local/local-artifact-store.js";
import { buildSqlStoragePorts, type SqlDriver, type SqlParam } from "../src/adapters/sqlite/sql-repositories.js";
import { computeSoloAgencyKpis } from "../src/analysis/kpi-engine.js";
import type { StoragePorts } from "../src/core/ports/repositories.js";
import { buildQuickWinFixPack } from "../src/lead-magnet/fix-pack.js";
import { renderAuditMicrositeHtml } from "../src/lead-magnet/microsite-template.js";
import {
  deobfuscateEmailsInText,
  discoverContactsFromHtml,
  extractPhonesFromHtml,
} from "../src/modules/contact-parser.js";
import type { FullAuditReport } from "../src/orchestrator/full-audit.js";
import {
  buildDeterministicEmail1,
  generateOutreachEmailPair,
} from "../src/outreach/ai-email-writer.js";
import {
  DEFAULT_SEQUENCE_NAME,
  ensureDefaultOutreachSeed,
  SEED_OUTREACH_TEMPLATES,
} from "../src/outreach/default-sequences.js";
import { runOutreachDraftTick } from "../src/outreach/draft-scheduler.js";
import {
  buildGmailOAuthStartUrl,
  exchangeGmailOAuthCode,
  generatePkcePair,
} from "../src/outreach/gmail-oauth.js";
import {
  renderActivityTimelineSvg,
  renderComparisonBarsSvg,
  renderConversionFrictionFunnelSvg,
  renderImpactEffortMatrixSvg,
  renderRadarChartSvg,
  renderScoreDonutSvg,
  renderSiteGapDiagramSvg,
  renderSpeedWaterfallSvg,
} from "../src/pdf/diagrams.js";
import { executeRemoteJob } from "../src/runner/execute-job.js";
import { computeHealthScore, computeV3HealthScore } from "../src/scoring/health-score.js";
import { buildProspectProfile, verifySerpCompetitors } from "../src/serp/competitor-verifier.js";
import { buildTargetQuery, COUNTRY_NAMES } from "../src/serp/query-builder.js";
import type { SerpSearchResponse } from "../src/serp/types.js";
import {
  createOperatorAuthMiddleware,
  createSessionCookieValue,
} from "../src/server/middleware/operator-auth.js";
import { createGmailOAuthRoutes } from "../src/server/routes/gmail-oauth.js";
import { createInternalRunnerRoutes } from "../src/server/routes/internal-runner.js";
import { createMicrositeRoutes } from "../src/server/routes/microsite.js";
import { createOperatorLoginRoutes } from "../src/server/routes/operator-login.js";
import { createOutreachApiRoutes } from "../src/server/routes/outreach-api.js";
import type {
  CruxData,
  MdnObservatoryData,
  ModuleResult,
  OpenPageRankData,
  RdapData,
  Stage1Modules,
  TrancoData,
} from "../src/types/audit.js";
import { edgeFetchWithTimeout } from "../src/utils/edge-fetch.js";
import { callGeminiJson, stripMarkdownJsonFences } from "../src/utils/gemini-client.js";
import {
  assertSafePublicUrl,
  isIpAddress,
  normalizeTargetUrl,
  UnsafeUrlError,
} from "../src/utils/url.js";
import worker from "../src/worker/index.js";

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

function makeFakeD1(): { db: D1DatabaseLike; rawDb: DatabaseSync } {
  const rawDb = new DatabaseSync(":memory:");
  const migDir = path.resolve(process.cwd(), "migrations");
  for (const file of fsSync.readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort()) {
    rawDb.exec(fsSync.readFileSync(path.join(migDir, file), "utf-8"));
  }
  const wrapStmt = (sql: string, bound: unknown[] = []): D1PreparedStatementLike => ({
    bind: (...values: unknown[]) => wrapStmt(sql, values),
    all: async <T = Record<string, unknown>>() => ({
      results: rawDb.prepare(sql).all(...(bound as never[])) as T[],
    }),
    first: async <T = Record<string, unknown>>() =>
      (rawDb.prepare(sql).get(...(bound as never[])) as T | undefined) ?? null,
    run: async () => {
      const res = rawDb.prepare(sql).run(...(bound as never[]));
      return { meta: { changes: Number(res.changes ?? 0) } };
    },
  });
  return {
    db: {
      prepare: (sql: string) => wrapStmt(sql),
      batch: async (stmts) => {
        const out: Array<{ meta?: { changes?: number } }> = [];
        rawDb.exec("BEGIN IMMEDIATE");
        try {
          for (const s of stmts) out.push(await s.run());
          rawDb.exec("COMMIT");
          return out;
        } catch (err) {
          rawDb.exec("ROLLBACK");
          throw err;
        }
      },
    },
    rawDb,
  };
}

function makeFakeR2(): { store: Map<string, { data: Uint8Array; contentType?: string }>; bucket: R2BucketLike } {
  const store = new Map<string, { data: Uint8Array; contentType?: string }>();
  const bucket: R2BucketLike = {
    put: async (
      key: string,
      value: ArrayBuffer | ArrayBufferView | string,
      options?: { httpMetadata?: { contentType?: string } },
    ) => {
      const bytes =
        typeof value === "string"
          ? new TextEncoder().encode(value)
          : value instanceof ArrayBuffer
            ? new Uint8Array(value)
            : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      store.set(key, { data: bytes, contentType: options?.httpMetadata?.contentType });
      return {};
    },
    get: async (key: string) => {
      const item = store.get(key);
      if (!item) return null;
      return {
        arrayBuffer: async () => {
          const copy = new Uint8Array(item.data.byteLength);
          copy.set(item.data);
          return copy.buffer;
        },
        httpMetadata: item.contentType ? { contentType: item.contentType } : undefined,
      };
    },
    list: async (options?: { prefix?: string }) => {
      const prefix = options?.prefix ?? "";
      const objects = Array.from(store.keys())
        .filter((k) => k.startsWith(prefix))
        .map((key) => ({ key }));
      return { objects };
    },
    delete: async (keys: string | string[]) => {
      for (const k of Array.isArray(keys) ? keys : [keys]) {
        store.delete(k);
      }
    },
  };
  return { store, bucket };
}

function buildMinimalReport(domain = "veritas-dental.co.za"): FullAuditReport {
  const target = {
    rawInput: `https://${domain}`,
    normalizedUrl: `https://${domain}/`,
    origin: `https://${domain}`,
    hostname: domain,
    registrableDomain: domain,
  };
  const modules: Stage1Modules = {
    browserRecon: makeStub("browserRecon", "ok", {
      httpStatus: 200,
      finalUrl: `https://${domain}/`,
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
      title: "Veritas Dental | Sandton",
      titleLength: 25,
      metaDescription: "Dental clinic in Sandton.",
      metaDescriptionLength: 25,
      canonicalUrl: `https://${domain}/`,
      h1: ["Veritas Dental"],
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
        scores: { performance: 68, seo: 86, accessibility: 82, bestPractices: 79 },
        vitals: { lcpMs: 3100, lcpDisplay: "3.1 s", cls: 0.04, tbtMs: 140, fcpMs: 1400 },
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
      recommendedDmarcRecord: `v=DMARC1; p=none; rua=mailto:dmarc@${domain}`,
      nameservers: [`ns1.${domain}`],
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
      domain,
      pageRankDecimal: 2.1,
      pageRankInteger: 2,
      globalRank: null,
      referringDomains: 15,
      authorityTrend: "stable",
      delta12m: 0,
      asOf: "2026-12-01",
    }),
    tranco: makeStub<TrancoData>("tranco", "insufficient_data", null, "Unranked"),
    rdap: makeStub<RdapData>("rdap", "insufficient_data", null, "Unset"),
    crtSubdomains: makeStub("crtSubdomains", "ok", {
      uniqueSubdomainCount: 1,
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
      sitemapUrlsChecked: [`https://${domain}/sitemap.xml`],
      totalUrlsSampled: 8,
      newestLastmod: "2026-12-01T00:00:00Z",
      daysSinceLastUpdate: 15,
      internalPaths: ["/", "/services"],
    }),
  };
  const healthScore = computeHealthScore(modules);
  const v3HealthScore = computeV3HealthScore({ modules, prospectGoogleRank: 5 });

  return {
    schemaVersion: "3.0.0",
    generatedAt: "2026-12-16T00:00:00.000Z",
    totalDurationMs: 320,
    stage1: {
      schemaVersion: "1.0.0",
      generatedAt: "2026-12-16T00:00:00.000Z",
      totalDurationMs: 250,
      target,
      healthScore,
      v3HealthScore,
      modules,
    },
    stage2: {
      query: {
        query: "dentist Sandton",
        primaryQuery: "dentist Sandton",
        queriesUsed: ["dentist Sandton"],
        businessScope: "local",
        requestedScope: "local",
        country: "za",
        city: "Sandton",
        source: "user",
        confidence: "high",
        rationale: "test",
      },
      googleSerp: makeStub<SerpSearchResponse>("serpGoogle", "skipped", null, "test"),
      bingSerp: makeStub<SerpSearchResponse>("serpBing", "skipped", null, "test"),
      selection: {
        prospectRanks: {
          googleRank: 5,
          googleRankingUrl: `https://${domain}/`,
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

describe("V4 Security & Auth Hardening", () => {
  it.each([
    "http://0.0.0.0/",
    "http://10.0.0.1/",
    "http://127.0.0.1:8080/",
    "http://169.254.169.254/latest/meta-data/",
    "http://172.16.0.1/",
    "http://172.31.255.254/",
    "http://192.168.1.1/",
    "http://100.64.0.1/",
    "http://100.127.255.254/",
    "http://[::1]/",
    "http://[fc00::1]/",
    "http://[fd12:3456::1]/",
    "http://[fe80::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://localhost/admin",
    "http://internal.local/",
  ])("blocks pure-JS SSRF URL %s", (badUrl) => {
    expect(() => assertSafePublicUrl(badUrl)).toThrow(UnsafeUrlError);
  });

  it("validates public IPs and blocks SSRF on edgeFetchWithTimeout redirects", async () => {
    expect(isIpAddress("8.8.8.8")).toBe(4);
    expect(isIpAddress("2606:4700:4700::1111")).toBe(6);
    expect(isIpAddress("example.com")).toBe(0);

    const redirectFetch: typeof fetch = async () =>
      new Response(null, {
        status: 302,
        headers: { Location: "http://169.254.169.254/latest/meta-data/" },
      });

    await expect(
      edgeFetchWithTimeout("https://public-site.example/", {}, 2_000, redirectFetch),
    ).rejects.toThrow(UnsafeUrlError);
  });

  it("enforces Gmail OAuth2 state verification (400 on mismatch) and PKCE S256 roundtrip", async () => {
    const pkce = await generatePkcePair();
    expect(pkce.method).toBe("S256");
    expect(pkce.codeVerifier.length).toBeGreaterThan(20);
    expect(pkce.codeChallenge).not.toBe(pkce.codeVerifier);

    const startUrl = new URL(
      buildGmailOAuthStartUrl({
        clientId: "cid-1",
        redirectUri: "https://app.example/api/oauth/gmail/callback",
        state: "st-123",
        codeChallenge: pkce.codeChallenge,
        codeChallengeMethod: pkce.method,
      }),
    );
    expect(startUrl.searchParams.get("code_challenge")).toBe(pkce.codeChallenge);
    expect(startUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(startUrl.searchParams.get("scope")).not.toContain("gmail.send");

    let capturedBody = "";
    const exchangeFetch: typeof fetch = async (_u, init) => {
      capturedBody = String(init?.body ?? "");
      return new Response(
        JSON.stringify({ access_token: "at-1", refresh_token: "rt-1", expires_in: 3600 }),
        { status: 200 },
      );
    };
    const tokens = await exchangeGmailOAuthCode({
      code: "auth-code",
      clientId: "cid-1",
      clientSecret: "csec-1",
      redirectUri: "https://app.example/api/oauth/gmail/callback",
      codeVerifier: pkce.codeVerifier,
      fetchFn: exchangeFetch,
    });
    expect(tokens.accessToken).toBe("at-1");
    expect(new URLSearchParams(capturedBody).get("code_verifier")).toBe(pkce.codeVerifier);

    const ports = await createLocalStoragePorts({ dbPath: ":memory:", operatorEmail: "op@agency.co.za" });
    const app = new Hono();
    app.route(
      "/api/oauth/gmail",
      createGmailOAuthRoutes({
        getPorts: () => ports,
        getClientId: () => "cid-1",
        getClientSecret: () => "csec-1",
        getEncryptionKey: () => "0123456789abcdef0123456789abcdef",
        getOperatorEmail: () => "op@agency.co.za",
        getSessionSecret: () => "session-secret-key-123456",
      }),
    );

    const startRes = await app.request("https://app.example/api/oauth/gmail/start");
    expect(startRes.status).toBe(302);
    const cookieHeader = startRes.headers.get("set-cookie") ?? "";
    const stateCookie = cookieHeader.split(";")[0]!;
    expect(stateCookie).toContain("mag_oauth_state=");

    const mismatchRes = await app.request(
      "https://app.example/api/oauth/gmail/callback?state=wrong-state&code=abc",
      { headers: { Cookie: stateCookie } },
    );
    expect(mismatchRes.status).toBe(400);
    const missingCookieRes = await app.request(
      "https://app.example/api/oauth/gmail/callback?state=abc&code=abc",
    );
    expect(missingCookieRes.status).toBe(400);
  });

  it("supports Operator Google Login/Callback/Logout and rejects Sec-Fetch-Site: cross-site without Origin", async () => {
    const secret = "operator-hmac-secret-32-chars-minimum";
    const app = new Hono();
    app.use(
      "*",
      createOperatorAuthMiddleware({
        getOperatorEmail: () => "owner@agency.co.za",
        getSessionSecret: () => secret,
      }),
    );
    app.route(
      "/auth/google",
      createOperatorLoginRoutes({
        getOperatorEmail: () => "owner@agency.co.za",
        getSessionSecret: () => secret,
        getClientId: () => "cid-login",
        getClientSecret: () => "csec-login",
        fetchFn: async (input, init) => {
          const url = String(input);
          if (url.includes("oauth2.googleapis.com/token")) {
            const params = new URLSearchParams(String(init?.body ?? ""));
            expect(params.get("code_verifier")).toBeTruthy();
            return new Response(JSON.stringify({ access_token: "google-at" }), { status: 200 });
          }
          if (url.includes("openidconnect.googleapis.com/v1/userinfo")) {
            return new Response(
              JSON.stringify({ email: "owner@agency.co.za", email_verified: true }),
              { status: 200 },
            );
          }
          return new Response("Not found", { status: 404 });
        },
      }),
    );
    app.post("/api/protected-mutation", (c) => c.json({ ok: true }));

    // 1. Login start -> sets mag_login_state cookie & redirects to Google
    const loginRes = await app.request("https://app.example/auth/google/login");
    expect(loginRes.status).toBe(302);
    const loginRedirect = new URL(loginRes.headers.get("location")!);
    const state = loginRedirect.searchParams.get("state")!;
    const loginCookie = (loginRes.headers.get("set-cookie") ?? "").split(";")[0]!;

    // 2. Callback -> validates state + userinfo -> sets mag_session cookie
    const cbRes = await app.request(
      `https://app.example/auth/google/callback?state=${encodeURIComponent(state)}&code=ok-code`,
      { headers: { Cookie: loginCookie } },
    );
    expect(cbRes.status).toBe(302);
    const allCookies = cbRes.headers.get("set-cookie") ?? "";
    const sessionMatch = allCookies.match(/mag_session=([^;]+)/);
    expect(sessionMatch?.[1]).toBeTruthy();
    const sessionCookie = `mag_session=${sessionMatch![1]}`;

    // 3. Sec-Fetch-Site: cross-site rejected with 403 even when Origin header is omitted
    const crossSiteRes = await app.request("https://app.example/api/protected-mutation", {
      method: "POST",
      headers: {
        Cookie: sessionCookie,
        "Sec-Fetch-Site": "cross-site",
      },
    });
    expect(crossSiteRes.status).toBe(403);

    // 4. Same-site mutation succeeds
    const sameOriginRes = await app.request("https://app.example/api/protected-mutation", {
      method: "POST",
      headers: {
        Cookie: sessionCookie,
        "Sec-Fetch-Site": "same-origin",
      },
    });
    expect(sameOriginRes.status).toBe(200);

    // 5. Logout clears mag_session
    const logoutRes = await app.request("https://app.example/auth/google/logout", {
      method: "POST",
      headers: { "Sec-Fetch-Site": "same-origin" },
    });
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get("set-cookie")).toContain("mag_session=;");
  });

  it("enforces API ownership checks, Zod 400 validation, and postal/suppression/pre-send gates on gmail-draft", async () => {
    const ports = await createLocalStoragePorts({ dbPath: ":memory:", operatorEmail: "op1@agency.co.za" });
    const op1 = await ports.operators.ensureDefaultOperator("op1@agency.co.za", "Op1");
    const op2 = await ports.operators.ensureDefaultOperator("op2@other.co.za", "Op2");

    // Seed resources owned by op2
    const op2Lead = await ports.leads.upsertByDomain(op2.id, {
      registrableDomain: "op2-target.co.za",
      normalizedUrl: "https://op2-target.co.za",
      companyName: "Op2 Target",
      sourceType: "manual",
    });
    const op2Template = await ports.outreach.createTemplate({
      operatorId: op2.id,
      name: "Op2 Template",
      subjectTemplate: "{{domain}}",
      bodyTextTemplate: "Hello {{domain}}",
    });
    const op2Deal = await ports.deals.create({
      operatorId: op2.id,
      leadId: op2Lead.id,
      stage: "meeting_booked",
      title: "Op2 Deal",
    });

    // Seed op1 lead + contact + audit
    const op1Lead = await ports.leads.upsertByDomain(op1.id, {
      registrableDomain: "op1-target.co.za",
      normalizedUrl: "https://op1-target.co.za",
      companyName: "Op1 Target",
      sourceType: "manual",
    });
    await ports.leads.addContact({
      leadId: op1Lead.id,
      fullName: "Nomsa Dlamini",
      firstName: "Nomsa",
      email: "nomsa@op1-target.co.za",
      emailType: "named_personal",
      verificationStatus: "syntax_mx_ok",
      isPrimary: true,
    });
    await ports.oauth.upsertConnection({
      operatorId: op1.id,
      provider: "gmail",
      senderEmail: "op1@agency.co.za",
      senderName: "Op1",
      accountType: "google_workspace",
      scopes: ["https://www.googleapis.com/auth/gmail.compose"],
      accessTokenEnc: "enc-at",
      refreshTokenEnc: "enc-rt",
      tokenExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      status: "connected",
      dailySentResetDate: "2026-12-16",
    });

    const app = new Hono();
    app.route(
      "/api",
      createOutreachApiRoutes({
        getPorts: () => ports,
        getOperatorEmail: () => "op1@agency.co.za",
        getAppBaseUrl: () => "http://127.0.0.1:3000",
        getEncryptionKey: () => "0123456789abcdef0123456789abcdef",
        getClientId: () => "cid",
        getClientSecret: () => "csec",
        getTokenSecret: () => "tok-secret-32-chars-minimum-1234",
      }),
    );

    // Ownership checks (op1 cannot access/mutate op2 resources)
    expect((await app.request(`/api/leads/${op2Lead.id}`)).status).toBe(404);
    expect(
      (
        await app.request(`/api/templates/${op2Template.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "Hijack" }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await app.request(`/api/deals/${op2Deal.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ stage: "client_won" }),
        })
      ).status,
    ).toBe(404);

    // Zod 400 validation rejections
    const badDeal = await app.request(`/api/deals/${op2Deal.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stage: "not_a_real_stage" }),
    });
    expect(badDeal.status).toBe(400);

    const badSup = await app.request("/api/suppression", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entryType: "phone", value: "123" }),
    });
    expect(badSup.status).toBe(400);

    const badBulk = await app.request("/api/sheet/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ leadIds: [op1Lead.id], action: "not_valid" }),
    });
    expect(badBulk.status).toBe(400);

    // Postal address gate (< 8 chars blocked with 400)
    const missingPostalDraft = await app.request(`/api/sheet/${op1Lead.id}/gmail-draft`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "email1_brief",
        subject: "Quick note on op1-target.co.za",
        bodyText: "Hi Nomsa, I attached the 2-page Executive Brief PDF.",
      }),
    });
    expect(missingPostalDraft.status).toBe(400);
    expect((await missingPostalDraft.json()).error).toContain("postal");

    // Set valid postal address, then test unresolved variable / slop gate
    await ports.operators.update(op1.id, {
      physicalPostalAddress: "123 Rivonia Rd, Sandton, 2196",
    });
    const unresolvedDraft = await app.request(`/api/sheet/${op1Lead.id}/gmail-draft`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "email1_brief",
        subject: "Quick note on {{unknown_token}}",
        bodyText: "Hi Nomsa, here is our transformative solution.",
      }),
    });
    expect(unresolvedDraft.status).toBe(400);

    // Suppression gate blocks gmail-draft
    await ports.suppression.add(op1.id, {
      entryType: "domain",
      value: "op1-target.co.za",
      reason: "manual_block",
    });
    const suppressedDraft = await app.request(`/api/sheet/${op1Lead.id}/gmail-draft`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "email1_brief",
        subject: "Quick 2-page audit for op1-target.co.za",
        bodyText: "Hi Nomsa, I put together a 2-page Executive Brief PDF.",
      }),
    });
    expect(suppressedDraft.status).toBe(400);
    expect((await suppressedDraft.json()).error).toContain("suppression");
  });

  it("verifies drafts-only static scan, Worker transitive purity, and < 10 MB bundle size via preflight", async () => {
    const preflight = await runPreflightChecks({ cwd: process.cwd(), env: {} });
    expect(preflight.passed).toBe(true);
    expect(preflight.workerPure).toBe(true);
    expect(preflight.draftsOnlyVerified).toBe(true);
    expect(preflight.migrationFilesCount).toBeGreaterThanOrEqual(2);
    expect(preflight.migrationIndexesCount).toBeGreaterThanOrEqual(5);
    expect(preflight.workerBundleWithinLimit).toBe(true);
    if (preflight.workerBundleBytes !== null) {
      expect(preflight.workerBundleBytes).toBeLessThan(WORKER_FREE_BUNDLE_LIMIT_BYTES);
    }
  });
});

describe("V4 Out-of-the-Box Readiness, CRM Sync & O(1) Scalability", () => {
  it("idempotently seeds 4 default templates + default campaign when Gmail is connected", async () => {
    const ports = await createLocalStoragePorts({ dbPath: ":memory:", operatorEmail: "seed@agency.co.za" });
    const op = await ports.operators.ensureDefaultOperator("seed@agency.co.za", "Mosa");

    // Before Gmail connected: templates seeded, campaign not yet seeded
    const first = await ensureDefaultOutreachSeed(ports, op.id);
    expect(first.templatesSeeded).toBe(SEED_OUTREACH_TEMPLATES.length);
    expect(first.campaignSeeded).toBe(false);

    // Connect Gmail and re-run -> campaign seeded, templates not duplicated
    await ports.oauth.upsertConnection({
      operatorId: op.id,
      provider: "gmail",
      senderEmail: "seed@agency.co.za",
      senderName: "Mosa",
      accountType: "google_workspace",
      scopes: ["https://www.googleapis.com/auth/gmail.compose"],
      accessTokenEnc: "enc-at",
      refreshTokenEnc: "enc-rt",
      tokenExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      status: "connected",
      dailySentResetDate: "2026-12-16",
    });

    const second = await ensureDefaultOutreachSeed(ports, op.id);
    expect(second.templatesSeeded).toBe(0);
    expect(second.campaignSeeded).toBe(true);

    // Third run is 100% idempotent
    const third = await ensureDefaultOutreachSeed(ports, op.id);
    expect(third.templatesSeeded).toBe(0);
    expect(third.campaignSeeded).toBe(false);

    const campaigns = await ports.outreach.listCampaigns(op.id);
    expect(campaigns).toHaveLength(1);
    expect(campaigns[0]!.name).toBe(DEFAULT_SEQUENCE_NAME);
    expect(campaigns[0]!.status).toBe("draft");
    const steps = await ports.outreach.listCampaignSteps(campaigns[0]!.id);
    expect(steps).toHaveLength(4);
  });

  it("supports GET/PUT /api/operator, GET /api/system/readiness, and bulk run_full_audit dispatch", async () => {
    const ports = await createLocalStoragePorts({ dbPath: ":memory:", operatorEmail: "ready@agency.co.za" });
    let dispatchedLeadId: string | null = null;
    const app = new Hono();
    app.route(
      "/api",
      createOutreachApiRoutes({
        getPorts: () => ports,
        getOperatorEmail: () => "ready@agency.co.za",
        getAppBaseUrl: () => "http://127.0.0.1:3000",
        getEncryptionKey: () => "0123456789abcdef0123456789abcdef",
        getClientId: () => "cid",
        getClientSecret: () => "csec",
        getTokenSecret: () => "tok-secret",
        getReadinessContext: () => ({
          hasPsiKey: true,
          hasSerpKey: false,
          hasGeminiKey: true,
          hasTallyUrl: false,
        }),
        onRunFullAudit: async (lead) => {
          dispatchedLeadId = lead.id;
          return { jobId: "job-full-1" };
        },
      }),
    );

    const r1 = await (await app.request("/api/system/readiness")).json();
    expect(r1.ready).toBe(false);
    expect(r1.postalAddressSet).toBe(false);
    expect(r1.gmailConnected).toBe(false);

    const putOp = await app.request("/api/operator", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        displayName: "Mosa M.",
        agencyName: "Magnify Digital",
        agencyWebsite: "https://magnify.co.za",
        physicalPostalAddress: "123 Rivonia Rd, Sandton, 2196",
        bookingLink: "https://calendly.com/mosa/30min",
        dailySendCap: 20,
      }),
    });
    expect(putOp.status).toBe(200);
    const opJson = await (await app.request("/api/operator")).json();
    expect(opJson.operator.physicalPostalAddress).toBe("123 Rivonia Rd, Sandton, 2196");
    expect(opJson.operator.dailySendCap).toBe(20);

    const r2 = await (await app.request("/api/system/readiness")).json();
    expect(r2.postalAddressSet).toBe(true);
    expect(r2.bookingLinkSet).toBe(true);
    expect(r2.brandingConfigured).toBe(true);

    const imported = await app.request("/api/leads/import-csv", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ csvText: "https://plumber-sandton.co.za" }),
    });
    expect(imported.status).toBe(200);
    const sheetJson = await (await app.request("/api/sheet")).json();
    const leadId = sheetJson.rows[0]!.lead.id as string;
    expect(sheetJson.rows[0]!.lead.country).toBe("za");

    const bulkAuditRes = await app.request("/api/sheet/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ leadIds: [leadId], action: "run_full_audit" }),
    });
    expect(bulkAuditRes.status).toBe(200);
    const bulkJson = await bulkAuditRes.json();
    expect(bulkJson.affected).toBe(1);
    expect(dispatchedLeadId).toBe(leadId);
  });

  it("proves O(1) batched SQL queries (non-N+1) and bounded pagination on 25+ leads + 0002_indexes.sql", async () => {
    const rawDb = new DatabaseSync(":memory:");
    const migDir = path.resolve(process.cwd(), "migrations");
    const migFiles = fsSync
      .readdirSync(migDir)
      .filter((f) => f.endsWith(".sql"))
      .sort((a, b) => a.localeCompare(b));
    for (const f of migFiles) {
      rawDb.exec(fsSync.readFileSync(path.join(migDir, f), "utf-8"));
    }

    const idxRows = rawDb
      .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'")
      .all() as Array<{ name: string }>;
    const idxNames = new Set(idxRows.map((r) => r.name));
    expect(idxNames.has("idx_leads_op_updated")).toBe(true);
    expect(idxNames.has("idx_contacts_lead_primary")).toBe(true);
    expect(idxNames.has("idx_templates_op_created")).toBe(true);
    expect(idxNames.has("idx_campaigns_op_created")).toBe(true);
    expect(idxNames.has("idx_outreach_campaign_status")).toBe(true);

    let sqlCount = 0;
    const countingDriver: SqlDriver = {
      async all<T extends Record<string, unknown>>(sql: string, params: SqlParam[] = []) {
        sqlCount += 1;
        return rawDb.prepare(sql).all(...params) as T[];
      },
      async first<T extends Record<string, unknown>>(sql: string, params: SqlParam[] = []) {
        sqlCount += 1;
        return (rawDb.prepare(sql).get(...params) as T | undefined) ?? null;
      },
      async run(sql: string, params: SqlParam[] = []) {
        sqlCount += 1;
        const res = rawDb.prepare(sql).run(...params);
        return { changes: Number(res.changes ?? 0) };
      },
      async batch(statements) {
        const out: Array<{ changes: number }> = [];
        rawDb.exec("BEGIN IMMEDIATE");
        try {
          for (const s of statements) {
            sqlCount += 1;
            const res = rawDb.prepare(s.sql).run(...(s.params ?? []));
            out.push({ changes: Number(res.changes ?? 0) });
          }
          rawDb.exec("COMMIT");
          return out;
        } catch (err) {
          rawDb.exec("ROLLBACK");
          throw err;
        }
      },
    };

    const tempOut = await fsp.mkdtemp(path.join(os.tmpdir(), "mag-scale-"));
    try {
      const ports = buildSqlStoragePorts(countingDriver, new LocalArtifactStore(tempOut), async () => 0);
      const op = await ports.operators.ensureDefaultOperator("scale@agency.co.za", "Scale Op");
      const conn = await ports.oauth.upsertConnection({
        operatorId: op.id,
        provider: "gmail",
        senderEmail: "scale@agency.co.za",
        senderName: "Scale Op",
        accountType: "google_workspace",
        scopes: ["https://www.googleapis.com/auth/gmail.compose"],
        accessTokenEnc: "at",
        refreshTokenEnc: "rt",
        tokenExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
        status: "connected",
        dailySentResetDate: "2026-12-16",
      });
      await ensureDefaultOutreachSeed(ports, op.id);
      const campaigns = await ports.outreach.listCampaigns(op.id);
      const steps = await ports.outreach.listCampaignSteps(campaigns[0]!.id);

      for (let i = 0; i < 25; i++) {
        const domain = `lead-${String(i).padStart(2, "0")}.co.za`;
        const lead = await ports.leads.upsertByDomain(op.id, {
          registrableDomain: domain,
          normalizedUrl: `https://${domain}`,
          companyName: `Company ${i}`,
          sourceType: "manual",
        });
        const contact = await ports.leads.addContact({
          leadId: lead.id,
          fullName: `Person ${i}`,
          firstName: `Person`,
          email: `owner@${domain}`,
          emailType: "named_personal",
          verificationStatus: "syntax_mx_ok",
          isPrimary: true,
        });
        const audit = await ports.audits.create({
          leadId: lead.id,
          tier: "full_deep",
          status: "completed",
          v3HealthScore: 60 + (i % 30),
          publicSlug: domain,
        });
        await ports.leads.setLatestAudit(lead.id, audit.id, 65, "local_service");
        await ports.outreach.createOutreachEmail({
          campaignId: campaigns[0]!.id,
          stepId: steps[0]!.id,
          leadId: lead.id,
          contactId: contact.id,
          auditId: audit.id,
          oauthConnectionId: conn.id,
          stepOrder: 1,
          status: i % 2 === 0 ? "draft_created" : "sent",
          renderedSubject: `Note for ${domain}`,
          renderedText: `Body for ${domain}`,
          trackingToken: `tok-${i}-${Date.now()}`,
        });
        await ports.outreach.recordEvent({
          outreachEmailId: null,
          leadId: lead.id,
          auditId: audit.id,
          eventType: "microsite_view",
          userAgent: null,
          ipHash: null,
          metadataJson: null,
        });
      }

      const app = new Hono();
      app.route(
        "/api",
        createOutreachApiRoutes({
          getPorts: () => ports,
          getOperatorEmail: () => "scale@agency.co.za",
          getAppBaseUrl: () => "http://127.0.0.1:3000",
          getEncryptionKey: () => "0123456789abcdef0123456789abcdef",
          getClientId: () => "cid",
          getClientSecret: () => "csec",
          getTokenSecret: () => "tok-secret",
        }),
      );

      sqlCount = 0;
      const sheetRes = await app.request("/api/sheet?limit=10&offset=5");
      expect(sheetRes.status).toBe(200);
      const sheetJson = await sheetRes.json();
      expect(sheetJson.total).toBe(25);
      expect(sheetJson.limit).toBe(10);
      expect(sheetJson.offset).toBe(5);
      expect(sheetJson.rows).toHaveLength(10);
      expect(sqlCount).toBeLessThan(15); // O(1) batched queries, NOT O(N) >= 75

      sqlCount = 0;
      const kpis = await computeSoloAgencyKpis(ports, { operatorId: op.id, window: "30d" });
      expect(kpis.summary.leadsTotal).toBe(25);
      expect(kpis.metrics).toHaveLength(11);
      expect(sqlCount).toBeLessThan(12);

      sqlCount = 0;
      const inboxRes = await app.request("/api/inbox");
      expect(inboxRes.status).toBe(200);
      expect(sqlCount).toBeLessThan(8);
    } finally {
      rawDb.close();
      await fsp.rm(tempOut, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("isolates draft-scheduler per operatorId and halts with notification when postal address is missing", async () => {
    const ports = await createLocalStoragePorts({ dbPath: ":memory:", operatorEmail: "opA@agency.co.za" });
    const opA = await ports.operators.ensureDefaultOperator("opA@agency.co.za", "Op A");
    const opB = await ports.operators.ensureDefaultOperator("opB@agency.co.za", "Op B");
    await ports.operators.update(opB.id, { physicalPostalAddress: "456 Oxford Rd, Rosebank, 2196" });

    const connA = await ports.oauth.upsertConnection({
      operatorId: opA.id,
      provider: "gmail",
      senderEmail: "opa@agency.co.za",
      senderName: "Op A",
      accountType: "google_workspace",
      scopes: ["https://www.googleapis.com/auth/gmail.compose"],
      accessTokenEnc: "atA",
      refreshTokenEnc: "rtA",
      tokenExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      status: "connected",
      dailySentResetDate: "2026-12-16",
    });
    const connB = await ports.oauth.upsertConnection({
      operatorId: opB.id,
      provider: "gmail",
      senderEmail: "opb@agency.co.za",
      senderName: "Op B",
      accountType: "google_workspace",
      scopes: ["https://www.googleapis.com/auth/gmail.compose"],
      accessTokenEnc: "atB",
      refreshTokenEnc: "rtB",
      tokenExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
      status: "connected",
      dailySentResetDate: "2026-12-16",
    });

    const leadA = await ports.leads.upsertByDomain(opA.id, {
      registrableDomain: "client-a.co.za",
      normalizedUrl: "https://client-a.co.za",
      sourceType: "manual",
    });
    const contactA = await ports.leads.addContact({
      leadId: leadA.id,
      email: "ceo@client-a.co.za",
      emailType: "named_personal",
      verificationStatus: "syntax_mx_ok",
      isPrimary: true,
    });
    const tplA = await ports.outreach.createTemplate({
      operatorId: opA.id,
      name: "Tpl A",
      subjectTemplate: "Hi",
      bodyTextTemplate: "Body",
    });
    const campA = await ports.outreach.createCampaign({
      operatorId: opA.id,
      oauthConnectionId: connA.id,
      name: "Camp A",
    });
    await ports.outreach.updateCampaign(campA.id, { status: "active" });
    const stepA = await ports.outreach.addCampaignStep({
      campaignId: campA.id,
      stepOrder: 1,
      delayDays: 0,
      replyInSameThread: false,
      templateId: tplA.id,
    });
    const emailA = await ports.outreach.createOutreachEmail({
      campaignId: campA.id,
      stepId: stepA.id,
      leadId: leadA.id,
      contactId: contactA.id,
      auditId: null,
      oauthConnectionId: connA.id,
      stepOrder: 1,
      status: "pending_approval",
      renderedSubject: "Note for client-a.co.za",
      renderedText: "Quick note for client-a.co.za",
      trackingToken: "tok-a-1",
      scheduledFor: "2026-12-15T00:00:00.000Z",
    });

    // OpB has a due email too; running tick for OpA must NOT touch OpB and must halt OpA for missing postal address
    const leadB = await ports.leads.upsertByDomain(opB.id, {
      registrableDomain: "client-b.co.za",
      normalizedUrl: "https://client-b.co.za",
      sourceType: "manual",
    });
    const contactB = await ports.leads.addContact({
      leadId: leadB.id,
      email: "ceo@client-b.co.za",
      emailType: "named_personal",
      verificationStatus: "syntax_mx_ok",
      isPrimary: true,
    });
    const tplB = await ports.outreach.createTemplate({
      operatorId: opB.id,
      name: "Tpl B",
      subjectTemplate: "Hi B",
      bodyTextTemplate: "Body B",
    });
    const campB = await ports.outreach.createCampaign({
      operatorId: opB.id,
      oauthConnectionId: connB.id,
      name: "Camp B",
    });
    await ports.outreach.updateCampaign(campB.id, { status: "active" });
    const stepB = await ports.outreach.addCampaignStep({
      campaignId: campB.id,
      stepOrder: 1,
      delayDays: 0,
      replyInSameThread: false,
      templateId: tplB.id,
    });
    const emailB = await ports.outreach.createOutreachEmail({
      campaignId: campB.id,
      stepId: stepB.id,
      leadId: leadB.id,
      contactId: contactB.id,
      auditId: null,
      oauthConnectionId: connB.id,
      stepOrder: 1,
      status: "pending_approval",
      renderedSubject: "Note for client-b.co.za",
      renderedText: "Quick note for client-b.co.za",
      trackingToken: "tok-b-1",
      scheduledFor: "2026-12-15T00:00:00.000Z",
    });

    const tickA = await runOutreachDraftTick(ports, {
      operatorId: opA.id,
      appBaseUrl: "https://app.example",
      encryptionKey: "0123456789abcdef0123456789abcdef",
      clientId: "cid",
      clientSecret: "csec",
      tokenSecret: "tok-secret",
      now: new Date("2026-12-16T10:00:00.000Z"),
    });
    expect(tickA.draftsCreated).toBe(0);
    expect(tickA.errors[0]).toContain("postal address");
    const notifsA = await ports.notifications.listUnread(opA.id);
    expect(notifsA.some((n) => n.kind === "unsent_draft_halt")).toBe(true);
    expect((await ports.outreach.getOutreachEmail(emailA.id))!.status).toBe("pending_approval");
    expect((await ports.outreach.getOutreachEmail(emailB.id))!.status).toBe("pending_approval");
  });
});

describe("V4 AI, Prompts, Search & Enrichment", () => {
  it("strips markdown fences, validates Zod, retries 429, and invokes onUsage in callGeminiJson", async () => {
    expect(stripMarkdownJsonFences("```json\n{\"a\":1}\n```")).toBe("{\"a\":1}");

    let calls = 0;
    let usageUnits = 0;
    const res = await callGeminiJson({
      apiKey: "fake-key-123456",
      prompt: "Return JSON",
      schema: z.object({ ok: z.boolean(), score: z.number() }),
      retryDelaysMs: [1],
      onUsage: (u) => {
        usageUnits += u;
      },
      fetchFn: async () => {
        calls += 1;
        if (calls === 1) {
          return new Response("Rate limit", { status: 429 });
        }
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: "```json\n{\"ok\":true,\"score\":88}\n```" }] } }],
          }),
          { status: 200 },
        );
      },
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.score).toBe(88);
    }
    expect(calls).toBe(2);
    expect(usageUnits).toBe(2);
  });

  it("rejects hallucinated competitor domains outside candidate pool in verifySerpCompetitors", async () => {
    const prospect = buildProspectProfile({
      domain: "veritas-dental.co.za",
      businessScope: "local",
      targetQuery: "dentist Sandton",
      city: "Sandton",
      country: "za",
    });

    const verified = await verifySerpCompetitors({
      prospect,
      candidates: [
        {
          domain: "real-rival.co.za",
          sampleUrl: "https://real-rival.co.za",
          title: "Real Rival Dental Sandton",
          snippet: "Dentist in Sandton",
          googleRank: 2,
          bingRank: null,
        },
      ],
      apiKey: "fake-gemini-key",
      bypassCache: true,
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        evaluations: [
                          {
                            domain: "real-rival.co.za",
                            classification: "direct_competitor",
                            relevanceScore: 90,
                            reason: "Direct local dentist",
                          },
                          {
                            domain: "hallucinated-rival.co.za",
                            classification: "direct_competitor",
                            relevanceScore: 98,
                            reason: "Invented by AI",
                          },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        ),
    });

    expect(verified.kept.map((k) => k.domain)).toEqual(["real-rival.co.za"]);
    expect(verified.log.some((l) => l.domain === "hallucinated-rival.co.za")).toBe(false);
  });

  it("expands COUNTRY_NAMES and infers clean queries from navLinks and metaDescription", () => {
    expect(COUNTRY_NAMES["ca"]).toBe("Canada");
    expect(COUNTRY_NAMES["ae"]).toBe("UAE");
    expect(COUNTRY_NAMES["sg"]).toBe("Singapore");

    const q = buildTargetQuery({
      target: normalizeTargetUrl("https://apexworks.ca"),
      country: "ca",
      city: "Toronto",
      browserRecon: {
        httpStatus: 200,
        finalUrl: "https://apexworks.ca/",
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
        title: "Apex Works",
        titleLength: 10,
        metaDescription: "We specialize in commercial roof repair and flat roofing in Toronto.",
        metaDescriptionLength: 68,
        canonicalUrl: null,
        h1: ["Apex Works"],
        h1Count: 1,
        h2Count: 2,
        hasViewportMeta: true,
        brokenAssetCount: 0,
        hasMixedContent: false,
        schemaTypes: [],
        navLinks: [
          { label: "Home", path: "/" },
          { label: "Commercial Roof Repair", path: "/commercial-roof-repair" },
          { label: "Contact", path: "/contact" },
        ],
      },
    });
    expect(q.queriesUsed.length).toBeGreaterThanOrEqual(1);
    expect(q.primaryQuery.toLowerCase()).toContain("commercial roof repair");
    expect(q.primaryQuery.toLowerCase()).toContain("toronto");
  });

  it("decodes HTML entities & [at]/[dot] obfuscations, extracts phones/wa.me, and parses JSON-LD @graph", () => {
    expect(deobfuscateEmailsInText("sarah [at] acme [dot] co [dot] za")).toBe("sarah@acme.co.za");

    const html = `
      <html>
        <head>
          <script type="application/ld+json">
            {"@graph":[{"@type":"Person","name":"Thabo Mokoena","jobTitle":"Director","email":"thabo&#64;acme.co.za"}]}
          </script>
        </head>
        <body>
          <p>Reach us: sales&#64;acme&#46;co&#46;za or support [at] acme [dot] co [dot] za</p>
          <a href="tel:+27 11 555 0199">Call us</a>
          <a href="https://wa.me/27825550123">WhatsApp</a>
        </body>
      </html>
    `;
    const contacts = discoverContactsFromHtml(html, "https://acme.co.za", "acme.co.za");
    const emails = contacts.map((c) => c.email);
    expect(emails).toContain("thabo@acme.co.za");
    expect(emails).toContain("sales@acme.co.za");
    expect(emails).toContain("support@acme.co.za");
    const thabo = contacts.find((c) => c.email === "thabo@acme.co.za");
    expect(thabo?.fullName).toBe("Thabo Mokoena");
    expect(thabo?.roleTitle).toBe("Director");

    const phoneInfo = extractPhonesFromHtml(html);
    expect(phoneInfo.phones.length).toBe(2);
    expect(phoneInfo.whatsappUrl).toBe("https://wa.me/27825550123");
  });

  it("ensures Email 1 fallback has zero call pitch (<=110 words, 0 URLs) and rejects hallucinated metrics or slop", async () => {
    const det = buildDeterministicEmail1({
      domain: "acme.co.za",
      companyName: "Acme",
      firstName: "Sarah",
      topFinding: "Missing DMARC protection",
      lcpText: "4.2 s",
      senderName: "Mosa",
    });
    expect(det.bodyText.split(/\s+/).filter(Boolean).length).toBeLessThanOrEqual(110);
    expect(det.bodyText).not.toMatch(/https?:\/\//i);
    expect(det.bodyText).not.toMatch(/\b(short|quick|discovery)\s+call\b/i);

    // AI output containing "$12,000" or "transformative" falls back cleanly
    const guarded = await generateOutreachEmailPair({
      mode: "email1_brief",
      domain: "acme.co.za",
      companyName: "Acme",
      firstName: "Sarah",
      micrositeUrl: "https://app.example/r/acme",
      senderName: "Mosa",
      senderAgency: "Magnify",
      apiKey: "fake-key",
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        subject: "Acme transformative $12,000 opportunity",
                        bodyText: "Hi Sarah, you are losing $12,000 a month!",
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        ),
    });
    expect(guarded.usedAi).toBe(false);
    expect(guarded.bodyText).not.toContain("$12,000");
  });
});

describe("V4 PDFs, Diagrams & Lead Magnets", () => {
  it("renders confidence label (never #FE8C08), built-in ZAR currency, and omits empty sections on microsite", () => {
    const donut = renderScoreDonutSvg(64, "High confidence", "#FE8C08");
    expect(donut).toContain("High confidence");
    expect(donut).not.toContain(">#FE8C08<");

    const fixPack = buildQuickWinFixPack({
      domain: "sandton-legal.co.za",
      origin: "https://sandton-legal.co.za",
      businessName: "Sandton Legal",
      city: "Sandton",
      phone: "+27 11 555 0000",
      currentTitle: "Short",
      currentMetaDescription: null,
    });
    const ldJsonRaw = fixPack.jsonLdSnippet
      .replace(/^<script[^>]*>\n?/, "")
      .replace(/\n?<\/script>$/, "");
    expect(() => JSON.parse(ldJsonRaw)).not.toThrow();
    expect(fixPack.metaDiagnosis).toContain("Homepage title is short");
    expect(fixPack.dmarcRecord).toContain("v=DMARC1");

    const zaHtml = renderAuditMicrositeHtml({
      slug: "sandton-legal.co.za",
      domain: "sandton-legal.co.za",
      companyName: "Sandton Legal",
      healthScore: 64,
      confidence: "high",
      headline: "Sandton Legal Speed Audit",
      archetypeLabel: "Local Service",
      topThreeFixes: [],
      fixPack,
      agencyName: "Magnify",
      accentColor: "#FE8C08",
    });
    expect(zaHtml).toContain("High confidence");
    expect(zaHtml).not.toContain(">#FE8C08<");
    expect(zaHtml).toContain("ZAR");
    expect(zaHtml).toContain("R5,000");
    expect(zaHtml).not.toContain("Live site capture");
    expect(zaHtml).not.toContain("Competitor showdown");
  });

  it("resolves microsite assets from both audits/<id>/<file> and <domain>-assets/<file> and blocks traversal", async () => {
    const ports = await createLocalStoragePorts({ dbPath: ":memory:", operatorEmail: "m@agency.co.za" });
    const op = await ports.operators.ensureDefaultOperator("m@agency.co.za", "M");
    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "clinic.co.za",
      normalizedUrl: "https://clinic.co.za",
      sourceType: "manual",
    });
    const audit = await ports.audits.create({
      leadId: lead.id,
      tier: "full_deep",
      status: "completed",
      publicSlug: "clinic-slug",
    });
    await ports.audits.markReviewed(audit.id);
    await ports.audits.update(audit.id, { micrositeEnabled: true });

    await ports.artifacts.put(`audits/${audit.id}/desktop_hero.jpg`, new Uint8Array([1, 2, 3]), "image/jpeg");
    await ports.artifacts.put("clinic.co.za-assets/mobile-annotated.jpg", new Uint8Array([4, 5, 6]), "image/jpeg");

    const app = new Hono();
    app.route(
      "/r",
      createMicrositeRoutes({
        getPorts: () => ports,
        getIpSalt: () => "salt",
      }),
    );

    const r1 = await app.request("/r/clinic-slug/assets/desktop_hero.jpg");
    expect(r1.status).toBe(200);
    expect(new Uint8Array(await r1.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));

    const r2 = await app.request("/r/clinic-slug/assets/mobile-annotated.jpg");
    expect(r2.status).toBe(200);
    expect(new Uint8Array(await r2.arrayBuffer())).toEqual(new Uint8Array([4, 5, 6]));

    const trav = await app.request("/r/clinic-slug/assets/..%2Fsecret.jpg");
    expect(trav.status).toBe(400);
  });

  it("enforces CRAFT_RULES weights (zero font-weight 700 or 800) across all SVG diagrams", () => {
    const svgs = [
      renderScoreDonutSvg(75, "High confidence", "#FE8C08"),
      renderRadarChartSvg([
        { label: "Speed", score: 70 },
        { label: "SEO", score: 80 },
        { label: "Security", score: 90 },
      ]),
      renderSpeedWaterfallSvg(3.2, 2.1, "rival.co.za"),
      renderConversionFrictionFunnelSvg([
        { stage: "Landing", status: "pass", detail: "Clear CTA" },
        { stage: "Form", status: "fail", detail: "Missing mobile tel" },
      ]),
      renderActivityTimelineSvg([{ month: "2026-11", captures: 3, avgBytes: 42000 }], 10, 2020),
      renderComparisonBarsSvg("Authority", [{ label: "acme.co.za", value: 2.5, isClient: true }], "OPR"),
      renderSiteGapDiagramSvg(12, [{ label: "Pricing", path: "/pricing" }]),
      renderImpactEffortMatrixSvg([
        {
          id: "opp-1",
          title: "DMARC",
          pillar: "securityEmailAiReadiness",
          impactScore: 8,
          effortScore: 2,
          quadrant: "quick_win",
          roadmapPhase: "days_1_30",
          evidence: "Missing DMARC",
          clientImpact: "Protects email deliverability",
          estimatedTime: "15 mins",
        },
      ]),
    ];

    for (const svg of svgs) {
      expect(svg).not.toMatch(/font-weight=["'](?:700|800)["']/);
    }
  });
});

describe("V4 Worker Control-Plane & Remote Runner Dispatch", () => {
  it("serves Worker SPA, readiness, operator, and direct GH Actions full audit dispatch", async () => {
    const { db } = makeFakeD1();
    const r2 = makeFakeR2();
    const secret = "worker-hmac-secret-32-chars-minimum";
    const env = {
      DB: db,
      ARTIFACTS_BUCKET: r2.bucket,
      OPERATOR_EMAIL: "worker-op@agency.co.za",
      SESSION_HMAC_SECRET: secret,
      RUNNER_CALLBACK_SECRET: "runner-secret-32-chars-minimum-12",
      GH_DISPATCH_PAT: "ghp_test_token",
      GH_REPO_OWNER: "acme",
      GH_REPO_NAME: "auditforge",
      GH_BRANCH: "main",
      GEMINI_API_KEY: "",
    };
    const cookie = `mag_session=${await createSessionCookieValue(env.OPERATOR_EMAIL, secret)}`;

    // SPA shell
    const homeRes = await worker.fetch(
      new Request("https://mag.workers.dev/", { headers: { Cookie: cookie } }),
      env,
    );
    expect(homeRes.status).toBe(200);
    expect(await homeRes.text()).toContain("Magnify");

    // Status & Readiness
    const statusRes = await worker.fetch(
      new Request("https://mag.workers.dev/api/system/status", { headers: { Cookie: cookie } }),
      env,
    );
    expect(statusRes.status).toBe(200);
    expect((await statusRes.json()).runtime).toBe("cloudflare_worker");

    const readyRes = await worker.fetch(
      new Request("https://mag.workers.dev/api/system/readiness", { headers: { Cookie: cookie } }),
      env,
    );
    expect(readyRes.status).toBe(200);

    // Operator PUT/GET
    const putOp = await worker.fetch(
      new Request("https://mag.workers.dev/api/operator", {
        method: "PUT",
        headers: { Cookie: cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ physicalPostalAddress: "78 Maude St, Sandton, 2196" }),
      }),
      env,
    );
    expect(putOp.status).toBe(200);
    expect((await putOp.json()).operator.physicalPostalAddress).toBe("78 Maude St, Sandton, 2196");

    const ghDispatches: Array<{ url: string; body: Record<string, unknown> }> = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input instanceof Request ? input.url : input);
      if (u.includes("api.github.com/repos/")) {
        ghDispatches.push({ url: u, body: JSON.parse(String(init?.body ?? "{}")) });
        return new Response(null, { status: 204 });
      }
      return new Response("<html><head><title>Worker Target</title></head><body>Hi</body></html>", { status: 200 });
    }) as typeof fetch;

    try {
      const runRes = await worker.fetch(
        new Request("https://mag.workers.dev/api/audits/run", {
          method: "POST",
          headers: { Cookie: cookie, "Content-Type": "application/json" },
          body: JSON.stringify({
            url: "https://worker-target.co.za",
            contactEmail: "owner@worker-target.co.za",
          }),
        }),
        env,
      );
      expect(runRes.status).toBe(202);
      const runJson = await runRes.json();
      expect(runJson.leadId).toBeTruthy();
      expect(ghDispatches).toHaveLength(1);
      expect(ghDispatches[0]!.body["inputs"]).toMatchObject({ job_type: "full_deep_audit" });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("executes recompile_pdfs and validates competitor_swap payload handling in execute-job.ts", async () => {
    const ports = await createLocalStoragePorts({ dbPath: ":memory:", operatorEmail: "runner@agency.co.za" });
    const op = await ports.operators.ensureDefaultOperator("runner@agency.co.za", "Runner Op");
    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "veritas-dental.co.za",
      normalizedUrl: "https://veritas-dental.co.za",
      companyName: "Veritas Dental",
      sourceType: "manual",
    });
    const audit = await ports.audits.create({
      leadId: lead.id,
      tier: "full_deep",
      status: "completed",
      publicSlug: "veritas-dental.co.za",
    });
    const fullReport = buildMinimalReport("veritas-dental.co.za");
    await ports.artifacts.put(
      `audits/${audit.id}/full_json.json`,
      JSON.stringify(fullReport),
      "application/json",
    );
    await ports.audits.recordArtifact({
      auditId: audit.id,
      kind: "full_json",
      r2Key: `audits/${audit.id}/full_json.json`,
      mimeType: "application/json",
      sizeBytes: 100,
      pageCount: null,
      overflowCount: 0,
    });

    const recompileJob = await ports.jobs.create({
      operatorId: op.id,
      leadId: lead.id,
      auditId: audit.id,
      jobType: "recompile_pdfs",
      runner: "github_actions",
      payloadJson: JSON.stringify({ url: lead.normalizedUrl }),
    });
    const swapJobMissingPayload = await ports.jobs.create({
      operatorId: op.id,
      leadId: lead.id,
      auditId: audit.id,
      jobType: "competitor_swap",
      runner: "github_actions",
      payloadJson: JSON.stringify({ url: lead.normalizedUrl }),
    });

    const callbackSecret = "runner-callback-secret-32-chars-min";
    const app = new Hono();
    app.route(
      "/api/internal/jobs",
      createInternalRunnerRoutes({
        getPorts: () => ports,
        getCallbackSecret: () => callbackSecret,
        getOperatorEmail: () => "runner@agency.co.za",
      }),
    );

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith("http://control-plane.test")) {
        const pathOnly = url.replace("http://control-plane.test", "");
        return app.request(pathOnly, {
          method: init?.method ?? "GET",
          headers: init?.headers as HeadersInit,
          body: init?.body,
        });
      }
      return new Response("Blocked external call in test", { status: 500 });
    }) as typeof fetch;

    try {
      await executeRemoteJob({
        controlPlaneUrl: "http://control-plane.test",
        callbackSecret,
        jobId: recompileJob.id,
      });

      const finished = await ports.jobs.getById(recompileJob.id);
      expect(finished?.status).toBe("completed");
      const artifacts = await ports.audits.listArtifacts(audit.id);
      expect(artifacts.some((a) => a.kind === "brief_pdf")).toBe(true);
      expect(artifacts.some((a) => a.kind === "dossier_pdf")).toBe(true);

      await expect(
        executeRemoteJob({
          controlPlaneUrl: "http://control-plane.test",
          callbackSecret,
          jobId: swapJobMissingPayload.id,
        }),
      ).rejects.toThrow("competitor_swap payload missing");
      const failedSwap = await ports.jobs.getById(swapJobMissingPayload.id);
      expect(failedSwap?.status).toBe("failed");
    } finally {
      globalThis.fetch = origFetch;
    }
  }, 30_000);
});
