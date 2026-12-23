import {
  containsHallucinatedMetric,
  containsInternalJargon,
} from "../synthesis/guard-patterns.js";
import { lintAndCleanClientCopy } from "../synthesis/client-copy-linter.js";
import {
  ALLOWED_OUTREACH_VARIABLES,
  extractTemplateVariables,
  findTemplateSyntaxErrors,
  renderMustacheTemplate,
  type OutreachVariableContext,
  type OutreachVariableName,
} from "./template-engine.js";

export type { OutreachVariableContext };

export interface TemplateSyntaxValidation {
  valid: boolean;
  variablesUsed: string[];
  unknownVariables: string[];
  syntaxErrors: string[];
}

export function validateTemplateSyntax(
  subjectTemplate: string,
  bodyTextTemplate: string,
): TemplateSyntaxValidation {
  const vars = Array.from(
    new Set([
      ...extractTemplateVariables(subjectTemplate),
      ...extractTemplateVariables(bodyTextTemplate),
    ]),
  );
  const unknownVariables = vars.filter(
    (v) => !ALLOWED_OUTREACH_VARIABLES.has(v as OutreachVariableName),
  );
  const syntaxErrors = Array.from(
    new Set([
      ...findTemplateSyntaxErrors(subjectTemplate),
      ...findTemplateSyntaxErrors(bodyTextTemplate),
    ]),
  );
  return {
    valid: unknownVariables.length === 0 && syntaxErrors.length === 0,
    variablesUsed: vars,
    unknownVariables,
    syntaxErrors,
  };
}

export interface PreSendGateResult {
  ok: boolean;
  renderedSubject: string;
  renderedText: string;
  unresolvedVariables: string[];
  unknownVariables: string[];
  errors: string[];
  lintWarnings: string[];
}

const ARTIFACT_SCAN_RE = /\{\{\s*[^}]+\s*\}\}|\[\[|\]\]|\bundefined\b|\bNaN\b|\bnull\b/i;

export function renderAndValidateOutreachEmail(input: {
  subjectTemplate: string;
  bodyTextTemplate: string;
  context: OutreachVariableContext;
  physicalPostalAddress: string;
  requirePostalAddress?: boolean;
  requireRealUnsubscribeUrl?: boolean;
}): PreSendGateResult {
  const errors: string[] = [];
  const lintWarnings: string[] = [];

  if (input.requirePostalAddress && input.physicalPostalAddress.trim().length < 8) {
    errors.push(
      "Physical postal address (>= 8 chars) is required in Settings before creating Gmail drafts.",
    );
  }

  const requireRealUnsub = input.requireRealUnsubscribeUrl ?? true;
  const rawUnsub = input.context.unsubscribe_url?.trim() ?? "";
  if (requireRealUnsub) {
    if (!rawUnsub || /\/unsubscribe\/preview\b/i.test(rawUnsub) || !/^https?:\/\//i.test(rawUnsub)) {
      errors.push("A valid signed unsubscribe URL is required before creating Gmail drafts.");
    }
  }

  // Stage 1: AST Allowlist & Directive Syntax
  const syntax = validateTemplateSyntax(input.subjectTemplate, input.bodyTextTemplate);
  if (syntax.unknownVariables.length > 0) {
    errors.push(`Unknown template variable(s): ${syntax.unknownVariables.join(", ")}`);
  }
  if (syntax.syntaxErrors.length > 0) {
    errors.push(...syntax.syntaxErrors);
  }

  // Stage 2: Runtime Resolution & Null-Safety
  const subRes = renderMustacheTemplate(input.subjectTemplate, input.context);
  const bodyRes = renderMustacheTemplate(input.bodyTextTemplate, input.context);
  const unresolvedVariables = Array.from(
    new Set([...subRes.unresolvedVariables, ...bodyRes.unresolvedVariables]),
  );
  if (unresolvedVariables.length > 0) {
    errors.push(`Unresolved variable(s): ${unresolvedVariables.join(", ")}`);
  }

  let renderedText = bodyRes.output;
  const unsubUrl = input.context.unsubscribe_url?.trim();
  if (unsubUrl && !renderedText.includes(unsubUrl)) {
    renderedText += `\n\n---\nIf you would prefer I not reach out again, reply "no thanks" or opt out here: ${unsubUrl}`;
  }
  const addr = input.physicalPostalAddress.trim();
  if (addr && !renderedText.includes(addr)) {
    renderedText += `\n${addr}`;
  }

  const renderedSubject = subRes.output;

  // Stage 3: Post-Render Artifact & Token Integrity Scan
  const subArtifact = renderedSubject.match(ARTIFACT_SCAN_RE);
  const bodyArtifact = renderedText.match(ARTIFACT_SCAN_RE);
  if (subArtifact || bodyArtifact) {
    errors.push(
      `Rendered copy contains unresolved token or artifact placeholder: "${(subArtifact ?? bodyArtifact)![0]}"`,
    );
  }

  // Stage 4: Anti-Slop, Hallucination & Cold-Email Linter
  if (
    containsHallucinatedMetric(renderedSubject) ||
    containsHallucinatedMetric(renderedText) ||
    containsInternalJargon(renderedSubject) ||
    containsInternalJargon(renderedText)
  ) {
    lintWarnings.push("Unverified metric or internal audit jargon detected in rendered copy");
  }
  const subLint = lintAndCleanClientCopy(renderedSubject, { allowTrailingPeriod: false });
  const bodyLint = lintAndCleanClientCopy(renderedText, { allowTrailingPeriod: true });
  for (const hit of [...subLint.slopHits, ...bodyLint.slopHits]) {
    lintWarnings.push(`Banned AI slop word detected: "${hit}"`);
  }
  if (renderedSubject.includes("!") || renderedText.includes("!")) {
    lintWarnings.push("Exclamation mark detected (not permitted in editorial cold outreach)");
  }
  const wordCount = renderedText.split(/\s+/).filter(Boolean).length;
  if (wordCount > 175) {
    lintWarnings.push(`Body is ${wordCount} words (recommended <= 150 words for cold outreach)`);
  }

  return {
    ok: errors.length === 0,
    renderedSubject,
    renderedText,
    unresolvedVariables,
    unknownVariables: syntax.unknownVariables,
    errors,
    lintWarnings,
  };
}
