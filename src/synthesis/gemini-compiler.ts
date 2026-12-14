import { fetchWithTimeout } from "../utils/http.js";
import { recordApiUsage } from "../utils/usage-tracker.js";
import { buildDeterministicDualNarrative, buildDeterministicNarrative } from "./fallback-compiler.js";
import {
  applyDualTextGuardAndAntiHallucination,
  applyTextGuardAndAntiHallucination,
} from "./text-guard.js";
import {
  ClientDualNarrativeSchema,
  CompiledReportNarrativeSchema,
  type ClientDualNarrative,
  type CompiledReportNarrative,
  type VerifiedEvidenceBundle,
} from "./types.js";

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const TIMEOUT_MS = 25_000;
const RETRY_DELAYS_MS = [1500, 4000];

const SYSTEM_PROMPT = `You are a senior technical SEO and web performance engineer writing an executive audit report for a busy business owner and their web developer.

STRICT ACCURACY & ANTI-HALLUCINATION RULES:
1. Cite ONLY metrics, URLs, filenames, headers, and competitor paths explicitly present in the provided verifiedFacts JSON. Use the pre-formatted human units (savingsFormatted like "1.8s", wastedFormatted like "37 KB", and concise topAsset paths like "pagelayer/css/combined.css").
2. NEVER mention, speculate about, or claim anything listed in unavailableSignals as "missing" or "broken".
3. NEVER invent monthly search volumes, visitor counts, click numbers, backlink counts, or dollar/rand revenue estimates.
4. NEVER state that SPF or DMARC affects the MDN HTTP Observatory grade. MDN Observatory strictly grades HTTP security headers (HSTS, CSP, X-Frame-Options); SPF/DMARC strictly govern DNS email deliverability and spoofing protection.
5. Make headline specific and punchy, referencing the top verified contrast or finding (e.g., "macramos.co.za: 17.1s Mobile Load & Missing DMARC Holding Back Visibility") rather than generic boilerplate like "Technical Audit & Performance Report for ...".
6. Zero sales pitch, zero outreach language, zero fluff.
7. Output ONLY valid JSON matching the exact schema below:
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
      await recordApiUsage("geminiCalls", 1).catch(() => {});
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

const DUAL_SYSTEM_PROMPT = `You are a calm, exact digital strategist emailing a peer business owner directly.
ANTI-SLOP CRAFT RULES (MANDATORY):
1. Address the business owner directly ("you", "your website", "your customers", "your competitors") in short, specific sentences.
2. ZERO exclamation marks (!) anywhere. NO trailing periods on headlines, fix titles, effort labels, or short tags.
3. BANNED AI-SLOP WORDS (NEVER USE): elevate, unlock, supercharge, seamless, leverage, robust, comprehensive, bolster, transformative, game-changing, revolutionize, magic, digital presence, immediate attention, deep dive, holistic, actionable insights, AI-powered, cutting-edge, next-level, synergy, delve, tapestry, beacon.
4. SWAP-THE-NAME TEST: Every coverHeadline and dossierBridgeTeaser MUST cite concrete verified facts unique to this business (e.g., "MacRamos Plumbing — Why 17.2s mobile loads are costing Johannesburg call-outs" and "We also mapped the 6 service pages your top 3 Johannesburg rivals rank for that are missing from macramos.co.za, plus a 90-day fix sequence."). NEVER write generic "Digital Growth Brief: domain.com".
5. EVERY COMPARISON NAMES ITS BASELINE: Never write "slow" or "good" alone — pair with the real baseline ("17.2s mobile load vs. Google's 2.5s benchmark", "2 linking sites vs. rival's 38").
6. ZERO internal developer jargon: NEVER use "Stage 1", "browserRecon", "Page-Gap Diff", "CrUX 404", "Open PageRank decimal", "SERP API", or "MDN Observatory score".
   Translate naturally:
   - MDN Observatory Grade -> "Browser security grade"
   - Open PageRank -> "Website authority score (X/10 across Y linking sites)"
   - Page-Gap Diff -> "Missing service or product pages"
   - DMARC missing -> "Missing email authentication (DMARC)"
