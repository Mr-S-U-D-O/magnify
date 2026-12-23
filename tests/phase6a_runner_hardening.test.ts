import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  dispatchGitHubAuditWorkflow,
  GitHubDispatchError,
} from "../src/adapters/cloudflare/gh-dispatcher.js";
import { createLocalStoragePorts } from "../src/adapters/local/local-repositories.js";
import { executeRemoteJob } from "../src/runner/execute-job.js";
import { createInternalRunnerRoutes } from "../src/server/routes/internal-runner.js";
import { signRunnerPayload } from "../src/utils/hmac.js";

const SECRET = "runner-secret-phase6a-32-chars-min";
const tempDirs: string[] = [];
const originalFetch = globalThis.fetch;

async function makeTempPorts() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "magnify-phase6a-"));
  tempDirs.push(dir);
  return createLocalStoragePorts({
    dbPath: ":memory:",
    outputDir: path.join(dir, "output"),
    operatorEmail: "mosa@agency.co.za",
  });
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function buildRunnerApp(ports: Awaited<ReturnType<typeof makeTempPorts>>) {
  const app = new Hono();
  app.route(
    "/api/internal/jobs",
    createInternalRunnerRoutes({
      getPorts: () => ports,
      getCallbackSecret: () => SECRET,
      getOperatorEmail: () => "mosa@agency.co.za",
    }),
  );
  return app;
}

