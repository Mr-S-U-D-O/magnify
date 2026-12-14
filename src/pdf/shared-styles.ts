import type { AgencyBrandingConfig } from "../config/branding.js";
import { buildEmbeddedPdfFontCss } from "./fonts.js";

export function esc(val: unknown): string {
  const s = val === null || val === undefined ? "" : String(val);
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderAgencyMark(
  branding: AgencyBrandingConfig,
  logoDataUri: string | null,
): string {
  return `<div style="display:flex;align-items:center;gap:8px;">
    ${
      logoDataUri
        ? `<img src="${logoDataUri}" alt="${esc(branding.agencyName)}" style="height:22px;width:auto;max-width:92px;object-fit:contain;border-radius:3px;" />`
        : ""
    }
    <div>
      <div style="font-size:11.5px;font-weight:600;color:${branding.primaryDark};">${esc(branding.agencyName)}</div>
      <div style="font-size:7.8px;font-weight:400;color:#64748B;">${esc(branding.agencyTagline)}</div>
    </div>
  </div>`;
}

export function renderDesktopMockup(
  dataUri: string | null,
  urlLabel: string,
  heightPx: number,
  caption?: string,
): string {
  if (!dataUri) return "";
  return `<div class="browser-frame">
    <div class="browser-bar">
      <span class="dots"><i></i><i></i><i></i></span>
      <span class="url-pill">${esc(urlLabel)}</span>
      ${caption ? `<span class="frame-cap">${esc(caption)}</span>` : ""}
    </div>
    <img src="${dataUri}" alt="${esc(urlLabel)}" style="width:100%;height:${heightPx}px;object-fit:cover;object-position:top;display:block;" />
  </div>`;
}

export function renderMobileMockup(
  dataUri: string | null,
  heightPx: number,
  label = "Mobile (390px)",
): string {
  if (!dataUri) return "";
  return `<div class="phone-frame">
    <div class="phone-notch"><span></span></div>
    <img src="${dataUri}" alt="${esc(label)}" style="width:100%;height:${heightPx}px;object-fit:cover;object-position:top;display:block;border-radius:7px;" />
  </div>`;
}

export function buildSharedPdfStyles(branding: AgencyBrandingConfig): string {
  return `
  ${buildEmbeddedPdfFontCss()}
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0;
    background: #FFFFFF;
    color: #0F172A;
    font-family: "Inter", "Segoe UI", system-ui, -apple-system, sans-serif;
    font-size: 9.4px;
    font-weight: 400;
    line-height: 1.42;
    font-variant-numeric: tabular-nums;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .page {
    width: 210mm;
    height: 297mm;
    padding: 10.5mm 13mm;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    page-break-after: always;
    background: #FFFFFF;
  }
  .page:last-child { page-break-after: auto; }
  .page-body { flex: 1; display: flex; flex-direction: column; gap: 9px; overflow: hidden; }
  .masthead-rule {
    height: 3px;
    background: ${branding.accentColor};
    border-radius: 2px;
    margin-bottom: 6px;
  }
  .page-header {
    display: flex; align-items: center; justify-content: space-between;
    border-bottom: 1px solid #E2E8F0; padding-bottom: 6px; margin-bottom: 2px;
  }
  .page-footer {
    display: flex; align-items: center; justify-content: space-between;
    border-top: 1px solid #E2E8F0; padding-top: 5px;
    font-size: 7.5px; color: #64748B; font-variant-numeric: tabular-nums;
  }
  .section-title {
    font-size: 10.5px; font-weight: 600; color: ${branding.primaryDark};
    margin: 0 0 4px 0;
  }
  .card {
    border: 1px solid #E2E8F0; border-radius: 6px; padding: 8px 10px; background: #FFFFFF;
  }
  .card-band {
    border: 1px solid #DCE7F3; border-radius: 6px; padding: 8px 10px; background: #EFF6FC;
  }
  .pill {
    display: inline-block; padding: 2px 7px; border-radius: 4px;
    font-size: 7.5px; font-weight: 500; font-variant-numeric: tabular-nums;
  }
  .pill-critical { background: #FEE2E2; color: #B91C1C; }
  .pill-high { background: #FFF4E6; color: #B45309; }
  .pill-quick { background: #DCFCE7; color: #15803D; }
  .pill-accent { background: #EFF6FC; color: ${branding.primaryDark}; border: 1px solid #DCE7F3; }
  .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .grid-3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 7px; }
  .browser-frame {
    border: 1px solid #CBD5E1; border-radius: 6px; overflow: hidden;
    background: #FFFFFF;
  }
  .browser-bar {
    height: 17px; background: #F8FAFC; border-bottom: 1px solid #E2E8F0;
    display: flex; align-items: center; gap: 6px; padding: 0 8px;
  }
  .browser-bar .dots { display: flex; gap: 3px; }
  .browser-bar .dots i { width: 4.5px; height: 4.5px; border-radius: 50%; background: #CBD5E1; display: block; }
  .browser-bar .url-pill {
    font-size: 7.4px; color: #475569; background: #FFFFFF; border: 1px solid #E2E8F0;
    border-radius: 3px; padding: 1px 6px; max-width: 65%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .browser-bar .frame-cap {
    margin-left: auto; font-size: 7px; font-weight: 500; color: #B45309;
  }
  .phone-frame {
    border: 1.5px solid #334155; border-radius: 12px; padding: 4px;
    background: #FFFFFF;
  }
  .phone-notch { display: flex; justify-content: center; margin-bottom: 3px; }
  .phone-notch span { width: 24px; height: 2.5px; border-radius: 99px; background: #CBD5E1; display: block; }
  table.clean { width: 100%; border-collapse: collapse; font-size: 8.2px; font-variant-numeric: tabular-nums; }
  table.clean th {
    text-align: left; padding: 4px 6px; background: #F8FAFC; color: ${branding.primaryDark};
    font-weight: 600; border-bottom: 1px solid #CBD5E1;
  }
  table.clean td {
    padding: 4px 6px; border-bottom: 1px solid #E2E8F0; vertical-align: top; font-weight: 400;
  }
  .snippet {
    margin-top: 4px; padding: 4px 6px; background: #F8FAFC; color: #0F172A; border: 1px solid #E2E8F0;
    border-radius: 4px; font-family: ui-monospace, Consolas, monospace; font-size: 7.2px;
    white-space: pre-wrap; word-break: break-all;
  }
  `;
}
