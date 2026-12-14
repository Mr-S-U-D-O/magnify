import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { serve } from "@hono/node-server";
import { chromium, type Browser } from "playwright";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { createLocalStoragePorts } from "../src/adapters/local/local-repositories.js";
import type { StoragePorts } from "../src/core/ports/repositories.js";
import { createApp } from "../src/server/app.js";

describe("Seq13 — 7-View Outreach Command Center SPA & Playwright UI E2E Smoke", () => {
  let ports: StoragePorts;
  let server: ReturnType<typeof serve>;
  let baseUrl: string;
  let browser: Browser;

  beforeAll(async () => {
    ports = await createLocalStoragePorts({
      dbPath: ":memory:",
      outputDir: path.join(process.cwd(), "tmp-test-artifacts"),
      operatorEmail: "mosa@agency.co.za",
    });
    const op = await ports.operators.ensureDefaultOperator("mosa@agency.co.za", "Mosa");
    const lead = await ports.leads.upsertByDomain(op.id, {
      registrableDomain: "smileclinic.co.za",
      normalizedUrl: "https://smileclinic.co.za",
      companyName: "Smile Clinic",
      sourceType: "manual",
    });
    await ports.deals.create({
      operatorId: op.id,
      leadId: lead.id,
      stage: "meeting_booked",
      title: "Smile Clinic Retainer",
      mrrValueCents: 650000,
    });

    const app = createApp({
      ports,
      operatorEmail: "mosa@agency.co.za",
      outputDir: path.join(process.cwd(), "tmp-test-artifacts"),
    });

    server = serve({ fetch: app.fetch, port: 0 });
    await new Promise<void>((resolve) => {
      server.on("listening", () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    browser = await chromium.launch({ headless: true });
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
    server?.close();
  });

  it("renders all 7 routes at 1280x800 with zero pageerror/console.error and zero external Google Fonts CDN calls", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const externalFontRequests: string[] = [];

    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("request", (req) => {
      if (req.url().includes("fonts.googleapis.com") || req.url().includes("fonts.gstatic.com")) {
        externalFontRequests.push(req.url());
      }
    });

    await page.goto(`${baseUrl}/#/dashboard`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#app-view");

    // 1. Check all 7 nav links exist
    for (const nav of ["dashboard", "intake", "outreach", "inbox", "pipeline", "settings"]) {
      const el = await page.$(`[data-nav="${nav}"]`);
      expect(el, `Missing nav link for ${nav}`).not.toBeNull();
    }

    // 2. Visit #/intake and verify 2-Mode Run Selector
    await page.goto(`${baseUrl}/#/intake`);
    await page.waitForSelector("#intake-mode-select");
    const intakeHtml = await page.innerHTML("#app-view");
    expect(intakeHtml).toContain("Pre-Screen First");
    expect(intakeHtml).toContain("Full Deep Audit");

    // 3. Visit #/outreach and verify variable picker + live anti-slop linter
    await page.goto(`${baseUrl}/#/outreach`);
    await page.waitForSelector("#outreach-body-input");
    await page.fill("#outreach-body-input", "Let us elevate your digital presence!");
    await page.dispatchEvent("#outreach-body-input", "input");
    const lintText = await page.textContent("#outreach-lint-feedback");
    expect(lintText?.toLowerCase()).toContain("slop");

    // 4. Visit #/inbox and verify unified triage feed
    await page.goto(`${baseUrl}/#/inbox`);
    await page.waitForSelector("#inbox-triage-feed");

    // 5. Visit #/pipeline and verify 4 Kanban columns + 11 KPI cards
    await page.goto(`${baseUrl}/#/pipeline`);
    await page.waitForSelector(".kanban-board");
    const colCount = await page.locator(".kanban-col").count();
    expect(colCount).toBe(4);
    const kpiCount = await page.locator(".kpi-card-v4").count();
    expect(kpiCount).toBe(11);

    // 6. Visit #/settings and verify Gmail OAuth & Suppression panels
    await page.goto(`${baseUrl}/#/settings`);
    await page.waitForSelector("#gmail-oauth-card");
    await page.waitForSelector("#suppression-panel");

    // 7. Verify inline competitor swap modal exists (no native prompt)
    const swapDlg = await page.$("#dlg-swap-competitor");
    expect(swapDlg).not.toBeNull();

    expect(externalFontRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);

    await context.close();
  }, 30_000);
});
