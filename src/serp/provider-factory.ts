import { BrightDataSerpProvider } from "./brightdata.js";
import { SerperSerpProvider } from "./serper.js";
import type { SerpProvider } from "./types.js";

export type SerpProviderMode = "auto" | "brightdata" | "serper" | "none";

export interface ProviderResolution {
  provider: SerpProvider | null;
  fallbackProvider?: SerpProvider | null;
  reason?: string;
}

/**
 * Resolves the active SERP provider from `SERP_PROVIDER` and `.env` credentials.
 */
export function createSerpProvider(): ProviderResolution {
  const mode = (process.env["SERP_PROVIDER"]?.trim().toLowerCase() || "auto") as SerpProviderMode;

  if (mode === "none") {
    return { provider: null, reason: "SERP_PROVIDER=none" };
  }

  const hasBrightData = Boolean(
    process.env["BRIGHTDATA_API_KEY"]?.trim() && process.env["BRIGHTDATA_SERP_ZONE"]?.trim(),
  );
  const hasSerper = Boolean(process.env["SERPER_API_KEY"]?.trim());

  if (mode === "brightdata") {
    return hasBrightData
      ? { provider: new BrightDataSerpProvider() }
      : { provider: null, reason: "SERP_PROVIDER=brightdata but BRIGHTDATA_API_KEY/ZONE unset" };
  }

  if (mode === "serper") {
    return hasSerper
      ? { provider: new SerperSerpProvider() }
      : { provider: null, reason: "SERP_PROVIDER=serper but SERPER_API_KEY unset" };
  }

  // Auto mode: Bright Data primary, Serper fallback
  if (hasBrightData) {
    return {
      provider: new BrightDataSerpProvider(),
      fallbackProvider: hasSerper ? new SerperSerpProvider() : null,
    };
  }
  if (hasSerper) {
    return { provider: new SerperSerpProvider() };
  }

  return {
    provider: null,
    reason: "Configure BRIGHTDATA_API_KEY or SERPER_API_KEY in .env, or pass --competitors",
  };
}
