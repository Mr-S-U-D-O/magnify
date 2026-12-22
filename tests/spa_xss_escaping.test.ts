import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { DASHBOARD_AUDIT_TABS_JS } from "../src/server/views/client-audit-tabs.js";
import { DASHBOARD_SHEET_JS } from "../src/server/views/client-sheet.js";
import { renderDashboardHtml } from "../src/server/views/index.js";

function loadSpaHelpers() {
  const html = renderDashboardHtml();
  const scriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
  if (!scriptMatch?.[1]) {
    throw new Error("Could not locate inline <script> in renderDashboardHtml()");
  }

  // Extract `function esc(s) { ... }` from the rendered SPA bundle
  const escMatch = scriptMatch[1].match(/function esc\(s\)\s*\{[\s\S]*?\n\s*\}/);
  if (!escMatch) {
    throw new Error("Could not locate esc() in rendered SPA script");
  }

  const context: Record<string, unknown> = {
    localStorage: { getItem: () => null, setItem: () => {} },
    document: {
      getElementById: () => null,
      body: { classList: { add: () => {}, toggle: () => {}, contains: () => false } },
      addEventListener: () => {},
    },
    location: { hash: "#/sheet" },
    encodeURIComponent,
    Number,
    String,
    Set,
    Array,
    Object,
    Date,
    Math,
    Boolean,
    activeWorkspaceTab: "signals",
    activeVisualMode: "annotated",
    activeMicrositeView: "web",
    currentZoom: 1,
    scoreClass: (s: number) => (s >= 80 ? "badge-pass" : s >= 55 ? "badge-warn" : "badge-fail"),
    $: () => null,
  };

  const vmCtx = vm.createContext(context);
  vm.runInContext(
    `${escMatch[0]}
     ${DASHBOARD_AUDIT_TABS_JS}
     ${DASHBOARD_SHEET_JS}`,
    vmCtx,
  );

  return {
    esc: vmCtx.esc as (s: unknown) => string,
    renderAuditTabContent: vmCtx.renderAuditTabContent as (id: string, report: unknown) => string,
    renderSheetRowHtml: vmCtx.renderSheetRowHtml as (row: unknown, idx: number) => string,
  };
}

describe("SPA XSS escaping (R5-01)", () => {
  it("escapes all 5 dangerous HTML characters (&, <, >, \", ') and handles null/undefined", () => {
    const { esc } = loadSpaHelpers();
    expect(esc(null)).toBe("");
    expect(esc(undefined)).toBe("");
    expect(esc(`a" onmouseover="alert(1)'<>`)).toBe(
      "a&quot; onmouseover=&quot;alert(1)&#39;&lt;&gt;",
    );
    expect(esc(`A & B < C > "D" 'E'`)).toBe(
      "A &amp; B &lt; C &gt; &quot;D&quot; &#39;E&#39;",
    );
  });

  it("prevents attribute breakout when prospect companyName/notes contain quotes in rendered sheet row", () => {
    const { renderSheetRowHtml } = loadSpaHelpers();
    const xssPayload = `Acme" onmouseover="alert(1)" data-evil="`;
    const rowHtml = renderSheetRowHtml(
      {
        lead: {
          id: "lead_1",
          registrableDomain: "acme.co.za",
          normalizedUrl: "https://acme.co.za",
          companyName: xssPayload,
          lifecycleState: "audited",
          latestHealthScore: 62,
          icpTier: "tier_1",
          ownerNotes: `Note' "onfocus="alert(2)`,
        },
        primaryContact: { fullName: `Jane" onclick="alert(3)`, email: "jane@acme.co.za" },
        latestAudit: { id: "aud_1", micrositeEnabled: true, publicSlug: "acme", micrositeViewsCount: 0 },
        outreachSummary: { openCount: 0 },
        crmOutreach: { emailStatus: "not_drafted" },
        aiCrmFields: {
          auditAccuracyPct: "95%",
          topCompetitorAndGap: `Rival" title="break`,
          primaryOutreachGoals: "",
          onlineVisibilityAndIssue: "",
          angle: "",
          topFindings: "",
        },
      },
      0,
    );

    expect(rowHtml).not.toContain(`onmouseover="alert(1)"`);
    expect(rowHtml).not.toContain(`onfocus="alert(2)`);
    expect(rowHtml).toContain(`value="Acme&quot; onmouseover=&quot;alert(1)&quot; data-evil=&quot;"`);
  });

  it("sanitizes o.quadrant CSS class tokens, escapes opportunity titles, and filters invalid brandColors", () => {
    const { renderAuditTabContent } = loadSpaHelpers();
    const html = renderAuditTabContent("aud_1", {
      v3HealthScore: {
        pillarScores: {
          speed: { label: "Speed", score: 65, effectiveWeight: 20 },
        },
      },
      decisionEngine: {
        opportunities: [
          {
            roadmapPhase: "phase_1",
            title: `Fix "CTA" <script>alert(1)</script>`,
            quadrant: `quick_win" onclick="alert(1)`,
            impactScore: 9,
            effortScore: 2,
            evidence: `Evidence 'with' "quotes"`,
          },
        ],
      },
      stage1: {
        target: { registrableDomain: "acme.co.za" },
        healthScore: { pillarScores: {} },
        modules: {
          uxCroBrand: {
            data: {
              accessibility: { totalViolations: 0, criticalCount: 0, seriousCount: 0, topViolations: [] },
              brandProfile: {
                brandColors: [
                  "#1a2b3c",
                  "#fff",
                  `#000; background-image: url(https://evil.test)`,
                  `red" onmouseover="alert(1)`,
                ],
              },
            },
          },
        },
      },
    });

    expect(html).not.toContain(`onclick="alert(1)`);
    expect(html).not.toContain(`<script>alert(1)</script>`);
    expect(html).not.toContain(`background-image:`);
    expect(html).not.toContain(`onmouseover="alert(1)`);
    expect(html).toContain(`style="background:#1a2b3c"`);
    expect(html).toContain(`style="background:#fff"`);
    expect(html).toContain(`Fix &quot;CTA&quot; &lt;script&gt;alert(1)&lt;/script&gt;`);
  });
});
