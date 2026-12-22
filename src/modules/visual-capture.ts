import fs from "node:fs/promises";
import path from "node:path";
import type { BrowserContext, Page } from "playwright";
import { assertSafeAuditId, getOutputDir, PathTraversalError } from "../server/store.js";
import type {
  BrowserReconData,
  ModuleResult,
  NormalizedTarget,
  PageSpeedData,
  UxCroBrandData,
  VisualAnnotation,
  VisualAssetFile,
  VisualCaptureData,
} from "../types/audit.js";
import { installSsrfRouteGuard, withIsolatedBrowserContext } from "../utils/browser.js";
import { makeModuleResult } from "../utils/http.js";
import { assertSafeResolvedUrl } from "../utils/url.js";
import { detectWafChallenge } from "./browser-recon.js";

const SOURCE = "visualCapture";
const MAX_JPEG_BYTES = 350 * 1024;
const TIMEOUT_MS = 25_000;

export interface VisualCaptureOptions {
  auditId?: string;
  outputDir?: string;
  skipVisuals?: boolean;
  page?: Page;
  browserRecon?: BrowserReconData | null;
  uxCroBrand?: UxCroBrandData | null;
  pagespeed?: PageSpeedData | null;
}

export function resolveAssetsDir(auditId: string, outputDir?: string): string {
  const safeId = assertSafeAuditId(auditId);
  const baseDir = path.resolve(getOutputDir(outputDir));
  const targetDir = path.resolve(baseDir, `${safeId}-assets`);
  const prefix = baseDir + path.sep;
  if (!targetDir.startsWith(prefix)) {
    throw new PathTraversalError(`Resolved assets path escapes output directory: "${safeId}-assets"`);
  }
  return targetDir;
}

async function saveCompressedJpeg(
  page: Page,
  destPath: string,
  clip?: { x: number; y: number; width: number; height: number },
): Promise<VisualAssetFile> {
  const qualities = [78, 62, 48];
  let finalBuf: Buffer | null = null;

  for (const quality of qualities) {
    const buf = await page.screenshot({
      type: "jpeg",
      quality,
      fullPage: false,
      ...(clip ? { clip } : {}),
    });
    finalBuf = buf;
    if (buf.byteLength <= MAX_JPEG_BYTES) {
      break;
    }
  }

  const output = finalBuf!;
  await fs.writeFile(destPath, output);
  const vp = page.viewportSize();
  return {
    filename: path.basename(destPath),
    sizeBytes: output.byteLength,
    width: clip ? Math.round(clip.width) : vp?.width,
    height: clip ? Math.round(clip.height) : vp?.height,
  };
}

async function dismissCookieBannersSafely(page: Page): Promise<void> {
  await page.evaluate("window.__name = window.__name || function(t){return t};").catch(() => {});
  await page
    .evaluate(() => {
      const btnTexts =
        /^(accept all|accept all cookies|accept & continue|accept and continue|allow all|allow cookies|i accept|i agree|accept|agree|got it|ok|dismiss|close)$/i;
      const candidates = Array.from(
        document.querySelectorAll(
          '[id*="cookie" i] button, [id*="cookie" i] [role="button"], [id*="cookie" i] a, [class*="cookie" i] button, [class*="cookie" i] [role="button"], [class*="cookie" i] a, [id*="consent" i] button, [id*="consent" i] [role="button"], [id*="consent" i] a, [class*="consent" i] button, [class*="consent" i] [role="button"], [class*="consent" i] a, [aria-label*="close" i]',
        ),
      ) as HTMLElement[];
      for (const el of candidates) {
        const txt = (el.textContent ?? "").replace(/\s+/g, " ").trim();
        if (btnTexts.test(txt) || el.getAttribute("aria-label")?.toLowerCase().includes("close")) {
          el.click();
          break;
        }
      }
    })
    .catch(() => {});
  await page.waitForTimeout(150);
}