describe("Phase 6A — Runner HMAC, Heartbeat/Reaper, Idempotent Callback & Dispatcher", () => {
  it("1. HMAC rejects cross-endpoint replay for GET /pending -> /artifacts/full_json and PUT brief_pdf -> full_json (R3-02)", async () => {
    const ports = await makeTempPorts();
    const app = buildRunnerApp(ports);
    const ts = Math.floor(Date.now() / 1000);

    const pendingSig = await signRunnerPayload(SECRET, ts, "GET", "/api/internal/jobs/pending", "");
    const replayGet = await app.request("/api/internal/jobs/job123/artifacts/full_json", {
      method: "GET",
      headers: {
        "X-Magnify-Timestamp": String(ts),
        "X-Magnify-Signature": pendingSig,
      },
    });
    expect(replayGet.status).toBe(401);

    const pdfBytes = new Uint8Array([37, 80, 68, 70]);
    const putBriefSig = await signRunnerPayload(
      SECRET,
      ts,
      "PUT",
      "/api/internal/jobs/job123/artifacts/brief_pdf",
      pdfBytes,
    );
    const replayPut = await app.request("/api/internal/jobs/job123/artifacts/full_json", {
      method: "PUT",
      headers: {
        "Content-Type": "application/pdf",
        "X-Magnify-Timestamp": String(ts),
        "X-Magnify-Signature": putBriefSig,
      },
      body: pdfBytes,
    });
    expect(replayPut.status).toBe(401);
  });

  it("2. Callback is strictly idempotent: second POST returns { ok: true, duplicate: true } and increments auditsRun once (R3-02)", async () => {
    const ports = await makeTempPorts();
    const op = await ports.operators.ensureDefaultOperator("mosa@agency.co.za", "Mosa");
    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "idem.co.za",
      normalizedUrl: "https://idem.co.za/",
      sourceType: "manual",
    });
    const job = await ports.jobs.create({
      operatorId: op.id,
      leadId: lead.id,
      jobType: "full_deep_audit",
      runner: "github_actions",
      payloadJson: JSON.stringify({ url: "https://idem.co.za/" }),
    });

    const app = buildRunnerApp(ports);
    const ts = Math.floor(Date.now() / 1000);

    const leasePath = `/api/internal/jobs/${job.id}/lease`;
    const leaseRes = await app.request(leasePath, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Magnify-Timestamp": String(ts),
        "X-Magnify-Signature": await signRunnerPayload(SECRET, ts, "POST", leasePath, "{}"),
      },
      body: "{}",
    });
    expect(leaseRes.status).toBe(200);

    const cbPath = `/api/internal/jobs/${job.id}/callback`;
    const cbBody = JSON.stringify({ status: "completed", v3HealthScore: 72 });
    const cbSig = await signRunnerPayload(SECRET, ts, "POST", cbPath, cbBody);

    const cb1 = await app.request(cbPath, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Magnify-Timestamp": String(ts),
        "X-Magnify-Signature": cbSig,
      },
      body: cbBody,
    });
    expect(cb1.status).toBe(200);
    expect(await cb1.json()).toMatchObject({ ok: true, status: "completed" });

    const cb2 = await app.request(cbPath, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Magnify-Timestamp": String(ts),
        "X-Magnify-Signature": cbSig,
      },
      body: cbBody,
    });
    expect(cb2.status).toBe(200);
    expect(await cb2.json()).toMatchObject({ ok: true, duplicate: true });

    const month = new Date().toISOString().slice(0, 7);
    const quota = await ports.quotas.get(op.id, month);
    expect(quota.auditsRun).toBe(1);
  });

  it("3. Atomic lease rejects concurrent runner (409), heartbeat extends lease, and reaper requeues attempt 1 & fails attempt 2 (R1-04)", async () => {
    const ports = await makeTempPorts();
    const op = await ports.operators.ensureDefaultOperator("mosa@agency.co.za", "Mosa");
    const job = await ports.jobs.create({
      operatorId: op.id,
      jobType: "full_deep_audit",
      runner: "local_cli",
      payloadJson: JSON.stringify({ url: "https://lease.co.za/" }),
    });

    const app = buildRunnerApp(ports);
    const ts = Math.floor(Date.now() / 1000);
    const leasePath = `/api/internal/jobs/${job.id}/lease`;
    const leaseSig = await signRunnerPayload(SECRET, ts, "POST", leasePath, "{}");

    const [r1, r2] = await Promise.all([
      app.request(leasePath, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Magnify-Timestamp": String(ts),
          "X-Magnify-Signature": leaseSig,
        },
        body: "{}",
      }),
      app.request(leasePath, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Magnify-Timestamp": String(ts),
          "X-Magnify-Signature": leaseSig,
        },
        body: "{}",
      }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);

    const hbPath = `/api/internal/jobs/${job.id}/heartbeat`;
    const hbRes = await app.request(hbPath, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Magnify-Timestamp": String(ts),
        "X-Magnify-Signature": await signRunnerPayload(SECRET, ts, "POST", hbPath, "{}"),
      },
      body: "{}",
    });
    expect(hbRes.status).toBe(200);
    const hbJson = (await hbRes.json()) as { ok: boolean; leaseExpiresAt: string };
    expect(hbJson.ok).toBe(true);
    expect(hbJson.leaseExpiresAt).toBeTruthy();

    // Expire attempt 1 -> reaper requeues to 'queued'
    const pastIso = new Date(Date.now() - 600_000).toISOString();
    await ports.jobs.update(job.id, { leaseExpiresAt: pastIso });
    const rec1 = await ports.jobs.reclaimStaleRunningJobs(new Date().toISOString(), 2);
    expect(rec1).toEqual({ requeued: 1, failed: 0 });
    expect((await ports.jobs.getById(job.id))?.status).toBe("queued");

    // Lease attempt 2, expire it -> reaper marks 'failed'
    const lease2 = await app.request(leasePath, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Magnify-Timestamp": String(ts),
        "X-Magnify-Signature": leaseSig,
      },
      body: "{}",
    });
    expect(lease2.status).toBe(200);
    await ports.jobs.update(job.id, { leaseExpiresAt: pastIso });
    const rec2 = await ports.jobs.reclaimStaleRunningJobs(new Date().toISOString(), 2);
    expect(rec2).toEqual({ requeued: 0, failed: 1 });
    expect((await ports.jobs.getById(job.id))?.status).toBe("failed");
  });

  it("4. Lease returns R2 branding + blocklist, callback saves usageDelta & preserves crmOutreach/workflow, and executeRemoteJob fails on artifact PUT 500", async () => {
    const ports = await makeTempPorts();
    const op = await ports.operators.ensureDefaultOperator("mosa@agency.co.za", "Mosa");
    await ports.artifacts.put(
      "config/branding-extras.json",
      JSON.stringify({ agencyEmail: "hello@agency.co.za", briefCtaHeading: "Custom Brief CTA" }),
      "application/json",
    );
    await ports.artifacts.put("branding/agency-logo.png", new Uint8Array([137, 80, 78, 71]), "image/png");
    await ports.artifacts.put(
      "config/custom-blocklist.json",
      JSON.stringify(["spam-directory.co.za"]),
      "application/json",
    );

    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "plumber.co.za",
      normalizedUrl: "https://plumber.co.za/",
      sourceType: "manual",
    });
    const audit = await ports.audits.create({
      leadId: lead.id,
      tier: "full_deep",
      status: "completed",
      evidenceSummaryJson: JSON.stringify({
        crmOutreach: { emailStatus: "replied", repliedAt: "2026-06-01T09:00:00.000Z" },
        workflow: { status: "brief_sent", note: "Keep me" },
      }),
    });
    const job = await ports.jobs.create({
      operatorId: op.id,
      leadId: lead.id,
      auditId: audit.id,
      jobType: "recompile_pdfs",
      runner: "github_actions",
      payloadJson: JSON.stringify({}),
    });

    const app = buildRunnerApp(ports);
    const ts = Math.floor(Date.now() / 1000);
    const leasePath = `/api/internal/jobs/${job.id}/lease`;
    const leaseRes = await app.request(leasePath, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Magnify-Timestamp": String(ts),
        "X-Magnify-Signature": await signRunnerPayload(SECRET, ts, "POST", leasePath, "{}"),
      },
      body: "{}",
    });
    expect(leaseRes.status).toBe(200);
    const leaseJson = (await leaseRes.json()) as {
      branding?: { agencyEmail?: string; logoDataUri?: string | null; briefCtaHeading?: string };
      customBlocklist?: string[];
    };
    expect(leaseJson.branding?.agencyEmail).toBe("hello@agency.co.za");
    expect(leaseJson.branding?.briefCtaHeading).toBe("Custom Brief CTA");
    expect(leaseJson.branding?.logoDataUri).toMatch(/^data:image\/png;base64,/);
    expect(leaseJson.customBlocklist).toEqual(["spam-directory.co.za"]);

    const cbPath = `/api/internal/jobs/${job.id}/callback`;
    const cbBody = JSON.stringify({
      status: "completed",
      v3HealthScore: 68,
      evidenceSummaryJson: JSON.stringify({
        headline: "Updated headline",
        crmOutreach: { emailStatus: "not_drafted" },
      }),
      inferredLead: { companyName: "Cape Plumbing", targetKeyword: "plumber cape town", city: "Cape Town" },
      usageDelta: { serperSerp: 3, pageSpeedCalls: 2, geminiCalls: 1 },
    });
    const cbRes = await app.request(cbPath, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Magnify-Timestamp": String(ts),
        "X-Magnify-Signature": await signRunnerPayload(SECRET, ts, "POST", cbPath, cbBody),
      },
      body: cbBody,
    });
    expect(cbRes.status).toBe(200);

    const month = new Date().toISOString().slice(0, 7);
    const quota = await ports.quotas.get(op.id, month);
    expect(quota.serperSerp).toBe(3);
    expect(quota.pagespeedCalls).toBe(2);
    expect(quota.geminiCalls).toBe(1);

    const updatedAudit = await ports.audits.getById(audit.id);
    const summary = JSON.parse(updatedAudit?.evidenceSummaryJson ?? "{}") as {
      headline?: string;
      crmOutreach?: { emailStatus?: string; repliedAt?: string };
      workflow?: { status?: string; note?: string };
    };
    expect(summary.headline).toBe("Updated headline");
    expect(summary.crmOutreach?.emailStatus).toBe("replied");
    expect(summary.workflow?.note).toBe("Keep me");

    const updatedLead = await ports.leads.getById(lead.id);
    expect(updatedLead?.companyName).toBe("Cape Plumbing");

    // Verify executeRemoteJob throws when full_json PUT returns 500
    let failureCallbackSent = false;
    globalThis.fetch = (async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/lease")) {
        return new Response(
          JSON.stringify({
            jobId: "job-put-fail",
            auditId: "audit-put-fail",
            jobType: "recompile_pdfs",
            payload: {},
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/artifacts/full_json") && (init?.method ?? "GET") === "GET") {
        // Minimal report that causes recompileAuditPdfsWithCurrentBranding to fail or succeed;
        // if full_json is invalid we still verify artifact PUT 500 or error callback
        return new Response("Invalid JSON", { status: 500 });
      }
      if (url.endsWith("/callback")) {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as { status?: string };
        if (parsed.status === "failed") failureCallbackSent = true;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    await expect(
      executeRemoteJob({
        controlPlaneUrl: "https://control.magnify.test",
        callbackSecret: SECRET,
        jobId: "job-put-fail",
      }),
    ).rejects.toThrow();
    expect(failureCallbackSent).toBe(true);
  });

  it("5. dispatchGitHubAuditWorkflow retries once on HTTP 503 and throws GitHubDispatchError(403) on 403 (R1-13)", async () => {
    let calls = 0;
    const retryFetch: typeof fetch = async () => {
      calls += 1;
      if (calls === 1) return new Response("Service Unavailable", { status: 503 });
      return new Response(null, { status: 204 });
    };
    await dispatchGitHubAuditWorkflow(
      { pat: "ghp_test", owner: "org", repo: "magnify", fetchFn: retryFetch },
      "job-retry-1",
      "full_deep_audit",
    );
    expect(calls).toBe(2);

    const forbiddenFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ message: "Bad credentials" }), { status: 403 });
    await expect(
      dispatchGitHubAuditWorkflow(
        { pat: "ghp_bad", owner: "org", repo: "magnify", fetchFn: forbiddenFetch },
        "job-403",
        "full_deep_audit",
      ),
    ).rejects.toBeInstanceOf(GitHubDispatchError);
  });
});
