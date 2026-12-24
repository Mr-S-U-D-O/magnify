/**
 * Edge-safe, resilient Gemini JSON caller.
 * Zero `node:*`, `cache.ts`, or `usage-tracker.ts` imports so Cloudflare Workers and
 * Node.js share identical JSON parsing, fence stripping, Zod validation, and 429/503 retries.
 */
import { z } from "zod";
import { edgeFetchWithTimeout } from "./edge-fetch.js";

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
export const FALLBACK_GEMINI_MODELS = ["gemini-2.5-flash", "gemini-2.5-flash-lite"] as const;
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_RETRY_DELAYS_MS = [600];

export const OutreachEmailPairSchema = z.object({
  subject: z.string().min(1),
  bodyText: z.string().min(1),
});
export type OutreachEmailPairOutput = z.infer<typeof OutreachEmailPairSchema>;

export interface GeminiJsonCallOptions<T> {
  apiKey?: string;
  model?: string;
  prompt: string;
  systemInstruction?: string;
  schema: z.ZodType<T>;
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  onUsage?: (units: number) => Promise<void> | void;
  retryDelaysMs?: number[];
}

export type GeminiJsonCallResult<T> =
  | { ok: true; data: T; model: string; rawText: string }
  | { ok: false; error: string; status?: number; model: string };

interface GeminiGenerateResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeSecret(raw: string | undefined): string {
  return (raw ?? "").trim().replace(/^["']|["']$/g, "");
}

function redactKey(text: string, apiKey: string): string {
  let out = text.replace(/([?&]key=)[^&\s"']+/gi, "$1[REDACTED]");
  if (apiKey.length >= 6 && out.includes(apiKey)) {
    out = out.split(apiKey).join("[REDACTED]");
  }
  return out;
}

/**
 * Strips accidental markdown ```json ... ``` fences before JSON.parse.
 */
export function stripMarkdownJsonFences(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return trimmed;

  // Handle a fenced block wrapped around the payload (with or without `json` tag)
  const fullFence = trimmed.match(/^```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?\s*```$/i);
  if (fullFence?.[1] !== undefined) {
    return fullFence[1].trim();
  }

  // Handle prose + fenced JSON block
  const innerFence = trimmed.match(/```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?\s*```/i);
  if (innerFence?.[1] !== undefined) {
    return innerFence[1].trim();
  }

  return trimmed;
}

/**
 * Executes a Gemini `generateContent` JSON request with markdown-fence stripping,
 * Zod schema validation, bounded 429/503 retries, and consistent `onUsage(1)` tracking.
 */
export async function callGeminiJson<T>(
  options: GeminiJsonCallOptions<T>,
): Promise<GeminiJsonCallResult<T>> {
  const envApiKey =
    typeof process !== "undefined" ? process.env?.["GEMINI_API_KEY"] : undefined;
  const envModel =
    typeof process !== "undefined" ? process.env?.["GEMINI_MODEL"] : undefined;

  const rawKey = "apiKey" in options ? options.apiKey : envApiKey;
  const apiKey = normalizeSecret(rawKey);
  const primaryModel = (options.model?.trim() || envModel?.trim() || DEFAULT_GEMINI_MODEL);

  if (!apiKey) {
    return { ok: false, error: "GEMINI_API_KEY is unset", model: primaryModel };
  }

  const candidateModels = [
    primaryModel,
    ...FALLBACK_GEMINI_MODELS.filter((m) => m !== primaryModel),
  ];

  const payload: Record<string, unknown> = {
    ...(options.systemInstruction
      ? { systemInstruction: { parts: [{ text: options.systemInstruction }] } }
      : {}),
    contents: [{ role: "user", parts: [{ text: options.prompt }] }],
    generationConfig: {
      temperature: options.temperature ?? 0.2,
      responseMimeType: "application/json",
      maxOutputTokens: options.maxOutputTokens ?? 4096,
    },
  };

  const retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchFn = options.fetchFn ?? globalThis.fetch;

  let lastError = "Unknown Gemini error";
  let lastStatus: number | undefined;
  let lastModel = primaryModel;

  for (let modelIdx = 0; modelIdx < candidateModels.length; modelIdx++) {
    const model = candidateModels[modelIdx]!;
    lastModel = model;
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model,
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    let shouldFailoverModel = false;

    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      try {
        if (options.onUsage) {
          await Promise.resolve(options.onUsage(1)).catch(() => {});
        }

        const res = await edgeFetchWithTimeout(
          endpoint,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          },
          timeoutMs,
          fetchFn,
        );

        lastStatus = res.status;

        if ((res.status === 429 || res.status === 503) && attempt < retryDelays.length) {
          await sleep(retryDelays[attempt]!);
          continue;
        }

        if (!res.ok) {
          const errBody = await res.text().catch(() => "");
          lastError = redactKey(
            `Gemini API returned HTTP ${res.status}: ${errBody.slice(0, 160)}`,
            apiKey,
          );
          if (res.status === 503 || res.status === 429 || res.status === 404) {
            shouldFailoverModel = true;
          }
          break;
        }

        const json = (await res.json()) as GeminiGenerateResponse;
        const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!rawText) {
          lastError = "Gemini response contained no text";
          if (attempt < retryDelays.length) {
            await sleep(retryDelays[attempt]!);
            continue;
          }
          break;
        }

        const stripped = stripMarkdownJsonFences(rawText);
        const parsedJson = JSON.parse(stripped) as unknown;
        const validated = options.schema.safeParse(parsedJson);

        if (!validated.success) {
          lastError = `Gemini JSON failed schema validation: ${
            validated.error.issues[0]?.message ?? "invalid"
          }`;
          if (attempt < retryDelays.length) {
            await sleep(retryDelays[attempt]!);
            continue;
          }
          break;
        }

        return { ok: true, data: validated.data, model, rawText: stripped };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        lastError = redactKey(msg, apiKey);
        if (attempt < retryDelays.length) {
          await sleep(retryDelays[attempt]!);
        }
      }
    }

    if (!shouldFailoverModel) {
      break;
    }
  }

  return {
    ok: false,
    error: lastError,
    ...(lastStatus !== undefined ? { status: lastStatus } : {}),
    model: lastModel,
  };
}
