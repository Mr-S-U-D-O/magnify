import { DEFAULT_PROMPTS } from "../prompts/default-prompts.js";
import { loadPromptFile } from "../prompts/prompt-loader.js";
import { callGeminiJson } from "../utils/gemini-client.js";
import { recordApiUsage } from "../utils/usage-tracker.js";
import { compileDualReportCore } from "./dual-narrative-core.js";
import { buildDeterministicNarrative } from "./fallback-compiler.js";
import { applyTextGuardAndAntiHallucination } from "./text-guard.js";
import {
  CompiledReportNarrativeSchema,
  type ClientDualNarrative,
  type CompiledReportNarrative,
  type VerifiedEvidenceBundle,
} from "./types.js";

const TIMEOUT_MS = 25_000;

const CompiledReportNarrativePayloadSchema = CompiledReportNarrativeSchema.omit({
  source: true,
  modelUsed: true,
});

export interface CompileNarrativeOptions {
  noAi?: boolean;
  apiKey?: string;
  model?: string;
  onUsage?: (units: number) => Promise<void> | void;
  fetchFn?: typeof fetch;
}

export interface CompileNarrativeResult {
  narrative: CompiledReportNarrative;
  warnings: string[];
}

function resolveApiKey(explicit?: string): string {
  const raw =
    explicit ??
    (typeof process !== "undefined" ? process.env?.["GEMINI_API_KEY"] : undefined);
  return (raw ?? "").trim().replace(/^["']|["']$/g, "");
}

/**
 * Compiles a VerifiedEvidenceBundle into a strict, character-budgeted narrative
 * using Gemini (`gemini-3.5-flash-lite` by default), falling back deterministically
 * if `GEMINI_API_KEY` is unset, `--no-ai` is passed, or the API fails.
 */
export async function compileReportNarrative(
  bundle: VerifiedEvidenceBundle,
  options: CompileNarrativeOptions = {},
): Promise<CompileNarrativeResult> {
  const fallback = buildDeterministicNarrative(bundle);
  const apiKey = resolveApiKey(options.apiKey);

  if (options.noAi || !apiKey) {
    return {
      narrative: fallback,
      warnings: options.noAi
        ? ["Used deterministic fallback compiler (--no-ai)."]
        : ["GEMINI_API_KEY unset — used deterministic fallback compiler."],
    };
  }

  const systemInstruction =
    loadPromptFile("03-technical-narrative.txt") ??
    DEFAULT_PROMPTS["03-technical-narrative.txt"];

  const res = await callGeminiJson({
    apiKey,
    model: options.model,
    systemInstruction,
    prompt: `Compile the 2-page executive audit narrative from this verified telemetry JSON:\n${JSON.stringify(bundle)}`,
    schema: CompiledReportNarrativePayloadSchema,
    temperature: 0.2,
    timeoutMs: TIMEOUT_MS,
    fetchFn: options.fetchFn,
    onUsage: options.onUsage ?? (() => recordApiUsage("geminiCalls", 1).then(() => undefined)),
  });

  if (!res.ok) {
    return {
      narrative: fallback,
      warnings: [`Gemini fallback triggered: ${res.error}`],
    };
  }

  return applyTextGuardAndAntiHallucination(
    {
      ...res.data,
      source: "gemini",
      modelUsed: res.model,
    },
    fallback,
  );
}

export async function compileDualReportNarrative(
  bundle: VerifiedEvidenceBundle,
  options: CompileNarrativeOptions = {},
): Promise<{ narrative: ClientDualNarrative; warnings: string[] }> {
  const systemInstruction =
    loadPromptFile("04-client-dual-narrative.txt") ??
    DEFAULT_PROMPTS["04-client-dual-narrative.txt"];

  return compileDualReportCore(bundle, {
    noAi: options.noAi,
    apiKey: resolveApiKey(options.apiKey),
    model: options.model,
    systemInstruction,
    fetchFn: options.fetchFn,
    onUsage: options.onUsage ?? (() => recordApiUsage("geminiCalls", 1).then(() => undefined)),
  });
}
