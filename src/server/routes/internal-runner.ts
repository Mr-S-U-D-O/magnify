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
import { edgeFetchWithTimeout } from "../../utils/edge-fetch.js";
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
const LEASE_TTL_MS = 5 * 60_000;

function uint8ToBase64(bytes: Uint8Array): string {
  const CHUNK = 8192;
  let bin = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    for (let j = 0; j < slice.length; j++) {
      bin += String.fromCharCode(slice[j]!);
    }
  }
  return btoa(bin);
}

async function verifyRunnerHmacRequest(
  c: { req: { url: string; header(n: string): string | undefined; raw: Request } },
  secret: string,
) {
  const tsHeader = c.req.header("x-magnify-timestamp");
  const sigHeader = c.req.header("x-magnify-signature");
  const ts = tsHeader ? Number(tsHeader) : Number.NaN;
  const rawBuf = new Uint8Array(await c.req.raw.clone().arrayBuffer());
  const pathname = new URL(c.req.url).pathname;
  const ok = await verifyRunnerSignature(
    secret,
    ts,
    c.req.raw.method,
    pathname,
    rawBuf,
    sigHeader ?? "",
  );
  return { ok, rawBuf };
}

export function createInternalRunnerRoutes(options: {
  getPorts: (env: unknown) => StoragePorts;
  getCallbackSecret: (env: unknown) => string;
  getOperatorEmail: (env: unknown) => string;
}) {
  const router = new Hono();

  async function verifyRequest(
    c: { req: { url: string; header(n: string): string | undefined; raw: Request } },
    env: unknown,
  ) {
    return verifyRunnerHmacRequest(c, options.getCallbackSecret(env));
  }

  // Poll pending jobs (used by automatic local residential poller)
  router.get("/pending", async (c) => {
    const { ok } = await verifyRequest(c, c.env);
    if (!ok) return c.json({ error: "Invalid runner signature" }, 401);

    const runnerFilter = (c.req.query("runner") ?? "local_cli") as JobRunner;
    const ports = options.getPorts(c.env);
    await ports.jobs.reclaimStaleRunningJobs(new Date().toISOString());
    const op = await ports.operators.ensureDefaultOperator(options.getOperatorEmail(c.env));
    const recent = await ports.jobs.listRecent(op.id, 30);
    const jobs = recent.filter((j) => j.status === "queued" && j.runner === runnerFilter);
    return c.json({ jobs });
  });

  // Lease job atomically & return config + R2 branding + custom blocklist
  router.post("/:jobId/lease", async (c) => {
    const { ok } = await verifyRequest(c, c.env);
    if (!ok) return c.json({ error: "Invalid runner signature" }, 401);

    const jobId = c.req.param("jobId");
    if (!SAFE_JOB_ID_RE.test(jobId)) return c.json({ error: "Invalid jobId" }, 400);

    const ports = options.getPorts(c.env);
    const nowIso = new Date().toISOString();
    const leaseExpiresAt = new Date(Date.now() + LEASE_TTL_MS).toISOString();
    const claimed = await ports.jobs.claimLease(jobId, nowIso, leaseExpiresAt);
    if (!claimed) {
      const existing = await ports.jobs.getById(jobId);
      if (!existing) return c.json({ error: "Job not found" }, 404);
      return c.json({ error: `Job cannot be leased in status "${existing.status}"` }, 409);
    }

    let auditId = claimed.auditId;
    if (!auditId && claimed.leadId) {
      const audit = await ports.audits.create({
        leadId: claimed.leadId,
        tier: "full_deep",
        status: "running",
        publicSlug: newToken(14),
      });
      auditId = audit.id;
    } else if (auditId) {
      await ports.audits.update(auditId, { status: "running" });
    }

    await ports.jobs.update(claimed.id, {
      auditId,
      stage: "stage1_recon",
    });

    const op = await ports.operators.getById(claimed.operatorId);

    // Load R2 branding extras, logo, and custom blocklist
    let brandingExtras: Record<string, unknown> = {};
    let customBlocklist: string[] = [];
    let logoDataUri: string | null = null;

    const [extrasObj, blocklistObj] = await Promise.all([
      ports.artifacts.get("config/branding-extras.json").catch(() => null),
      ports.artifacts.get("config/custom-blocklist.json").catch(() => null),
    ]);
    if (extrasObj) {
      try {
        brandingExtras = JSON.parse(new TextDecoder().decode(extrasObj.data)) as Record<
          string,
          unknown
        >;
      } catch {
        brandingExtras = {};
      }
    }
    if (blocklistObj) {
      try {
        const parsed = JSON.parse(new TextDecoder().decode(blocklistObj.data));
        if (Array.isArray(parsed)) {
          customBlocklist = parsed.filter((x): x is string => typeof x === "string");
        }
      } catch {
        customBlocklist = [];
      }
    }

    const logoCandidateKeys = Array.from(
      new Set(
        [
          op?.logoR2Key,
          "branding/agency-logo.png",
          "branding/agency-logo.jpg",
          "branding/agency-logo.jpeg",
          "branding/agency-logo.webp",
        ].filter((k): k is string => Boolean(k)),
      ),
    );
    for (const key of logoCandidateKeys) {
      const obj = await ports.artifacts.get(key).catch(() => null);
      if (obj && obj.data.byteLength > 0) {
        const mime = obj.contentType || (key.endsWith(".png") ? "image/png" : "image/jpeg");
        logoDataUri = `data:${mime};base64,${uint8ToBase64(obj.data)}`;
        break;
      }
    }

    return c.json({
      jobId: claimed.id,
      auditId,
      leadId: claimed.leadId,
      jobType: claimed.jobType,
      leaseExpiresAt,
      payload: JSON.parse(claimed.payloadJson),
      branding: op
        ? {
            agencyName: op.agencyName,
            agencyTagline: op.agencyTagline,
            agencyWebsite: op.agencyWebsite,
            agencyPhone: op.agencyPhone,
            agencyEmail:
              typeof brandingExtras["agencyEmail"] === "string"
                ? brandingExtras["agencyEmail"]
                : op.email,
            accentColor: op.accentColor,
            primaryDark: op.primaryDark,
            logoDataUri,
            ...(typeof brandingExtras["briefCtaHeading"] === "string"
              ? { briefCtaHeading: brandingExtras["briefCtaHeading"] }
              : {}),
            ...(typeof brandingExtras["briefCtaBody"] === "string"
              ? { briefCtaBody: brandingExtras["briefCtaBody"] }
              : {}),
            ...(typeof brandingExtras["dossierCtaHeading"] === "string"
              ? { dossierCtaHeading: brandingExtras["dossierCtaHeading"] }
              : {}),
            ...(typeof brandingExtras["dossierCtaBody"] === "string"
              ? { dossierCtaBody: brandingExtras["dossierCtaBody"] }
              : {}),
          }
        : null,
      customBlocklist,
    });
  });

  // Extend lease while runner is actively executing (optionally updating stage/message)
  router.post("/:jobId/heartbeat", async (c) => {
    const { ok, rawBuf } = await verifyRequest(c, c.env);
    if (!ok) return c.json({ error: "Invalid runner signature" }, 401);

    const jobId = c.req.param("jobId");
    if (!SAFE_JOB_ID_RE.test(jobId)) return c.json({ error: "Invalid jobId" }, 400);

    const rawText = new TextDecoder().decode(rawBuf);
    let body: { stage?: unknown; message?: unknown } = {};
    if (rawText.trim()) {
      try {
        body = JSON.parse(rawText) as { stage?: unknown; message?: unknown };
      } catch {
        return c.json({ error: "Invalid JSON body" }, 400);
      }
    }

    const ports = options.getPorts(c.env);
    const nowIso = new Date().toISOString();
    const leaseExpiresAt = new Date(Date.now() + LEASE_TTL_MS).toISOString();
    const extended = await ports.jobs.heartbeat(jobId, nowIso, leaseExpiresAt);
    if (!extended) {
      return c.json({ error: "Job is not running or does not exist" }, 409);
    }

    const nextStage =
      typeof body.stage === "string" && body.stage.trim().length > 0 && body.stage.trim().length <= 64
        ? body.stage.trim()
        : undefined;
    const nextMessage =
      typeof body.message === "string" && body.message.trim().length > 0 && body.message.trim().length <= 240
        ? body.message.trim()
        : undefined;
    if (nextStage || nextMessage) {
      await ports.jobs.update(jobId, {
        ...(nextStage ? { stage: nextStage } : {}),
        ...(nextMessage ? { message: nextMessage } : {}),
      });
    }

    return c.json({ ok: true, leaseExpiresAt, ...(nextStage ? { stage: nextStage } : {}) });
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

  // Finalize job & persist scores, summary, usage, contacts, and lead lifecycle state (idempotent)
  router.post("/:jobId/callback", async (c) => {
    const { ok, rawBuf } = await verifyRequest(c, c.env);
    if (!ok) return c.json({ error: "Invalid runner signature" }, 401);

    const jobId = c.req.param("jobId");
    if (!SAFE_JOB_ID_RE.test(jobId)) return c.json({ error: "Invalid jobId" }, 400);

    const ports = options.getPorts(c.env);
    const job = await ports.jobs.getById(jobId);
    if (!job) return c.json({ error: "Job not found" }, 404);

    if (job.status === "completed" || job.status === "failed") {
      return c.json({ ok: true, duplicate: true, status: job.status, auditId: job.auditId });
    }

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
      inferredLead?: {
        companyName?: string | null;
        targetKeyword?: string | null;
        city?: string | null;
      };
      usageDelta?: {
        brightDataSerp?: number;
        serperSerp?: number;
        openPageRankDomains?: number;
        pageSpeedCalls?: number;
        geminiCalls?: number;
      };
      artifactStats?: {
        briefPageCount?: number | null;
        briefOverflowCount?: number;
        dossierPageCount?: number | null;
        dossierOverflowCount?: number;
      };
      discoveredContacts?: Array<{
        email: string;
        fullName?: string | null;
        firstName?: string | null;
        roleTitle?: string | null;
        linkedinUrl?: string | null;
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
        leaseExpiresAt: null,
        errorMessage: body.errorMessage ?? "Runner failed",
        completedAt: nowIso,
      });
      if (job.auditId) {
        await ports.audits.update(job.auditId, { status: "failed", completedAt: nowIso });
      }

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
        deltaVsPreviousJson: deltaJson,
        durationMs: body.durationMs ?? null,
        micrositeEnabled: true,
        reviewedByOperatorAt: nowIso,
        completedAt: nowIso,
      });

      if (body.evidenceSummaryJson) {
        try {
          const parsedSummary = JSON.parse(body.evidenceSummaryJson) as Record<string, unknown>;
          // Preserve existing crmOutreach & workflow state on re-audits / swaps / recompiles
          delete parsedSummary["crmOutreach"];
          delete parsedSummary["workflow"];
          await ports.audits.patchEvidenceSummary(job.auditId, parsedSummary);
        } catch {
          // Ignore malformed summary JSON
        }
      }

      if (body.artifactStats) {
        const artifacts = await ports.audits.listArtifacts(job.auditId);
        const briefArt = artifacts.find((a) => a.kind === "brief_pdf");
        if (briefArt && (body.artifactStats.briefPageCount != null || body.artifactStats.briefOverflowCount != null)) {
          await ports.audits.recordArtifact({
            auditId: job.auditId,
            kind: "brief_pdf",
            r2Key: briefArt.r2Key,
            mimeType: briefArt.mimeType,
            sizeBytes: briefArt.sizeBytes,
            pageCount: body.artifactStats.briefPageCount ?? briefArt.pageCount,
            overflowCount: body.artifactStats.briefOverflowCount ?? briefArt.overflowCount,
          });
        }
        const dossierArt = artifacts.find((a) => a.kind === "dossier_pdf");
        if (
          dossierArt &&
          (body.artifactStats.dossierPageCount != null || body.artifactStats.dossierOverflowCount != null)
        ) {
          await ports.audits.recordArtifact({
            auditId: job.auditId,
            kind: "dossier_pdf",
            r2Key: dossierArt.r2Key,
            mimeType: dossierArt.mimeType,
            sizeBytes: dossierArt.sizeBytes,
            pageCount: body.artifactStats.dossierPageCount ?? dossierArt.pageCount,
            overflowCount: body.artifactStats.dossierOverflowCount ?? dossierArt.overflowCount,
          });
        }
      }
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
      const existingLead = await ports.leads.getById(job.leadId);
      const leadPatch: Record<string, unknown> = {};
      if (body.icpFitScore !== undefined) leadPatch["icpFitScore"] = body.icpFitScore;
      if (body.icpTier !== undefined) leadPatch["icpTier"] = body.icpTier;
      if (body.inferredLead && existingLead) {
        if (!existingLead.companyName && body.inferredLead.companyName) {
          leadPatch["companyName"] = body.inferredLead.companyName;
        }
        if (!existingLead.targetKeyword && body.inferredLead.targetKeyword) {
          leadPatch["targetKeyword"] = body.inferredLead.targetKeyword;
        }
        if (!existingLead.city && body.inferredLead.city) {
          leadPatch["city"] = body.inferredLead.city;
        }
      }
      if (Object.keys(leadPatch).length > 0) {
        await ports.leads.update(job.leadId, leadPatch);
      }

      for (const cItem of body.discoveredContacts ?? []) {
        await ports.leads.addContact({
          leadId: job.leadId,
          email: cItem.email,
          fullName: cItem.fullName,
          firstName: cItem.firstName,
          roleTitle: cItem.roleTitle,
          linkedinUrl: cItem.linkedinUrl ?? null,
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
    if (body.usageDelta) {
      const ud = body.usageDelta;
      if (ud.brightDataSerp) await ports.quotas.increment(job.operatorId, month, "brightDataSerp", ud.brightDataSerp);
      if (ud.serperSerp) await ports.quotas.increment(job.operatorId, month, "serperSerp", ud.serperSerp);
      if (ud.openPageRankDomains) {
        await ports.quotas.increment(job.operatorId, month, "openPageRankDomains", ud.openPageRankDomains);
      }
      if (ud.pageSpeedCalls) await ports.quotas.increment(job.operatorId, month, "pagespeedCalls", ud.pageSpeedCalls);
      if (ud.geminiCalls) await ports.quotas.increment(job.operatorId, month, "geminiCalls", ud.geminiCalls);
    }

    await ports.jobs.update(job.id, {
      status: "completed",
      stage: "completed",
      leaseExpiresAt: null,
      message: `Completed (${body.v3HealthScore ?? body.v2HealthScore ?? 0}/100)`,
      completedAt: nowIso,
    });

    return c.json({ ok: true, status: "completed", auditId: job.auditId });
  });

  return router;
}

const VALID_RELAY_DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9-]{2,})+$/i;

