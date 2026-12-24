import type { Page } from "playwright";
import type {
  BrowserReconData,
  BrowserReconHeaders,
  BrowserReconNavLink,
  ModuleResult,
  NormalizedTarget,
} from "../types/audit.js";
import { installSsrfRouteGuard, withIsolatedBrowserContext } from "../utils/browser.js";
import { TTL_48H_MS } from "../utils/cache.js";
import { makeModuleResult, runWithCacheAndIsolation } from "../utils/http.js";
import { assertSafeResolvedUrl, normalizeInternalPath } from "../utils/url.js";

const SOURCE = "browserRecon";
const TIMEOUT_MS = 25_000;

export interface WafDetectionResult {
  blocked: boolean;
  reason?: string;
}

/**
 * Pure helper to detect WAF/bot challenges from HTTP status, HTML markers, and headers.
 */
export function detectWafChallenge(
  httpStatus: number,
  html: string,
  headers: Record<string, string | undefined>,
): WafDetectionResult {
  const lowerHtml = html.toLowerCase();
  const server = (headers["server"] ?? "").toLowerCase();

  const cfMarkers = [
    "just a moment...",
    "cf-turnstile",
    "challenge-platform",
    "checking your browser before accessing",
    "_cf_chl_opt",
  ];
  const hasCfMarker = cfMarkers.some((m) => lowerHtml.includes(m));
  if (hasCfMarker && (httpStatus === 403 || httpStatus === 429 || httpStatus === 503 || server.includes("cloudflare"))) {
    return {
      blocked: true,
      reason: `Cloudflare challenge detected (HTTP ${httpStatus})`,
    };
  }

  if (httpStatus === 403 || httpStatus === 429 || httpStatus === 503) {
    if (lowerHtml.includes("sucuri") && lowerHtml.includes("access denied")) {
      return { blocked: true, reason: `Sucuri WAF block (HTTP ${httpStatus})` };
    }
    if (lowerHtml.includes("imperva") || lowerHtml.includes("incapsula")) {
      return { blocked: true, reason: `Imperva/Incapsula WAF block (HTTP ${httpStatus})` };
    }
    if (lowerHtml.includes("akamai") && lowerHtml.includes("reference #")) {
      return { blocked: true, reason: `Akamai WAF block (HTTP ${httpStatus})` };
    }
    if (httpStatus === 403 || httpStatus === 429) {
      return {
        blocked: true,
        reason: `Target returned HTTP ${httpStatus} (access blocked/rate-limited)`,
      };
    }
  }

  return { blocked: false };
}

function detectCmsAndStack(html: string, headers: BrowserReconHeaders): string[] {
  const found = new Set<string>();
  const lower = html.toLowerCase();

  if (lower.includes("wp-content") || lower.includes("wp-includes")) found.add("WordPress");
  if (lower.includes("elementor")) found.add("Elementor");
  if (lower.includes("et-db") || lower.includes("divi")) found.add("Divi");
  if (lower.includes("woocommerce")) found.add("WooCommerce");
  if (lower.includes("cdn.shopify.com") || lower.includes("shopify.theme")) found.add("Shopify");
  if (lower.includes("static.wixstatic.com") || lower.includes("wix.com")) found.add("Wix");
  if (lower.includes("webflow.com") || lower.includes("data-wf-site")) found.add("Webflow");
  if (lower.includes("squarespace.com") || lower.includes("static1.squarespace.com")) found.add("Squarespace");
  if (lower.includes("/_next/static") || lower.includes("__next_data__") || headers.xVercelId) {
    found.add("Next.js");
  }
  if (lower.includes("data-reactroot") || lower.includes("__react")) found.add("React");

  return Array.from(found);
}

function extractScriptContext(html: string): string {
  const parts: string[] = [];
  const scriptTagRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = scriptTagRe.exec(html)) !== null) {
    parts.push(m[1] ?? "", m[2] ?? "");
  }
  const embedRe = /<(?:iframe|noscript)\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
  while ((m = embedRe.exec(html)) !== null) {
    parts.push(m[1] ?? "");
  }
  return parts.join("\n");
}