async function detectVisualObstructionOrBlank(page: Page): Promise<string | undefined> {
  return page
    .evaluate(() => {
      const vw = window.innerWidth || 1440;
      const vh = window.innerHeight || 900;
      const visibleTextLen = (document.body?.innerText ?? "").replace(/\s+/g, " ").trim().length;
      const hasMedia =
        document.querySelectorAll("img, svg, video, canvas").length > 0;
      if (visibleTextLen < 20 && !hasMedia) {
        return "Page rendered blank or near-empty (<20 visible chars, zero media elements)";
      }

      const centerEl = document.elementFromPoint(Math.floor(vw / 2), Math.floor(vh / 2));
      if (centerEl && centerEl !== document.body && centerEl !== document.documentElement) {
        let cur: HTMLElement | null = centerEl as HTMLElement;
        while (cur && cur !== document.body) {
          const style = window.getComputedStyle(cur);
          if (style.position === "fixed" || style.position === "sticky") {
            const rect = cur.getBoundingClientRect();
            const areaRatio = (rect.width * rect.height) / (vw * vh);
            if (areaRatio >= 0.45 && !cur.querySelector("main, header, nav, h1")) {
              return `Large fixed overlay (${Math.round(areaRatio * 100)}% of viewport) still covering center`;
            }
          }
          cur = cur.parentElement;
        }
      }
      return undefined;
    })
    .catch(() => undefined);
}

interface PinCandidate {
  viewport: "desktop" | "mobile";
  severity: "critical" | "warning" | "positive";
  label: string;
  detail: string;
  selector: string;
  fallbackBox?: { x: number; y: number; width: number; height: number };
}

function buildDeterministicPinCandidates(
  browserRecon: BrowserReconData | null | undefined,
  uxCro: UxCroBrandData | null | undefined,
  pagespeed: PageSpeedData | null | undefined,
): PinCandidate[] {
  const candidates: PinCandidate[] = [];
  const cro = uxCro?.croAudit;
  const mobLcpMs = pagespeed?.mobile?.vitals.lcpMs ?? null;

  // 1. Missing/weak above-the-fold CTA
  if (cro && !cro.hasAboveFoldCtaDesktop) {
    candidates.push({
      viewport: "desktop",
      severity: "critical",
      label: "No clear action button above the fold",
      detail: "Desktop visitors see the hero without an immediate primary call-to-action button.",
      selector: "main section, header + div, main, body",
    });
  }
  if (cro && !cro.hasAboveFoldCtaMobile) {
    candidates.push({
      viewport: "mobile",
      severity: "critical",
      label: "Mobile above-the-fold CTA missing",
      detail: "Mobile visitors (390px) must scroll before finding a clear action button.",
      selector: "main section, header + div, main, body",
    });
  }

  // 2. Large unoptimized hero image / slow LCP
  if (mobLcpMs && mobLcpMs > 2500) {
    candidates.push({
      viewport: "desktop",
      severity: mobLcpMs > 4000 ? "critical" : "warning",
      label: `Slow hero load (${(mobLcpMs / 1000).toFixed(1)}s mobile LCP)`,
      detail: "Main above-the-fold visual exceeds Google's 2.5s speed threshold.",
      selector: "main img, section img, header + div img, img",
    });
  }

  // 3. Missing/duplicate H1
  if (browserRecon && browserRecon.h1Count !== 1) {
    candidates.push({
      viewport: "desktop",
      severity: browserRecon.h1Count === 0 ? "critical" : "warning",
      label:
        browserRecon.h1Count === 0
          ? "Missing main H1 headline"
          : `Multiple H1 headlines (${browserRecon.h1Count})`,
      detail:
        browserRecon.h1Count === 0
          ? "Google and visitors lack a single clear H1 headline summarizing your offer."
          : "Multiple H1 tags dilute primary keyword focus.",
      selector: "h1, header, main",
    });
  }

  // 4. Mobile horizontal overflow or cramped tap targets
  if (cro?.mobileHorizontalOverflow) {
    candidates.push({
      viewport: "mobile",
      severity: "critical",
      label: "Mobile horizontal overflow detected",
      detail: "Page content overflows past 390px width, causing sideways scrolling on phones.",
      selector: "main, section, header, body",
    });
  } else if (cro && cro.smallTapTargetsCount > 2) {
    candidates.push({
      viewport: "mobile",
      severity: "warning",
      label: `${cro.smallTapTargetsCount} cramped mobile tap targets`,
      detail: "Small or tightly packed buttons/links (<40px) increase mobile mis-taps.",
      selector: "header nav, header, nav",
    });
  }

  // 5. Broken image or missing contact/WhatsApp in header
  if (cro && cro.brokenImagesCount > 0) {
    candidates.push({
      viewport: "desktop",
      severity: "critical",
      label: `${cro.brokenImagesCount} broken image(s) on page`,
      detail: "One or more visible images failed to load (naturalWidth = 0).",
      selector: "img",
    });
  } else if (cro && !cro.hasClickToCall && !cro.hasWhatsAppWidget) {
    candidates.push({
      viewport: "mobile",
      severity: "warning",
      label: "No tap-to-call or WhatsApp entry",
      detail: "High-intent mobile visitors cannot call or WhatsApp directly from the page.",
      selector: "header, nav, footer",
    });
  }

  // Truthful positive pins if fewer than 2 issues found
  if (candidates.length < 2) {
    if (cro?.hasAboveFoldCtaDesktop) {
      candidates.push({
        viewport: "desktop",
        severity: "positive",
        label: `Clear hero CTA: "${cro.primaryCtaText ?? "Action Button"}"`,
        detail: "Primary call-to-action is visible immediately above the fold on desktop.",
        selector: 'main a, main button, section a, section button, header a[href]',
      });
    }
    if (cro?.hasWhatsAppWidget || cro?.hasClickToCall) {
      candidates.push({
        viewport: "mobile",
        severity: "positive",
        label: cro.hasWhatsAppWidget ? "Direct WhatsApp lead channel active" : "Tap-to-call link active",
        detail: "Mobile visitors have a 1-tap direct contact path.",
        selector: 'a[href^="tel:"], a[href*="wa.me"], a[href*="whatsapp.com"], header',
      });
    }
  }

  return candidates.slice(0, 4);
}

