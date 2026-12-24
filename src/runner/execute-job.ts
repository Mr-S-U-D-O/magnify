import "dotenv/config";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import pLimit from "p-limit";
import type { JobType } from "../core/ports/repositories.js";
import {
  recompileAuditPdfsWithCurrentBranding,
  runFullAudit,
  swapCompetitorAndRecompile,
  type FullAuditReport,
} from "../orchestrator/full-audit.js";
import { buildFullAuditEvidenceSummary } from "../outreach/crm-sync-logic.js";
import { computeIcpFitFromReport } from "../scoring/icp-fit.js";
import { closeBrowser } from "../utils/browser.js";
import { signRunnerPayload } from "../utils/hmac.js";
import { loadMonthlyUsage } from "../utils/usage-tracker.js";

const REQUEST_TIMEOUT_MS = 30_000;
const RETRY_DELAYS_MS = [800, 2000];
const HEARTBEAT_INTERVAL_MS = 60_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function signedFetchWithRetry(
  baseUrl: string,
  secret: string,
  pathnameWithQuery: string,
  method: string,
  body: Uint8Array | string = "",
  contentType = "application/json",
  timeoutMs = REQUEST_TIMEOUT_MS,
  maxRetries = 2,
): Promise<Response> {
  const fullUrl = `${baseUrl.replace(/\/+$/, "")}${pathnameWithQuery}`;
  const pathname = new URL(fullUrl).pathname;
  const upperMethod = method.toUpperCase();
  const isGetOrHead = upperMethod === "GET" || upperMethod === "HEAD";

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const ts = Math.floor(Date.now() / 1000);
    const sig = await signRunnerPayload(secret, ts, upperMethod, pathname, body);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(fullUrl, {
        method: upperMethod,
        headers: {
          ...(isGetOrHead ? {} : { "Content-Type": contentType }),
          "X-Magnify-Timestamp": String(ts),
          "X-Magnify-Signature": sig,
        },
        ...(isGetOrHead ? {} : { body: typeof body === "string" ? body : Buffer.from(body) }),
        signal: controller.signal,
      });

      if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
        await sleep(RETRY_DELAYS_MS[attempt] ?? 2000);
        continue;
      }
      return res;
    } catch (err) {
      if (attempt < maxRetries) {
        await sleep(RETRY_DELAYS_MS[attempt] ?? 2000);
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(`signedFetchWithRetry exhausted retries for ${upperMethod} ${pathname}`);
}

interface RemoteLeaseResponse {
  jobId: string;
  auditId: string;
  leadId?: string | null;
  jobType?: JobType;
  payload: {
    url?: string;
    keyword?: string;
    city?: string;
    country?: string;
    businessScope?: "auto" | "local" | "national_ecommerce";
    leanSerpMode?: boolean;
    skipVisuals?: boolean;
    replaceDomain?: string;
    withDomain?: string;
    blockReplacedDomain?: boolean;
    rerunAi?: boolean;
  };
  branding?: {
    agencyName?: string;
    agencyTagline?: string | null;
    agencyWebsite?: string | null;
    agencyPhone?: string | null;
    agencyEmail?: string | null;
    accentColor?: string;
    primaryDark?: string;
    logoDataUri?: string | null;
    briefCtaHeading?: string;
    briefCtaBody?: string;
    dossierCtaHeading?: string;
    dossierCtaBody?: string;
  } | null;
  customBlocklist?: string[];
}

async function uploadAuditArtifacts(
  controlPlaneUrl: string,
  callbackSecret: string,
  jobId: string,
  auditId: string,
  tmpOut: string,
  report: FullAuditReport,
): Promise<void> {
  const uploadRequired = async (bytes: Uint8Array, kind: string, mime: string) => {
    const res = await signedFetchWithRetry(
      controlPlaneUrl,
      callbackSecret,
      `/api/internal/jobs/${encodeURIComponent(jobId)}/artifacts/${kind}`,
      "PUT",
      bytes,
      mime,
    );
    if (!res.ok) {
      throw new Error(`Artifact upload failed for ${kind} (HTTP ${res.status}): ${await res.text().catch(() => "")}`);
    }
  };

  const jsonBytes = Buffer.from(JSON.stringify(report), "utf-8");
  await uploadRequired(jsonBytes, "full_json", "application/json");

  const tasks: Array<() => Promise<void>> = [];
  const queueIfPresent = (filePath: string | undefined, kind: string, mime: string) => {
    if (!filePath) return;
    tasks.push(async () => {
      let bytes: Uint8Array;
      try {
        bytes = await fs.readFile(filePath);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === "ENOENT") return;
        throw err;
      }
      await uploadRequired(bytes, kind, mime);
    });
  };

  queueIfPresent(report.stage4?.pdfArtifacts?.brief?.pdfPath, "brief_pdf", "application/pdf");
  queueIfPresent(report.stage4?.pdfArtifacts?.brief?.htmlPath, "brief_html", "text/html");
  queueIfPresent(report.stage4?.pdfArtifacts?.dossier?.pdfPath, "dossier_pdf", "application/pdf");
  queueIfPresent(report.stage4?.pdfArtifacts?.dossier?.htmlPath, "dossier_html", "text/html");

  const vis = report.stage1.modules.visualCapture?.data;
  if (vis) {
    const assetsBase = vis.assetsDir || path.join(tmpOut, `${auditId}-assets`);
    const visualUploads: Array<[string | undefined, string]> = [
      [vis.desktopHero?.filename, "desktop_hero"],
      [vis.mobileHero?.filename, "mobile_hero"],
      [vis.desktopAnnotated?.filename, "desktop_annotated"],
      [vis.mobileAnnotated?.filename, "mobile_annotated"],
      [vis.competitor1Desktop?.filename, "competitor1_desktop"],
      [vis.competitor1Mobile?.filename, "competitor1_mobile"],
      [vis.crops?.[0]?.filename, "crop"],
    ];
    for (const [filename, kind] of visualUploads) {
      if (filename) {
        queueIfPresent(path.join(assetsBase, filename), kind, "image/jpeg");
      }
    }
  }

  const limit = pLimit(4);
  await Promise.all(tasks.map((fn) => limit(fn)));
}

