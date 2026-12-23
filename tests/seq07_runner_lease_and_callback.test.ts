/**
 * Sequence 07 — GitHub Actions Heavy Playwright Runner, HMAC Lease/Callback Protocol & Automatic Local Residential Poller.
 * See docs/IMPLEMENTATION_PLAN.md (Sequence 07) and ADR-033.
 */
import fsSync from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import type {
  D1DatabaseLike,
  D1PreparedStatementLike,
} from "../src/adapters/cloudflare/d1-repositories.js";
import { dispatchGitHubAuditWorkflow } from "../src/adapters/cloudflare/gh-dispatcher.js";
import { createCloudflareStoragePorts } from "../src/adapters/cloudflare/d1-repositories.js";
import { signRunnerPayload, verifyRunnerSignature } from "../src/utils/hmac.js";
import worker from "../src/worker/index.js";

function makeInMemoryD1AndR2() {
  const db = new DatabaseSync(":memory:");
  const migDir = path.resolve(process.cwd(), "migrations");
  for (const file of fsSync.readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort()) {
    db.exec(fsSync.readFileSync(path.join(migDir, file), "utf-8"));
  }
  const wrapStmt = (sql: string, bound: unknown[] = []): D1PreparedStatementLike => ({
    bind: (...values: unknown[]) => wrapStmt(sql, values),
    all: async <T = Record<string, unknown>>() => ({
      results: db.prepare(sql).all(...(bound as never[])) as T[],
    }),
    first: async <T = Record<string, unknown>>() =>
      (db.prepare(sql).get(...(bound as never[])) as T | undefined) ?? null,
    run: async () => {
      const res = db.prepare(sql).run(...(bound as never[]));
      return { meta: { changes: Number(res.changes ?? 0) } };
    },
  });
  const DB: D1DatabaseLike = {
    prepare: (sql: string) => wrapStmt(sql),
    batch: async (stmts) => {
      const out: Array<{ meta?: { changes?: number } }> = [];
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const s of stmts) out.push(await s.run());
        db.exec("COMMIT");
        return out;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };

  const store = new Map<string, { data: Uint8Array; contentType?: string }>();
  const ARTIFACTS_BUCKET = {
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
    },
    get: async (key: string) => {
      const hit = store.get(key);
      if (!hit) return null;
      return {
        arrayBuffer: async () => hit.data.buffer.slice(hit.data.byteOffset, hit.data.byteOffset + hit.data.byteLength) as ArrayBuffer,
        httpMetadata: { contentType: hit.contentType },
      };
    },
    list: async (opts?: { prefix?: string }) => ({
      objects: Array.from(store.keys())
        .filter((k) => !opts?.prefix || k.startsWith(opts.prefix))
        .map((key) => ({ key })),
    }),
    delete: async (keys: string | string[]) => {
      for (const k of Array.isArray(keys) ? keys : [keys]) store.delete(k);
    },
  };

  return { DB, ARTIFACTS_BUCKET, store };
}

describe("Seq07 — HMAC Signature Verification & Replay Protection", () => {
  it("accepts valid signatures and rejects tampered payloads or >300s replay timestamps", async () => {
    const secret = "runner-secret-32-chars-minimum-key";
    const nowSec = Math.floor(Date.now() / 1000);
    const body = JSON.stringify({ jobId: "job-1", status: "completed" });
    const pathName = "/api/internal/jobs/job-1/callback";
    const sig = await signRunnerPayload(secret, nowSec, "POST", pathName, body);

    expect(await verifyRunnerSignature(secret, nowSec, "POST", pathName, body, sig, nowSec + 10)).toBe(true);
    expect(await verifyRunnerSignature(secret, nowSec, "POST", pathName, `${body} `, sig, nowSec + 10)).toBe(false);
    expect(await verifyRunnerSignature(secret, nowSec - 301, "POST", pathName, body, sig, nowSec)).toBe(false);
  });
});