async function injectPinsOnPage(
  page: Page,
  pins: Array<PinCandidate & { pinNumber: number }>,
): Promise<Array<{ pinNumber: number; box: { x: number; y: number; width: number; height: number } | null }>> {
  return page.evaluate((pinList) => {
    const existing = document.getElementById("__magnify_overlay_root");
    if (existing) existing.remove();

    const root = document.createElement("div");
    root.id = "__magnify_overlay_root";
    root.style.position = "fixed";
    root.style.inset = "0";
    root.style.pointerEvents = "none";
    root.style.zIndex = "2147483647";
    document.body.appendChild(root);

    const results: Array<{ pinNumber: number; box: { x: number; y: number; width: number; height: number } | null }> = [];
    const vpW = window.innerWidth;
    const vpH = window.innerHeight;

    for (const pin of pinList) {
      const selectors = pin.selector.split(",").map((s) => s.trim());
      let targetEl: Element | null = null;
      for (const sel of selectors) {
        try {
          const found = document.querySelector(sel);
          if (found) {
            const r = found.getBoundingClientRect();
            if (r.width > 10 && r.height > 10) {
              targetEl = found;
              break;
            }
          }
        } catch {
          // ignore invalid selector
        }
      }

      const rect = targetEl ? targetEl.getBoundingClientRect() : null;
      const box = rect
        ? {
            x: Math.max(0, rect.left),
            y: Math.max(0, rect.top),
            width: Math.min(vpW - Math.max(0, rect.left), rect.width),
            height: Math.min(vpH - Math.max(0, rect.top), rect.height),
          }
        : null;

      const color =
        pin.severity === "critical"
          ? "#dc2626"
          : pin.severity === "warning"
            ? "#d97706"
            : "#059669";

      const badgeX = box ? Math.min(vpW - 36, Math.max(12, box.x + 12)) : 24 + (pin.pinNumber - 1) * 44;
      const badgeY = box ? Math.min(vpH - 36, Math.max(12, box.y + 12)) : 24;

      if (box && box.width > 20 && box.height > 20) {
        const outline = document.createElement("div");
        outline.style.position = "fixed";
        outline.style.left = `${box.x}px`;
        outline.style.top = `${box.y}px`;
        outline.style.width = `${Math.max(24, Math.min(box.width, vpW - box.x - 4))}px`;
        outline.style.height = `${Math.max(24, Math.min(box.height, vpH - box.y - 4))}px`;
        outline.style.border = `3px solid ${color}`;
        outline.style.borderRadius = "6px";
        outline.style.background = `${color}14`;
        root.appendChild(outline);
      }

      const badge = document.createElement("div");
      badge.textContent = String(pin.pinNumber);
      badge.style.position = "fixed";
      badge.style.left = `${badgeX}px`;
      badge.style.top = `${badgeY}px`;
      badge.style.width = "28px";
      badge.style.height = "28px";
      badge.style.borderRadius = "9999px";
      badge.style.background = color;
      badge.style.color = "#ffffff";
      badge.style.fontFamily = "system-ui, -apple-system, sans-serif";
      badge.style.fontWeight = "800";
      badge.style.fontSize = "14px";
      badge.style.display = "flex";
      badge.style.alignItems = "center";
      badge.style.justifyContent = "center";
      badge.style.boxShadow = "0 2px 8px rgba(0,0,0,0.45)";
      badge.style.border = "2px solid #ffffff";
      root.appendChild(badge);

      results.push({ pinNumber: pin.pinNumber, box });
    }

    return results;
  }, pins);
}

