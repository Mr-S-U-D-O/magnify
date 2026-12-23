import "dotenv/config";
import { signRunnerPayload } from "../utils/hmac.js";
import { executeRemoteJob } from "./execute-job.js";

const POLL_TIMEOUT_MS = 20_000;

/**
 * Automatic local residential poller (`npm run worker:poll`).
 * Polls the hosted Cloudflare Worker control plane for `local_cli` jobs
 * (including any WAF-blocked GitHub Actions retries) and executes them on your
 * residential IP automatically.
 */
async function pollOnce(controlPlaneUrl: string, callbackSecret: string): Promise<number> {
  const ts = Math.floor(Date.now() / 1000);
  const pathname = "/api/internal/jobs/pending";
  const sig = await signRunnerPayload(callbackSecret, ts, "GET", pathname, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), POLL_TIMEOUT_MS);

  let res: Response;
  try {
    res = await fetch(`${controlPlaneUrl.replace(/\/+$/, "")}${pathname}?runner=local_cli`, {
      headers: {
        "X-Magnify-Timestamp": String(ts),
        "X-Magnify-Signature": sig,
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    console.warn(`[worker:poll] Poll HTTP ${res.status}`);
    return 0;
  }
  const json = (await res.json().catch(() => null)) as { jobs?: Array<{ id: string }> } | null;
  const jobs = json?.jobs ?? [];
  for (const j of jobs) {
    console.log(`[worker:poll] Executing residential job ${j.id}...`);
    await executeRemoteJob({ controlPlaneUrl, callbackSecret, jobId: j.id }).catch((err) => {
      console.error(`[worker:poll] Job ${j.id} failed:`, err);
    });
  }
  return jobs.length;
}

async function main() {
  const controlPlaneUrl = process.env["MAGNIFY_CONTROL_PLANE_URL"] ?? "";
  const callbackSecret = process.env["RUNNER_CALLBACK_SECRET"] ?? "";
  const once = process.argv.includes("--once");
  const intervalMs = Number(process.env["MAGNIFY_POLL_INTERVAL_MS"] ?? 60_000);

  if (!controlPlaneUrl || !callbackSecret) {
    console.error("Set MAGNIFY_CONTROL_PLANE_URL and RUNNER_CALLBACK_SECRET in .env");
    process.exit(1);
  }

  let running = true;
  process.once("SIGINT", () => {
    running = false;
  });
  process.once("SIGTERM", () => {
    running = false;
  });

  do {
    await pollOnce(controlPlaneUrl, callbackSecret).catch((err) => {
      console.error("[worker:poll] Error:", err);
    });
    if (once || !running) break;
    await new Promise((r) => setTimeout(r, intervalMs));
  } while (running);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
