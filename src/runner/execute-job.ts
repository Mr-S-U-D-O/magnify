import "dotenv/config";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runFullAudit } from "../orchestrator/full-audit.js";
import { computeIcpFit } from "../scoring/icp-fit.js";
import { closeBrowser } from "../utils/browser.js";
import { signRunnerPayload } from "../utils/hmac.js";

async function signedRequest(
  baseUrl: string,
  secret: string,
  pathname: string,
  method: string,
  body: Uint8Array | string,
  contentType = "application/json",
): Promise<Response> {
  const ts = Math.floor(Date.now() / 1000);
  const sig = await signRunnerPayload(secret, ts, body);
  return fetch(`${baseUrl.replace(/\/+$/, "")}${pathname}`, {
    method,
    headers: {
      "Content-Type": contentType,
      "X-Magnify-Timestamp": String(ts),
      "X-Magnify-Signature": sig,
    },
    body: typeof body === "string" ? body : Buffer.from(body),
  });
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

  const lease = (await leaseRes.json()) as {
    jobId: string;
    auditId: string;
    payload: {
      url: string;
      keyword?: string;
      city?: string;
      country?: string;
      businessScope?: "auto" | "local" | "national_ecommerce";
      leanSerpMode?: boolean;
      skipVisuals?: boolean;
    };
  };

  const tmpOut = await fs.mkdtemp(path.join(os.tmpdir(), `mag-job-${jobId}-`));
  const startedAt = Date.now();

  try {
    const report = await runFullAudit(lease.payload.url, {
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

    const wafBlocked = report.stage1.modules.browserRecon.status === "blocked";
    if (wafBlocked) {
      await signedRequest(
        controlPlaneUrl,
        callbackSecret,
        `/api/internal/jobs/${encodeURIComponent(jobId)}/callback`,
        "POST",
        JSON.stringify({
          status: "failed",
          wafBlocked: true,
          errorMessage: report.stage1.modules.browserRecon.reason ?? "Blocked by target WAF",
        }),
      );
      return;
    }

    // Upload artifacts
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

    const v3 = report.v3HealthScore;
    const icp = v3
      ? computeIcpFit({
          modules: report.stage1.modules,
          v3HealthScore: v3,
          brandReputation: report.stage2.brandReputation,
          pageGapCount: report.stage3.pageGapDiff.gaps.length,
          prospectGoogleRank: report.stage2.selection.prospectRanks.googleRank,
        })
      : null;

    await signedRequest(
      controlPlaneUrl,
      callbackSecret,
      `/api/internal/jobs/${encodeURIComponent(jobId)}/callback`,
      "POST",
      JSON.stringify({
        status: "completed",
        v2HealthScore: report.stage1.healthScore.overallScore,
        v3HealthScore: v3?.overallScore ?? null,
        confidence: v3?.confidence ?? null,
        archetypeId: report.decisionEngine?.archetype.id ?? null,
        icpFitScore: icp?.score ?? null,
        icpTier: icp?.tier ?? null,
        topCompetitorDomain: report.stage2.selection.selectedCompetitors[0]?.domain ?? null,
        evidenceSummaryJson: JSON.stringify({
          headline: report.stage4?.dualNarrative?.brief.coverHeadline ?? "",
          archetypeLabel: report.decisionEngine?.archetype.label ?? "",
          primaryOutreachHook: report.decisionEngine?.primaryOutreachHook ?? "",
          topThreeFixes: report.stage4?.dualNarrative?.brief.topThreeFixes ?? [],
        }),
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

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("execute-job.ts")) {
  const jobIdArg = process.argv.find((a) => a.startsWith("--job-id="))?.split("=")[1]
    ?? process.argv[process.argv.indexOf("--job-id") + 1];
  const controlPlaneUrl = process.env["MAGNIFY_CONTROL_PLANE_URL"] ?? "";
  const callbackSecret = process.env["RUNNER_CALLBACK_SECRET"] ?? "";
  if (jobIdArg && controlPlaneUrl && callbackSecret) {
    executeRemoteJob({ controlPlaneUrl, callbackSecret, jobId: jobIdArg }).catch((e) => {
      console.error(e);
      process.exit(1);
    });
  }
}