7. STRICTLY use only numbers, domains, ratings, speeds, and URLs present in the VerifiedEvidenceBundle JSON. NEVER invent monthly search volumes, visitor counts, click counts, or $/R revenue estimates.
8. Keep DNS Email Authentication (SPF/DMARC) and HTTP Browser Security Headers cleanly separated.
9. Output ONLY valid JSON matching the exact schema:
{
  "brief": {
    "coverHeadline": string (strictly 45-68 chars as a complete sentence with zero mid-phrase cutoff; MUST start with clientDisplayName and lead with a specific verified finding/contrast, no trailing period),
    "brandSnapshot": string (<=220 chars, proves we understand their exact business & offering),
    "executiveVerdict": string (<=245 chars, 2 crisp sentences to the owner),
    "competitorTakeaway": string (<=160 chars),
    "topThreeFixes": [ClientFixCard x3],
    "dossierBridgeTeaser": string (<=210 chars)
  },
  "dossier": {
    "executiveSummary": string (<=360 chars),
    "keyTakeaways": [string <=115 chars x3],
    "uxTeardownNarrative": string (<=230 chars),
    "speedNarrative": string (<=220 chars),
    "onlineActivityNarrative": string (<=230 chars),
    "competitorShowdownNarrative": string (<=220 chars),
    "technicalAndAiNarrative": string (<=220 chars),
    "buyerDemandNarrative": string (<=220 chars),
    "roadmapIntro": string (<=190 chars),
    "roadmapFixes": [ClientFixCard x3..8]
  }
}
Each ClientFixCard: { "id": string, "priority": "CRITICAL"|"HIGH"|"QUICK_WIN", "roadmapPhase": "days_1_30"|"days_31_60"|"days_61_90", "pillarLabel": string, "effort": string (<=20 chars), "impactScore": 1-10, "effortScore": 1-10, "title": string (<=66 chars), "whatWeFound": string (<=150 chars), "whyItMatters": string (<=130 chars), "steps": [2-3 strings <=118 chars], "copyPasteSnippet": string|null }`;

export async function compileDualReportNarrative(
  bundle: VerifiedEvidenceBundle,
  options: { noAi?: boolean } = {},
): Promise<{ narrative: ClientDualNarrative; warnings: string[] }> {
  const fallback = buildDeterministicDualNarrative(bundle);
  if (options.noAi) {
    return {
      narrative: fallback,
      warnings: ["Dual AI synthesis skipped (--no-ai); used deterministic client-facing fallback."],
    };
  }

  const apiKey = process.env["GEMINI_API_KEY"]?.trim();
  if (!apiKey) {
    return {
      narrative: fallback,
      warnings: ["GEMINI_API_KEY unset; used deterministic client-facing fallback."],
    };
  }

  const model = process.env["GEMINI_MODEL"]?.trim() || "gemini-3.5-flash-lite";
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const payload = {
    systemInstruction: { parts: [{ text: DUAL_SYSTEM_PROMPT }] },
    contents: [
      {
        role: "user",
        parts: [
          {
            text: `Compile the client-facing Dual Narrative (2-page Brief + 8-page Dossier) from this verified telemetry JSON:\n${JSON.stringify(bundle)}`,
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
      await recordApiUsage("geminiCalls", 1).catch(() => {});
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
      const validated = ClientDualNarrativeSchema.safeParse(parsedJson);
      if (!validated.success) {
        lastError = `Gemini dual JSON failed schema validation: ${validated.error.issues[0]?.message ?? "invalid"}`;
        break;
      }

      const normalizeCard = (c: (typeof validated.data.brief.topThreeFixes)[number]) => ({
        ...c,
        copyPasteSnippet: c.copyPasteSnippet ?? undefined,
      });

      const candidate: ClientDualNarrative = {
        source: "gemini",
        modelUsed: model,
        brief: {
          ...validated.data.brief,
          topThreeFixes: validated.data.brief.topThreeFixes.map(normalizeCard),
        },
        dossier: {
          ...validated.data.dossier,
          roadmapFixes: validated.data.dossier.roadmapFixes.map(normalizeCard),
        },
      };

      return applyDualTextGuardAndAntiHallucination(candidate, fallback);
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (attempt < RETRY_DELAYS_MS.length) {
        await sleep(RETRY_DELAYS_MS[attempt]!);
      }
    }
  }

  return {
    narrative: fallback,
    warnings: [`Gemini dual fallback triggered: ${lastError}`],
  };
}
