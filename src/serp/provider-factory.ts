import type { ModuleResult } from "../types/audit.js";
import { BrightDataSerpProvider } from "./brightdata.js";
import { SerperSerpProvider } from "./serper.js";
import type {
  SerpLocalPackItem,
  SerpProvider,
  SerpSearchParams,
  SerpSearchResponse,
} from "./types.js";

export type SerpProviderMode = "auto" | "brightdata" | "serper" | "none";

export interface ProviderResolution {
  provider: SerpProvider | null;
  fallbackProvider?: SerpProvider | null;
  reason?: string;
}

/**
 * Wraps a primary SERP provider and an optional fallback provider behind the
 * single `SerpProvider` interface so every consumer (organic SERP, Brand SERP,
 * index coverage) gets automatic fallback on error/timeout/block.
 */
export class ResilientSerpProvider implements SerpProvider {
  readonly name: string;

  constructor(
    private readonly primary: SerpProvider,
    private readonly fallback?: SerpProvider | null,
  ) {
    this.name = fallback ? `${primary.name}+${fallback.name}` : primary.name;
  }

  async search(input: SerpSearchParams): Promise<ModuleResult<SerpSearchResponse>> {
    const primaryRes = await this.primary.search(input);
    if (primaryRes.status === "ok" || !this.fallback) {
      return primaryRes;
    }
    if (input.engine === "bing" && this.fallback.name === "serper") {
      return primaryRes;
    }
    const fallbackRes = await this.fallback.search(input);
    return fallbackRes.status === "ok" ? fallbackRes : primaryRes;
  }

  async searchPlaces(
    query: string,
    opts?: { gl?: string; location?: string; bypassCache?: boolean },
  ): Promise<SerpLocalPackItem[]> {
    if (this.primary.searchPlaces) {
      const res = await this.primary.searchPlaces(query, opts);
      if (res.length > 0 || !this.fallback?.searchPlaces) return res;
    }
    if (this.fallback?.searchPlaces) {
      return this.fallback.searchPlaces(query, opts);
    }
    return [];
  }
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

  // Auto mode: Bright Data primary, Serper fallback wrapped in ResilientSerpProvider
  if (hasBrightData) {
    const primary = new BrightDataSerpProvider();
    const fallbackProvider = hasSerper ? new SerperSerpProvider() : null;
    return {
      provider: fallbackProvider ? new ResilientSerpProvider(primary, fallbackProvider) : primary,
      fallbackProvider,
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
