/**
 * Playwright 2-Page A4 PDF compiler (`ADR-010` & `ADR-017`).
 * Locks down outbound network requests during HTML-to-PDF rendering so untrusted
 * scraped text can never probe localhost or external URLs inside Chromium.
 */
import fs from "node:fs/promises";
import path from "node:path";
import type { AgencyBrandingConfig } from "../config/branding.js";
import type { FullAuditReport } from "../orchestrator/full-audit.js";
import type { ClientDualNarrative, VerifiedEvidenceBundle } from "../synthesis/types.js";
import { withIsolatedBrowserContext } from "../utils/browser.js";
import { writeFileAtomic } from "../utils/cache.js";
import type { EmbeddedVisualAssets } from "./asset-embedder.js";
import { renderExecutiveBriefHtml } from "./brief-template.js";
import { renderFullDossierHtml } from "./dossier-template.js";

export interface PdfRenderResult {
  pdfPath: string;
  htmlPath: string;
  pageCount: number;
  overflowWarnings: string[];
  brokenImages?: string[];
  fileSizeBytes?: number;
  recoveredOverflow?: boolean;
}

/**
 * Counts `/Type /Page` objects in a raw PDF buffer (excluding `/Type /Pages`).
 */
export function countPdfPages(pdfBuffer: Buffer): number {
  const text = pdfBuffer.toString("latin1");
  const matches = text.match(/\/Type\s*\/Page\b(?!s)/g);
  return matches ? matches.length : 0;
}

