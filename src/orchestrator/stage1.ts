import { runBrowserRecon } from "../modules/browser-recon.js";
import { runContactDiscovery } from "../modules/contact-discovery.js";
import {
  harvestAuxiliaryContactHtml,
  selectAuxiliaryContactPages,
} from "../modules/contact-harvester.js";
import { runCrux } from "../modules/crux.js";
import { runDnsHygiene } from "../modules/dns-hygiene.js";
import { runMdnObservatory } from "../modules/mdn-observatory.js";
import { runMultiPageCrawl } from "../modules/multi-page-crawl.js";
import { runOpenPageRank } from "../modules/open-pagerank.js";
import { runPageSpeed } from "../modules/pagespeed.js";
import { runRdap } from "../modules/rdap.js";
import { runSitemapAiReadiness } from "../modules/sitemap-ai-readiness.js";
import { runUxCroBrand } from "../modules/ux-cro-brand.js";
import { runVisualCapture } from "../modules/visual-capture.js";
import { runWaybackHistory } from "../modules/wayback-history.js";
import { analyzeSiteHygieneAndBuildEvidenceBag } from "../analysis/site-hygiene-detector.js";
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
 * starting `multiPageCrawl` as soon as `browserRecon` + `sitemapAiReadiness` resolve
 * so it overlaps with slow collectors like PageSpeed/CrUX.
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
  const capturedHtmlPages = new Map<string, string>();
  const recordCapturedHtml = (url: string, html: string) => {
    if (!url || !html || capturedHtmlPages.has(url)) return;
    capturedHtmlPages.set(url, html);
  };

  try {
    const browserReconPromise = runBrowserRecon(target, {
      ...modOpts,
      onHtmlCaptured: recordCapturedHtml,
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
    });
    const sitemapPromise = runSitemapAiReadiness(target, modOpts);

    // Start multiPageCrawl as soon as browserRecon + sitemapAiReadiness settle,
    // running concurrently with slow 45s PageSpeed / CrUX / MDN collectors.
    const crawlPromise: Promise<ModuleResult<MultiPageCrawlData>> = Promise.allSettled([
      browserReconPromise,
      sitemapPromise,
    ]).then(([brSettled, smSettled]) => {
      const br = unwrapSettled("browserRecon", brSettled, startedAtMs);
      const sm = unwrapSettled("sitemapAiReadiness", smSettled, startedAtMs);
      if (br.status !== "ok") {
        return makeModuleResult<MultiPageCrawlData>("multiPageCrawl", "skipped", null, startedAtMs, {
          reason: `Skipped because browserRecon status is "${br.status}"`,
        });
      }
      return runMultiPageCrawl(target, {
        ...modOpts,
        navLinks: br.data?.navLinks,
        sitemapPaths: sm.data?.internalPaths,
        onHtmlCaptured: recordCapturedHtml,
      });
    });

    const settled = await Promise.allSettled([
      browserReconPromise,
      runPageSpeed(target, modOpts),
      runCrux(target, modOpts),
      runDnsHygiene(target, modOpts),
      runMdnObservatory(target, modOpts),
      runOpenPageRank(target, modOpts),
      runRdap(target, modOpts),
      sitemapPromise,
      runWaybackHistory(target, modOpts),
      crawlPromise,
    ]);

    const browserRecon = unwrapSettled("browserRecon", settled[0], startedAtMs);
    const pagespeed = unwrapSettled("pagespeed", settled[1], startedAtMs);
    const sitemapAiReadiness = unwrapSettled("sitemapAiReadiness", settled[7], startedAtMs);
    const waybackHistory = unwrapSettled("waybackHistory", settled[8], startedAtMs);
    const multiPageCrawl = unwrapSettled("multiPageCrawl", settled[9], startedAtMs);

    // If browserRecon was served from cache, runUxCroBrand uses its own cache or loads once
    const uxCroBrand: ModuleResult<UxCroBrandData> =
      sharedUxCroResult ??
      (browserRecon.status === "ok"
        ? await runUxCroBrand(target, modOpts)
        : makeModuleResult<UxCroBrandData>("uxCroBrand", "skipped", null, startedAtMs, {
            reason: `Skipped because browserRecon status is "${browserRecon.status}"`,
          }));

    // Fallback Visual Capture only if browserRecon hit cache / missed onPageReady
    const visualCapture: ModuleResult<VisualCaptureData> = sharedVisualResult
      ? sharedVisualResult
      : browserRecon.status === "ok"
        ? await runVisualCapture(target, {
            auditId: options.auditId ?? target.registrableDomain,
            outputDir: options.outputDir,
            skipVisuals: options.skipVisuals,
            browserRecon: browserRecon.data,
            uxCroBrand: uxCroBrand.data,
            pagespeed: pagespeed.data,
          })
        : makeModuleResult<VisualCaptureData>("visualCapture", "skipped", null, startedAtMs, {
            reason: `Skipped because browserRecon status is "${browserRecon.status}"`,
          });

    const baseContactPages = Array.from(capturedHtmlPages.entries())
      .map(([url, html]) => {
        let priority = 2;
        try {
          const p = new URL(url).pathname.toLowerCase();
          if (p === "/" || p === "") priority = 0;
          else if (/\/(contact|about|team|get-a-quote|quote|book|booking|privacy|popia|paia)/i.test(p)) priority = 1;
        } catch {
          priority = 2;
        }
        return { url, html, priority };
      })
      .sort((a, b) => a.priority - b.priority)
      .slice(0, 6)
      .map(({ url, html }) => ({ url, html }));

    const auxTargets = selectAuxiliaryContactPages(
      target.origin,
      [
        ...(browserRecon.data?.navLinks.map((n) => n.path) ?? []),
        ...(multiPageCrawl.data?.pagesCrawled.map((p) => p.path) ?? []),
      ],
      Array.from(capturedHtmlPages.keys()),
    );
    const auxPages = await harvestAuxiliaryContactHtml(auxTargets);
    for (const ap of auxPages) {
      recordCapturedHtml(ap.url, ap.html);
    }

    const contactPages: Array<{ url: string; html: string; bucket?: string }> = [
      ...baseContactPages,
      ...auxPages.filter((ap) => !baseContactPages.some((bp) => bp.url === ap.url)),
    ];

    const contactDiscovery = await runContactDiscovery(target, contactPages, {
      extraTexts: [
        ...(browserRecon.data?.addressTexts ?? []),
        browserRecon.data?.contactSectionText ?? "",
      ].filter(Boolean),
      teamSectionText: browserRecon.data?.teamSectionText,
      contactSectionText: browserRecon.data?.contactSectionText,
      jsonLdPersons: browserRecon.data?.jsonLdPersons,
      mxRecords: settled[3].status === "fulfilled" ? settled[3].value.data?.mxRecords : undefined,
      businessName: uxCroBrand.data?.brandProfile.businessName,
      geminiApiKey: process.env["GEMINI_API_KEY"],
      geminiModel: process.env["GEMINI_MODEL"],
    });

    const modules: Stage1Modules = {
      browserRecon,
      pagespeed,
      crux: unwrapSettled("crux", settled[2], startedAtMs),
      dnsHygiene: unwrapSettled("dnsHygiene", settled[3], startedAtMs),
      mdnObservatory: unwrapSettled("mdnObservatory", settled[4], startedAtMs),
      openPageRank: unwrapSettled("openPageRank", settled[5], startedAtMs),
      rdap: unwrapSettled("rdap", settled[6], startedAtMs),
      sitemapAiReadiness,
      uxCroBrand,
      visualCapture,
      multiPageCrawl,
      waybackHistory,
      contactDiscovery,
    };

    const healthScore = computeHealthScore(modules);
    const v3HealthScore = computeV3HealthScore({ modules });
    const { evidenceBag, discoveryDiagnostics } = analyzeSiteHygieneAndBuildEvidenceBag({
      target,
      browserRecon: browserRecon.data,
      multiPageCrawl: multiPageCrawl.data,
      phones: contactDiscovery.data?.phones ?? [],
      capturedPages: Array.from(capturedHtmlPages.entries()).map(([url, html]) => ({
        url,
        html,
      })),
    });
    for (const cd of contactDiscovery.data?.contactDiagnostics ?? []) {
      if (!discoveryDiagnostics.some((d) => d.code === cd.code)) {
        discoveryDiagnostics.push(cd);
      }
    }

    return {
      schemaVersion: "1.0.0",
      generatedAt: new Date().toISOString(),
      totalDurationMs: Math.max(0, Date.now() - startedAtMs),
      target,
      healthScore,
      v3HealthScore,
      modules,
      evidenceBag,
      discoveryDiagnostics,
    };
  } finally {
    if (!options.keepBrowserOpen) {
      await closeBrowser();
    }
  }
}
