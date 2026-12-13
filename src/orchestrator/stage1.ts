import { runBrowserRecon } from "../modules/browser-recon.js";
import { runCrtSubdomains } from "../modules/crt-subdomains.js";
import { runCrux } from "../modules/crux.js";
import { runDnsHygiene } from "../modules/dns-hygiene.js";
import { runMdnObservatory } from "../modules/mdn-observatory.js";
import { runOpenPageRank } from "../modules/open-pagerank.js";
import { runPageSpeed } from "../modules/pagespeed.js";
import { runRdap } from "../modules/rdap.js";
import { runSitemapAiReadiness } from "../modules/sitemap-ai-readiness.js";
import { runTranco } from "../modules/tranco.js";
import { computeHealthScore } from "../scoring/health-score.js";
import type {
  ModuleResult,
  Stage1AuditReport,
  Stage1Modules,
} from "../types/audit.js";
import { closeBrowser } from "../utils/browser.js";
import { makeModuleResult } from "../utils/http.js";
import { normalizeTargetUrl } from "../utils/url.js";

export interface Stage1Options {
  bypassCache?: boolean;
  keepBrowserOpen?: boolean;
}

function unwrapSettled<T>(
  source: string,
  settled: PromiseSettledResult<ModuleResult<T>>,
  startedAtMs: number,
): ModuleResult<T> {
  if (settled.status === "fulfilled") {
    return settled.value;
  }
  return makeModuleResult<T>(source, "error", null, startedAtMs, {
    reason:
      settled.reason instanceof Error
        ? settled.reason.message
        : String(settled.reason),
  });
}

/**
 * Executes all 10 Stage 1 Recon Modules in parallel via `Promise.allSettled()`,
 * computes the dynamic deterministic Health Score, and returns the verified report.
 */
export async function runStage1Recon(
  rawUrl: string,
  options: Stage1Options = {},
): Promise<Stage1AuditReport> {
  const startedAtMs = Date.now();
  const target = normalizeTargetUrl(rawUrl);
  const modOpts = { bypassCache: Boolean(options.bypassCache) };

  try {
    const settled = await Promise.allSettled([
      runBrowserRecon(target, modOpts),
      runPageSpeed(target, modOpts),
      runCrux(target, modOpts),
      runDnsHygiene(target, modOpts),
      runMdnObservatory(target, modOpts),
      runOpenPageRank(target, modOpts),
      runTranco(target, modOpts),
      runRdap(target, modOpts),
      runCrtSubdomains(target, modOpts),
      runSitemapAiReadiness(target, modOpts),
    ]);

    const modules: Stage1Modules = {
      browserRecon: unwrapSettled("browserRecon", settled[0], startedAtMs),
      pagespeed: unwrapSettled("pagespeed", settled[1], startedAtMs),
      crux: unwrapSettled("crux", settled[2], startedAtMs),
      dnsHygiene: unwrapSettled("dnsHygiene", settled[3], startedAtMs),
      mdnObservatory: unwrapSettled("mdnObservatory", settled[4], startedAtMs),
      openPageRank: unwrapSettled("openPageRank", settled[5], startedAtMs),
      tranco: unwrapSettled("tranco", settled[6], startedAtMs),
      rdap: unwrapSettled("rdap", settled[7], startedAtMs),
      crtSubdomains: unwrapSettled("crtSubdomains", settled[8], startedAtMs),
      sitemapAiReadiness: unwrapSettled("sitemapAiReadiness", settled[9], startedAtMs),
    };

    const healthScore = computeHealthScore(modules);

    return {
      schemaVersion: "1.0.0",
      generatedAt: new Date().toISOString(),
      totalDurationMs: Math.max(0, Date.now() - startedAtMs),
      target,
      healthScore,
      modules,
    };
  } finally {
    if (!options.keepBrowserOpen) {
      await closeBrowser();
    }
  }
}
