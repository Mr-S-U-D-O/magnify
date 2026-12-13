import { fetchWithTimeout } from "../utils/http.js";
import { buildDeterministicNarrative } from "./fallback-compiler.js";
import { applyTextGuardAndAntiHallucination } from "./text-guard.js";
import {
  CompiledReportNarrativeSchema,
  type CompiledReportNarrative,
  type VerifiedEvidenceBundle,
} from "./types.js";

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const TIMEOUT_MS = 25_000;
const RETRY_DELAYS_MS = [1500, 4000];

const SYSTEM_PROMPT = `You are a senior technical SEO and web performance engineer writing an executive audit report for a busy business owner and their web developer.

STRICT ACCURACY & ANTI-HALLUCINATION RULES:
1. Cite ONLY metrics, URLs, filenames, headers, and competitor paths explicitly present in the provided verifiedFacts JSON.
2. NEVER mention, speculate about, or claim anything listed in unavailableSignals as "missing" or "broken".
3. NEVER invent monthly search volumes, visitor counts, click numbers, backlink counts, or dollar/rand revenue estimates.
4. Zero sales pitch, zero outreach language, zero fluff.
5. Output ONLY valid JSON matching the exact schema below:
{
  "headline": "string (max 78 chars)",
  "executiveVerdict": "string (2 crisp plain-English sentences, max 250 chars)",
  "biggestCompetitiveGap": "string (1 concrete competitor comparison takeaway, max 165 chars)",
  "quickSummaryBullets": ["string (max 95 chars)", "string (max 95 chars)", "string (max 95 chars)"],
  "priorityFixes": [
    {
      "id": "fix-1",
      "priority": "CRITICAL" | "HIGH" | "QUICK_WIN",
      "effort": "string (e.g. 15 mins, 1-2 hours, Half day, max 20 chars)",
      "category": "Speed" | "SEO & Pages" | "Security & Email" | "AI Visibility" | "Technical",
      "title": "string (max 68 chars)",
      "verifiedEvidence": "string (cite exact numbers/URLs/headers from verifiedFacts, max 155 chars)",
      "businessImpact": "string (plain business impact, zero invented $ or traffic, max 135 chars)",
      "steps": ["string (max 125 chars)", "string (max 125 chars)", "string (max 125 chars)"],
      "copyPasteSnippet": "optional string (exact DNS TXT / header / schema snippet, max 190 chars)"
    }
  ]
}
Strictly provide exactly 4 items in priorityFixes sorted CRITICAL -> HIGH -> QUICK_WIN.
If DMARC is missing or monitoring_only and recommendedDmarcRecord is provided, include it in copyPasteSnippet.
If PageSpeed topCulprits exist, cite the exact audit title and offending asset filename/savings.
If missingMoneyPages exist, cite exact missing topic(s) and competitor path(s).`;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface GeminiGenerateResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
}

export interface CompileNarrativeResult {
  narrative: CompiledReportNarrative;
  warnings: string[];
}

/**
 * Compiles a VerifiedEvidenceBundle into a strict, character-budgeted narrative
 * using Gemini (`gemini-3.5-flash-lite` by default), falling back deterministically
 * if `GEMINI_API_KEY` is unset, `--no-ai` is passed, or the API fails.
 */
export async function compileReportNarrative(
  bundle: VerifiedEvidenceBundle,
  options: { noAi?: boolean } = {},
): Promise<CompileNarrativeResult> {
  const fallback = buildDeterministicNarrative(bundle);
  const apiKey = process.env["GEMINI_API_KEY"]?.trim().replace(/^["']|["']$/g, "");

  if (options.noAi || !apiKey) {
    return {
      narrative: fallback,
      warnings: options.noAi
        ? ["Used deterministic fallback compiler (--no-ai)."]
        : ["GEMINI_API_KEY unset — used deterministic fallback compiler."],
    };
  }

  const model = process.env["GEMINI_MODEL"]?.trim() || DEFAULT_GEMINI_MODEL;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model,
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const payload = {
    systemInstruction: {
      parts: [{ text: SYSTEM_PROMPT }],
    },
    contents: [
      {
        role: "user",
        parts: [
          {
            text: `Compile the 2-page executive audit narrative from this verified telemetry JSON:\n${JSON.stringify(bundle)}`,
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: "application/json",
    },
  };

  let lastError = "Unknown Gemini error";
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      const res = await fetchWithTimeout(
        endpoint,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
        TIMEOUT_MS,
      );

      if ((res.status === 429 || res.status === 503) && attempt < RETRY_DELAYS_MS.length) {
        await sleep(RETRY_DELAYS_MS[attempt]!);
        continue;
      }

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        lastError = `Gemini API returned HTTP ${res.status}: ${errBody.slice(0, 160)}`;
        break;
      }

      const json = (await res.json()) as GeminiGenerateResponse;
      const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) {
        lastError = "Gemini response contained no text";
        break;
      }

      const parsedJson = JSON.parse(rawText) as Record<string, unknown>;
      const validated = CompiledReportNarrativeSchema.safeParse({
        ...parsedJson,
        source: "gemini",
        modelUsed: model,
      });

      if (!validated.success) {
        lastError = `Gemini JSON failed schema validation: ${validated.error.issues[0]?.message ?? "invalid"}`;
        break;
      }

      return applyTextGuardAndAntiHallucination(validated.data, fallback);
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (attempt < RETRY_DELAYS_MS.length) {
        await sleep(RETRY_DELAYS_MS[attempt]!);
      }
    }
  }

  return {
    narrative: fallback,
    warnings: [`Gemini fallback triggered: ${lastError}`],
  };
}
