import "dotenv/config";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { JobType } from "../core/ports/repositories.js";
import type { DiscoveredContact } from "../modules/contact-parser.js";
import {
  recompileAuditPdfsWithCurrentBranding,
  runFullAudit,
  swapCompetitorAndRecompile,
  type FullAuditReport,
} from "../orchestrator/full-audit.js";
import { buildFullAuditEvidenceSummary } from "../outreach/crm-sync-logic.js";
import { computeIcpFit } from "../scoring/icp-fit.js";
import { closeBrowser } from "../utils/browser.js";
import { signRunnerPayload } from "../utils/hmac.js";

async function signedRequest(
  baseUrl: string,
  secret: string,
  pathname: string,
  method: string,
  body: Uint8Array | string = "",
  contentType = "application/json",
): Promise<Response> {
  const ts = Math.floor(Date.now() / 1000);
  const sig = await signRunnerPayload(secret, ts, body);
  const isGetOrHead = method.toUpperCase() === "GET" || method.toUpperCase() === "HEAD";
  return fetch(`${baseUrl.replace(/\/+$/, "")}${pathname}`, {
    method,
    headers: {
      ...(isGetOrHead ? {} : { "Content-Type": contentType }),
      "X-Magnify-Timestamp": String(ts),
      "X-Magnify-Signature": sig,
    },
    ...(isGetOrHead ? {} : { body: typeof body === "string" ? body : Buffer.from(body) }),
  });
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
    accentColor?: string;
    primaryDark?: string;
  } | null;
}

async function uploadAuditArtifacts(
  controlPlaneUrl: string,
  callbackSecret: string,
  jobId: string,
  auditId: string,
  tmpOut: string,
  report: FullAuditReport,
): Promise<void> {
  const uploadIfExists = async (filePath: string | undefined, kind: string, mime: string) => {
    if (!filePath) return;
    try {
      const bytes = await fs.readFile(filePath);
      await signedRequest(
        controlPlaneUrl,
        callbackSecret,
        `/api/internal/jobs/${encodeURIComponent(jobId)}/artifacts/${kind}`,
        "PUT",
        bytes,
        mime,
      );
    } catch {
      // Non-fatal if optional asset missing
    }
  };

  const jsonBytes = Buffer.from(JSON.stringify(report), "utf-8");
  await signedRequest(
    controlPlaneUrl,
    callbackSecret,
    `/api/internal/jobs/${encodeURIComponent(jobId)}/artifacts/full_json`,
    "PUT",
    jsonBytes,
    "application/json",
  );

  await uploadIfExists(report.stage4?.pdfArtifacts?.brief?.pdfPath, "brief_pdf", "application/pdf");
  await uploadIfExists(report.stage4?.pdfArtifacts?.brief?.htmlPath, "brief_html", "text/html");
  await uploadIfExists(report.stage4?.pdfArtifacts?.dossier?.pdfPath, "dossier_pdf", "application/pdf");
  await uploadIfExists(report.stage4?.pdfArtifacts?.dossier?.htmlPath, "dossier_html", "text/html");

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
        await uploadIfExists(path.join(assetsBase, filename), kind, "image/jpeg");
      }
    }
  }
}

export async function executeRemoteJob(options: {
  controlPlaneUrl: string;
  callbackSecret: string;
  jobId: string;
}): Promise<void> {
  const { controlPlaneUrl, callbackSecret, jobId } = options;
  const leaseRes = await signedRequest(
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
  const tmpOut = await fs.mkdtemp(path.join(os.tmpdir(), `mag-job-${jobId}-`));
  const startedAt = Date.now();

  try {
    let brandingPath: string | undefined;
    if (lease.branding) {
      brandingPath = path.join(tmpOut, "branding.json");
      await fs.writeFile(
        brandingPath,
        JSON.stringify({
          agencyName: lease.branding.agencyName ?? "Magnify",
          agencyTagline: lease.branding.agencyTagline ?? "",
          agencyWebsite: lease.branding.agencyWebsite ?? "",
          agencyPhone: lease.branding.agencyPhone ?? "",
          accentColor: lease.branding.accentColor ?? "#FE8C08",
          primaryDark: lease.branding.primaryDark ?? "#03192A",
        }),
      );
    }

    let finalReport: FullAuditReport;

    if (jobType === "competitor_swap" || jobType === "recompile_pdfs") {
      const jsonRes = await signedRequest(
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
        keepBrowserOpen: false,
      });

      const wafBlocked = finalReport.stage1.modules.browserRecon.status === "blocked";
      if (wafBlocked) {
        await signedRequest(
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
        return;
      }
    }

    await uploadAuditArtifacts(
      controlPlaneUrl,
      callbackSecret,
      jobId,
      lease.auditId,
      tmpOut,
      finalReport,
    );

    const v3 = finalReport.v3HealthScore;
    const icp = v3
      ? computeIcpFit({
          modules: finalReport.stage1.modules,
          v3HealthScore: v3,
          brandReputation: finalReport.stage2.brandReputation,
          pageGapCount: finalReport.stage3.pageGapDiff.gaps.length,
          prospectGoogleRank: finalReport.stage2.selection.prospectRanks.googleRank,
        })
      : null;

    const summaryObj = buildFullAuditEvidenceSummary(finalReport);
    const discoveredContacts =
      (
        finalReport.stage1.modules as unknown as {
          contactDiscovery?: { data?: { contacts?: DiscoveredContact[] } };
        }
      ).contactDiscovery?.data?.contacts ?? [];

    await signedRequest(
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
      }),
    );
  } catch (err) {
    await signedRequest(
      controlPlaneUrl,
      callbackSecret,
      `/api/internal/jobs/${encodeURIComponent(jobId)}/callback`,
      "POST",
      JSON.stringify({
        status: "failed",
        errorMessage: err instanceof Error ? err.message : String(err),
      }),
    ).catch(() => {});
    throw err;
  } finally {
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
  if (jobIdArg && controlPlaneUrl && callbackSecret) {
    executeRemoteJob({ controlPlaneUrl, callbackSecret, jobId: jobIdArg }).catch((e) => {
      console.error(e);
      process.exit(1);
    });
  }
}
