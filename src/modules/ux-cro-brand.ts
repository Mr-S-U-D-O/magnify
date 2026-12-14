import { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "playwright";
import type {
  AccessibilityAuditData,
  AxeViolationSummary,
  BrandProfileData,
  CroAuditData,
  ModuleResult,
  NormalizedTarget,
  UxCroBrandData,
} from "../types/audit.js";
import { withIsolatedBrowserContext } from "../utils/browser.js";
import { TTL_48H_MS } from "../utils/cache.js";
import { makeModuleResult, runWithCacheAndIsolation } from "../utils/http.js";
import { assertSafePublicUrl, assertSafeResolvedUrl } from "../utils/url.js";

const SOURCE = "uxCroBrand";
const TIMEOUT_MS = 25_000;
const AXE_TIMEOUT_MS = 10_000;

export interface UxCroBrandOptions {
  bypassCache?: boolean;
  page?: Page;
}

function cleanText(raw: string | null | undefined, maxLen = 260): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1).trimEnd()}…` : cleaned;
}

export function cleanBrandDisplayName(raw: string | null | undefined, fallbackDomain: string): string {
  if (!raw) return fallbackDomain;
  let cleaned = raw
    .replace(/[®™©]/g, "")
    .replace(/(?:\+?\d[\d\s\-()]{7,})/g, " ")
    .replace(/\b(?:call\s+us|call\s+now|call\b|no\s+call\s+out|24\/7|free\s+quote|official\s+site|home\b).*$/i, "")
    .replace(/\s+/g, " ")
    .trim();

  const segments = cleaned
    .split(/\s*[|\-–—:]\s*/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);

  if (segments.length > 0) {
    cleaned = segments[0]!;
  }

  cleaned = cleaned.replace(/^[\s\-–—:|,]+|[\s\-–—:|,]+$/g, "").trim();
  if (cleaned.length < 2) return fallbackDomain;
  if (cleaned.length > 42) {
    const cut = cleaned.slice(0, 42);
    const lastSpace = cut.lastIndexOf(" ");
    cleaned = (lastSpace > 18 ? cut.slice(0, lastSpace) : cut).trim();
  }
  return cleaned || fallbackDomain;
}

function pickCleanBusinessName(
  jsonLdName: string | null,
  ogSiteName: string | null,
  title: string | null,
  fallbackDomain: string,
): string {
  if (jsonLdName && jsonLdName.trim().length >= 2 && jsonLdName.trim().length <= 80) {
    return cleanBrandDisplayName(jsonLdName, fallbackDomain);
  }
  if (ogSiteName && ogSiteName.trim().length >= 2 && ogSiteName.trim().length <= 80) {
    return cleanBrandDisplayName(ogSiteName, fallbackDomain);
  }
  if (title) {
    const parts = title
      .split(/\s*[|\-–—:]\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      const candidate = parts.length > 1 && parts[parts.length - 1]!.length <= 35
        ? parts[parts.length - 1]!
        : parts[0]!;
      if (candidate.length >= 2) {
        return cleanBrandDisplayName(candidate, fallbackDomain);
      }
    }
  }
  return fallbackDomain;
}

function safeLogoUrl(rawUrl: string | null, baseOrigin: string): string | null {
  if (!rawUrl) return null;
  try {
    const resolved = new URL(rawUrl, baseOrigin).toString();
    assertSafePublicUrl(resolved);
    return resolved;
  } catch {
    return null;
  }
}

export async function analyzeUxCroBrandOnPage(
  page: Page,
  target: NormalizedTarget,
): Promise<UxCroBrandData> {
  await page.evaluate("window.__name = window.__name || function(t){return t};").catch(() => {});
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(150);

  const desktopEval = await page.evaluate(() => {
    const ctaRegex =
      /\b(quote|book|shop|call|contact|buy|start|schedule|enquire|inquire|get|order|request|consult|free|learn more|view|explore|sign up|try)\b/i;

    const toHex = (rgbStr: string): string | null => {
      const m = rgbStr.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
      if (!m) return null;
      const r = Number(m[1]);
      const g = Number(m[2]);
      const b = Number(m[3]);
      if ([r, g, b].some((n) => Number.isNaN(n))) return null;
      // Filter near-white, near-black, and grayscale
      if (r > 240 && g > 240 && b > 240) return null;
      if (r < 25 && g < 25 && b < 25) return null;
      if (Math.max(r, g, b) - Math.min(r, g, b) < 18) return null;
      return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    };

    const isVisible = (el: Element): boolean => {
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    // Brand identity
    let jsonLdName: string | null = null;
    let jsonLdLogo: string | null = null;
    for (const s of Array.from(document.querySelectorAll('script[type="application/ld+json"]'))) {
      try {
        const parsed = JSON.parse(s.textContent ?? "");
        const stack: unknown[] = [parsed];
        while (stack.length > 0) {
          const node = stack.pop();
          if (!node || typeof node !== "object") continue;
          if (Array.isArray(node)) {
            stack.push(...node);
            continue;
          }
          const obj = node as Record<string, unknown>;
          const typeVal = Array.isArray(obj["@type"]) ? obj["@type"].join(",") : String(obj["@type"] ?? "");
          if (/Organization|LocalBusiness|Store|Corporation|ProfessionalService/i.test(typeVal)) {
            if (typeof obj["name"] === "string" && !jsonLdName) jsonLdName = obj["name"];
            if (typeof obj["logo"] === "string" && !jsonLdLogo) jsonLdLogo = obj["logo"];
            if (obj["logo"] && typeof obj["logo"] === "object" && typeof (obj["logo"] as Record<string, unknown>)["url"] === "string" && !jsonLdLogo) {
              jsonLdLogo = (obj["logo"] as Record<string, unknown>)["url"] as string;
            }
          }
          if (obj["@graph"]) stack.push(obj["@graph"]);
        }
      } catch {
        // ignore
      }
    }

    const ogSiteName =
      document.querySelector('meta[property="og:site_name"]')?.getAttribute("content")?.trim() ?? null;
    const ogDesc =
      document.querySelector('meta[property="og:description"]')?.getAttribute("content")?.trim() ?? null;
    const metaDesc =
      document.querySelector('meta[name="description"]')?.getAttribute("content")?.trim() ?? null;
    const title = document.title?.trim() ?? null;

    const headerLogoImg = document.querySelector(
      'header img[src], nav img[src], [class*="logo" i] img[src]',
    ) as HTMLImageElement | null;
    const rawLogoUrl = headerLogoImg?.getAttribute("src") ?? jsonLdLogo ?? null;

    const colors: string[] = [];
    const themeColor = document.querySelector('meta[name="theme-color"]')?.getAttribute("content")?.trim();
    if (themeColor && /^#[0-9a-f]{3,6}$/i.test(themeColor)) {
      colors.push(themeColor.toLowerCase());
    }
    const colorTargets = Array.from(
      document.querySelectorAll('header, nav, a[class*="btn" i], button, [class*="button" i], h1, a'),
    ).slice(0, 40);
    for (const el of colorTargets) {
      const cs = window.getComputedStyle(el);
      const bg = toHex(cs.backgroundColor);
      const fg = toHex(cs.color);
      if (bg && !colors.includes(bg)) colors.push(bg);
      if (fg && !colors.includes(fg)) colors.push(fg);
      if (colors.length >= 3) break;
    }

    const h1Text = (document.querySelector("h1")?.textContent ?? "").replace(/\s+/g, " ").trim();
    const heroParagraph = Array.from(document.querySelectorAll("main p, section p, header + div p"))
      .map((p) => (p.textContent ?? "").replace(/\s+/g, " ").trim())
      .find((t) => t.length >= 25 && t.length <= 280) ?? null;

    // Above-the-fold Desktop CTA
    let hasAboveFoldCtaDesktop = false;
    let primaryCtaText: string | null = null;
    const interactiveEls = Array.from(
      document.querySelectorAll('a, button, input[type="submit"]'),
    );
    for (const el of interactiveEls) {
      if (!isVisible(el)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.top < 0 || rect.top >= 900 || rect.width < 44 || rect.height < 22) continue;
      const txt = (
        (el as HTMLInputElement).value ||
        el.textContent ||
        el.getAttribute("aria-label") ||
        ""
      )
        .replace(/\s+/g, " ")
        .trim();
      if (txt && txt.length <= 60 && ctaRegex.test(txt)) {
        hasAboveFoldCtaDesktop = true;
        if (!primaryCtaText) primaryCtaText = txt;
      }
    }

    // Contact & Conversion Signals
    const telLinks = document.querySelectorAll('a[href^="tel:"]');
    const waMatch =
      document.querySelectorAll('a[href*="wa.me"], a[href*="whatsapp.com"], a[href^="whatsapp:"], [class*="whatsapp" i], [id*="whatsapp" i], iframe[src*="whatsapp" i]').length > 0;

    let hasLeadOrContactForm = false;
    for (const form of Array.from(document.querySelectorAll("form"))) {
      if (!isVisible(form)) continue;
      if (
        form.querySelector(
          'input[type="email"], input[type="tel"], textarea, input[name*="email" i], input[name*="phone" i], input[name*="name" i]',
        )
      ) {
        hasLeadOrContactForm = true;
        break;
      }
    }

    const htmlLower = document.documentElement.innerHTML.toLowerCase();
    let liveChatProvider: string | null = null;
    const chatMap: Array<[string, string]> = [
      ["intercom", "Intercom"],
      ["tawk.to", "Tawk.to"],
      ["crisp.chat", "Crisp"],
      ["js.driftt.com", "Drift"],
      ["hs-scripts.com", "HubSpot Chat"],
      ["zdassets.com", "Zendesk"],
      ["tidio", "Tidio"],
      ["livechatinc.com", "LiveChat"],
    ];
    for (const [marker, name] of chatMap) {
      if (htmlLower.includes(marker)) {
        liveChatProvider = name;
        break;
      }
    }

    const bodyText = (document.body?.innerText ?? "").toLowerCase();
    const trustDetails: string[] = [];
    if (/\b(testimonial|client review|customer review|google review|rated \d|trustpilot|hellopeter)\b/i.test(bodyText)) {
      trustDetails.push("Reviews/Testimonials");
    }
    if (/\b(guarantee|warranty|certified|accredited|money[- ]back)\b/i.test(bodyText)) {
      trustDetails.push("Guarantee/Certification");
    }
    if (/(payfast|peach payments|stripe|yoco|ozow|visa|mastercard|secure checkout|ssl secure)/i.test(htmlLower)) {
      trustDetails.push("Payment/Security Badges");
    }
    if (/\b(trusted by|our clients|as seen in)\b/i.test(bodyText)) {
      trustDetails.push("Client Logos/Social Proof");
    }

    const hasPricingOrTransparentOffer =
      /(?:R\s?\d{2,}|\$\s?\d{2,}|£\s?\d{2,}|€\s?\d{2,})/.test(document.body?.innerText ?? "") ||
      Array.from(document.querySelectorAll("a")).some((a) =>
        /\b(pricing|packages|rates|plans|shop|products)\b/i.test(a.textContent ?? ""),
      );

    let brokenImagesCount = 0;
    for (const img of Array.from(document.querySelectorAll("img"))) {
      const rect = img.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      if (img.complete && img.naturalWidth === 0) {
        brokenImagesCount += 1;
      }
    }

    return {
      jsonLdName,
      ogSiteName,
      title,
      taglineRaw: ogDesc ?? metaDesc ?? heroParagraph,
      rawLogoUrl,
      brandColors: colors.slice(0, 3),
      primaryOfferingRaw: h1Text || heroParagraph,
      hasAboveFoldCtaDesktop,
      primaryCtaText,
      phoneNumbersCount: telLinks.length,
      hasClickToCall: telLinks.length > 0,
      hasWhatsAppWidget: waMatch,
      hasLeadOrContactForm,
      hasLiveChat: Boolean(liveChatProvider),
      liveChatProvider,
      hasTrustSignals: trustDetails.length > 0,
      trustSignalDetails: trustDetails,
      hasPricingOrTransparentOffer,
      brokenImagesCount,
    };
  });

  // Run @axe-core/playwright on Desktop (with 10s safety cap)
  let accessibility: AccessibilityAuditData = {
    totalViolations: 0,
    criticalCount: 0,
    seriousCount: 0,
    topViolations: [],
  };
  try {
    const axePromise = new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    const timeoutPromise = new Promise<null>((resolve) =>
      setTimeout(() => resolve(null), AXE_TIMEOUT_MS),
    );
    const axeResult = await Promise.race([axePromise, timeoutPromise]);
    if (axeResult && Array.isArray(axeResult.violations)) {
      const violations = axeResult.violations;
      const criticalCount = violations.filter((v) => v.impact === "critical").length;
      const seriousCount = violations.filter((v) => v.impact === "serious").length;
      const topViolations: AxeViolationSummary[] = violations.slice(0, 5).map((v) => ({
        id: v.id,
        impact: v.impact ?? "moderate",
        help: v.help,
        nodesCount: v.nodes.length,
        sampleSelector:
          v.nodes[0]?.target && Array.isArray(v.nodes[0].target)
            ? String(v.nodes[0].target[0] ?? "")
            : null,
      }));
      accessibility = {
        totalViolations: violations.length,
        criticalCount,
        seriousCount,
        topViolations,
      };
    }
  } catch {
    // Keep non-fatal fallback if axe-core fails on an unusual CSP/DOM
  }

  // Mobile viewport (390x844) CRO checks
  let mobileEval = {
    hasAboveFoldCtaMobile: false,
    mobileHorizontalOverflow: false,
    smallTapTargetsCount: 0,
  };
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    mobileEval = await page.evaluate(() => {
      const ctaRegex =
        /\b(quote|book|shop|call|contact|buy|start|schedule|enquire|inquire|get|order|request|consult|free|learn more|view|explore|sign up|try)\b/i;

      const isVisible = (el: Element): boolean => {
        const style = window.getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
          return false;
        }
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };

      const interactive = Array.from(document.querySelectorAll('a, button, input[type="submit"]'));
      let hasAboveFoldCtaMobile = false;
      const rects: DOMRect[] = [];

      for (const el of interactive) {
        if (!isVisible(el)) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top >= 0 && rect.top < 844 && rect.width >= 40 && rect.height >= 20) {
          const txt = (
            (el as HTMLInputElement).value ||
            el.textContent ||
            el.getAttribute("aria-label") ||
            ""
          )
            .replace(/\s+/g, " ")
            .trim();
          if (txt && txt.length <= 60 && ctaRegex.test(txt)) {
            hasAboveFoldCtaMobile = true;
          }
        }
        if (rect.top >= 0 && rect.top < 1200) {
          rects.push(rect);
        }
      }

      let smallTapTargetsCount = 0;
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i]!;
        if (r.width < 40 || r.height < 40) {
          const tooClose = rects.some((other, j) => {
            if (i === j) return false;
            const dx = Math.max(0, Math.max(other.left - r.right, r.left - other.right));
            const dy = Math.max(0, Math.max(other.top - r.bottom, r.top - other.bottom));
            return dx < 8 && dy < 8;
          });
          if (tooClose) smallTapTargetsCount += 1;
        }
      }

      const mobileHorizontalOverflow =
        document.documentElement.scrollWidth > window.innerWidth + 2;

      return {
        hasAboveFoldCtaMobile,
        mobileHorizontalOverflow,
        smallTapTargetsCount,
      };
    });
  } finally {
    await page.setViewportSize({ width: 1440, height: 900 }).catch(() => {});
  }

  const brandProfile: BrandProfileData = {
    businessName: pickCleanBusinessName(
      desktopEval.jsonLdName,
      desktopEval.ogSiteName,
      desktopEval.title,
      target.registrableDomain,
    ),
    taglineOrDescription: cleanText(desktopEval.taglineRaw, 260),
    logoUrl: safeLogoUrl(desktopEval.rawLogoUrl, target.origin),
    brandColors: desktopEval.brandColors,
    primaryOfferingSummary: cleanText(desktopEval.primaryOfferingRaw, 180),
  };

  const croAudit: CroAuditData = {
    hasAboveFoldCtaDesktop: desktopEval.hasAboveFoldCtaDesktop,
    hasAboveFoldCtaMobile: mobileEval.hasAboveFoldCtaMobile,
    primaryCtaText: desktopEval.primaryCtaText,
    hasClickToCall: desktopEval.hasClickToCall,
    phoneNumbersCount: desktopEval.phoneNumbersCount,
    hasWhatsAppWidget: desktopEval.hasWhatsAppWidget,
    hasLeadOrContactForm: desktopEval.hasLeadOrContactForm,
    hasLiveChat: desktopEval.hasLiveChat,
    liveChatProvider: desktopEval.liveChatProvider,
    hasTrustSignals: desktopEval.hasTrustSignals,
    trustSignalDetails: desktopEval.trustSignalDetails,
    hasPricingOrTransparentOffer: desktopEval.hasPricingOrTransparentOffer,
    mobileHorizontalOverflow: mobileEval.mobileHorizontalOverflow,
    smallTapTargetsCount: mobileEval.smallTapTargetsCount,
    brokenImagesCount: desktopEval.brokenImagesCount,
  };

  return { brandProfile, croAudit, accessibility };
}

export async function runUxCroBrand(
  target: NormalizedTarget,
  options: UxCroBrandOptions = {},
): Promise<ModuleResult<UxCroBrandData>> {
  return runWithCacheAndIsolation<UxCroBrandData>(
    SOURCE,
    target.normalizedUrl,
    TTL_48H_MS,
    Boolean(options.bypassCache),
    async (startedAtMs) => {
      if (options.page) {
        const data = await analyzeUxCroBrandOnPage(options.page, target);
        return makeModuleResult<UxCroBrandData>(SOURCE, "ok", data, startedAtMs);
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      try {
        return await withIsolatedBrowserContext(async (context) => {
          const page = await context.newPage();
          page.setDefaultTimeout(TIMEOUT_MS);
          await assertSafeResolvedUrl(target.normalizedUrl);
          const res = await page.goto(target.normalizedUrl, {
            waitUntil: "domcontentloaded",
            timeout: 20_000,
          });
          if (!res) {
            return makeModuleResult<UxCroBrandData>(SOURCE, "error", null, startedAtMs, {
              reason: "No HTTP response received for UX/CRO audit",
            });
          }
          await assertSafeResolvedUrl(page.url());
          await page.waitForLoadState("networkidle", { timeout: 4_000 }).catch(() => {});
          const data = await analyzeUxCroBrandOnPage(page, target);
          return makeModuleResult<UxCroBrandData>(SOURCE, "ok", data, startedAtMs, {
            httpStatus: res.status(),
          });
        });
      } finally {
        clearTimeout(timer);
      }
    },
  );
}
