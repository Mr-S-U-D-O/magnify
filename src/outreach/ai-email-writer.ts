import { DEFAULT_PROMPTS, interpolatePrompt } from "../prompts/default-prompts.js";
import { lintAndCleanClientCopy } from "../synthesis/client-copy-linter.js";
import { callGeminiJson, OutreachEmailPairSchema } from "../utils/gemini-client.js";

export interface EmailWriterReportContext {
  stage1?: {
    modules?: {
      pagespeed?: {
        data?: { mobile?: { vitals?: { lcpDisplay?: string | null } } | null } | null;
      };
    };
  };
  decisionEngine?: { primaryOutreachHook?: string | null };
  stage4?: {
    dualNarrative?: {
      brief?: { topThreeFixes?: Array<{ title?: string }> };
    };
  };
}

export interface GeneratedOutreachEmail {
  subject: string;
  bodyText: string;
  usedAi: boolean;
}

const CALL_PITCH_RE =
  /\b(?:short\s+call|quick\s+call|hop\s+on\s+a\s+call|book\s+a\s+call|schedule\s+a\s+call|15[-\s]?min(?:ute)?\s+call|30[-\s]?min(?:ute)?\s+call|calendar\s+link|zoom\s+call|discovery\s+call)\b/i;

const URL_RE = /(?:https?:\/\/|www\.)\S+/i;

const HALLUCINATED_METRIC_PATTERNS: RegExp[] = [
  /\b\d[\d,]*\s+(monthly\s+)?(searches|visitors|clicks|backlinks)\b/i,
  /[$R£€]\s*\d[\d,]*/i,
  /\b\d+(?:\.\d+)?%\s+(?:more|increase|lift|boost|higher|conversion|traffic|leads|revenue)\b/i,
];

const INTERNAL_JARGON_PATTERNS: RegExp[] = [
  /\bbrowserRecon\b/i,
  /\bStage\s+[1-4]\b/i,
  /\bPage-Gap\s+Diff\b/i,
  /\bCrUX\s+404\b/i,
  /\bOpen\s+PageRank\s+decimal\b/i,
  /\bSERP\s+API\b/i,
];

function containsHallucinatedMetric(text: string): boolean {
  return HALLUCINATED_METRIC_PATTERNS.some((re) => re.test(text));
}

function containsInternalJargon(text: string): boolean {
  return INTERNAL_JARGON_PATTERNS.some((re) => re.test(text));
}

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function buildDeterministicEmail1(input: {
  domain: string;
  companyName: string;
  firstName: string | null;
  topFinding: string;
  lcpText: string | null;
  senderName: string;
}): GeneratedOutreachEmail {
  const greeting = input.firstName ? `Hi ${input.firstName},` : `Hi ${input.companyName} team,`;
  const metricLine = input.lcpText
    ? `I ran a quick technical check on ${input.domain} and noticed ${input.topFinding.toLowerCase()} (mobile load is around ${input.lcpText}).`
    : `I ran a quick technical check on ${input.domain} and spotted a clear quick win around ${input.topFinding.toLowerCase()}.`;

  const rawBody = [
    greeting,
    "",
    metricLine,
    "",
    "I put together a 2-page Executive Brief PDF showing what is happening and the top 3 fixes (attached).",
    "",
    "Would you like me to reply with the full interactive dossier?",
    "",
    `Best,\n${input.senderName}`,
  ].join("\n");

  return {
    subject: `Quick 2-page audit for ${input.domain}`,
    bodyText: lintAndCleanClientCopy(rawBody.replace(/\n/g, " \n "), { allowTrailingPeriod: true })
      .cleaned.replace(/ \n /g, "\n")
      .replace(/\n /g, "\n")
      .replace(/ \n/g, "\n"),
    usedAi: false,
  };
}

function buildDeterministicFollowUp(input: {
  domain: string;
  companyName: string;
  firstName: string | null;
  micrositeUrl: string;
  senderName: string;
}): GeneratedOutreachEmail {
  const greeting = input.firstName ? `Hi ${input.firstName},` : `Hi ${input.companyName} team,`;
  const body = [
    greeting,
    "",
    "Thanks for getting back to me.",
    "",
    `I put together an interactive breakdown page for ${input.domain} with your copy-paste quick-win fixes, competitor comparison, and the full report here:`,
    input.micrositeUrl,
    "",
    "If you'd like to walk through it together, you can also book a 30-minute slot right from that page.",
    "",
    `Best,\n${input.senderName}`,
  ].join("\n");

  return {
    subject: `Re: ${input.domain} — full breakdown & quick-win fixes`,
    bodyText: body,
    usedAi: false,
  };
}