async function clearPinsOnPage(page: Page): Promise<void> {
  await page
    .evaluate(() => {
      document.getElementById("__magnify_overlay_root")?.remove();
    })
    .catch(() => {});
}

async function preparePageForVisualScreenshot(page: Page): Promise<void> {
  // 1. Let full load + initial subresources settle (non-fatal on slow streaming trackers)
  await page.waitForLoadState("load", { timeout: 4_500 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 2_500 }).catch(() => {});

  // 2. Trigger scroll-activated lazy loaders / Divi / Elementor / AOS observers, then return to top
  await page
    .evaluate(async () => {
      window.scrollTo(0, 360);
      await new Promise((r) => setTimeout(r, 180));
      window.scrollTo(0, 0);

      // Promote lazy-loaded images into eager src
      for (const img of Array.from(document.querySelectorAll("img"))) {
        const lazySrc =
          img.getAttribute("data-src") ||
          img.getAttribute("data-lazy-src") ||
          img.getAttribute("data-original") ||
          img.getAttribute("data-srcset");
        if (lazySrc && (!img.getAttribute("src") || img.src.startsWith("data:image/"))) {
          if (img.getAttribute("data-srcset") && !img.getAttribute("data-src")) {
            img.setAttribute("srcset", lazySrc);
          } else {
            img.setAttribute("src", lazySrc);
          }
        }
        img.loading = "eager";
      }

      // Remove full-screen preloader / splash curtains covering >=75% of the viewport
      // Never hide html/body or structural containers holding main/header/nav/h1
      const vw = window.innerWidth || 1440;
      const vh = window.innerHeight || 900;
      const preloaderSelectors =
        '#preloader, .preloader, .page-loader, .loader-wrapper, .loader-wrap, .et-fb-preloader';
      for (const el of Array.from(document.querySelectorAll(preloaderSelectors)) as HTMLElement[]) {
        if (el.tagName === "BODY" || el.tagName === "HTML") continue;
        if (el.querySelector("main, header, nav, h1, footer")) continue;
        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        const z = Number.parseInt(style.zIndex || "0", 10);
        if (
          (style.position === "fixed" || style.position === "absolute") &&
          (Number.isNaN(z) || z >= 10) &&
          rect.width >= vw * 0.75 &&
          rect.height >= vh * 0.75
        ) {
          el.style.setProperty("display", "none", "important");
          el.style.setProperty("opacity", "0", "important");
          el.style.setProperty("visibility", "hidden", "important");
        }
      }

      // Un-hide WordPress / Divi / Elementor / AOS / WPBakery scroll-reveal elements stuck at opacity:0
      if (!document.getElementById("__magnify_unhide_anim")) {
        const st = document.createElement("style");
        st.id = "__magnify_unhide_anim";
        st.textContent = `
          .et_animated, .et-waypoint, .elementor-invisible, [data-aos], .wow,
          .wpb_animate_when_almost_visible, .vc_custom_heading, .et_pb_module {
            opacity: 1 !important;
            visibility: visible !important;
            animation-play-state: paused !important;
          }
        `;
        document.head.appendChild(st);
      }

      // Wait briefly for web fonts & above-the-fold images to decode
      if (document.fonts && document.fonts.ready) {
        await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 900))]);
      }
      const pendingImgs = Array.from(document.querySelectorAll("img"))
        .filter((img) => {
          const r = img.getBoundingClientRect();
          return r.bottom > 0 && r.top < vh && !img.complete;
        })
        .slice(0, 8);
      if (pendingImgs.length > 0) {
        await Promise.race([
          Promise.all(
            pendingImgs.map(
              (img) =>
                new Promise<void>((res) => {
                  img.addEventListener("load", () => res(), { once: true });
                  img.addEventListener("error", () => res(), { once: true });
                }),
            ),
          ),
          new Promise((r) => setTimeout(r, 1_400)),
        ]);
      }
    })
    .catch(() => {});

  await dismissCookieBannersSafely(page);
  await page.waitForTimeout(250);
}