async function downloadExistingVisualAssets(
  controlPlaneUrl: string,
  callbackSecret: string,
  jobId: string,
  auditId: string,
  tmpOut: string,
  report: FullAuditReport,
): Promise<void> {
  const vis = report.stage1.modules.visualCapture?.data;
  const assetsDir = path.join(tmpOut, `${auditId}-assets`);
  await fs.mkdir(assetsDir, { recursive: true });
  if (vis) {
    vis.assetsDir = assetsDir;
  }

  const kindToFilename: Array<[string, string | undefined]> = [
    ["desktop_hero", vis?.desktopHero?.filename ?? "desktop-hero.jpg"],
    ["mobile_hero", vis?.mobileHero?.filename ?? "mobile-hero.jpg"],
    ["desktop_annotated", vis?.desktopAnnotated?.filename ?? "desktop-annotated.jpg"],
    ["mobile_annotated", vis?.mobileAnnotated?.filename ?? "mobile-annotated.jpg"],
    ["competitor1_desktop", vis?.competitor1Desktop?.filename ?? "competitor1-desktop.jpg"],
    ["crop", vis?.crops?.[0]?.filename ?? "crop-1.jpg"],
  ];

  const limit = pLimit(4);
  await Promise.all(
    kindToFilename.map(([kind, filename]) =>
      limit(async () => {
        if (!filename) return;
        const res = await signedFetchWithRetry(
          controlPlaneUrl,
          callbackSecret,
          `/api/internal/jobs/${encodeURIComponent(jobId)}/artifacts/${kind}`,
          "GET",
          "",
        );
        if (res.status === 404) return;
        if (!res.ok) {
          throw new Error(`Failed to download visual asset ${kind} (HTTP ${res.status})`);
        }
        const buf = new Uint8Array(await res.arrayBuffer());
        await fs.writeFile(path.join(assetsDir, filename), buf);
      }),
    ),
  );
}

