/**
 * Sequence 09 — 16-Variable Mustache Engine, 4-Stage Pre-Draft Hard Gate & Plain-Text Cold Sequence Library.
 * See docs/IMPLEMENTATION_PLAN.md (Sequence 09) and ADR-035.
 */
import { describe, expect, it } from "vitest";
import {
  renderAndValidateOutreachEmail,
  validateTemplateSyntax,
  type OutreachVariableContext,
} from "../src/outreach/pre-send-gate.js";
import {
  ALLOWED_OUTREACH_VARIABLES,
  renderMustacheTemplate,
} from "../src/outreach/template-engine.js";
import {
  buildDeterministicEmail1,
  buildDeterministicFollowUp,
} from "../src/outreach/ai-email-writer.js";

function makeFullContext(overrides: Partial<OutreachVariableContext> = {}): OutreachVariableContext {
  return {
    first_name: "Thabo",
    company_name: "MacRamos Plumbing",
    domain: "macramos.co.za",
    health_score: 48,
    archetype_label: "Paying for Clicks on a Leaky Site",
    top_finding_1: "Plug Paid Ad Spend Leak Above the Fold",
    top_finding_evidence: "Mobile load is 6.8s with no button above the fold",
    top_competitor: "drainmen.co.za",
    mobile_lcp: "6.8s",
    missing_pages_count: 6,
    dmarc_status: "missing",
    revenue_leak_summary: "Active Google Ads are landing on a 6.8s mobile page with no visible CTA",
    quick_win_fix: "Add DMARC email protection (15 mins)",
    lead_magnet_url: "https://audit.agency.co.za/r/m9k2p8x1",
    booking_link: "https://calendly.com/mosamoleleki-dev/30-minute-website-strategy-and-discovery-call",
    unsubscribe_url: "https://audit.agency.co.za/unsubscribe/tok_abc",
    ...overrides,
  };
}

describe("Seq09 — 16-Variable Mustache Engine & AST Allowlist", () => {
  it("supports all 16 canonical variables and rejects unknown variables at save time", () => {
    expect(ALLOWED_OUTREACH_VARIABLES.size).toBe(16);

    const valid = validateTemplateSyntax(
      "Quick note on {{domain}} ({{health_score}}/100)",
      "Hi {{first_name | default:\"there\"}}, {{top_finding_1}} at {{company_name}}.",
    );
    expect(valid.valid).toBe(true);
    expect(valid.unknownVariables).toEqual([]);

    const invalid = validateTemplateSyntax(
      "Hi {{first_name}}",
      "Your {{magic_fake_metric}} needs work",
    );
    expect(invalid.valid).toBe(false);
    expect(invalid.unknownVariables).toContain("magic_fake_metric");
  });

  it("renders fallback defaults cleanly and handles {{#if top_competitor}} conditionals", () => {
    const ctxNoFirst = makeFullContext({ first_name: null, top_competitor: null });
    const rendered = renderMustacheTemplate(
      "Hi {{first_name | default:\"there\"}}, {{#if top_competitor}}vs {{top_competitor}} {{/if}}see {{lead_magnet_url}}",
      ctxNoFirst,
    );
    expect(rendered.unresolvedVariables).toEqual([]);
    expect(rendered.output).toBe(
      "Hi there, see https://audit.agency.co.za/r/m9k2p8x1",
    );
  });
});

describe("Seq09 — 4-Stage Pre-Draft Hard Gate", () => {
  it("blocks draft creation when a bare variable is null/missing", () => {
    const res = renderAndValidateOutreachEmail({
      subjectTemplate: "Compare {{domain}} vs {{top_competitor}}",
      bodyTextTemplate: "Hi {{first_name | default:\"there\"}}, {{top_competitor}} is ahead.",
      context: makeFullContext({ top_competitor: null }),
      physicalPostalAddress: "12 Bree St, Cape Town, 8001",
    });

    expect(res.ok).toBe(false);
    expect(res.unresolvedVariables).toContain("top_competitor");
  });

  it("blocks residual artifacts (undefined/NaN/[[placeholder]]) and flags slop + exclamation marks", () => {
    const res = renderAndValidateOutreachEmail({
      subjectTemplate: "Quick idea for {{domain}}!",
      bodyTextTemplate: "Hi {{first_name}}, we can supercharge [[company]] today!",
      context: makeFullContext(),
      physicalPostalAddress: "12 Bree St, Cape Town, 8001",
    });

    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.includes("[["))).toBe(true);
    expect(res.lintWarnings.some((w) => /exclamation|slop|supercharge/i.test(w))).toBe(true);
  });

  it("appends compliant plain-text opt-out & postal address footer when omitted", () => {
    const res = renderAndValidateOutreachEmail({
      subjectTemplate: "{{domain}} mobile speed note",
      bodyTextTemplate: "Hi {{first_name}}, {{top_finding_evidence}}. Full teardown: {{lead_magnet_url}}",
      context: makeFullContext(),
      physicalPostalAddress: "12 Bree St, Cape Town, 8001",
    });

    expect(res.ok).toBe(true);
    expect(res.renderedText).toContain("12 Bree St, Cape Town, 8001");
    expect(res.renderedText).toContain("https://audit.agency.co.za/unsubscribe/tok_abc");
  });

  it("deterministic 2-step emails pass all 4 pre-send gates cleanly", () => {
    const ctx = makeFullContext();
    const email1 = buildDeterministicEmail1({
      domain: "macramos.co.za",
      companyName: "MacRamos Plumbing",
      firstName: "Thabo",
      topFinding: "Missing DMARC email protection",
      lcpText: "4.2s",
      senderName: "Mosa",
    });
    const followUp = buildDeterministicFollowUp({
      domain: "macramos.co.za",
      companyName: "MacRamos Plumbing",
      firstName: "Thabo",
      micrositeUrl: ctx.lead_magnet_url!,
      senderName: "Mosa",
      topFinding: "Missing DMARC email protection",
    });
    for (const tpl of [email1, followUp]) {
      const res = renderAndValidateOutreachEmail({
        subjectTemplate: tpl.subject,
        bodyTextTemplate: tpl.bodyText,
        context: ctx,
        physicalPostalAddress: "12 Bree St, Cape Town, 8001",
        requirePostalAddress: true,
        requireRealUnsubscribeUrl: true,
      });
      expect(res.ok, res.errors.join("; ")).toBe(true);
      expect(res.lintWarnings).toEqual([]);
    }
  });
});
