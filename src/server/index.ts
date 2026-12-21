import "dotenv/config";
import { serve } from "@hono/node-server";
import { createLocalStoragePorts } from "../adapters/local/local-repositories.js";
import { closeBrowser } from "../utils/browser.js";
import { createApp } from "./app.js";

const port = Number(process.env["PORT"] ?? 3000);
const hostname = "127.0.0.1";
const operatorEmail =
  process.env["OPERATOR_EMAIL"]?.trim() ||
  process.env["AGENCY_EMAIL"]?.trim() ||
  "operator@localhost";

const ports = await createLocalStoragePorts({ operatorEmail });
const backfilledCount = await ports.audits.backfillFromOutputDir();
if (backfilledCount > 0) {
  console.log(`[Magnify] Synced ${backfilledCount} saved audit(s) from ./output/ into SQLite.`);
}
const app = createApp({
  ports,
  operatorEmail,
  appBaseUrl: process.env["APP_BASE_URL"]?.trim() || `http://${hostname}:${port}`,
  encryptionKey: process.env["TOKEN_ENCRYPTION_KEY"]?.trim(),
  clientId: process.env["GOOGLE_OAUTH_CLIENT_ID"]?.trim(),
  clientSecret: process.env["GOOGLE_OAUTH_CLIENT_SECRET"]?.trim(),
  tokenSecret: process.env["SESSION_HMAC_SECRET"]?.trim() || "local-dev-secret",
});

const server = serve(
  {
    fetch: app.fetch,
    port,
    hostname,
  },
  (info) => {
    console.log(`\n============================================================`);
    console.log(`Magnify V4 Command Center running at http://${hostname}:${info.port}`);
    console.log(`SQLite DB: ./data/magnify.db | Saved audits: ./output/`);
    console.log(`============================================================\n`);
  },
);

let shuttingDown = false;
async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("\nShutting down Magnify server & closing Playwright browser...");
  server.close();
  await closeBrowser();
  await ports.close?.();
  process.exit(0);
}

process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