export function createInternalRelayRoutes(options: {
  getCallbackSecret: (env: unknown) => string;
  getOpenPageRankApiKey: (env: unknown) => string | undefined;
  fetchFn?: typeof fetch;
}) {
  const router = new Hono();

  router.post("/open-pagerank", async (c) => {
    const { ok, rawBuf } = await verifyRunnerHmacRequest(c, options.getCallbackSecret(c.env));
    if (!ok) return c.json({ error: "Invalid runner signature" }, 401);

    let body: { domains?: unknown };
    try {
      body = JSON.parse(new TextDecoder().decode(rawBuf)) as { domains?: unknown };
    } catch {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    if (!Array.isArray(body.domains) || body.domains.length === 0 || body.domains.length > 10) {
      return c.json({ error: "domains must be an array of 1 to 10 valid domains" }, 400);
    }

    const domains = body.domains
      .map((d) => (typeof d === "string" ? d.trim().toLowerCase() : ""))
      .filter((d) => VALID_RELAY_DOMAIN_RE.test(d));
    if (domains.length === 0 || domains.length !== body.domains.length) {
      return c.json({ error: "All domains must be valid domain names" }, 400);
    }

    const apiKey = options.getOpenPageRankApiKey(c.env)?.trim().replace(/^["']|["']$/g, "");
    if (!apiKey) {
      return c.json({ error: "OPEN_PAGERANK_API_KEY not configured on Worker" }, 503);
    }

    const fetchImpl = options.fetchFn ?? globalThis.fetch;
    if (apiKey.startsWith("opr_")) {
      const res = await edgeFetchWithTimeout(
        "https://openpagerank.keywordseverywhere.com/v1/domains/bulk",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ domains, include_history: true }),
        },
        10_000,
        fetchImpl,
      );
      if (!res.ok) {
        return c.json({ error: `Open PageRank upstream HTTP ${res.status}` }, 502);
      }
      const json = (await res.json()) as {
        as_of?: string | null;
        results?: Array<Record<string, unknown>>;
        data?: { as_of?: string | null; results?: Array<Record<string, unknown>> };
      };
      return c.json({ provider: "keywordseverywhere", payload: json });
    }

    const qs = domains.map((d) => `domains[]=${encodeURIComponent(d)}`).join("&");
    const res = await edgeFetchWithTimeout(
      `https://openpagerank.com/api/v1.0/getPageRank?${qs}`,
      {
        method: "GET",
        headers: { "API-OPR": apiKey, Accept: "application/json" },
      },
      10_000,
      fetchImpl,
    );
    if (!res.ok) {
      return c.json({ error: `Open PageRank upstream HTTP ${res.status}` }, 502);
    }
    const json = (await res.json()) as {
      response?: Array<{
        domain?: string;
        status_code?: number;
        page_rank_decimal?: number | null;
        page_rank_integer?: number | null;
        rank?: string | number | null;
      }>;
    };
    return c.json({ provider: "domcop", payload: json });
  });

  return router;
}
