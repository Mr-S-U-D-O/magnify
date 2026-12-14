import type { Page } from "playwright";
import type {
  BrowserReconData,
  BrowserReconHeaders,
  BrowserReconNavLink,
  ModuleResult,
  NormalizedTarget,
} from "../types/audit.js";
import { withIsolatedBrowserContext } from "../utils/browser.js";
import { TTL_48H_MS } from "../utils/cache.js";
import { makeModuleResult, runWithCacheAndIsolation } from "../utils/http.js";
import { assertSafePublicUrl, assertSafeResolvedUrl, normalizeInternalPath } from "../utils/url.js";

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

function detectPixels(html: string, networkUrls: string[]): string[] {
  const found = new Set<string>();
  const combined = `${html}\n${networkUrls.join("\n")}`;

  if (/G-[A-Z0-9]{6,}/i.test(combined) || /googletagmanager\.com\/gtag\/js/i.test(combined)) {
    found.add("GA4");
  }
  if (/GTM-[A-Z0-9]{5,}/i.test(combined) || /googletagmanager\.com\/gtm\.js/i.test(combined)) {
    found.add("GTM");
  }
  if (/connect\.facebook\.net|fbq\(/i.test(combined)) {
    found.add("Meta Pixel");
  }
  if (/AW-\d+|googleadservices\.com/i.test(combined)) {
    found.add("Google Ads");
  }
  if (/analytics\.tiktok\.com|ttq\./i.test(combined)) {
    found.add("TikTok Pixel");
  }
  if (/snap\.licdn\.com|_linkedin_partner_id/i.test(combined)) {
    found.add("LinkedIn Insight");
  }
  if (/static\.hotjar\.com|clarity\.ms/i.test(combined)) {
    if (/static\.hotjar\.com/i.test(combined)) found.add("Hotjar");
    if (/clarity\.ms/i.test(combined)) found.add("Microsoft Clarity");
  }
  if (/bat\.bing\.com|uetq/i.test(combined)) {
    found.add("Microsoft UET");
  }

  return Array.from(found);
}

function detectMarketingSignals(html: string, networkUrls: string[]): string[] {
  const found = new Set<string>();
  const combined = `${html}\n${networkUrls.join("\n")}`;

  const patterns: Array<[RegExp, string]> = [
    [/klaviyo\.com|_learnq/i, "Klaviyo"],
    [/js\.hs-scripts\.com|hsforms\.net|hubspot/i, "HubSpot"],
    [/chimpstatic\.com|list-manage\.com|mailchimp/i, "Mailchimp"],
    [/activehosted\.com|trackcmp\.net/i, "ActiveCampaign"],
    [/sibautomation\.com|brevo\.com|sendinblue/i, "Brevo"],
    [/zoho\.com\/crm|salesiq\.zoho/i, "Zoho CRM"],
    [/calendly\.com/i, "Calendly"],
    [/acuityscheduling\.com/i, "Acuity"],
    [/intercom/i, "Intercom"],
    [/tawk\.to/i, "Tawk.to"],
    [/crisp\.chat/i, "Crisp"],
    [/js\.driftt\.com/i, "Drift"],
    [/zdassets\.com/i, "Zendesk"],
    [/tidio/i, "Tidio"],
    [/livechatinc\.com/i, "LiveChat"],
    [/mixpanel\.com/i, "Mixpanel"],
    [/plausible\.io/i, "Plausible"],
  ];

  for (const [re, label] of patterns) {
    if (re.test(combined)) found.add(label);
  }

  return Array.from(found);
}

export async function runBrowserRecon(
  target: NormalizedTarget,
  options: {
    bypassCache?: boolean;
    onPageReady?: (ctx: { page: Page; data: BrowserReconData }) => Promise<void>;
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
            const h2Count = document.querySelectorAll("h2").length;

            const schemaTypes: string[] = [];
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
                  if (typeof t === "string") schemaTypes.push(t);
                  else if (Array.isArray(t)) {
                    for (const v of t) {
                      if (typeof v === "string") schemaTypes.push(v);
                    }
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
            hasViewportMeta: dom.hasViewportMeta,
            brokenAssetCount,
            hasMixedContent,
            schemaTypes: dom.schemaTypes,
            navLinks,
            socialLinks: dom.socialLinks,
            marketingSignals: detectMarketingSignals(html, networkUrls),
          };

          if (options.onPageReady) {
            await options.onPageReady({ page, data }).catch(() => {});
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
