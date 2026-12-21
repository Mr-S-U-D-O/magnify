import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import pLimit from "p-limit";
import {
  runFullAudit,
  type AuditProgressEvent,
  type AuditStageKey,
  type FullAuditReport,
} from "../orchestrator/full-audit.js";
import type { BusinessScope } from "../serp/types.js";
import { writeFileAtomic } from "../utils/cache.js";
import { normalizeTargetUrl } from "../utils/url.js";
import { getOutputDir, saveAuditReport } from "./store.js";

export interface AuditJobInput {
  url: string;
  companyName?: string;
  contactName?: string;
  contactEmail?: string;
  keyword?: string;
  city?: string;
  country?: string;
  businessScope?: BusinessScope;
  manualCompetitors?: string[];
  noCache?: boolean;
  noAi?: boolean;
  fullCompetitorPsi?: boolean;
  skipVisuals?: boolean;
  leanSerpMode?: boolean;
}

export interface AuditJobState {
  jobId: string;
  batchId?: string;
  url: string;
  domain: string;
  auditId?: string;
  status: "queued" | "running" | "completed" | "failed";
  stage: AuditStageKey | "queued";
  message: string;
  elapsedSeconds: number;
  createdAt: string;
  updatedAt: string;
  error?: string;
  events: AuditProgressEvent[];
}

type JobSubscriber = (state: AuditJobState) => void;

const MAX_RETAINED_JOBS = 100;
const jobs = new Map<string, AuditJobState>();
const subscribers = new Map<string, Set<JobSubscriber>>();
// Sequential concurrency=1 across leads so free-tier APIs never get hammered with 429s
const jobQueueLimiter = pLimit(1);

function pruneFinishedJobs(): void {
  if (jobs.size <= MAX_RETAINED_JOBS) return;
  for (const [id, job] of jobs) {
    if (jobs.size <= MAX_RETAINED_JOBS) break;
    if (job.status === "completed" || job.status === "failed") {
      jobs.delete(id);
    }
  }
}

