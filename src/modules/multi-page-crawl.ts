import pLimit from "p-limit";
import type {
  BrowserReconNavLink,
  CrawledPageDiagnostic,
  ModuleResult,
  MultiPageCrawlData,
  MultiPageCrawlSummary,
  NormalizedTarget,
} from "../types/audit.js";
import { TTL_48H_MS } from "../utils/cache.js";
import {
  fetchWithSafeRedirects,
  makeModuleResult,
  runWithCacheAndIsolation,
} from "../utils/http.js";
import { assertSafePublicUrl } from "../utils/url.js";

const SOURCE = "multiPageCrawl";
const PAGE_TIMEOUT_MS = 12_000;
const TOTAL_BUDGET_MS = 25_000;
const MAX_HTML_BYTES = 1_000_000;
const MAX_PAGES = 8;

const COMMERCIAL_PRIORITY_RE =
  /(service|product|shop|store|collection|pricing|price|package|rate|plan|about|contact|quote|book|solution|categor)/i;
const LOW_PRIORITY_RE =
  /(blog|news|article|tag|category\/|author|privacy|terms|cookie|cart|checkout|account|login|wp-json)/i;

export interface MultiPageCrawlOptions {
  bypassCache?: boolean;
  navLinks?: BrowserReconNavLink[];
  sitemapPaths?: string[];
  onHtmlCaptured?: (url: string, html: string) => void;
}

export function selectCommercialPaths(
  navLinks: BrowserReconNavLink[] = [],
  sitemapPaths: string[] = [],
  maxPages = MAX_PAGES,
): string[] {
  const candidates = new Map<string, number>();
  const addCandidate = (rawPath: string, baseScore: number) => {
    let clean = rawPath.split("#")[0]!.split("?")[0]!.trim() || "/";
    if (!clean.startsWith("/")) return;
    if (/^\/(?:index\.(?:html?|php)|default\.(?:aspx?|html?))$/i.test(clean)) {
      clean = "/";
    }
    if (/\.(pdf|jpg|jpeg|png|webp|svg|xml|json|css|js|zip)$/i.test(clean)) return;

    let score = baseScore;
    if (clean === "/") score += 100;
    else if (COMMERCIAL_PRIORITY_RE.test(clean)) score += 30;
    if (LOW_PRIORITY_RE.test(clean)) score -= 40;
    // Prefer shallower paths
    const depth = clean.split("/").filter(Boolean).length;
    score -= depth * 4;

    const prev = candidates.get(clean);
    if (prev === undefined || score > prev) {
      candidates.set(clean, score);
    }
  };

  addCandidate("/", 100);
  for (const link of navLinks) {
    addCandidate(link.path, 50);
  }
  for (const p of sitemapPaths) {
    addCandidate(p, 25);
  }

  return Array.from(candidates.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxPages)
    .map(([p]) => p);
}

function decodeBasicEntities(s: string): string {
  return s
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&nbsp;/gi, " ");
}

export function parsePageDiagnostics(
  url: string,
  pagePath: string,
  statusCode: number,
  redirectedTo: string | null,
  html: string,
  origin: string,
): CrawledPageDiagnostic {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeBasicEntities(titleMatch[1]!.replace(/\s+/g, " ").trim()) : null;

  const metaDescMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ??
    html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);
  const metaDescription = metaDescMatch
    ? decodeBasicEntities(metaDescMatch[1]!.replace(/\s+/g, " ").trim()) || null
    : null;

  const h1Matches = html.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/gi) ?? [];
  const h1Count = h1Matches.length;

  const hasOgTitle = /<meta[^>]+property=["']og:title["'][^>]+content=["'][^"']+["']/i.test(html);
  const hasOgImage = /<meta[^>]+property=["']og:image["'][^>]+content=["'][^"']+["']/i.test(html);

  const imgTags = html.match(/<img\b[^>]*>/gi) ?? [];
  let imgsMissingAlt = 0;
  for (const tag of imgTags) {
    const altMatch = tag.match(/\balt\s*=\s*["']([^"']*)["']/i);
    if (!altMatch || altMatch[1]!.trim().length === 0) {
      imgsMissingAlt += 1;
    }
  }

  const anchorTags = html.match(/<a\b[^>]*href\s*=\s*["']([^"']+)["']/gi) ?? [];
  let internalLinksCount = 0;
  for (const a of anchorTags) {
    const m = a.match(/href\s*=\s*["']([^"']+)["']/i);
    const href = m?.[1]?.trim() ?? "";
    if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) continue;
    if (href.startsWith("/") || href.startsWith(origin)) {
      internalLinksCount += 1;
    }
  }

  // Visible word count excluding script/style/nav/footer
  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  const words = decodeBasicEntities(stripped)
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter((w) => w.length > 1);

  return {
    url,
    path: pagePath,
    statusCode,
    redirectedTo,
    title,
    titleLength: title ? title.length : 0,
    metaDescription,
    metaLength: metaDescription ? metaDescription.length : 0,
    h1Count,
    wordCount: words.length,
    imgCount: imgTags.length,
    imgsMissingAlt,
    hasOgTitle,
    hasOgImage,
    internalLinksCount,
  };
}

