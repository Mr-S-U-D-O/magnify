import { describe, it, expect } from "vitest";
import { runPreflightChecks } from "../scripts/preflight-check.js";

describe("Seq14 — Cloud Deployment Kit, Wrangler Config & Free-Tier Preflight Verifier", () => {
  it("validates wrangler.jsonc, Worker bundle purity, 16-table D1 schema, and env readiness", async () => {
    const result = await runPreflightChecks({
      cwd: process.cwd(),
      env: {
        OPERATOR_EMAIL: "mosa@agency.co.za",
        SESSION_HMAC_SECRET: "sec",
      },
    });

    expect(result.wranglerValid).toBe(true);
    expect(result.workerPure).toBe(true);
    expect(result.draftsOnlyVerified).toBe(true);
    expect(result.migrationTablesCount).toBe(16);
    expect(result.passed).toBe(true);
    expect(result.warnings.length).toBeGreaterThan(0);
  });
});
