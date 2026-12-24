import { resolveEffectiveSpeedProfile } from "../analysis/speed-waterfall.js";
import { DEFAULT_PROMPTS, interpolatePrompt } from "../prompts/default-prompts.js";
import { lintAndCleanClientCopy } from "../synthesis/client-copy-linter.js";
import {
  containsHallucinatedMetric,
  containsInternalJargon,
} from "../synthesis/guard-patterns.js";
import { callGeminiJson, OutreachEmailPairSchema } from "../utils/gemini-client.js";

export interface EmailWriterReportContext {
  stage1?: {
    locationResolution?: {
      suburb?: string | null;
      metro?: string | null;
      city?: string | null;
    };
    modules?: {
      pagespeed?: {
        status?: string;
        data?: {
          mobile?: { scores?: { performance?: number | null }; vitals?: { lcpMs?: number | null; lcpDisplay?: string | null; cls?: number | null }; topCulprits?: Array<{ title: string; topAsset: string | null; overallSavingsMs: number | null; wastedBytes: number | null }> } | null;
          desktop?: { scores?: { performance?: number | null } } | null;
        } | null;
      };
      crux?: {
        status?: string;
        data?: { lcp: { p75: number | null; rating: string }; inp: { p75: number | null; rating: string }; cls: { p75: number | null; rating: string }; trend6Months: string } | null;
      };
      browserRecon?: {
        status?: string;
        data?: {
          perfTiming?: {
            ttfbMs: number | null;
            domContentLoadedMs: number | null;
            loadEventMs: number | null;
            measuredLcpMs: number | null;
            totalTransferKb: number | null;
            imageTransferKb: number | null;
            topHeavyAssets: Array<{ url: string; resourceType: string; sizeKb: number }>;
          };
        } | null;
      };
    };
  };
  stage2?: {
    query?: { primaryQuery?: string | null; city?: string | null };
  };
  stage3?: {
    matrix?: Array<{ domain: string; role: string; googleRank: number | null }>;
  };
  decisionEngine?: {
    primaryOutreachHook?: string | null;
    opportunities?: Array<{
      id: string;
      title: string;
      commercialTier?: 1 | 2 | 3;
      painConsequence?: string;
    }>;
  };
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

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

const ROBOTIC_OUTREACH_BANNED_RE =
  /\b(?:while reviewing public dns|executive brief|interactive dossier|full dossier|mdn observatory|open pagerank|wcag|core web vitals|i hope this email finds you well|i recently came across your website|just reaching out)\b/i;

const DMARC_JARGON_RE = /\b(?:dmarc|spf|dkim|spoofing)\b/i;

export function lintOutreachEmailCopy(
  text: string,
  hasTier1Leaks: boolean,
): { ok: boolean; reason?: string } {
  if (ROBOTIC_OUTREACH_BANNED_RE.test(text)) {
    return { ok: false, reason: "Robotic opener or internal jargon detected" };
  }
  if (hasTier1Leaks && DMARC_JARGON_RE.test(text)) {
    return { ok: false, reason: "DMARC/DNS jargon blocked when Tier-1 leaks exist" };
  }
  return { ok: true };
}

export function buildDeterministicEmail1(input: {
  domain: string;
  companyName: string;
  firstName: string | null;
  topFinding: string;
  lcpText: string | null;
  senderName: string;
  targetQuery?: string | null;
  topRivalDomain?: string | null;
  suburbOrCity?: string | null;
}): GeneratedOutreachEmail {
  const greeting = input.firstName ? `Hi ${input.firstName},` : `Hi ${input.companyName} team,`;
  const cleanFinding = input.topFinding.trim().replace(/\.+$/, "");
  const queryClause = input.targetQuery
    ? `When local customers search "${input.targetQuery}" on Google, `
    : `Looking at ${input.domain} from a local buyer's perspective, `;
  const rivalClause = input.topRivalDomain
    ? `${input.topRivalDomain} is showing up ahead while `
    : "";
  const speedClause = input.lcpText ? ` (and mobile takes ${input.lcpText} to load)` : "";

  const metricLine = `${queryClause}${rivalClause}${cleanFinding.charAt(0).toLowerCase() + cleanFinding.slice(1)}${speedClause}.`;

  const rawBody = [
    greeting,
    "",
    metricLine,
    "",
    "I put together a short 2-page PDF showing the exact gaps and what fixing them changes, and attached it here.",
    "",
    "Want me to reply with the full breakdown and the step-by-step fixes?",
    "",
    `Best,\n${input.senderName}`,
  ].join("\n");

  const subject = input.suburbOrCity
    ? `Quick note on ${input.domain} in ${input.suburbOrCity.split(",")[0]?.trim()}`
    : `Quick note on ${input.domain}`;

  return {
    subject,
    bodyText: lintAndCleanClientCopy(rawBody.replace(/\n/g, " \n "), { allowTrailingPeriod: true })
      .cleaned.replace(/ \n /g, "\n")
      .replace(/\n /g, "\n")
      .replace(/ \n/g, "\n"),
    usedAi: false,
  };
}

export function buildDeterministicFollowUp(input: {
  domain: string;
  companyName: string;
  firstName: string | null;
  micrositeUrl: string;
  senderName: string;
  topFinding?: string | null;
}): GeneratedOutreachEmail {
  const greeting = input.firstName ? `Hi ${input.firstName},` : `Hi ${input.companyName} team,`;
  const findingClause = input.topFinding?.trim()
    ? ` covering ${input.topFinding.trim().toLowerCase()}`
    : "";
  const intro = lintAndCleanClientCopy(
    `I put together an interactive breakdown page for ${input.domain}${findingClause} with your copy-paste quick-win fixes, competitor comparison, and the full report here:`,
    { allowTrailingPeriod: true },
  ).cleaned;
  const outro = lintAndCleanClientCopy(
    "If you'd like to walk through it together, you can also book a 30-minute slot right from that page.",
    { allowTrailingPeriod: true },
  ).cleaned;

  const body = [
    greeting,
    "",
    "Thanks for getting back to me.",
    "",
    intro,
    input.micrositeUrl,
    "",
    outro,
    "",
    `Best,\n${input.senderName}`,
  ].join("\n");

  const subject = lintAndCleanClientCopy(`Re: ${input.domain} — full breakdown & quick-win fixes`, {
    allowTrailingPeriod: false,
  }).cleaned;

  return {
    subject,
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
  const opps = input.report?.decisionEngine?.opportunities ?? [];
  const tier1Opp = opps.find((o) => o.commercialTier === 1) ?? opps[0];
  const hasTier1Leaks = opps.some((o) => o.commercialTier === 1);
  const topFix = dualBrief?.topThreeFixes?.[0];
  const topFinding =
    tier1Opp?.painConsequence ??
    tier1Opp?.title ??
    input.report?.decisionEngine?.primaryOutreachHook ??
    topFix?.title ??
    "local search visibility and mobile conversion gaps";
  const mods = input.report?.stage1?.modules;
  const effectiveSpeed =
    mods?.crux && mods?.pagespeed && mods?.browserRecon
      ? resolveEffectiveSpeedProfile({
          crux: mods.crux as NonNullable<Parameters<typeof resolveEffectiveSpeedProfile>[0]>["crux"],
          pagespeed: mods.pagespeed as NonNullable<Parameters<typeof resolveEffectiveSpeedProfile>[0]>["pagespeed"],
          browserRecon: mods.browserRecon as NonNullable<Parameters<typeof resolveEffectiveSpeedProfile>[0]>["browserRecon"],
        })
      : null;
  const lcp =
    effectiveSpeed && effectiveSpeed.mobileLcpDisplay !== "N/A"
      ? effectiveSpeed.mobileLcpDisplay
      : mods?.pagespeed?.data?.mobile?.vitals?.lcpDisplay ?? null;
  const targetQuery = input.report?.stage2?.query?.primaryQuery ?? null;
  const topRivalDomain =
    input.report?.stage3?.matrix?.find((r) => r.role === "competitor")?.domain ?? null;
  const suburbOrCity =
    input.report?.stage1?.locationResolution?.suburb ??
    input.report?.stage1?.locationResolution?.metro ??
    input.report?.stage2?.query?.city ??
    null;

  const fallback =
    input.mode === "email1_brief"
      ? buildDeterministicEmail1({
          domain: input.domain,
          companyName: input.companyName,
          firstName: input.firstName,
          topFinding,
          lcpText: lcp,
          senderName: input.senderName,
          targetQuery,
          topRivalDomain,
          suburbOrCity,
        })
      : buildDeterministicFollowUp({
          domain: input.domain,
          companyName: input.companyName,
          firstName: input.firstName,
          micrositeUrl: input.micrositeUrl,
          senderName: input.senderName,
          topFinding,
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
    containsInternalJargon(cleanBody) ||
    !lintOutreachEmailCopy(cleanSubj, hasTier1Leaks).ok ||
    !lintOutreachEmailCopy(cleanBody, hasTier1Leaks).ok
  ) {
    return fallback;
  }

  if (input.mode === "email1_brief") {
    if (countWords(cleanBody) > 115) return fallback;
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
