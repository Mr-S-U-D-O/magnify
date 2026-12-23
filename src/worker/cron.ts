import { createCloudflareStoragePorts } from "../adapters/cloudflare/d1-repositories.js";
import { runGmailInboxSyncTick } from "../outreach/gmail-sync.js";
import type { WorkerEnv } from "./types.js";

export async function handleScheduledCron(env: WorkerEnv): Promise<void> {
  if (!env.DB || !env.OPERATOR_EMAIL) return;
  if (!env.TOKEN_ENCRYPTION_KEY) {
    console.warn("[Worker Cron] Skipping Gmail sync: TOKEN_ENCRYPTION_KEY is not configured.");
    return;
  }
  try {
    const ports = createCloudflareStoragePorts(env);
    const op = await ports.operators.ensureDefaultOperator(env.OPERATOR_EMAIL);
    const clientId = env.GOOGLE_OAUTH_CLIENT_ID ?? "";
    const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET ?? "";

    const reclaimed = await ports.jobs.reclaimStaleRunningJobs(new Date().toISOString());

    const syncSummary = await runGmailInboxSyncTick(ports, {
      operatorId: op.id,
      encryptionKey: env.TOKEN_ENCRYPTION_KEY,
      clientId,
      clientSecret,
    });

    console.log(
      JSON.stringify({
        event: "gmail_sync_cron",
        reclaimed,
        connectionsChecked: syncSummary.connectionsChecked,
        sentDetected: syncSummary.sentDetected,
        draftsDiscarded: syncSummary.draftsDiscarded,
        repliesDetected: syncSummary.repliesDetected,
        bouncesDetected: syncSummary.bouncesDetected,
        httpSubrequests: syncSummary.httpSubrequests,
        errorCount: syncSummary.errors.length,
      }),
    );
    if (syncSummary.errors.length > 0) {
      console.error("[Worker Cron] Gmail sync errors:", syncSummary.errors);
    }
  } catch (err) {
    console.error(
      `[Worker Cron ERROR] ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}