export function summarizeMultiPageCrawl(
  pagesCrawled: CrawledPageDiagnostic[],
): MultiPageCrawlSummary {
  const brokenPagesCount = pagesCrawled.filter((p) => p.statusCode >= 400 || p.statusCode === 0).length;
  const redirectChainsCount = pagesCrawled.filter((p) => Boolean(p.redirectedTo)).length;

  const thinContentPages = pagesCrawled
    .filter((p) => p.statusCode >= 200 && p.statusCode < 400)
    .filter((p) => !/\/contact/i.test(p.path) && p.wordCount < 250)
    .map((p) => p.path);

  const titleMap = new Map<string, string[]>();
  const metaMap = new Map<string, string[]>();
  for (const p of pagesCrawled) {
    if (p.statusCode >= 400) continue;
    if (p.title) {
      const key = p.title.toLowerCase();
      titleMap.set(key, [...(titleMap.get(key) ?? []), p.path]);
    }
    if (p.metaDescription) {
      const key = p.metaDescription.toLowerCase();
      metaMap.set(key, [...(metaMap.get(key) ?? []), p.path]);
    }
  }

  const duplicateTitleGroups = Array.from(titleMap.values()).filter((g) => g.length > 1);
  const duplicateMetaGroups = Array.from(metaMap.values()).filter((g) => g.length > 1);

  const missingH1Pages = pagesCrawled
    .filter((p) => p.statusCode >= 200 && p.statusCode < 400 && p.h1Count === 0)
    .map((p) => p.path);

  const totalImgsMissingAlt = pagesCrawled.reduce((sum, p) => sum + p.imgsMissingAlt, 0);
  const missingOgShareCardPagesCount = pagesCrawled.filter(
    (p) => p.statusCode >= 200 && p.statusCode < 400 && (!p.hasOgTitle || !p.hasOgImage),
  ).length;

  const okPages = pagesCrawled.filter((p) => p.statusCode >= 200 && p.statusCode < 400);
  const avgWordCount =
    okPages.length > 0
      ? Math.round(okPages.reduce((sum, p) => sum + p.wordCount, 0) / okPages.length)
      : 0;

  return {
    pagesAudited: pagesCrawled.length,
    brokenPagesCount,
    redirectChainsCount,
    thinContentPages,
    duplicateTitleGroups,
    duplicateMetaGroups,
    missingH1Pages,
    totalImgsMissingAlt,
    missingOgShareCardPagesCount,
    avgWordCount,
  };
}

export async function runMultiPageCrawl(
  target: NormalizedTarget,
  options: MultiPageCrawlOptions = {},
): Promise<ModuleResult<MultiPageCrawlData>> {
  return runWithCacheAndIsolation<MultiPageCrawlData>(
    SOURCE,
    target.normalizedUrl,
    TTL_48H_MS,
    Boolean(options.bypassCache),
    async (startedAtMs) => {
      const paths = selectCommercialPaths(options.navLinks, options.sitemapPaths, MAX_PAGES);
      const limit = pLimit(3);
      const deadline = Date.now() + TOTAL_BUDGET_MS;

      const pagesCrawled = await Promise.all(
        paths.map((pagePath) =>
          limit(async (): Promise<CrawledPageDiagnostic> => {
            const pageUrl = new URL(pagePath, target.origin).toString();
            if (Date.now() > deadline) {
              return {
                url: pageUrl,
                path: pagePath,
                statusCode: 0,
                redirectedTo: null,
                title: null,
                titleLength: 0,
                metaDescription: null,
                metaLength: 0,
                h1Count: 0,
                wordCount: 0,
                imgCount: 0,
                imgsMissingAlt: 0,
                hasOgTitle: false,
                hasOgImage: false,
                internalLinksCount: 0,
              };
            }

            try {
              assertSafePublicUrl(pageUrl);
              const { response: res, finalUrl } = await fetchWithSafeRedirects(
                pageUrl,
                {
                  headers: {
                    "User-Agent":
                      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
                    Accept: "*/*",
                  },
                },
                PAGE_TIMEOUT_MS,
              );

              if (finalUrl) {
                assertSafePublicUrl(finalUrl);
              }

              const redirectedTo =
                finalUrl && finalUrl.replace(/\/+$/, "") !== pageUrl.replace(/\/+$/, "")
                  ? finalUrl
                  : null;

              const rawText = await res.text();
              const html =
                rawText.length > MAX_HTML_BYTES ? rawText.slice(0, MAX_HTML_BYTES) : rawText;

              if (res.status < 400 && options.onHtmlCaptured) {
                options.onHtmlCaptured(finalUrl || pageUrl, html);
              }

              return parsePageDiagnostics(
                pageUrl,
                pagePath,
                res.status,
                redirectedTo,
                html,
                target.origin,
              );
            } catch {
              return {
                url: pageUrl,
                path: pagePath,
                statusCode: 0,
                redirectedTo: null,
                title: null,
                titleLength: 0,
                metaDescription: null,
                metaLength: 0,
                h1Count: 0,
                wordCount: 0,
                imgCount: 0,
                imgsMissingAlt: 0,
                hasOgTitle: false,
                hasOgImage: false,
                internalLinksCount: 0,
              };
            }
          }),
        ),
      );

      const validCrawls = pagesCrawled.filter((p) => p.statusCode > 0);
      if (validCrawls.length === 0) {
        return makeModuleResult<MultiPageCrawlData>(
          SOURCE,
          "blocked",
          null,
          startedAtMs,
          { reason: "All sampled commercial pages failed or timed out during crawl" },
        );
      }

      const summary = summarizeMultiPageCrawl(validCrawls);
      return makeModuleResult<MultiPageCrawlData>(
        SOURCE,
        "ok",
        { pagesCrawled: validCrawls, summary },
        startedAtMs,
      );
    },
  );
}
