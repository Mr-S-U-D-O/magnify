import { Hono } from "hono";
import { computeAuditDeltaFromSummary } from "../../analysis/audit-delta.js";
import { transitionLeadState } from "../../core/lifecycle/lead-state-machine.js";
import type {
  AuditArtifactRecord,
  AuditRecord,
  JobRunner,
  StoragePorts,
} from "../../core/ports/repositories.js";
import type { ContactEmailType, ContactVerificationStatus } from "../../modules/contact-parser.js";
import type { IcpTier } from "../../scoring/icp-fit.js";
import { verifyRunnerSignature } from "../../utils/hmac.js";
import { newToken } from "../../utils/id.js";

const ALLOWED_ARTIFACT_KINDS = new Set<AuditArtifactRecord["kind"]>([
  "brief_pdf",
  "brief_html",
  "dossier_pdf",
  "dossier_html",
  "desktop_hero",
  "mobile_hero",
  "desktop_annotated",
  "mobile_annotated",
  "competitor1_desktop",
  "competitor1_mobile",
  "crop",
  "full_json",
]);

const SAFE_JOB_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;

export function createInternalRunnerRoutes(options: {
  getPorts: (env: unknown) => StoragePorts;
  getCallbackSecret: (env: unknown) => string;
  getOperatorEmail: (env: unknown) => string;
}) {
  const router = new Hono();

  async function verifyRequest(c: { req: { header(n: string): string | undefined; raw: Request } }, env: unknown) {
    const tsHeader = c.req.header("x-magnify-timestamp");
    const sigHeader = c.req.header("x-magnify-signature");
    const ts = tsHeader ? Number(tsHeader) : Number.NaN;
    const rawBuf = new Uint8Array(await c.req.raw.clone().arrayBuffer());
    const secret = options.getCallbackSecret(env);
    const ok = await verifyRunnerSignature(secret, ts, rawBuf, sigHeader ?? "");
    return { ok, rawBuf };
  }

  // Poll pending jobs (used by automatic local residential poller)
  router.get("/pending", async (c) => {
    const { ok } = await verifyRequest(c, c.env);
    if (!ok) return c.json({ error: "Invalid runner signature" }, 401);

    const runnerFilter = (c.req.query("runner") ?? "local_cli") as JobRunner;
    const ports = options.getPorts(c.env);
    const op = await ports.operators.ensureDefaultOperator(options.getOperatorEmail(c.env));
    const recent = await ports.jobs.listRecent(op.id, 30);
    const jobs = recent.filter((j) => j.status === "queued" && j.runner === runnerFilter);
    return c.json({ jobs });
  });

  // Lease job config & create/reuse audit record
  router.post("/:jobId/lease", async (c) => {
    const { ok } = await verifyRequest(c, c.env);
    if (!ok) return c.json({ error: "Invalid runner signature" }, 401);

    const jobId = c.req.param("jobId");
    if (!SAFE_JOB_ID_RE.test(jobId)) return c.json({ error: "Invalid jobId" }, 400);

    const ports = options.getPorts(c.env);
    const job = await ports.jobs.getById(jobId);
    if (!job) return c.json({ error: "Job not found" }, 404);
    if (job.status !== "queued" && job.status !== "dispatched") {
      return c.json({ error: `Job cannot be leased in status "${job.status}"` }, 409);
    }

    let auditId = job.auditId;
    if (!auditId && job.leadId) {
      const audit = await ports.audits.create({
        leadId: job.leadId,
        tier: "full_deep",
        status: "running",
        publicSlug: newToken(14),
      });
      auditId = audit.id;
    } else if (auditId) {
      await ports.audits.update(auditId, { status: "running" });
    }

    await ports.jobs.update(job.id, {
      auditId,
      status: "running",
      stage: "stage1_recon",
      startedAt: new Date().toISOString(),
    });

    const op = await ports.operators.getById(job.operatorId);
    return c.json({
      jobId: job.id,
      auditId,
      leadId: job.leadId,
      jobType: job.jobType,
      payload: JSON.parse(job.payloadJson),
      branding: op
        ? {
            agencyName: op.agencyName,
            agencyTagline: op.agencyTagline,
            agencyWebsite: op.agencyWebsite,
            agencyPhone: op.agencyPhone,
            accentColor: op.accentColor,
            primaryDark: op.primaryDark,
          }
        : null,
    });
  });

  // Stream artifact binary into ArtifactStore (R2 or LocalFS)
  router.put("/:jobId/artifacts/:kind", async (c) => {
    const { ok, rawBuf } = await verifyRequest(c, c.env);
    if (!ok) return c.json({ error: "Invalid runner signature" }, 401);

    const jobId = c.req.param("jobId");
    const kind = c.req.param("kind") as AuditArtifactRecord["kind"];
    if (!SAFE_JOB_ID_RE.test(jobId) || !ALLOWED_ARTIFACT_KINDS.has(kind)) {
      return c.json({ error: "Invalid jobId or artifact kind" }, 400);
    }

    const ports = options.getPorts(c.env);
    const job = await ports.jobs.getById(jobId);
    if (!job || !job.auditId) {
      return c.json({ error: "Job or leased audit not found" }, 404);
    }

    const contentType = c.req.header("content-type") ?? "application/octet-stream";
    const ext =
      kind.endsWith("_pdf")
        ? "pdf"
        : kind.endsWith("_html")
          ? "html"
          : kind === "full_json"
            ? "json"
            : "jpg";
    const r2Key = `audits/${job.auditId}/${kind}.${ext}`;
    const { sizeBytes } = await ports.artifacts.put(r2Key, rawBuf, contentType);
    const rec = await ports.audits.recordArtifact({
      auditId: job.auditId,
      kind,
      r2Key,
      mimeType: contentType,
      sizeBytes,
      pageCount: null,
      overflowCount: 0,
    });

    if (kind === "full_json") {
      await ports.audits.update(job.auditId, { reportR2Key: r2Key });
    }

    return c.json({ ok: true, artifactId: rec.id, r2Key, sizeBytes });
  });

  // Download artifact binary from ArtifactStore (used by competitor_swap / recompile_pdfs runners)
  router.get("/:jobId/artifacts/:kind", async (c) => {
    const { ok } = await verifyRequest(c, c.env);
    if (!ok) return c.json({ error: "Invalid runner signature" }, 401);

    const jobId = c.req.param("jobId");
    const kind = c.req.param("kind") as AuditArtifactRecord["kind"];
    if (!SAFE_JOB_ID_RE.test(jobId) || !ALLOWED_ARTIFACT_KINDS.has(kind)) {
      return c.json({ error: "Invalid jobId or artifact kind" }, 400);
    }

    const ports = options.getPorts(c.env);
    const job = await ports.jobs.getById(jobId);
    if (!job || !job.auditId) {
      return c.json({ error: "Job or leased audit not found" }, 404);
    }

    const ext =
      kind.endsWith("_pdf")
        ? "pdf"
        : kind.endsWith("_html")
          ? "html"
          : kind === "full_json"
            ? "json"
            : "jpg";
    const [audit, artifacts] = await Promise.all([
      ports.audits.getById(job.auditId),
      ports.audits.listArtifacts(job.auditId),
    ]);
    const matched = artifacts.find((a) => a.kind === kind);
    const candidateKeys = Array.from(
      new Set(
        [
          matched?.r2Key,
          `audits/${job.auditId}/${kind}.${ext}`,
          kind === "full_json" ? audit?.reportR2Key : null,
        ].filter((k): k is string => Boolean(k)),
      ),
    );

    let obj: { data: Uint8Array; contentType?: string } | null = null;
    for (const key of candidateKeys) {
      obj = await ports.artifacts.get(key);
      if (obj) break;
    }

    if (!obj) {
      return c.json({ error: `Artifact "${kind}" not found` }, 404);
    }

    const defaultMime =
      ext === "pdf"
        ? "application/pdf"
        : ext === "html"
          ? "text/html; charset=utf-8"
          : ext === "json"
            ? "application/json; charset=utf-8"
            : "image/jpeg";

    return c.body(new Uint8Array(obj.data), 200, {
      "Content-Type": obj.contentType ?? defaultMime,
    });
  });

  // Finalize job & persist scores, summary, contacts, and lead lifecycle state
  router.post("/:jobId/callback", async (c) => {
    const { ok, rawBuf } = await verifyRequest(c, c.env);
    if (!ok) return c.json({ error: "Invalid runner signature" }, 401);

    const jobId = c.req.param("jobId");
    if (!SAFE_JOB_ID_RE.test(jobId)) return c.json({ error: "Invalid jobId" }, 400);

    const ports = options.getPorts(c.env);
    const job = await ports.jobs.getById(jobId);
    if (!job) return c.json({ error: "Job not found" }, 404);

    const body = JSON.parse(new TextDecoder().decode(rawBuf)) as {
      status: "completed" | "failed";
      wafBlocked?: boolean;
      errorMessage?: string;
      v2HealthScore?: number | null;
      v3HealthScore?: number | null;
      confidence?: AuditRecord["confidence"];
      archetypeId?: string | null;
      icpFitScore?: number | null;
      icpTier?: IcpTier | null;
      topCompetitorDomain?: string | null;
      evidenceSummaryJson?: string | null;
      deltaVsPreviousJson?: string | null;
      durationMs?: number | null;
      discoveredContacts?: Array<{
        email: string;
        fullName?: string | null;
        firstName?: string | null;
        roleTitle?: string | null;
        emailType: ContactEmailType;
        verificationStatus: ContactVerificationStatus;
        verificationProvider?: string | null;
        sourceUrl?: string | null;
        isPrimary?: boolean;
      }>;
    };

    const nowIso = new Date().toISOString();

    if (body.status === "failed") {
      await ports.jobs.update(job.id, {
        status: "failed",
        stage: "failed",
        errorMessage: body.errorMessage ?? "Runner failed",
        completedAt: nowIso,
      });
      if (job.auditId) {
        await ports.audits.update(job.auditId, { status: "failed", completedAt: nowIso });
      }

      // Automatic residential IP retry when GitHub Actions Azure IP hits a strict WAF
      if (body.wafBlocked && job.runner === "github_actions" && job.leadId) {
        const retryJob = await ports.jobs.create({
          operatorId: job.operatorId,
          leadId: job.leadId,
          auditId: job.auditId,
          jobType: job.jobType,
          runner: "local_cli",
          payloadJson: job.payloadJson,
        });
        await ports.notifications.create({
          operatorId: job.operatorId,
          kind: "high_intent",
          leadId: job.leadId,
          outreachEmailId: null,
          message: `WAF blocked cloud runner — auto-queued residential retry job ${retryJob.id} for worker:poll.`,
        });
      } else if (job.leadId) {
        await transitionLeadState(ports, { leadId: job.leadId, toState: "new" }).catch(() => {});
      }

      return c.json({ ok: true, status: "failed" });
    }

    if (job.auditId) {
      let deltaJson = body.deltaVsPreviousJson ?? null;
      if (!deltaJson && job.leadId && (body.v3HealthScore ?? body.v2HealthScore) != null) {
        const priorAudits = await ports.audits.listByLead(job.leadId);
        const prevAudit = priorAudits.find((a) => a.id !== job.auditId && a.status === "completed");
        if (prevAudit) {
          let currSummary: Record<string, unknown> = {};
          if (body.evidenceSummaryJson) {
            try {
              currSummary = JSON.parse(body.evidenceSummaryJson) as Record<string, unknown>;
            } catch {
              currSummary = {};
            }
          }
          const currLcpSec =
            typeof currSummary["mobileLcpSeconds"] === "number"
              ? (currSummary["mobileLcpSeconds"] as number)
              : null;
          const delta = computeAuditDeltaFromSummary(
            {
              v3HealthScore: (body.v3HealthScore ?? body.v2HealthScore)!,
              mobileLcpMs: currLcpSec !== null ? Math.round(currLcpSec * 1000) : null,
              dmarcStatus:
                typeof currSummary["dmarcStatus"] === "string"
                  ? (currSummary["dmarcStatus"] as string)
                  : null,
              googleRank:
                typeof currSummary["googleRank"] === "number"
                  ? (currSummary["googleRank"] as number)
                  : null,
            },
            {
              v3HealthScore: prevAudit.v3HealthScore ?? prevAudit.v2HealthScore,
              evidenceSummaryJson: prevAudit.evidenceSummaryJson,
            },
          );
          if (delta) deltaJson = JSON.stringify(delta);
        }
      }

      await ports.audits.update(job.auditId, {
        status: "completed",
        v2HealthScore: body.v2HealthScore ?? null,
        v3HealthScore: body.v3HealthScore ?? null,
        confidence: body.confidence ?? null,
        archetypeId: body.archetypeId ?? null,
        topCompetitorDomain: body.topCompetitorDomain ?? null,
        evidenceSummaryJson: body.evidenceSummaryJson ?? null,
        deltaVsPreviousJson: deltaJson,
        durationMs: body.durationMs ?? null,
        micrositeEnabled: true,
        reviewedByOperatorAt: nowIso,
        completedAt: nowIso,
      });
    }

    if (job.leadId) {
      if (job.auditId) {
        await ports.leads.setLatestAudit(
          job.leadId,
          job.auditId,
          body.v3HealthScore ?? body.v2HealthScore ?? null,
          body.archetypeId ?? null,
        );
      }
      if (body.icpFitScore !== undefined || body.icpTier !== undefined) {
        await ports.leads.update(job.leadId, {
          ...(body.icpFitScore !== undefined ? { icpFitScore: body.icpFitScore } : {}),
          ...(body.icpTier !== undefined ? { icpTier: body.icpTier } : {}),
        });
      }
      for (const cItem of body.discoveredContacts ?? []) {
        await ports.leads.addContact({
          leadId: job.leadId,
          email: cItem.email,
          fullName: cItem.fullName,
          firstName: cItem.firstName,
          roleTitle: cItem.roleTitle,
          emailType: cItem.emailType,
          verificationStatus: cItem.verificationStatus,
          verificationProvider: cItem.verificationProvider,
          sourceUrl: cItem.sourceUrl,
          isPrimary: cItem.isPrimary,
        });
      }
      await transitionLeadState(ports, { leadId: job.leadId, toState: "audited" }).catch(() => {});
    }

    const month = nowIso.slice(0, 7);
    await ports.quotas.increment(job.operatorId, month, "auditsRun", 1);
    if (job.runner === "github_actions" && body.durationMs) {
      const mins = Math.max(1, Math.ceil(body.durationMs / 60_000));
      await ports.quotas.increment(job.operatorId, month, "ghActionsMinutesEst", mins);
    }

    await ports.jobs.update(job.id, {
      status: "completed",
      stage: "completed",
      message: `Completed (${body.v3HealthScore ?? body.v2HealthScore ?? 0}/100)`,
      completedAt: nowIso,
    });

    return c.json({ ok: true, status: "completed", auditId: job.auditId });
  });

  return router;
}
