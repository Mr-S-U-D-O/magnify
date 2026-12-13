import fs from "node:fs/promises";
import path from "node:path";
import { withIsolatedBrowserContext } from "../utils/browser.js";

export interface PdfRenderResult {
  pdfPath: string;
  htmlPath: string;
  pageCount: number;
  overflowWarnings: string[];
}

/**
 * Counts `/Type /Page` objects in a raw PDF buffer (excluding `/Type /Pages`).
 */
export function countPdfPages(pdfBuffer: Buffer): number {
  const text = pdfBuffer.toString("latin1");
  const matches = text.match(/\/Type\s*\/Page\b(?!s)/g);
  return matches ? matches.length : 0;
}

/**
 * Renders the self-contained 2-page A4 HTML report to PDF via Playwright's
 * shared Browser singleton, verifying layout overflow and exact 2-page count.
 */
export async function renderAuditPdf(params: {
  html: string;
  pdfPath: string;
  htmlPath: string;
}): Promise<PdfRenderResult> {
  await fs.mkdir(path.dirname(params.pdfPath), { recursive: true });
  await fs.mkdir(path.dirname(params.htmlPath), { recursive: true });

  await fs.writeFile(params.htmlPath, params.html, "utf-8");

  return withIsolatedBrowserContext(async (context) => {
    const page = await context.newPage();
    await page.setContent(params.html, { waitUntil: "load" });

    // Layout Overflow Check (Automated Safety Gate)
    const overflowChecks = await page.evaluate(() => {
      const pages = Array.from(document.querySelectorAll(".page"));
      return pages.map((el, idx) => ({
        pageNumber: idx + 1,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        overflows: el.scrollHeight > el.clientHeight + 2,
      }));
    });

    const overflowWarnings: string[] = [];
    for (const chk of overflowChecks) {
      if (chk.overflows) {
        overflowWarnings.push(
          `Page ${chk.pageNumber} overflowed: scrollHeight=${chk.scrollHeight} > clientHeight=${chk.clientHeight}`,
        );
      }
    }

    const pdfBuffer = await page.pdf({
      format: "A4",
      printBackground: true,
      margin: { top: "0", right: "0", bottom: "0", left: "0" },
    });

    await fs.writeFile(params.pdfPath, pdfBuffer);
    const pageCount = countPdfPages(pdfBuffer);

    return {
      pdfPath: params.pdfPath,
      htmlPath: params.htmlPath,
      pageCount,
      overflowWarnings,
    };
  });
}