export async function captureVisualsOnPage(
  page: Page,
  target: NormalizedTarget,
  options: VisualCaptureOptions,
): Promise<VisualCaptureData> {
  const auditId = options.auditId ?? target.registrableDomain;
  const assetsDir = resolveAssetsDir(auditId, options.outputDir);
  await fs.mkdir(assetsDir, { recursive: true });

  // 1. Clean Desktop Hero (1440x900)
  await page.setViewportSize({ width: 1440, height: 900 });
  await preparePageForVisualScreenshot(page);
  const captureWarning = await detectVisualObstructionOrBlank(page);
  const desktopHero = await saveCompressedJpeg(page, path.join(assetsDir, "desktop-hero.jpg"));

  // 2. Build deterministic pins
  const rawCandidates = buildDeterministicPinCandidates(
    options.browserRecon,
    options.uxCroBrand,
    options.pagespeed,
  );

  const numbered = rawCandidates.map((c, idx) => ({ ...c, pinNumber: idx + 1 }));
  const desktopPins = numbered.filter((p) => p.viewport === "desktop");
  const mobilePins = numbered.filter((p) => p.viewport === "mobile");

  // Ensure at least 1 desktop pin if all were mobile
  if (desktopPins.length === 0 && numbered.length > 0) {
    desktopPins.push({ ...numbered[0]!, viewport: "desktop" });
  }

  const desktopBoxes = await injectPinsOnPage(page, desktopPins);
  const desktopAnnotated = await saveCompressedJpeg(
    page,
    path.join(assetsDir, "desktop-annotated.jpg"),
  );
  await clearPinsOnPage(page);

  // Up to 2 tight element crops from desktop annotations
  const crops: VisualAssetFile[] = [];
  const cropMap = new Map<number, string>();
  for (const item of desktopBoxes) {
    if (crops.length >= 2) break;
    if (!item.box || item.box.width < 40 || item.box.height < 24) continue;
    const pad = 16;
    const x = Math.max(0, Math.round(item.box.x - pad));
    const y = Math.max(0, Math.round(item.box.y - pad));
    if (x >= 1400 || y >= 860) continue;
    const width = Math.min(1440 - x, Math.max(120, Math.round(item.box.width + pad * 2)));
    const height = Math.min(900 - y, Math.max(40, Math.min(360, Math.round(item.box.height + pad * 2))));
    if (width < 40 || height < 24) continue;
    const cropFilename = `crop-${crops.length + 1}.jpg`;
    try {
      const cropAsset = await saveCompressedJpeg(page, path.join(assetsDir, cropFilename), {
        x,
        y,
        width,
        height,
      });
      crops.push(cropAsset);
      cropMap.set(item.pinNumber, cropFilename);
    } catch {
      // Non-fatal if an off-canvas element cannot be clipped
    }
  }

  // 3. Clean Mobile Hero (390x844) + Mobile Annotated
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
  await page.waitForTimeout(200);
  const mobileHero = await saveCompressedJpeg(page, path.join(assetsDir, "mobile-hero.jpg"));

  let mobileAnnotated: VisualAssetFile | undefined;
  if (mobilePins.length > 0) {
    await injectPinsOnPage(page, mobilePins);
    mobileAnnotated = await saveCompressedJpeg(page, path.join(assetsDir, "mobile-annotated.jpg"));
    await clearPinsOnPage(page);
  } else {
    // Still capture mobile-annotated as clean copy if no mobile-specific pins
    mobileAnnotated = await saveCompressedJpeg(page, path.join(assetsDir, "mobile-annotated.jpg"));
  }

  // Restore desktop viewport
  await page.setViewportSize({ width: 1440, height: 900 }).catch(() => {});

  const annotations: VisualAnnotation[] = numbered.map((p) => ({
    pinNumber: p.pinNumber,
    viewport: p.viewport,
    severity: p.severity,
    label: p.label,
    detail: p.detail,
    elementSelector: p.selector,
    ...(cropMap.has(p.pinNumber) ? { cropFilename: cropMap.get(p.pinNumber) } : {}),
  }));

  return {
    assetsDir,
    desktopHero,
    mobileHero,
    desktopAnnotated,
    mobileAnnotated,
    crops,
    annotations,
    ...(captureWarning ? { captureWarning } : {}),
  };
}

