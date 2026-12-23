import type { JobType } from "../../core/ports/repositories.js";

export interface GitHubDispatchConfig {
  pat: string;
  owner: string;
  repo: string;
  ref?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

export class GitHubDispatchError extends Error {
  readonly status: number;
  readonly details: string;

  constructor(status: number, details: string) {
    super(`GitHub workflow_dispatch failed (${status}): ${details}`);
    this.name = "GitHubDispatchError";
    this.status = status;
    this.details = details;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
  const timeoutMs = config.timeoutMs ?? 15_000;
  const url = `https://api.github.com/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(
    config.repo,
  )}/actions/workflows/run-audit.yml/dispatches`;

  const payload = JSON.stringify({
    ref: config.ref ?? "main",
    inputs: {
      job_id: jobId,
      job_type: jobType,
    },
  });

  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetchFn(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.pat}`,
          Accept: "application/vnd.github+json",
          "Content-Type": "application/json",
          "User-Agent": "Magnify-Worker/4.0",
        },
        body: payload,
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      if (attempt === 0) {
        await sleep(800);
        continue;
      }
      throw new GitHubDispatchError(
        0,
        err instanceof Error ? err.message : String(err),
      );
    } finally {
      clearTimeout(timer);
    }

    if (res.ok) return;

    const text = await res.text().catch(() => "");
    let message = text.slice(0, 200);
    try {
      const parsed = JSON.parse(text) as { message?: string };
      if (parsed?.message) message = parsed.message;
    } catch {
      // Plain text error body
    }

    const retryable = res.status === 429 || res.status >= 500;
    if (retryable && attempt === 0) {
      const retryAfterSec = Number(res.headers.get("retry-after"));
      const delayMs =
        Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? Math.min(3000, retryAfterSec * 1000)
          : 800;
      await sleep(delayMs);
      continue;
    }

    throw new GitHubDispatchError(res.status, message || `HTTP ${res.status}`);
  }
}