describe("Seq07 — GitHub Actions Dispatcher", () => {
  it("dispatches workflow_dispatch with only job_id and job_type (no secrets)", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    await dispatchGitHubAuditWorkflow(
      {
        pat: "ghp_secret_pat",
        owner: "agency",
        repo: "magnify",
        fetchFn: fetchSpy,
      },
      "job_123",
      "full_deep_audit",
    );

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(String(url)).toContain("/repos/agency/magnify/actions/workflows/run-audit.yml/dispatches");
    const parsedBody = JSON.parse(String((init as RequestInit).body));
    expect(parsedBody.inputs).toEqual({ job_id: "job_123", job_type: "full_deep_audit" });
  });
});

describe("Seq07 — Runner Lease, Artifact Upload, Callback & Auto Residential Retry", () => {
  it("completes full lease -> PUT artifact -> callback lifecycle and persists audit + contacts", async () => {
    const { DB, ARTIFACTS_BUCKET, store } = makeInMemoryD1AndR2();
    const env = {
      DB,
      ARTIFACTS_BUCKET,
      OPERATOR_EMAIL: "owner@agency.co.za",
      SESSION_HMAC_SECRET: "session-secret-key-32-chars-min",
      RUNNER_CALLBACK_SECRET: "runner-callback-secret-32-chars",
    };

    const ports = createCloudflareStoragePorts(env);
    const op = await ports.operators.ensureDefaultOperator(env.OPERATOR_EMAIL);
    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "acme.co.za",
      normalizedUrl: "https://acme.co.za",
      targetKeyword: "plumber cape town",
      city: "Cape Town",
      sourceType: "manual",
    });
    await ports.leads.update(lead.id, { lifecycleState: "queued_for_audit" });
    const job = await ports.jobs.create({
      operatorId: op.id,
      leadId: lead.id,
      jobType: "full_deep_audit",
      runner: "github_actions",
      payloadJson: JSON.stringify({ url: "https://acme.co.za", keyword: "plumber cape town", city: "Cape Town" }),
    });

    const signedFetch = async (pathname: string, method: string, body: string | Uint8Array, contentType = "application/json") => {
      const ts = Math.floor(Date.now() / 1000);
      const cleanPath = pathname.split("?")[0] ?? pathname;
      const sig = await signRunnerPayload(env.RUNNER_CALLBACK_SECRET, ts, method, cleanPath, body);
      return worker.fetch(
        new Request(`https://mag.workers.dev${pathname}`, {
          method,
          headers: {
            "Content-Type": contentType,
            "X-Magnify-Timestamp": String(ts),
            "X-Magnify-Signature": sig,
          },
          body: typeof body === "string" ? body : Buffer.from(body),
        }),
        env,
      );
    };

    // 1. Tampered signature -> 401
    const badLease = await worker.fetch(
      new Request(`https://mag.workers.dev/api/internal/jobs/${job.id}/lease`, {
        method: "POST",
        headers: {
          "X-Magnify-Timestamp": String(Math.floor(Date.now() / 1000)),
          "X-Magnify-Signature": "deadbeef",
        },
        body: "{}",
      }),
      env,
    );
    expect(badLease.status).toBe(401);

    // 2. Valid lease
    const leaseRes = await signedFetch(`/api/internal/jobs/${job.id}/lease`, "POST", "{}");
    expect(leaseRes.status).toBe(200);
    const leaseJson = (await leaseRes.json()) as { jobId: string; payload: { url: string }; auditId: string };
    expect(leaseJson.payload.url).toBe("https://acme.co.za");
    expect((await ports.jobs.getById(job.id))?.status).toBe("running");

    // 3. Upload Brief PDF artifact
    const pdfBytes = new TextEncoder().encode("%PDF-1.4 dummy");
    const putRes = await signedFetch(
      `/api/internal/jobs/${job.id}/artifacts/brief_pdf`,
      "PUT",
      pdfBytes,
      "application/pdf",
    );
    expect(putRes.status).toBe(200);
    expect(store.size).toBe(1);

    // 4. Callback completed
    const cbPayload = JSON.stringify({
      status: "completed",
      v2HealthScore: 54,
      v3HealthScore: 58,
      confidence: "high",
      archetypeId: "paying_for_clicks_leaky_site",
      icpFitScore: 82,
      icpTier: "hot",
      topCompetitorDomain: "rival.co.za",
      evidenceSummaryJson: JSON.stringify({ headline: "Fix slow mobile" }),
      durationMs: 42_000,
      discoveredContacts: [
        {
          email: "sarah@acme.co.za",
          fullName: "Sarah Nkosi",
          firstName: "Sarah",
          roleTitle: "Director",
          emailType: "named_personal",
          verificationStatus: "syntax_mx_ok",
          verificationProvider: "dns_doh_mx",
          sourceUrl: "https://acme.co.za/contact",
          isPrimary: true,
        },
      ],
    });
    const cbRes = await signedFetch(`/api/internal/jobs/${job.id}/callback`, "POST", cbPayload);
    expect(cbRes.status).toBe(200);

    const updatedLead = await ports.leads.getById(lead.id);
    expect(updatedLead?.lifecycleState).toBe("audited");
    expect(updatedLead?.icpTier).toBe("hot");
    expect(updatedLead?.latestHealthScore).toBe(58);
    expect((await ports.leads.listContacts(lead.id)).some((c) => c.email === "sarah@acme.co.za")).toBe(true);
    expect((await ports.audits.listArtifacts(leaseJson.auditId)).length).toBe(1);
  });

  it("auto-queues a local_cli retry job when GitHub Actions reports wafBlocked", async () => {
    const { DB, ARTIFACTS_BUCKET } = makeInMemoryD1AndR2();
    const env = {
      DB,
      ARTIFACTS_BUCKET,
      OPERATOR_EMAIL: "owner@agency.co.za",
      SESSION_HMAC_SECRET: "session-secret-key-32-chars-min",
      RUNNER_CALLBACK_SECRET: "runner-callback-secret-32-chars",
    };

    const ports = createCloudflareStoragePorts(env);
    const op = await ports.operators.ensureDefaultOperator(env.OPERATOR_EMAIL);
    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "wafsite.co.za",
      normalizedUrl: "https://wafsite.co.za",
      sourceType: "manual",
    });
    await ports.leads.update(lead.id, { lifecycleState: "queued_for_audit" });
    const job = await ports.jobs.create({
      operatorId: op.id,
      leadId: lead.id,
      jobType: "full_deep_audit",
      runner: "github_actions",
      payloadJson: JSON.stringify({ url: "https://wafsite.co.za" }),
    });

    const ts = Math.floor(Date.now() / 1000);
    const leasePath = `/api/internal/jobs/${job.id}/lease`;
    const leaseBody = "{}";
    await worker.fetch(
      new Request(`https://mag.workers.dev${leasePath}`, {
        method: "POST",
        headers: {
          "X-Magnify-Timestamp": String(ts),
          "X-Magnify-Signature": await signRunnerPayload(
            env.RUNNER_CALLBACK_SECRET,
            ts,
            "POST",
            leasePath,
            leaseBody,
          ),
        },
        body: leaseBody,
      }),
      env,
    );

    const cbPath = `/api/internal/jobs/${job.id}/callback`;
    const cbBody = JSON.stringify({ status: "failed", wafBlocked: true, errorMessage: "Cloudflare 403 on Azure IP" });
    const cbRes = await worker.fetch(
      new Request(`https://mag.workers.dev${cbPath}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Magnify-Timestamp": String(ts),
          "X-Magnify-Signature": await signRunnerPayload(
            env.RUNNER_CALLBACK_SECRET,
            ts,
            "POST",
            cbPath,
            cbBody,
          ),
        },
        body: cbBody,
      }),
      env,
    );
    expect(cbRes.status).toBe(200);

    // Pending poll endpoint for local residential runner returns the auto-queued retry job
    const pendingPath = "/api/internal/jobs/pending";
    const pollRes = await worker.fetch(
      new Request(`https://mag.workers.dev${pendingPath}?runner=local_cli`, {
        method: "GET",
        headers: {
          "X-Magnify-Timestamp": String(ts),
          "X-Magnify-Signature": await signRunnerPayload(
            env.RUNNER_CALLBACK_SECRET,
            ts,
            "GET",
            pendingPath,
            "",
          ),
        },
      }),
      env,
    );
    expect(pollRes.status).toBe(200);
    const pollJson = (await pollRes.json()) as { jobs: Array<{ id: string; runner: string }> };
    expect(pollJson.jobs.length).toBe(1);
    expect(pollJson.jobs[0]?.runner).toBe("local_cli");
  });
});
