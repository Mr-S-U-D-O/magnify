import type { JobType } from "../../core/ports/repositories.js";

export interface GitHubDispatchConfig {
  pat: string;
  owner: string;
  repo: string;
  ref?: string;
  fetchFn?: typeof fetch;
}

/**
 * Triggers GitHub Actions `run-audit.yml` passing ONLY non-sensitive `job_id`
 * and `job_type` inputs. All target URLs, API keys, and branding are fetched
 * securely by the runner via the HMAC-signed `/api/internal/jobs/:id/lease` endpoint.
 */
export async function dispatchGitHubAuditWorkflow(
  config: GitHubDispatchConfig,
  jobId: string,
  jobType: JobType,
): Promise<void> {
  const fetchFn = config.fetchFn ?? globalThis.fetch;
  const url = `https://api.github.com/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(
    config.repo,
  )}/actions/workflows/run-audit.yml/dispatches`;

  const res = await fetchFn(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.pat}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "Magnify-Worker/4.0",
    },
    body: JSON.stringify({
      ref: config.ref ?? "main",
      inputs: {
        job_id: jobId,
        job_type: jobType,
      },
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`GitHub workflow_dispatch failed (${res.status}): ${text.slice(0, 200)}`);
  }
}