function notify(job: AuditJobState): void {
  const subs = subscribers.get(job.jobId);
  if (!subs) return;
  for (const fn of subs) {
    try {
      fn(job);
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function getJob(jobId: string): AuditJobState | null {
  return jobs.get(jobId) ?? null;
}

export function listJobs(batchId?: string): AuditJobState[] {
  const all = Array.from(jobs.values());
  if (batchId) return all.filter((j) => j.batchId === batchId);
  return all.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export function subscribeToJob(jobId: string, fn: JobSubscriber): () => void {
  let set = subscribers.get(jobId);
  if (!set) {
    set = new Set();
    subscribers.set(jobId, set);
  }
  set.add(fn);
  return () => {
    set?.delete(fn);
    if (set && set.size === 0) {
      subscribers.delete(jobId);
    }
  };
}

export function enqueueAuditJob(
  input: AuditJobInput,
  options?: {
    batchId?: string;
    outputDir?: string;
    queueStatePath?: string;
    onJobCompleted?: (report: FullAuditReport, input: AuditJobInput) => Promise<void> | void;
  },
): AuditJobState {
  const target = normalizeTargetUrl(input.url);
  const jobId = crypto.randomUUID().slice(0, 12);
  const nowIso = new Date().toISOString();

  const state: AuditJobState = {
    jobId,
    ...(options?.batchId ? { batchId: options.batchId } : {}),
    url: target.normalizedUrl,
    domain: target.registrableDomain,
    status: "queued",
    stage: "queued",
    message: "Queued for Full Audit...",
    elapsedSeconds: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
    events: [],
  };

  jobs.set(jobId, state);
  pruneFinishedJobs();

  void jobQueueLimiter(async () => {
    const startedMs = Date.now();
    state.status = "running";
    state.stage = "stage1_recon";
    state.message = `Starting audit for ${target.registrableDomain}...`;
    state.updatedAt = new Date().toISOString();
    notify(state);

    const outDir = getOutputDir(options?.outputDir);
    const auditId = target.registrableDomain;

    try {
      const report = await runFullAudit(target.normalizedUrl, {
        keyword: input.keyword,
        city: input.city,
        country: input.country || "za",
        businessScope: input.businessScope ?? "auto",
        competitors: input.manualCompetitors,
        bypassCache: Boolean(input.noCache),
        noAi: Boolean(input.noAi),
        fullCompetitorPsi: Boolean(input.fullCompetitorPsi),
        skipVisuals: Boolean(input.skipVisuals),
        leanSerpMode: Boolean(input.leanSerpMode),
        auditId,
        outputDir: outDir,
        keepBrowserOpen: true,
        onProgress: (ev) => {
          state.stage = ev.stage;
          state.message = ev.message;
          state.elapsedSeconds = ev.elapsedSeconds;
          state.updatedAt = new Date().toISOString();
          state.events.push(ev);
          notify(state);
        },
      });

      await saveAuditReport(auditId, report, outDir);
      if (options?.onJobCompleted) {
        await Promise.resolve(options.onJobCompleted(report, input)).catch((err: unknown) => {
          console.error("[Magnify CRM Sync ERROR]", err instanceof Error ? err.message : String(err));
        });
      }

      state.status = "completed";
      state.stage = "completed";
      state.auditId = auditId;
      state.elapsedSeconds = Number(((Date.now() - startedMs) / 1000).toFixed(1));
      state.message = `Completed (${report.stage1.healthScore.overallScore}/100)`;
      state.updatedAt = new Date().toISOString();
      if (options?.batchId) {
        await updateBatchItemStatus(options.batchId, jobId, "completed", auditId, undefined, options.queueStatePath).catch(() => {});
      }
      notify(state);
    } catch (err) {
      state.status = "failed";
      state.stage = "failed";
      state.elapsedSeconds = Number(((Date.now() - startedMs) / 1000).toFixed(1));
      state.error = err instanceof Error ? err.message : String(err);
      state.message = `Failed: ${state.error}`;
      state.updatedAt = new Date().toISOString();
      if (options?.batchId) {
        await updateBatchItemStatus(options.batchId, jobId, "failed", undefined, state.error, options.queueStatePath).catch(() => {});
      }
      notify(state);
    }
  });

  return state;
}

export function listActiveAndRecentJobs(nowMs: number = Date.now()): Array<
  AuditJobState & {
    elapsedSec: number;
    batchProgress?: { completed: number; total: number };
  }
> {
  const tenMinMs = 10 * 60 * 1000;
  const all = Array.from(jobs.values());
  const batchCounts = new Map<string, { completed: number; total: number }>();

  for (const j of all) {
    if (!j.batchId) continue;
    const prev = batchCounts.get(j.batchId) ?? { completed: 0, total: 0 };
    prev.total += 1;
    if (j.status === "completed" || j.status === "failed") prev.completed += 1;
    batchCounts.set(j.batchId, prev);
  }

  return all
    .filter((j) => {
      if (j.status === "queued" || j.status === "running") return true;
      return nowMs - Date.parse(j.updatedAt) <= tenMinMs;
    })
    .map((j) => ({
      ...j,
      elapsedSec: j.elapsedSeconds,
      ...(j.batchId && batchCounts.has(j.batchId) ? { batchProgress: batchCounts.get(j.batchId) } : {}),
    }))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export interface BatchQueueItem {
  url: string;
  companyName?: string;
  contactName?: string;
  contactEmail?: string;
  keyword?: string;
  city?: string;
  country?: string;
  businessScope?: BusinessScope;
  leanSerpMode?: boolean;
  status: "pending" | "running" | "completed" | "failed";
  jobId?: string;
  auditId?: string;
  error?: string;
}

export interface BatchQueueState {
  batchId: string;
  createdAt: string;
  updatedAt: string;
  items: BatchQueueItem[];
}

export function getQueueStatePath(customPath?: string): string {
  return customPath ?? path.resolve(process.cwd(), "data", "queue-state.json");
}

export async function loadBatchQueueState(customPath?: string): Promise<BatchQueueState | null> {
  const filePath = getQueueStatePath(customPath);
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = await fsp.readFile(filePath, "utf-8");
    const parsed = JSON.parse(raw) as BatchQueueState;
    if (!parsed || !Array.isArray(parsed.items)) return null;
    // Recover any interrupted "running" items back to "pending" if no active in-memory job exists
    const items = parsed.items.map((it) => {
      if (it.status === "running" && (!it.jobId || !jobs.has(it.jobId))) {
        return { ...it, status: "pending" as const };
      }
      return it;
    });
    return { ...parsed, items };
  } catch {
    return null;
  }
}

export async function saveBatchQueueState(
  state: BatchQueueState,
  customPath?: string,
): Promise<void> {
  const filePath = getQueueStatePath(customPath);
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  await writeFileAtomic(filePath, JSON.stringify(state, null, 2));
}

export async function clearBatchQueueState(customPath?: string): Promise<void> {
  const filePath = getQueueStatePath(customPath);
  if (fs.existsSync(filePath)) {
    await fsp.unlink(filePath).catch(() => {});
  }
}

let batchWriteQueue: Promise<void> = Promise.resolve();

async function updateBatchItemStatus(
  batchId: string,
  jobId: string,
  status: "running" | "completed" | "failed",
  auditId?: string,
  error?: string,
  customPath?: string,
): Promise<void> {
  const op = async () => {
    const state = await loadBatchQueueState(customPath);
    if (!state || state.batchId !== batchId) return;
    state.items = state.items.map((it) =>
      it.jobId === jobId
        ? {
            ...it,
            status,
            ...(auditId ? { auditId } : {}),
            ...(error ? { error } : {}),
          }
        : it,
    );
    state.updatedAt = new Date().toISOString();
    await saveBatchQueueState(state, customPath);
  };
  const next = batchWriteQueue.then(op, op);
  batchWriteQueue = next.catch(() => {});
  return next;
}

export function enqueueBatchJobs(
  leads: AuditJobInput[],
  options?: {
    outputDir?: string;
    queueStatePath?: string;
    onJobCompleted?: (report: FullAuditReport, input: AuditJobInput) => Promise<void> | void;
  },
): { batchId: string; jobs: AuditJobState[] } {
  const batchId = `batch-${Date.now().toString(36)}`;
  const created = leads.map((lead) =>
    enqueueAuditJob(lead, {
      batchId,
      outputDir: options?.outputDir,
      queueStatePath: options?.queueStatePath,
      onJobCompleted: options?.onJobCompleted,
    }),
  );

  const nowIso = new Date().toISOString();
  const queueState: BatchQueueState = {
    batchId,
    createdAt: nowIso,
    updatedAt: nowIso,
    items: leads.map((lead, idx) => ({
      url: lead.url,
      ...(lead.companyName ? { companyName: lead.companyName } : {}),
      ...(lead.contactName ? { contactName: lead.contactName } : {}),
      ...(lead.contactEmail ? { contactEmail: lead.contactEmail } : {}),
      ...(lead.keyword ? { keyword: lead.keyword } : {}),
      ...(lead.city ? { city: lead.city } : {}),
      country: lead.country || "za",
      businessScope: lead.businessScope ?? "auto",
      ...(lead.leanSerpMode ? { leanSerpMode: true } : {}),
      status: "pending",
      jobId: created[idx]!.jobId,
    })),
  };
  void saveBatchQueueState(queueState, options?.queueStatePath).catch(() => {});

  return { batchId, jobs: created };
}

export async function resumeBatchQueue(options?: {
  outputDir?: string;
  queueStatePath?: string;
  onJobCompleted?: (report: FullAuditReport, input: AuditJobInput) => Promise<void> | void;
}): Promise<{ batchId: string; jobs: AuditJobState[] } | null> {
  const state = await loadBatchQueueState(options?.queueStatePath);
  if (!state) return null;
  const remaining = state.items.filter((it) => it.status === "pending");
  if (remaining.length === 0) return null;

  const resumedJobs = remaining.map((it) => {
    const job = enqueueAuditJob(
      {
        url: it.url,
        companyName: it.companyName,
        contactName: it.contactName,
        contactEmail: it.contactEmail,
        keyword: it.keyword,
        city: it.city,
        country: it.country || "za",
        businessScope: it.businessScope,
        leanSerpMode: it.leanSerpMode,
      },
      {
        batchId: state.batchId,
        outputDir: options?.outputDir,
        queueStatePath: options?.queueStatePath,
        onJobCompleted: options?.onJobCompleted,
      },
    );
    it.status = "running";
    it.jobId = job.jobId;
    return job;
  });

  state.updatedAt = new Date().toISOString();
  await saveBatchQueueState(state, options?.queueStatePath);
  return { batchId: state.batchId, jobs: resumedJobs };
}