export function detectPixels(html: string, networkUrls: string[]): string[] {
  const found = new Set<string>();
  const scriptAndNetwork = `${extractScriptContext(html)}\n${networkUrls.join("\n")}`;

  if (
    /googletagmanager\.com\/gtag\/js\?[^"'\s]*id=G-[A-Z0-9]{6,}/i.test(scriptAndNetwork) ||
    /gtag\(\s*['"]config['"]\s*,\s*['"]G-[A-Z0-9]{6,}/i.test(scriptAndNetwork)
  ) {
    found.add("GA4");
  }
  if (
    /googletagmanager\.com\/gtm\.js/i.test(scriptAndNetwork) ||
    /GTM-[A-Z0-9]{5,}/i.test(scriptAndNetwork)
  ) {
    found.add("GTM");
  }
  if (/connect\.facebook\.net|fbq\(/i.test(scriptAndNetwork)) {
    found.add("Meta Pixel");
  }
  if (
    /googleadservices\.com/i.test(scriptAndNetwork) ||
    /gtag\(\s*['"]config['"]\s*,\s*['"]AW-\d{7,12}/i.test(scriptAndNetwork) ||
    /\bAW-\d{7,12}\b/i.test(scriptAndNetwork)
  ) {
    found.add("Google Ads");
  }
  if (/analytics\.tiktok\.com|ttq\./i.test(scriptAndNetwork)) {
    found.add("TikTok Pixel");
  }
  if (/snap\.licdn\.com|_linkedin_partner_id/i.test(scriptAndNetwork)) {
    found.add("LinkedIn Insight");
  }
  if (/static\.hotjar\.com/i.test(scriptAndNetwork)) {
    found.add("Hotjar");
  }
  if (/clarity\.ms/i.test(scriptAndNetwork)) {
    found.add("Microsoft Clarity");
  }
  if (/bat\.bing\.com|window\.uetq/i.test(scriptAndNetwork)) {
    found.add("Microsoft UET");
  }

  return Array.from(found);
}

export function detectMarketingSignals(html: string, networkUrls: string[]): string[] {
  const found = new Set<string>();
  const scriptAndNetwork = `${extractScriptContext(html)}\n${networkUrls.join("\n")}`;

  const patterns: Array<[RegExp, string]> = [
    [/klaviyo\.com|_learnq/i, "Klaviyo"],
    [/js\.hs-scripts\.com|hsforms\.net|js\.hubspot\.com/i, "HubSpot"],
    [/chimpstatic\.com|list-manage\.com|mc\.us\d+\.list-manage/i, "Mailchimp"],
    [/activehosted\.com|trackcmp\.net/i, "ActiveCampaign"],
    [/sibautomation\.com|brevo\.com|sendinblue\.com/i, "Brevo"],
    [/salesiq\.zoho\.|zoho\.com\/crm/i, "Zoho CRM"],
    [/assets\.calendly\.com|calendly\.com\//i, "Calendly"],
    [/acuityscheduling\.com/i, "Acuity"],
    [/widget\.intercom\.io|intercomSettings|js\.intercomcdn\.com/i, "Intercom"],
    [/embed\.tawk\.to|tawk\.to/i, "Tawk.to"],
    [/client\.crisp\.chat|crisp\.chat/i, "Crisp"],
    [/js\.driftt\.com/i, "Drift"],
    [/static\.zdassets\.com|zdassets\.com/i, "Zendesk"],
    [/code\.tidio\.co|tidioChatApi/i, "Tidio"],
    [/cdn\.livechatinc\.com|livechatinc\.com/i, "LiveChat"],
    [/cdn\.mxpnl\.com|api\.mixpanel\.com/i, "Mixpanel"],
    [/plausible\.io\/js/i, "Plausible"],
  ];

  for (const [re, label] of patterns) {
    if (re.test(scriptAndNetwork)) found.add(label);
  }

  return Array.from(found);
}

export async function runBrowserRecon(
  target: NormalizedTarget,
  options: {
    bypassCache?: boolean;
    onPageReady?: (ctx: { page: Page; data: BrowserReconData }) => Promise<void>;
    onHtmlCaptured?: (url: string, html: string) => void;
  } = {},
): Promise<ModuleResult<BrowserReconData>> {
  return runWithCacheAndIsolation<BrowserReconData>(
    SOURCE,
    target.normalizedUrl,
    TTL_48H_MS,
    Boolean(options.bypassCache),
    async (startedAtMs) => {
      const controller = new AbortController();
      const hardTimer = setTimeout(() => controller.abort(), TIMEOUT_MS);

      try {
        return await withIsolatedBrowserContext(async (context) => {
          const page = await context.newPage();
          page.setDefaultTimeout(TIMEOUT_MS);
          await installSsrfRouteGuard(page);

          const networkUrls: string[] = [];
          let brokenAssetCount = 0;
          let hasMixedContent = false;

          page.on("request", (req) => {
            const reqUrl = req.url();
            networkUrls.push(reqUrl);
            if (target.normalizedUrl.startsWith("https://") && reqUrl.startsWith("http://")) {
              hasMixedContent = true;
            }
          });

          page.on("response", (res) => {
            if (res.status() >= 400 && res.request().resourceType() !== "document") {
              brokenAssetCount += 1;
            }
          });

          await assertSafeResolvedUrl(target.normalizedUrl);
          const response = await page.goto(target.normalizedUrl, {
            waitUntil: "domcontentloaded",
            timeout: 20_000,
          });

          if (!response) {
            return makeModuleResult<BrowserReconData>(
              SOURCE,
              "error",
              null,
              startedAtMs,
              { reason: "No HTTP response received from target URL" },
            );
          }

          // Guard against open-redirect SSRF into localhost or private LAN after navigation
          await assertSafeResolvedUrl(page.url());

          // Short settle capped at 5s so chat widgets never hang scans
          await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});

          if (controller.signal.aborted) {
            return makeModuleResult<BrowserReconData>(
              SOURCE,
              "timeout",
              null,
              startedAtMs,
              { reason: `Timed out after ${TIMEOUT_MS}ms` },
            );
          }

          const httpStatus = response.status();
          const rawHeaders = response.headers();
          const html = await page.content();

          const wafCheck = detectWafChallenge(httpStatus, html, rawHeaders);
          if (wafCheck.blocked) {
            return makeModuleResult<BrowserReconData>(
              SOURCE,
              "blocked",
              null,
              startedAtMs,
              { httpStatus, reason: wafCheck.reason },
            );
          }

          if (httpStatus >= 400) {
            return makeModuleResult<BrowserReconData>(
              SOURCE,
              "error",
              null,
              startedAtMs,
              { httpStatus, reason: `Target returned HTTP ${httpStatus}` },
            );
          }

          const headers: BrowserReconHeaders = {
            server: rawHeaders["server"] ?? null,
            xPoweredBy: rawHeaders["x-powered-by"] ?? null,
            cfRay: rawHeaders["cf-ray"] ?? null,
            xVercelId: rawHeaders["x-vercel-id"] ?? null,
            strictTransportSecurity: rawHeaders["strict-transport-security"] ?? null,
            contentSecurityPolicy: rawHeaders["content-security-policy"] ?? null,
          };

          const dom = await page.evaluate(() => {
            const title = document.title?.trim() || null;
            const metaDescEl = document.querySelector('meta[name="description"]');
            const metaDescription = metaDescEl?.getAttribute("content")?.trim() || null;
            const canonicalEl = document.querySelector('link[rel="canonical"]');
            const canonicalUrl = canonicalEl?.getAttribute("href")?.trim() || null;
            const viewportEl = document.querySelector('meta[name="viewport"]');
            const h1Els = Array.from(document.querySelectorAll("h1"));
            const h1 = h1Els
              .map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim())
              .filter(Boolean);
            const h2Nodes = Array.from(document.querySelectorAll("h2"));
            const h2Count = h2Nodes.length;
            const h2Texts = h2Nodes
              .map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim())
              .filter(Boolean)
              .slice(0, 12);
            const h3Texts = Array.from(document.querySelectorAll("h3"))
              .map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim())
              .filter(Boolean)
              .slice(0, 12);

            const addressTexts = Array.from(
              new Set(
                Array.from(
                  document.querySelectorAll(
                    'address, [itemprop*="address"], [class*="address"], [class*="location"], [id*="address"], [id*="location"]',
                  ),
                )
                  .map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim())
                  .filter((t) => t.length >= 6 && t.length <= 240),
              ),
            ).slice(0, 10);

            const mapsEmbedUrls = Array.from(
              new Set(
                Array.from(
                  document.querySelectorAll(
                    'iframe[src*="google.com/maps"], iframe[src*="maps.google"], a[href*="google.com/maps"], a[href*="maps.app.goo.gl"], a[href*="goo.gl/maps"]',
                  ),
                )
                  .map((el) => el.getAttribute("src") ?? el.getAttribute("href") ?? "")
                  .map((u) => u.trim())
                  .filter(Boolean),
              ),
            ).slice(0, 8);

            const imageClues = Array.from(
              new Set(
                Array.from(document.querySelectorAll("img"))
                  .slice(0, 20)
                  .flatMap((img) => {
                    const clues: string[] = [];
                    const alt = (img.getAttribute("alt") ?? "").replace(/\s+/g, " ").trim();
                    if (alt.length >= 3 && alt.length <= 120) clues.push(alt);
                    const src = (img.getAttribute("src") ?? "").split("?")[0] ?? "";
                    const file = src.split("/").pop()?.replace(/\.[a-z0-9]{2,5}$/i, "") ?? "";
                    const cleanFile = file.replace(/[-_]+/g, " ").trim();
                    if (cleanFile.length >= 4 && cleanFile.length <= 80 && !/^\d+$/.test(cleanFile)) {
                      clues.push(cleanFile);
                    }
                    return clues;
                  }),
              ),
            ).slice(0, 15);

            const mainRoot =
              document.querySelector('main, [role="main"], article') ?? document.body;
            const mainBodyExcerpt = (mainRoot?.textContent ?? "")
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 1500);

            const schemaTypes: string[] = [];
            const jsonLdRawAddresses: Array<Record<string, unknown>> = [];
            const jsonLdScripts = Array.from(
              document.querySelectorAll('script[type="application/ld+json"]'),
            );

            for (const script of jsonLdScripts) {
              try {
                const parsed = JSON.parse(script.textContent ?? "");
                const stack: unknown[] = [parsed];
                while (stack.length > 0) {
                  const node = stack.pop();
                  if (!node || typeof node !== "object") continue;
                  if (Array.isArray(node)) {
                    for (const item of node) stack.push(item);
                    continue;
                  }
                  const obj = node as Record<string, unknown>;
                  const t = obj["@type"];
                  const isPostal =
                    t === "PostalAddress" ||
                    (Array.isArray(t) && t.includes("PostalAddress"));
                  if (isPostal) {
                    jsonLdRawAddresses.push(obj);
                  }
                  if (typeof t === "string") schemaTypes.push(t);
                  else if (Array.isArray(t)) {
                    for (const v of t) {
                      if (typeof v === "string") schemaTypes.push(v);
                    }
                  }
                  if (obj["address"] && typeof obj["address"] === "object") {
                    stack.push(obj["address"]);
                  }
                  if (obj["@graph"]) stack.push(obj["@graph"]);
                }
              } catch {
                // Ignore malformed JSON-LD blocks
              }
            }

            const navAnchors = Array.from(
              document.querySelectorAll("header a[href], nav a[href]"),
            );
            const rawNavLinks = navAnchors.map((a) => ({
              label: (a.textContent ?? "").replace(/\s+/g, " ").trim(),
              href: a.getAttribute("href") ?? "",
            }));

            const socialRe =
              /(instagram\.com|facebook\.com|linkedin\.com|tiktok\.com|youtube\.com|youtu\.be|twitter\.com|x\.com|wa\.me|whatsapp\.com)/i;
            const socialLinks = Array.from(
              new Set(
                Array.from(document.querySelectorAll("a[href]"))
                  .map((a) => (a as HTMLAnchorElement).href || a.getAttribute("href") || "")
                  .filter((href) => /^https?:\/\//i.test(href) && socialRe.test(href)),
              ),
            ).slice(0, 30);

            return {
              title,
              metaDescription,
              canonicalUrl,
              hasViewportMeta: Boolean(viewportEl),
              h1,
              h2Count,
              h2Texts,
              h3Texts,
              addressTexts,
              mapsEmbedUrls,
              imageClues,
              jsonLdRawAddresses: jsonLdRawAddresses.slice(0, 6),
              mainBodyExcerpt,
              schemaTypes: Array.from(new Set(schemaTypes)),
              rawNavLinks,
              socialLinks,
            };
          });

          const seenPaths = new Set<string>();
          const navLinks: BrowserReconNavLink[] = [];
          for (const item of dom.rawNavLinks) {
            const path = normalizeInternalPath(
              item.href,
              target.origin,
              target.registrableDomain,
            );
            if (!path || seenPaths.has(path)) continue;
            seenPaths.add(path);
            navLinks.push({
              label: item.label || path,
              path,
            });
            if (navLinks.length >= 60) break;
          }

          const finalUrl = page.url();
          if (options.onHtmlCaptured) {
            options.onHtmlCaptured(finalUrl, html);
          }
          const data: BrowserReconData = {
            httpStatus,
            finalUrl,
            redirected: finalUrl.replace(/\/+$/, "") !== target.normalizedUrl.replace(/\/+$/, ""),
            headers,
            cmsAndStack: detectCmsAndStack(html, headers),
            trackingPixels: detectPixels(html, networkUrls),
            title: dom.title,
            titleLength: dom.title ? dom.title.length : 0,
            metaDescription: dom.metaDescription,
            metaDescriptionLength: dom.metaDescription ? dom.metaDescription.length : 0,
            canonicalUrl: dom.canonicalUrl,
            h1: dom.h1,
            h1Count: dom.h1.length,
            h2Count: dom.h2Count,
            h2Texts: dom.h2Texts,
            h3Texts: dom.h3Texts,
            addressTexts: dom.addressTexts,
            mapsEmbedUrls: dom.mapsEmbedUrls,
            imageClues: dom.imageClues,
            jsonLdRawAddresses: dom.jsonLdRawAddresses,
            mainBodyExcerpt: dom.mainBodyExcerpt,
            hasViewportMeta: dom.hasViewportMeta,
            brokenAssetCount,
            hasMixedContent,
            schemaTypes: dom.schemaTypes,
            navLinks,
            socialLinks: dom.socialLinks,
            marketingSignals: detectMarketingSignals(html, networkUrls),
          };

          if (options.onPageReady) {
            try {
              await options.onPageReady({ page, data });
            } catch (err) {
              console.warn(
                "[browserRecon] onPageReady callback failed:",
                err instanceof Error ? err.message : String(err),
              );
            }
          }

          return makeModuleResult<BrowserReconData>(SOURCE, "ok", data, startedAtMs, {
            httpStatus,
          });
        });
      } finally {
        clearTimeout(hardTimer);
      }
    },
  );
}