export async function generateOutreachEmailPair(input: {
  mode: "email1_brief" | "followup_microsite";
  domain: string;
  companyName: string;
  firstName: string | null;
  micrositeUrl: string;
  senderName: string;
  senderAgency: string;
  report?: EmailWriterReportContext | null;
  instructions?: string;
  currentDraft?: { subject?: string; bodyText?: string };
  promptTemplate?: string | null;
  apiKey?: string;
  model?: string;
  onUsage?: (units: number) => Promise<void> | void;
  fetchFn?: typeof fetch;
}): Promise<GeneratedOutreachEmail> {
  const dualBrief = input.report?.stage4?.dualNarrative?.brief;
  const topFix = dualBrief?.topThreeFixes?.[0];
  const topFinding =
    topFix?.title ??
    input.report?.decisionEngine?.primaryOutreachHook ??
    "mobile page speed and email authentication";
  const lcp = input.report?.stage1?.modules?.pagespeed?.data?.mobile?.vitals?.lcpDisplay ?? null;

  const fallback =
    input.mode === "email1_brief"
      ? buildDeterministicEmail1({
          domain: input.domain,
          companyName: input.companyName,
          firstName: input.firstName,
          topFinding,
          lcpText: lcp,
          senderName: input.senderName,
        })
      : buildDeterministicFollowUp({
          domain: input.domain,
          companyName: input.companyName,
          firstName: input.firstName,
          micrositeUrl: input.micrositeUrl,
          senderName: input.senderName,
        });

  const envApiKey =
    typeof process !== "undefined" ? process.env?.["GEMINI_API_KEY"] : undefined;
  const rawKey = "apiKey" in input ? input.apiKey : envApiKey;
  const apiKey = (rawKey ?? "").trim().replace(/^["']|["']$/g, "");
  if (!apiKey) return fallback;

  const redraftBlock = input.instructions?.trim()
    ? `\n\nOperator Redraft Instructions (MUST follow carefully): ${input.instructions.trim()}${
        input.currentDraft?.bodyText
          ? `\nCurrent Draft Subject: ${input.currentDraft.subject ?? ""}\nCurrent Draft Body:\n${input.currentDraft.bodyText}`
          : ""
      }`
    : "";

  const defaultTemplate =
    input.mode === "email1_brief"
      ? DEFAULT_PROMPTS["05-outreach-email1.txt"]
      : DEFAULT_PROMPTS["06-outreach-followup.txt"];

  const rawTpl = input.promptTemplate?.trim() || defaultTemplate;
  const prompt = interpolatePrompt(rawTpl, {
    recipient: input.firstName ?? input.companyName,
    domain: input.domain,
    topFinding,
    lcpNote: lcp ? ` (mobile LCP: ${lcp})` : "",
    micrositeUrl: input.micrositeUrl,
    senderName: input.senderName,
    redraftBlock,
  });

  const res = await callGeminiJson({
    apiKey,
    model: input.model,
    prompt,
    schema: OutreachEmailPairSchema,
    temperature: 0.35,
    timeoutMs: 12_000,
    fetchFn: input.fetchFn,
    onUsage: input.onUsage,
  });

  if (!res.ok) return fallback;

  const rawSubject = res.data.subject.trim();
  const rawBody = res.data.bodyText.trim();
  if (!rawSubject || !rawBody) return fallback;

  const subjLint = lintAndCleanClientCopy(rawSubject, { allowTrailingPeriod: false });
  if (subjLint.slopHits.length > 0) return fallback;

  const cleanedLines: string[] = [];
  for (const line of rawBody.split(/\r?\n/)) {
    if (line.includes(input.micrositeUrl)) {
      const trimmedLine = line.trim();
      if (trimmedLine === input.micrositeUrl) {
        cleanedLines.push(trimmedLine);
      } else {
        const before = trimmedLine.replace(input.micrositeUrl, "").trim();
        if (before) {
          const beforeLint = lintAndCleanClientCopy(before, { allowTrailingPeriod: true });
          if (beforeLint.slopHits.length > 0) return fallback;
          cleanedLines.push(beforeLint.cleaned);
        }
        cleanedLines.push(input.micrositeUrl);
      }
    } else if (!line.trim()) {
      cleanedLines.push("");
    } else {
      const lineLint = lintAndCleanClientCopy(line, { allowTrailingPeriod: true });
      if (lineLint.slopHits.length > 0) return fallback;
      cleanedLines.push(lineLint.cleaned);
    }
  }

  const cleanSubj = subjLint.cleaned;
  const cleanBody = cleanedLines.join("\n").trim();

  if (
    containsHallucinatedMetric(cleanSubj) ||
    containsHallucinatedMetric(cleanBody) ||
    containsInternalJargon(cleanSubj) ||
    containsInternalJargon(cleanBody)
  ) {
    return fallback;
  }

  if (input.mode === "email1_brief") {
    if (countWords(cleanBody) > 110) return fallback;
    if (URL_RE.test(cleanBody)) return fallback;
    if (CALL_PITCH_RE.test(cleanBody)) return fallback;
  } else {
    const hasStandaloneUrlLine = cleanBody
      .split(/\r?\n/)
      .some((l) => l.trim() === input.micrositeUrl);
    if (!hasStandaloneUrlLine) return fallback;
  }

  return { subject: cleanSubj, bodyText: cleanBody, usedAi: true };
}
