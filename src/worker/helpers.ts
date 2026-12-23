import { parse as parseDomain } from "tldts";
import { dispatchGitHubAuditWorkflow } from "../adapters/cloudflare/gh-dispatcher.js";
import type {
  AuditRecord,
  JobRecord,
  JobType,
  LeadRecord,
  OperatorRecord,
  StoragePorts,
} from "../core/ports/repositories.js";
import type { WorkerEnv } from "./types.js";

export const BLOCKLIST_KEY = "config/custom-blocklist.json";
export const BRANDING_EXTRAS_KEY = "config/branding-extras.json";

export interface BrandingExtras {
  agencyEmail?: string;
  briefCtaHeading: string;
  briefCtaBody: string;
  dossierCtaHeading: string;
  dossierCtaBody: string;
}

export const DEFAULT_BRANDING_EXTRAS: BrandingExtras = {
  briefCtaHeading: "Full 8-page breakdown available on request",
  briefCtaBody:
    "We also compiled an 8-page breakdown covering your page-by-page site crawl, full interface teardown, what local buyers search on Google, and a 90-day fix sequence. Reply if you'd like it sent over.",
  dossierCtaHeading: "Next steps",
  dossierCtaBody:
    "Pass this sequence directly to whoever manages your website, or reply if you'd like a 15-minute walkthrough of the highest-impact items first.",
};

export function bytesToBase64(bytes: Uint8Array): string {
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

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function normalizeRegistrable(raw: string): string {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return "";
  try {
    const withScheme = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
    const host = new URL(withScheme).hostname.toLowerCase();
    return parseDomain(host).domain ?? host;
  } catch {
    return parseDomain(cleaned).domain ?? cleaned;
  }
}

export async function readR2Json<T>(ports: StoragePorts, key: string, fallback: T): Promise<T> {
  const obj = await ports.artifacts.get(key);
  if (!obj) return fallback;
  try {
    return JSON.parse(new TextDecoder().decode(obj.data)) as T;
  } catch {
    return fallback;
  }
}

export async function writeR2Json(
  ports: StoragePorts,
  key: string,
  value: unknown,
): Promise<void> {
  await ports.artifacts.put(key, JSON.stringify(value, null, 2), "application/json");
}

export async function resolveWorkerAudit(
  ports: StoragePorts,
  operatorId: string,
  paramId: string,
): Promise<{ audit: AuditRecord; lead: LeadRecord | null } | null> {
  let audit =
    (await ports.audits.getById(paramId)) ??
    (await ports.audits.getBySlug(paramId));

  let lead: LeadRecord | null = null;
  if (!audit) {
    lead = await ports.leads.getByDomain(operatorId, paramId);
    if (lead?.latestAuditId) {
      audit = await ports.audits.getById(lead.latestAuditId);
    }
  }
  if (!audit) return null;
  if (!lead) lead = await ports.leads.getById(audit.leadId);
  if (!lead || lead.operatorId !== operatorId) return null;
  return { audit, lead };
}

export function projectJobForSpa(job: JobRecord) {
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(job.payloadJson) as Record<string, unknown>;
  } catch {
    payload = {};
  }
  const url = typeof payload["url"] === "string" ? payload["url"] : "";
  const domain = url ? normalizeRegistrable(url) : "";
  const createdMs = Date.parse(job.createdAt);
  const endMs = job.completedAt ? Date.parse(job.completedAt) : Date.now();
  const elapsedSec =
    Number.isFinite(createdMs) && Number.isFinite(endMs)
      ? Math.max(0, Number(((endMs - createdMs) / 1000).toFixed(1)))
      : 0;
  return {
    jobId: job.id,
    jobType: job.jobType,
    runner: job.runner,
    url,
    domain,
    auditId: job.auditId ?? (domain || undefined),
    status: job.status === "dispatched" ? "queued" : job.status,
    stage: job.stage,
    message: job.message,
    elapsedSeconds: elapsedSec,
    elapsedSec,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    ...(job.errorMessage ? { error: job.errorMessage } : {}),
  };
}

export async function dispatchRemoteAuditJob(
  env: WorkerEnv,
  ports: StoragePorts,
  op: OperatorRecord,
  params: {
    leadId: string | null;
    auditId?: string | null;
    jobType: JobType;
    payload: Record<string, unknown>;
  },
): Promise<{ job: JobRecord; dispatched: boolean }> {
  const canDispatchGh = Boolean(
    env.GH_DISPATCH_PAT?.trim() && env.GH_REPO_OWNER?.trim() && env.GH_REPO_NAME?.trim(),
  );
  const runner = canDispatchGh ? "github_actions" : "local_cli";

  const job = await ports.jobs.create({
    operatorId: op.id,
    leadId: params.leadId,
    auditId: params.auditId ?? null,
    jobType: params.jobType,
    runner,
    payloadJson: JSON.stringify(params.payload),
  });

  if (canDispatchGh) {
    try {
      await dispatchGitHubAuditWorkflow(
        {
          pat: env.GH_DISPATCH_PAT!.trim(),
          owner: env.GH_REPO_OWNER!.trim(),
          repo: env.GH_REPO_NAME!.trim(),
          ref: env.GH_BRANCH?.trim() || "main",
        },
        job.id,
        params.jobType,
      );
      await ports.jobs.update(job.id, {
        status: "dispatched",
        stage: "queued",
        message: "Dispatched to GitHub Actions runner...",
      });
      const updated = (await ports.jobs.getById(job.id)) ?? job;
      return { job: updated, dispatched: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await ports.jobs.update(job.id, {
        status: "failed",
        stage: "failed",
        errorMessage: msg,
        message: `GitHub dispatch failed: ${msg}`,
      });
      throw err;
    }
  }

  await ports.jobs.update(job.id, {
    message: "Queued for local runner (npm run worker:poll)...",
  });
  return { job: (await ports.jobs.getById(job.id)) ?? job, dispatched: false };
}