export async function executeRemoteJob(options: {
  controlPlaneUrl: string;
  callbackSecret: string;
  jobId: string;
}): Promise<void> {
  const { controlPlaneUrl, callbackSecret, jobId } = options;
  const leaseRes = await signedFetchWithRetry(
    controlPlaneUrl,
    callbackSecret,
    `/api/internal/jobs/${encodeURIComponent(jobId)}/lease`,
    "POST",
    "{}",
  );
  if (!leaseRes.ok) {
    throw new Error(`Lease failed (${leaseRes.status}): ${await leaseRes.text()}`);
  }

  const lease = (await leaseRes.json()) as RemoteLeaseResponse;
  const jobType: JobType = lease.jobType ?? "full_deep_audit";
  if (jobType === "batch_import") {
    throw new Error("batch_import is not supported by execute-job");
  }

  const tmpOut = await fs.mkdtemp(path.join(os.tmpdir(), `mag-job-${jobId}-`));
  const startedAt = Date.now();

  const prevUsageEnv = process.env["MAGNIFY_USAGE_FILE"];
  const prevBlocklistEnv = process.env["CUSTOM_BLOCKLIST_PATH"];
  const usageFile = path.join(tmpOut, "usage.json");
  process.env["MAGNIFY_USAGE_FILE"] = usageFile;
  const usageBefore = await loadMonthlyUsage(usageFile);

  const sendHeartbeat = (extra?: { stage?: string; message?: string }) => {
    const payload = extra ? JSON.stringify(extra) : "{}";
    signedFetchWithRetry(
      controlPlaneUrl,
      callbackSecret,
      `/api/internal/jobs/${encodeURIComponent(jobId)}/heartbeat`,
      "POST",
      payload,
      "application/json",
      10_000,
      0,
    )
      .then((r) => {
        if (!r.ok) {
          console.warn(`[execute-job] Heartbeat HTTP ${r.status} for job ${jobId}`);
        }
      })
      .catch((err) => {
        console.warn(
          `[execute-job] Heartbeat error for job ${jobId}: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
  };

  let lastReportedStage = "";
  const heartbeatTimer = setInterval(() => sendHeartbeat(), HEARTBEAT_INTERVAL_MS);
  heartbeatTimer.unref();

  try {
    let brandingPath: string | undefined;
    if (lease.branding) {
      let logoPath: string | undefined;
      if (lease.branding.logoDataUri) {
        const m = lease.branding.logoDataUri.match(/^data:image\/([a-zA-Z0-9+]+);base64,(.+)$/);
        if (m?.[2]) {
          const ext = m[1] === "png" ? "png" : m[1] === "webp" ? "webp" : "jpg";
          logoPath = path.join(tmpOut, `agency-logo.${ext}`);
          await fs.writeFile(logoPath, Buffer.from(m[2], "base64"));
        }
      }
      brandingPath = path.join(tmpOut, "branding.json");
      await fs.writeFile(
        brandingPath,
        JSON.stringify({
          agencyName: lease.branding.agencyName ?? "Magnify",
          agencyTagline: lease.branding.agencyTagline ?? "",
          agencyWebsite: lease.branding.agencyWebsite ?? "",
          agencyPhone: lease.branding.agencyPhone ?? "",
          agencyEmail: lease.branding.agencyEmail ?? "",
          accentColor: lease.branding.accentColor ?? "#FE8C08",
          primaryDark: lease.branding.primaryDark ?? "#03192A",
          ...(logoPath ? { logoPath } : {}),
          ...(lease.branding.briefCtaHeading ? { briefCtaHeading: lease.branding.briefCtaHeading } : {}),
          ...(lease.branding.briefCtaBody ? { briefCtaBody: lease.branding.briefCtaBody } : {}),
          ...(lease.branding.dossierCtaHeading ? { dossierCtaHeading: lease.branding.dossierCtaHeading } : {}),
          ...(lease.branding.dossierCtaBody ? { dossierCtaBody: lease.branding.dossierCtaBody } : {}),
        }),
      );
    }

    if (Array.isArray(lease.customBlocklist) && lease.customBlocklist.length > 0) {
      const blocklistFile = path.join(tmpOut, "custom-blocklist.json");
      await fs.writeFile(blocklistFile, JSON.stringify(lease.customBlocklist));
      process.env["CUSTOM_BLOCKLIST_PATH"] = blocklistFile;
    }

    let finalReport: FullAuditReport;

    if (jobType === "competitor_swap" || jobType === "recompile_pdfs") {
      const jsonRes = await signedFetchWithRetry(
        controlPlaneUrl,
        callbackSecret,
        `/api/internal/jobs/${encodeURIComponent(jobId)}/artifacts/full_json`,
        "GET",
        "",
      );
      if (!jsonRes.ok) {
        throw new Error(`Failed to fetch existing full_json (${jsonRes.status})`);
      }
      const existingReport = (await jsonRes.json()) as FullAuditReport;
      await downloadExistingVisualAssets(
        controlPlaneUrl,
        callbackSecret,
        jobId,
        lease.auditId,
        tmpOut,
        existingReport,
      );

      if (jobType === "competitor_swap") {
        if (!lease.payload.replaceDomain || !lease.payload.withDomain) {
          throw new Error("competitor_swap payload missing replaceDomain or withDomain");
        }
        finalReport = await swapCompetitorAndRecompile(existingReport, {
          replaceDomain: lease.payload.replaceDomain,
          withDomain: lease.payload.withDomain,
          blockReplacedDomain: lease.payload.blockReplacedDomain,
          rerunAi: lease.payload.rerunAi ?? true,
          auditId: lease.auditId,
          outputDir: tmpOut,
          brandingPath,
          keepBrowserOpen: false,
        });
      } else {
        const recompiled = await recompileAuditPdfsWithCurrentBranding(existingReport, {
          auditId: lease.auditId,
          outputDir: tmpOut,
          brandingPath,
          keepBrowserOpen: false,
        });
        finalReport = recompiled.updatedReport;
      }
    } else {
      if (!lease.payload.url) {
        throw new Error("full_deep_audit payload missing url");
      }
      finalReport = await runFullAudit(lease.payload.url, {
        keyword: lease.payload.keyword,
        city: lease.payload.city,
        country: lease.payload.country ?? "za",
        businessScope: lease.payload.businessScope ?? "auto",
        leanSerpMode: Boolean(lease.payload.leanSerpMode),
        skipVisuals: Boolean(lease.payload.skipVisuals),
        auditId: lease.auditId,
        outputDir: tmpOut,
        brandingPath,
        keepBrowserOpen: false,
        onProgress: (ev) => {
          if (ev.stage && ev.stage !== lastReportedStage) {
            lastReportedStage = ev.stage;
            sendHeartbeat({ stage: ev.stage, message: ev.message });
          }
        },
      });

      const wafBlocked = finalReport.stage1.modules.browserRecon.status === "blocked";
      if (wafBlocked) {
        const wafCbRes = await signedFetchWithRetry(
          controlPlaneUrl,
          callbackSecret,
          `/api/internal/jobs/${encodeURIComponent(jobId)}/callback`,
          "POST",
          JSON.stringify({
            status: "failed",
            wafBlocked: true,
            errorMessage:
              finalReport.stage1.modules.browserRecon.reason ?? "Blocked by target WAF",
          }),
        );
        if (!wafCbRes.ok) {
          throw new Error(`WAF callback failed (HTTP ${wafCbRes.status})`);
        }
        return;
      }
    }

    sendHeartbeat({ stage: "uploading", message: "Saving reports to cloud storage" });
    await uploadAuditArtifacts(
      controlPlaneUrl,
      callbackSecret,
      jobId,
      lease.auditId,
      tmpOut,
      finalReport,
    );

    const v3 = finalReport.v3HealthScore;
    const icp = v3 ? computeIcpFitFromReport(finalReport) : null;
    const summaryObj = buildFullAuditEvidenceSummary(finalReport);
    const dm = finalReport.stage1.modules.contactDiscovery?.data?.decisionMaker ?? null;
    const discoveredContacts = (
      finalReport.stage1.modules.contactDiscovery?.data?.contacts ?? []
    ).map((c, idx) => ({
      ...c,
      ...(idx === 0 && dm?.linkedinUrl ? { linkedinUrl: dm.linkedinUrl } : {}),
    }));
    const usageAfter = await loadMonthlyUsage(usageFile);

    const cbRes = await signedFetchWithRetry(
      controlPlaneUrl,
      callbackSecret,
      `/api/internal/jobs/${encodeURIComponent(jobId)}/callback`,
      "POST",
      JSON.stringify({
        status: "completed",
        v2HealthScore: finalReport.stage1.healthScore.overallScore,
        v3HealthScore: v3?.overallScore ?? null,
        confidence: v3?.confidence ?? null,
        archetypeId: finalReport.decisionEngine?.archetype.id ?? null,
        icpFitScore: icp?.score ?? null,
        icpTier: icp?.tier ?? null,
        topCompetitorDomain:
          finalReport.stage2.selection.selectedCompetitors[0]?.domain ?? null,
        evidenceSummaryJson: JSON.stringify(summaryObj),
        discoveredContacts: discoveredContacts.slice(0, 5),
        durationMs: Date.now() - startedAt,
        inferredLead: {
          companyName:
            finalReport.stage4?.bundle?.v3?.clientDisplayName ??
            finalReport.stage1.modules.uxCroBrand?.data?.brandProfile?.businessName ??
            null,
          targetKeyword: finalReport.stage2.query.primaryQuery ?? null,
          city: finalReport.stage2.query.city ?? null,
        },
        usageDelta: {
          brightDataSerp: Math.max(0, usageAfter.brightDataSerp - usageBefore.brightDataSerp),
          serperSerp: Math.max(0, usageAfter.serperSerp - usageBefore.serperSerp),
          openPageRankDomains: Math.max(
            0,
            usageAfter.openPageRankDomains - usageBefore.openPageRankDomains,
          ),
          pageSpeedCalls: Math.max(0, usageAfter.pageSpeedCalls - usageBefore.pageSpeedCalls),
          geminiCalls: Math.max(0, usageAfter.geminiCalls - usageBefore.geminiCalls),
        },
        artifactStats: {
          briefPageCount: finalReport.stage4?.pdfArtifacts?.brief?.pageCount ?? null,
          briefOverflowCount: finalReport.stage4?.pdfArtifacts?.brief?.overflowWarnings?.length ?? 0,
          dossierPageCount: finalReport.stage4?.pdfArtifacts?.dossier?.pageCount ?? null,
          dossierOverflowCount: finalReport.stage4?.pdfArtifacts?.dossier?.overflowWarnings?.length ?? 0,
        },
      }),
    );
    if (!cbRes.ok) {
      throw new Error(`Callback failed (HTTP ${cbRes.status}): ${await cbRes.text().catch(() => "")}`);
    }
  } catch (err) {
    await signedFetchWithRetry(
      controlPlaneUrl,
      callbackSecret,
      `/api/internal/jobs/${encodeURIComponent(jobId)}/callback`,
      "POST",
      JSON.stringify({
        status: "failed",
        errorMessage: err instanceof Error ? err.message : String(err),
      }),
      "application/json",
      15_000,
      0,
    ).catch((cbErr) => {
      console.error(
        `[execute-job] Failure callback error for job ${jobId}: ${cbErr instanceof Error ? cbErr.message : String(cbErr)}`,
      );
    });
    throw err;
  } finally {
    clearInterval(heartbeatTimer);
    if (prevUsageEnv === undefined) delete process.env["MAGNIFY_USAGE_FILE"];
    else process.env["MAGNIFY_USAGE_FILE"] = prevUsageEnv;
    if (prevBlocklistEnv === undefined) delete process.env["CUSTOM_BLOCKLIST_PATH"];
    else process.env["CUSTOM_BLOCKLIST_PATH"] = prevBlocklistEnv;
    await closeBrowser();
    await fs.rm(tmpOut, { recursive: true, force: true }).catch(() => {});
  }
}

if (
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith("execute-job.ts")
) {
  const jobIdArg =
    process.argv.find((a) => a.startsWith("--job-id="))?.split("=")[1] ??
    process.argv[process.argv.indexOf("--job-id") + 1];
  const controlPlaneUrl = process.env["MAGNIFY_CONTROL_PLANE_URL"] ?? "";
  const callbackSecret = process.env["RUNNER_CALLBACK_SECRET"] ?? "";
  if (!jobIdArg || !controlPlaneUrl || !callbackSecret) {
    console.error(
      "Missing --job-id, MAGNIFY_CONTROL_PLANE_URL, or RUNNER_CALLBACK_SECRET.",
    );
    process.exit(1);
  }
  executeRemoteJob({ controlPlaneUrl, callbackSecret, jobId: jobIdArg }).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