export async function runVisualCapture(
  target: NormalizedTarget,
  options: VisualCaptureOptions = {},
): Promise<ModuleResult<VisualCaptureData>> {
  const startedAtMs = Date.now();
  if (options.skipVisuals) {
    return makeModuleResult<VisualCaptureData>(SOURCE, "skipped", null, startedAtMs, {
      reason: "Skipped via --skip-visuals",
    });
  }

  try {
    if (options.page) {
      const data = await captureVisualsOnPage(options.page, target, options);
      return makeModuleResult<VisualCaptureData>(SOURCE, "ok", data, startedAtMs);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      return await withIsolatedBrowserContext(async (context) => {
        const page = await context.newPage();
        page.setDefaultTimeout(TIMEOUT_MS);
        await installSsrfRouteGuard(page);
        await assertSafeResolvedUrl(target.normalizedUrl);
        const res = await page.goto(target.normalizedUrl, {
          waitUntil: "domcontentloaded",
          timeout: 20_000,
        });
        if (!res) {
          return makeModuleResult<VisualCaptureData>(SOURCE, "error", null, startedAtMs, {
            reason: "No HTTP response received for visual capture",
          });
        }
        await assertSafeResolvedUrl(page.url());
        await page.waitForLoadState("networkidle", { timeout: 4_000 }).catch(() => {});
        const data = await captureVisualsOnPage(page, target, options);
        return makeModuleResult<VisualCaptureData>(SOURCE, "ok", data, startedAtMs, {
          httpStatus: res.status(),
        });
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = /timeout|abort/i.test(msg) ? "timeout" : "error";
    return makeModuleResult<VisualCaptureData>(SOURCE, status, null, startedAtMs, {
      reason: msg,
    });
  }
}

/**
 * Captures Competitor #1 desktop hero screenshot directly from an
 * already-open Playwright `Page` (single-pass reuse inside `benchmarkCompetitors`).
 */
export async function saveCompetitor1ScreenshotsFromPage(
  page: Page,
  auditId: string,
  outputDir?: string,
): Promise<{
  competitor1Desktop?: VisualAssetFile;
}> {
  try {
    const assetsDir = resolveAssetsDir(auditId, outputDir);
    await fs.mkdir(assetsDir, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await preparePageForVisualScreenshot(page);
    const competitor1Desktop = await saveCompressedJpeg(
      page,
      path.join(assetsDir, "competitor1-desktop.jpg"),
    );

    return { competitor1Desktop };
  } catch (err) {
    console.warn(
      "[visualCapture] saveCompetitor1ScreenshotsFromPage failed:",
      err instanceof Error ? err.message : String(err),
    );
    return {};
  }
}

/**
 * Captures Competitor #1 desktop hero screenshot inside an existing BrowserContext
 * (or a fresh isolated context if none provided), aborting if blocked by WAF/HTTP>=400.
 */
export async function captureCompetitor1Screenshots(
  auditId: string,
  competitorUrl: string,
  options: { outputDir?: string; context?: BrowserContext } = {},
): Promise<{
  competitor1Desktop?: VisualAssetFile;
}> {
  try {
    await assertSafeResolvedUrl(competitorUrl);

    const runInContext = async (ctx: BrowserContext) => {
      const page = await ctx.newPage();
      page.setDefaultTimeout(15_000);
      await installSsrfRouteGuard(page);
      try {
        await page.setViewportSize({ width: 1440, height: 900 });
        const res = await page.goto(competitorUrl, {
          waitUntil: "domcontentloaded",
          timeout: 14_000,
        });
        const status = res?.status() ?? 0;
        const headers = res?.headers() ?? {};
        const html = await page.content().catch(() => "");
        const waf = detectWafChallenge(status, html, headers);
        if (!res || status >= 400 || waf.blocked) {
          console.warn(
            `[visualCapture] Skipping Competitor #1 screenshot for ${competitorUrl}: ${waf.reason ?? `HTTP ${status}`}`,
          );
          return {};
        }
        await assertSafeResolvedUrl(page.url());
        await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
        return await saveCompetitor1ScreenshotsFromPage(page, auditId, options.outputDir);
      } finally {
        await page.close().catch(() => {});
      }
    };

    if (options.context) {
      return await runInContext(options.context);
    }
    return await withIsolatedBrowserContext(runInContext);
  } catch (err) {
    console.warn(
      `[visualCapture] captureCompetitor1Screenshots failed for ${competitorUrl}:`,
      err instanceof Error ? err.message : String(err),
    );
    return {};
  }
}
