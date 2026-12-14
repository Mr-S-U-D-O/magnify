import { runBrowserRecon } from "../modules/browser-recon.js";
import { runCrtSubdomains } from "../modules/crt-subdomains.js";
import { runCrux } from "../modules/crux.js";
import { runDnsHygiene } from "../modules/dns-hygiene.js";
import { runMdnObservatory } from "../modules/mdn-observatory.js";
import { runMultiPageCrawl } from "../modules/multi-page-crawl.js";
import { runOpenPageRank } from "../modules/open-pagerank.js";
import { runPageSpeed } from "../modules/pagespeed.js";
import { runRdap } from "../modules/rdap.js";
import { runSitemapAiReadiness } from "../modules/sitemap-ai-readiness.js";
import { runTranco } from "../modules/tranco.js";
import { runUxCroBrand } from "../modules/ux-cro-brand.js";
import { runVisualCapture } from "../modules/visual-capture.js";
import { runWaybackHistory } from "../modules/wayback-history.js";
import { computeHealthScore, computeV3HealthScore } from "../scoring/health-score.js";
import type {
  ModuleResult,
  MultiPageCrawlData,
  Stage1AuditReport,
  Stage1Modules,
  UxCroBrandData,
  VisualCaptureData,
} from "../types/audit.js";
import { closeBrowser } from "../utils/browser.js";
import { makeModuleResult } from "../utils/http.js";
import { normalizeTargetUrl } from "../utils/url.js";

export interface Stage1Options {
  bypassCache?: boolean;
  keepBrowserOpen?: boolean;
  skipVisuals?: boolean;
  auditId?: string;
  outputDir?: string;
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
 * Executes all Stage 1 Recon Modules in parallel via `Promise.allSettled()`,
 * computes the dynamic deterministic Health Score, and returns the verified report.
 */
export async function runStage1Recon(
  rawUrl: string,
  options: Stage1Options = {},
): Promise<Stage1AuditReport> {
  const startedAtMs = Date.now();
  const target = normalizeTargetUrl(rawUrl);
  const modOpts = { bypassCache: Boolean(options.bypassCache) };

  let sharedUxCroResult: ModuleResult<UxCroBrandData> | null = null;
  let sharedVisualResult: ModuleResult<VisualCaptureData> | null = null;

  try {
    const settled = await Promise.allSettled([
      runBrowserRecon(target, {
        ...modOpts,
        onPageReady: async ({ page, data }) => {
          sharedUxCroResult = await runUxCroBrand(target, { ...modOpts, page });
          if (!options.skipVisuals) {
            sharedVisualResult = await runVisualCapture(target, {
              auditId: options.auditId ?? target.registrableDomain,
              outputDir: options.outputDir,
              skipVisuals: false,
              browserRecon: data,
              uxCroBrand: sharedUxCroResult.data,
              page,
            });
          }
        },
      }),
      runPageSpeed(target, modOpts),
      runCrux(target, modOpts),
      runDnsHygiene(target, modOpts),
      runMdnObservatory(target, modOpts),
      runOpenPageRank(target, modOpts),
      runTranco(target, modOpts),
      runRdap(target, modOpts),
      runCrtSubdomains(target, modOpts),
      runSitemapAiReadiness(target, modOpts),
      runWaybackHistory(target, modOpts),
    ]);

    const browserRecon = unwrapSettled("browserRecon", settled[0], startedAtMs);
    const pagespeed = unwrapSettled("pagespeed", settled[1], startedAtMs);
    const sitemapAiReadiness = unwrapSettled("sitemapAiReadiness", settled[9], startedAtMs);
    const waybackHistory = unwrapSettled("waybackHistory", settled[10], startedAtMs);

    // If browserRecon was served from cache, runUxCroBrand uses its own cache or loads once
    const uxCroBrand: ModuleResult<UxCroBrandData> =
      sharedUxCroResult ??
      (browserRecon.status === "ok"
        ? await runUxCroBrand(target, modOpts)
        : makeModuleResult<UxCroBrandData>("uxCroBrand", "skipped", null, startedAtMs, {
            reason: `Skipped because browserRecon status is "${browserRecon.status}"`,
          }));

    // Run Multi-Page Crawl & fallback Visual Capture (only if browserRecon hit cache / missed onPageReady)
    const [crawlSettled, visualSettled] = await Promise.allSettled([
      browserRecon.status === "ok"
        ? runMultiPageCrawl(target, {
            ...modOpts,
            navLinks: browserRecon.data?.navLinks,
            sitemapPaths: sitemapAiReadiness.data?.internalPaths,
          })
        : Promise.resolve(
            makeModuleResult<MultiPageCrawlData>("multiPageCrawl", "skipped", null, startedAtMs, {
              reason: `Skipped because browserRecon status is "${browserRecon.status}"`,
            }),
          ),
      sharedVisualResult
        ? Promise.resolve(sharedVisualResult)
        : browserRecon.status === "ok"
          ? runVisualCapture(target, {
              auditId: options.auditId ?? target.registrableDomain,
              outputDir: options.outputDir,
              skipVisuals: options.skipVisuals,
              browserRecon: browserRecon.data,
              uxCroBrand: uxCroBrand.data,
              pagespeed: pagespeed.data,
            })
          : Promise.resolve(
              makeModuleResult<VisualCaptureData>("visualCapture", "skipped", null, startedAtMs, {
                reason: `Skipped because browserRecon status is "${browserRecon.status}"`,
              }),
            ),
    ]);

    const modules: Stage1Modules = {
      browserRecon,
      pagespeed,
      crux: unwrapSettled("crux", settled[2], startedAtMs),
      dnsHygiene: unwrapSettled("dnsHygiene", settled[3], startedAtMs),
      mdnObservatory: unwrapSettled("mdnObservatory", settled[4], startedAtMs),
      openPageRank: unwrapSettled("openPageRank", settled[5], startedAtMs),
      tranco: unwrapSettled("tranco", settled[6], startedAtMs),
      rdap: unwrapSettled("rdap", settled[7], startedAtMs),
      crtSubdomains: unwrapSettled("crtSubdomains", settled[8], startedAtMs),
      sitemapAiReadiness,
      uxCroBrand,
      visualCapture: unwrapSettled("visualCapture", visualSettled, startedAtMs),
      multiPageCrawl: unwrapSettled("multiPageCrawl", crawlSettled, startedAtMs),
      waybackHistory,
    };

    const healthScore = computeHealthScore(modules);
    const v3HealthScore = computeV3HealthScore({ modules });

    return {
      schemaVersion: "1.0.0",
      generatedAt: new Date().toISOString(),
      totalDurationMs: Math.max(0, Date.now() - startedAtMs),
      target,
      healthScore,
      v3HealthScore,
      modules,
    };
  } finally {
    if (!options.keepBrowserOpen) {
      await closeBrowser();
    }
  }
}