function injectCompactRecoveryClass(html: string): string {
  if (/<body\b[^>]*class=["'][^"']*\bpdf-compact-recovery\b/i.test(html)) {
    return html;
  }
  if (/<body\b[^>]*class=/i.test(html)) {
    return html.replace(/<body([^>]*)class=["']([^"']*)["']/i, '<body$1class="$2 pdf-compact-recovery"');
  }
  return html.replace(/<body\b([^>]*)>/i, '<body$1 class="pdf-compact-recovery">');
}

async function renderHtmlOnPage(
  page: import("playwright").Page,
  params: {
    html: string;
    pdfPath: string;
    htmlPath: string;
    expectedPages?: number;
  },
): Promise<PdfRenderResult> {
  await fs.mkdir(path.dirname(params.pdfPath), { recursive: true });
  await fs.mkdir(path.dirname(params.htmlPath), { recursive: true });

  const renderPass = async (htmlContent: string) => {
    await page.setContent(htmlContent, { waitUntil: "load" });
    const domChecks = await page.evaluate(() => {
      const pages = Array.from(document.querySelectorAll(".page"));
      const pageOverflow = pages.map((el, idx) => ({
        pageNumber: idx + 1,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        overflows: el.scrollHeight > el.clientHeight + 2,
      }));
      const brokenImages = Array.from(document.querySelectorAll("img"))
        .filter((img) => !img.complete || img.naturalWidth === 0)
        .map((img) => img.getAttribute("alt") || img.getAttribute("src")?.slice(0, 40) || "image");
      return { pageOverflow, brokenImages };
    });
    const warnings: string[] = [];
    for (const chk of domChecks.pageOverflow) {
      if (chk.overflows) {
        warnings.push(
          `Page ${chk.pageNumber} overflowed: scrollHeight=${chk.scrollHeight} > clientHeight=${chk.clientHeight}`,
        );
      }
    }
    const pdfBuffer = await page.pdf({
      format: "A4",
      printBackground: true,
      margin: { top: "0", right: "0", bottom: "0", left: "0" },
    });
    const pageCount = countPdfPages(pdfBuffer);
    if (params.expectedPages !== undefined && pageCount !== params.expectedPages) {
      warnings.push(`Expected ${params.expectedPages}-page PDF, got ${pageCount} pages`);
    }
    return { pdfBuffer, pageCount, warnings, brokenImages: domChecks.brokenImages };
  };

  let finalHtml = params.html;
  let pass = await renderPass(finalHtml);
  let recoveredOverflow = false;

  if (pass.warnings.length > 0 && /<body\b/i.test(params.html)) {
    const compactHtml = injectCompactRecoveryClass(params.html);
    const pass2 = await renderPass(compactHtml);
    const fixedPageCount =
      params.expectedPages !== undefined &&
      pass2.pageCount === params.expectedPages &&
      pass.pageCount !== params.expectedPages;
    if (
      pass2.warnings.length < pass.warnings.length ||
      (pass2.warnings.length === pass.warnings.length && fixedPageCount)
    ) {
      finalHtml = compactHtml;
      pass = pass2;
      recoveredOverflow = pass2.warnings.length === 0;
    }
  }

  if (pass.warnings.length > 0) {
    console.warn(
      `[pdf-renderer] Overflow/page-count warning for ${path.basename(params.pdfPath)}:`,
      pass.warnings.join("; "),
    );
  }

  await writeFileAtomic(params.htmlPath, finalHtml);
  await fs.writeFile(params.pdfPath, pass.pdfBuffer);

  return {
    pdfPath: params.pdfPath,
    htmlPath: params.htmlPath,
    pageCount: pass.pageCount,
    overflowWarnings: pass.warnings,
    ...(pass.brokenImages.length > 0 ? { brokenImages: pass.brokenImages } : {}),
    fileSizeBytes: pass.pdfBuffer.byteLength,
    ...(recoveredOverflow ? { recoveredOverflow: true } : {}),
  };
}

/**
 * Renders a self-contained A4 HTML report to PDF via Playwright's shared Browser
 * singleton, blocking all external network requests and auto-recovering minor overflows.
 */
export async function renderAuditPdf(params: {
  html: string;
  pdfPath: string;
  htmlPath: string;
  expectedPages?: number;
}): Promise<PdfRenderResult> {
  return withIsolatedBrowserContext(async (context) => {
    const page = await context.newPage();
    await page.route("**/*", (route) => {
      const reqUrl = route.request().url();
      if (reqUrl === "about:blank" || reqUrl.startsWith("data:")) {
        return route.continue();
      }
      return route.abort();
    });
    return renderHtmlOnPage(page, params);
  });
}

export interface DualPdfInput {
  report: FullAuditReport;
  bundle: VerifiedEvidenceBundle;
  dual: ClientDualNarrative;
  branding: AgencyBrandingConfig;
  logoDataUri: string | null;
  assets: EmbeddedVisualAssets;
}

/**
 * Renders both the 2-page Executive Brief and 8-page Full Dossier concurrently
 * across two Playwright pages inside a single isolated BrowserContext.
 */
export async function renderDualAuditPdfs(
  input: DualPdfInput & {
    brief?: { pdfPath: string; htmlPath: string };
    dossier?: { pdfPath: string; htmlPath: string };
  },
): Promise<{ brief?: PdfRenderResult; dossier?: PdfRenderResult }> {
  if (!input.brief && !input.dossier) return {};

  return withIsolatedBrowserContext(async (context) => {
    const setupPage = async () => {
      const p = await context.newPage();
      await p.route("**/*", (route) => {
        const reqUrl = route.request().url();
        if (reqUrl === "about:blank" || reqUrl.startsWith("data:")) {
          return route.continue();
        }
        return route.abort();
      });
      return p;
    };

    const [briefRes, dossierRes] = await Promise.all([
      input.brief
        ? setupPage().then((p) =>
            renderHtmlOnPage(p, {
              html: renderExecutiveBriefHtml(input),
              pdfPath: input.brief!.pdfPath,
              htmlPath: input.brief!.htmlPath,
              expectedPages: 2,
            }).finally(() => p.close().catch(() => {})),
          )
        : Promise.resolve(undefined),
      input.dossier
        ? setupPage().then((p) =>
            renderHtmlOnPage(p, {
              html: renderFullDossierHtml(input),
              pdfPath: input.dossier!.pdfPath,
              htmlPath: input.dossier!.htmlPath,
              expectedPages: 8,
            }).finally(() => p.close().catch(() => {})),
          )
        : Promise.resolve(undefined),
    ]);

    return {
      ...(briefRes ? { brief: briefRes } : {}),
      ...(dossierRes ? { dossier: dossierRes } : {}),
    };
  });
}

export async function renderBriefPdf(params: {
  report: FullAuditReport;
  bundle: VerifiedEvidenceBundle;
  dual: ClientDualNarrative;
  branding: AgencyBrandingConfig;
  logoDataUri: string | null;
  assets: EmbeddedVisualAssets;
  pdfPath: string;
  htmlPath: string;
}): Promise<PdfRenderResult> {
  const html = renderExecutiveBriefHtml(params);
  return renderAuditPdf({
    html,
    pdfPath: params.pdfPath,
    htmlPath: params.htmlPath,
    expectedPages: 2,
  });
}

export async function renderDossierPdf(params: {
  report: FullAuditReport;
  bundle: VerifiedEvidenceBundle;
  dual: ClientDualNarrative;
  branding: AgencyBrandingConfig;
  logoDataUri: string | null;
  assets: EmbeddedVisualAssets;
  pdfPath: string;
  htmlPath: string;
}): Promise<PdfRenderResult> {
  const html = renderFullDossierHtml(params);
  return renderAuditPdf({
    html,
    pdfPath: params.pdfPath,
    htmlPath: params.htmlPath,
    expectedPages: 8,
  });
}
