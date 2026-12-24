import { DEFAULT_PROMPTS } from "../prompts/default-prompts.js";
import { callGeminiJson } from "../utils/gemini-client.js";
import { buildDeterministicDualNarrative } from "./fallback-compiler.js";
import { applyDualTextGuardAndAntiHallucination } from "./text-guard.js";
import {
  ClientDualNarrativeSchema,
  type ClientDualNarrative,
  type ClientFixCard,
  type VerifiedEvidenceBundle,
} from "./types.js";

const TIMEOUT_MS = 25_000;

export interface DualNarrativeCoreOptions {
  noAi?: boolean;
  apiKey?: string;
  model?: string;
  systemInstruction?: string;
  onUsage?: (units: number) => Promise<void> | void;
  fetchFn?: typeof fetch;
}

export async function compileDualReportCore(
  bundle: VerifiedEvidenceBundle,
  options: DualNarrativeCoreOptions = {},
): Promise<{ narrative: ClientDualNarrative; warnings: string[] }> {
  const fallback = buildDeterministicDualNarrative(bundle);
  if (options.noAi) {
    return {
      narrative: fallback,
      warnings: ["Dual AI synthesis skipped (--no-ai); used deterministic client-facing fallback."],
    };
  }

  const apiKey = (options.apiKey ?? "").trim().replace(/^["']|["']$/g, "");
  if (!apiKey) {
    return {
      narrative: fallback,
      warnings: ["GEMINI_API_KEY unset; used deterministic client-facing fallback."],
    };
  }

  const systemInstruction =
    options.systemInstruction ?? DEFAULT_PROMPTS["04-client-dual-narrative.txt"];

  const res = await callGeminiJson({
    apiKey,
    model: options.model,
    systemInstruction,
    prompt: `Compile the client-facing Dual Narrative (2-page Brief + 8-page Dossier) from this verified telemetry JSON:\n${JSON.stringify(bundle)}`,
    schema: ClientDualNarrativeSchema,
    temperature: 0.2,
    timeoutMs: TIMEOUT_MS,
    fetchFn: options.fetchFn,
    onUsage: options.onUsage,
  });

  if (!res.ok) {
    return {
      narrative: fallback,
      warnings: [`Gemini dual fallback triggered: ${res.error}`],
    };
  }

  const normalizeCard = (c: (typeof res.data.brief.topThreeFixes)[number]): ClientFixCard => ({
    ...c,
    whyItHurts: c.whyItHurts ?? undefined,
    whatFixingMeans: c.whatFixingMeans ?? undefined,
    copyPasteSnippet: c.copyPasteSnippet ?? undefined,
  });

  const hasTier1 = Boolean(
    bundle.v3?.decisionEngine?.opportunities.some((o) => o.commercialTier === 1),
  );
  const dmarcInHeadline = /\b(?:dmarc|spf|dns)\b/i.test(res.data.brief.coverHeadline);
  const dmarcInFix1 = /\b(?:dmarc|spf|dns)\b/i.test(res.data.brief.topThreeFixes[0]?.title ?? "");

  const candidate: ClientDualNarrative = {
    source: "gemini",
    modelUsed: res.model,
    brief: {
      ...res.data.brief,
      coverHeadline:
        hasTier1 && dmarcInHeadline ? fallback.brief.coverHeadline : res.data.brief.coverHeadline,
      topThreeFixes:
        hasTier1 && dmarcInFix1
          ? fallback.brief.topThreeFixes
          : res.data.brief.topThreeFixes.map(normalizeCard),
    },
    dossier: {
      ...res.data.dossier,
      roadmapFixes: res.data.dossier.roadmapFixes.map(normalizeCard),
    },
  };

  return applyDualTextGuardAndAntiHallucination(candidate, fallback);
}
