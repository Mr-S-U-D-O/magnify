import type { DecisionOpportunity, WaybackMonthlyPoint } from "../types/audit.js";

function esc(val: string | number | null | undefined): string {
  const s = val === null || val === undefined ? "" : String(val);
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function safeColor(color: string | undefined, fallback = "#FE8C08"): string {
  if (!color) return fallback;
  return /^#[0-9a-fA-F]{6}$/.test(color.trim()) ? color.trim() : fallback;
}

function hexLuminance(hex: string): number {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = hexLuminance(hexA);
  const l2 = hexLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function contrastSafeText(hex: string, bgHex = "#FFFFFF", fallback = "#03192A"): string {
  const safe = safeColor(hex, fallback);
  if (contrastRatio(safe, bgHex) >= 4.5) return safe;
  // Warm accent colors (e.g. #FE8C08) darken to accessible amber-ink #9A4A00
  const r = parseInt(safe.slice(1, 3), 16);
  const b = parseInt(safe.slice(5, 7), 16);
  if (r > b + 40 && contrastRatio("#9A4A00", bgHex) >= 4.5) return "#9A4A00";
  return fallback;
}

function contrastSafePinFill(hex: string, fallback = "#1D4ED8"): string {
  const safe = safeColor(hex, fallback);
  if (contrastRatio(safe, "#FFFFFF") >= 4.5) return safe;
  const r = parseInt(safe.slice(1, 3), 16);
  const b = parseInt(safe.slice(5, 7), 16);
  if (r > b + 40) return "#B45309";
  return "#03192A";
}

function statusColor(score: number): string {
  if (score >= 75) return "#15803D";
  if (score >= 50) return "#B45309";
  return "#B91C1C";
}

// 1. Score Donut Gauge
export function renderScoreDonutSvg(
  score: number,
  confidenceLabel: string,
  accentColor = "#FE8C08",
): string {
  const s = clamp(Math.round(score), 0, 100);
  const accent = safeColor(accentColor);
  const ringColor = s >= 75 ? "#15803D" : s >= 50 ? accent : "#B91C1C";
  const r = 36;
  const c = 2 * Math.PI * r;
  const dash = ((s / 100) * c).toFixed(1);
  const gap = (c - (s / 100) * c).toFixed(1);

  return `<svg viewBox="0 0 110 112" width="104" height="106" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Overall Score ${s} out of 100">
  <circle cx="55" cy="46" r="${r}" fill="none" stroke="#E2E8F0" stroke-width="7.5" />
  <circle cx="55" cy="46" r="${r}" fill="none" stroke="${ringColor}" stroke-width="7.5"
    stroke-dasharray="${dash} ${gap}" stroke-linecap="round" transform="rotate(-90 55 46)" />
  <text x="55" y="45" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="22" font-weight="600" fill="#03192A">${s}</text>
  <text x="55" y="59" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="8.5" font-weight="500" fill="#475569">/ 100</text>
  <rect x="13" y="90" width="84" height="18" rx="4" fill="#EFF6FC" stroke="#DCE7F3" stroke-width="1" />
  <text x="55" y="102" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="8" font-weight="500" fill="#03192A">${esc(confidenceLabel)}</text>
</svg>`;
}

// 2. 6-Axis Radar / Spider Chart
export interface RadarAxisPoint {
  label: string;
  score: number | null;
}

export function renderRadarChartSvg(
  clientPillars: RadarAxisPoint[],
  rivalAvgPillars?: RadarAxisPoint[] | null,
  accentColor = "#1D4ED8",
): string {
  const accent = safeColor(accentColor);
  const axes = clientPillars.slice(0, 6);
  const count = Math.max(3, axes.length);
  const cx = 210;
  const cy = 128;
  const maxR = 80;

  const pointAt = (idx: number, val: number) => {
    const angle = (Math.PI * 2 * idx) / count - Math.PI / 2;
    const radius = (clamp(val, 0, 100) / 100) * maxR;
    return {
      x: Number((cx + radius * Math.cos(angle)).toFixed(1)),
      y: Number((cy + radius * Math.sin(angle)).toFixed(1)),
    };
  };

  const rings = [25, 50, 75, 100]
    .map((pct) => {
      const pts = Array.from({ length: count }, (_, i) => {
        const p = pointAt(i, pct);
        return `${p.x},${p.y}`;
      }).join(" ");
      return `<polygon points="${pts}" fill="none" stroke="#E2E8F0" stroke-width="1" />`;
    })
    .join("");

  const spokes = Array.from({ length: count }, (_, i) => {
    const p = pointAt(i, 100);
    return `<line x1="${cx}" y1="${cy}" x2="${p.x}" y2="${p.y}" stroke="#E2E8F0" stroke-width="1" />`;
  }).join("");

  // Reference / Rival benchmark polygon (default 75 target benchmark if rival avg unavailable)
  const refPts = Array.from({ length: count }, (_, i) => {
    const val = rivalAvgPillars?.[i]?.score ?? 75;
    const p = pointAt(i, val);
    return `${p.x},${p.y}`;
  }).join(" ");

  const clientPts = Array.from({ length: count }, (_, i) => {
    const val = axes[i]?.score ?? 0;
    const p = pointAt(i, val);
    return `${p.x},${p.y}`;
  }).join(" ");

  const labels = axes
    .map((ax, i) => {
      const angle = (Math.PI * 2 * i) / count - Math.PI / 2;
      const lx = cx + (maxR + 20) * Math.cos(angle);
      const ly = cy + (maxR + 18) * Math.sin(angle);
      const anchor = Math.abs(Math.cos(angle)) < 0.2 ? "middle" : Math.cos(angle) > 0 ? "start" : "end";
      const valText = ax.score !== null ? `${Math.round(ax.score)}` : "N/A";
      return `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${anchor}" font-family="system-ui,-apple-system,sans-serif" font-size="9" font-weight="600" fill="#0B1F3A">${esc(ax.label)} (${valText})</text>`;
    })
    .join("");

  const dots = axes
    .map((ax, i) => {
      if (ax.score === null) return "";
      const p = pointAt(i, ax.score);
      return `<circle cx="${p.x}" cy="${p.y}" r="3.5" fill="${accent}" stroke="#FFFFFF" stroke-width="1.5" />`;
    })
    .join("");

  return `<svg viewBox="0 0 420 264" width="100%" height="220" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="6-Pillar Digital Performance Radar">
  ${rings}
  ${spokes}
  <polygon points="${refPts}" fill="#94A3B81A" stroke="#64748B" stroke-width="1.5" stroke-dasharray="4 3" />
  <polygon points="${clientPts}" fill="${accent}2B" stroke="${accent}" stroke-width="2.2" />
  ${dots}
  ${labels}
  <g transform="translate(58, 244)">
    <rect x="0" y="0" width="10" height="10" rx="2" fill="${accent}40" stroke="${accent}" stroke-width="1.5" />
    <text x="15" y="8.5" font-family="system-ui,-apple-system,sans-serif" font-size="8.5" font-weight="600" fill="#0B1F3A">Your site</text>
    <line x1="80" y1="5" x2="96" y2="5" stroke="#64748B" stroke-width="1.5" stroke-dasharray="3 2" />
    <text x="101" y="8.5" font-family="system-ui,-apple-system,sans-serif" font-size="8.5" font-weight="500" fill="#475569">${rivalAvgPillars ? "Competitor avg" : "75/100 target benchmark"}</text>
  </g>
</svg>`;
}

// 3. LCP Load-Time Threshold Waterfall
export function renderSpeedWaterfallSvg(
  clientLcpSec: number | null,
  comp1LcpSec: number | null,
  comp1Domain: string | null,
  accentColor = "#1D4ED8",
): string {
  const accent = safeColor(accentColor);
  const cVal = clientLcpSec !== null && Number.isFinite(clientLcpSec) ? clamp(clientLcpSec, 0.2, 30) : null;
  const rVal = comp1LcpSec !== null && Number.isFinite(comp1LcpSec) ? clamp(comp1LcpSec, 0.2, 30) : null;
  const maxScale = Math.max(6, cVal ?? 0, rVal ?? 0) * 1.15;

  const chartLeft = 115;
  const chartWidth = 225;
  const toX = (sec: number) => chartLeft + (clamp(sec, 0, maxScale) / maxScale) * chartWidth;
  const targetX = toX(2.5);

  const clientColor = cVal === null ? "#94A3B8" : cVal <= 2.5 ? "#15803D" : cVal <= 4.0 ? "#B45309" : "#B91C1C";
  const rivalColor = rVal === null ? "#94A3B8" : rVal <= 2.5 ? "#15803D" : accent;

  const clientBarW = cVal !== null ? Math.max(6, toX(cVal) - chartLeft) : 0;
  const rivalBarW = rVal !== null ? Math.max(6, toX(rVal) - chartLeft) : 0;
  const targetBarW = Math.max(6, toX(2.5) - chartLeft);

  return `<svg viewBox="0 0 380 120" width="100%" height="114" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Mobile Load Speed Comparison">
  <rect x="${chartLeft}" y="18" width="${chartWidth}" height="74" fill="#F8FAFC" rx="4" />
  <line x1="${targetX.toFixed(1)}" y1="14" x2="${targetX.toFixed(1)}" y2="96" stroke="#15803D" stroke-width="1.5" stroke-dasharray="4 3" />
  <text x="${targetX.toFixed(1)}" y="11" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="8" font-weight="600" fill="#15803D">Google Fast Target (2.5s)</text>

  <text x="8" y="42" font-family="system-ui,-apple-system,sans-serif" font-size="9.5" font-weight="600" fill="#0B1F3A">Your Mobile Site</text>
  ${
    cVal !== null
      ? `<rect x="${chartLeft}" y="29" width="${clientBarW.toFixed(1)}" height="18" rx="3" fill="${clientColor}" />
         <text x="${Math.min(374, chartLeft + clientBarW + 6).toFixed(1)}" y="42" font-family="system-ui,-apple-system,sans-serif" font-size="9.5" font-weight="600" fill="${clientColor}">${cVal.toFixed(1)}s</text>`
      : `<text x="${chartLeft + 8}" y="42" font-family="system-ui,-apple-system,sans-serif" font-size="9" font-weight="500" fill="#475569">Unavailable</text>`
  }

  ${
    rVal !== null
      ? `<text x="8" y="75" font-family="system-ui,-apple-system,sans-serif" font-size="9" font-weight="600" fill="#475569">${esc(comp1Domain ? `Top Rival (${comp1Domain.slice(0, 12)})` : "Top Rival")}</text>
         <rect x="${chartLeft}" y="62" width="${rivalBarW.toFixed(1)}" height="18" rx="3" fill="${rivalColor}" />
         <text x="${Math.min(374, chartLeft + rivalBarW + 6).toFixed(1)}" y="75" font-family="system-ui,-apple-system,sans-serif" font-size="9.5" font-weight="600" fill="#0B1F3A">${rVal.toFixed(1)}s</text>`
      : `<text x="8" y="75" font-family="system-ui,-apple-system,sans-serif" font-size="9" font-weight="500" fill="#15803D">Google Target</text>
         <rect x="${chartLeft}" y="62" width="${targetBarW.toFixed(1)}" height="18" rx="3" fill="#15803D" opacity="0.85" />
         <text x="${Math.min(374, chartLeft + targetBarW + 6).toFixed(1)}" y="75" font-family="system-ui,-apple-system,sans-serif" font-size="9.5" font-weight="600" fill="#15803D">2.5s</text>`
  }

  <text x="${chartLeft}" y="110" font-family="system-ui,-apple-system,sans-serif" font-size="8" font-weight="500" fill="#475569">0s</text>
  <text x="${chartLeft + chartWidth}" y="110" text-anchor="end" font-family="system-ui,-apple-system,sans-serif" font-size="8" font-weight="500" fill="#475569">${maxScale.toFixed(0)}s</text>
</svg>`;
}

// 4. 4-Stage Conversion Friction Funnel (strictly qualitative/verified status)
export interface FrictionFunnelStep {
  stage: string;
  status: "pass" | "warn" | "fail";
  detail: string;
}

export function renderConversionFrictionFunnelSvg(steps: FrictionFunnelStep[]): string {
  const items = steps.slice(0, 4);
  const widths = [340, 300, 260, 220];

  const rows = items
    .map((step, i) => {
      const w = widths[i] ?? 220;
      const x = (360 - w) / 2;
      const y = 8 + i * 32;
      const fill =
        step.status === "pass" ? "#DCFCE7" : step.status === "warn" ? "#FEF3C7" : "#FEE2E2";
      const stroke =
        step.status === "pass" ? "#15803D" : step.status === "warn" ? "#B45309" : "#B91C1C";
      const textBadgeColor =
        step.status === "pass" ? "#14532D" : step.status === "warn" ? "#9A4A00" : "#991B1B";
      const badge = step.status === "pass" ? "Strong" : step.status === "warn" ? "Friction" : "Leak";

      return `<g>
        <rect x="${x}" y="${y}" width="${w}" height="26" rx="5" fill="${fill}" stroke="${stroke}" stroke-width="1.1" />
        <text x="${x + 10}" y="${y + 16.5}" font-family="system-ui,-apple-system,sans-serif" font-size="8.5" font-weight="600" fill="#03192A">${esc(step.stage)}: <tspan font-weight="400" fill="#334155">${esc(step.detail.slice(0, 32))}</tspan></text>
        <text x="${x + w - 8}" y="${y + 16.5}" text-anchor="end" font-family="system-ui,-apple-system,sans-serif" font-size="7.5" font-weight="600" fill="${textBadgeColor}">${badge}</text>
      </g>`;
    })
    .join("");

  return `<svg viewBox="0 0 360 138" width="100%" height="126" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Customer Journey Friction Funnel">
  ${rows}
</svg>`;
}

// 5. Historical Website Activity & Sitemap Timeline
export function renderActivityTimelineSvg(
  monthlyTimeline: WaybackMonthlyPoint[],
  sitemapDaysAgo: number | null,
  firstArchivedYear: number | null,
  accentColor = "#1D4ED8",
): string {
  const accent = safeColor(accentColor);
  const textAccent = contrastSafeText(accent, "#F8FAFC", "#9A4A00");
  const sitemapText =
    sitemapDaysAgo !== null ? `Sitemap updated ${sitemapDaysAgo}d ago` : "Sitemap date unknown";

  if (monthlyTimeline.length <= 2) {
    const firstLabel = firstArchivedYear ? `First archived ${firstArchivedYear}` : "New / Early Archive Footprint";
    return `<svg viewBox="0 0 360 76" width="100%" height="70" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Historical Website Activity">
  <rect x="4" y="8" width="352" height="58" rx="6" fill="#F8FAFC" stroke="#E2E8F0" stroke-width="1" />
  <line x1="22" y1="42" x2="338" y2="42" stroke="#CBD5E1" stroke-width="3" stroke-linecap="round" />
  <circle cx="38" cy="42" r="5" fill="${accent}" />
  <circle cx="322" cy="42" r="5" fill="#15803D" />
  <text x="22" y="25" font-family="system-ui,-apple-system,sans-serif" font-size="9" font-weight="600" fill="#0B1F3A">${esc(firstLabel)} (${monthlyTimeline.length} snapshot${monthlyTimeline.length === 1 ? "" : "s"})</text>
  <text x="338" y="25" text-anchor="end" font-family="system-ui,-apple-system,sans-serif" font-size="8.5" font-weight="600" fill="${textAccent}">${esc(sitemapText)}</text>
</svg>`;
  }

  const pts = monthlyTimeline.slice(-18);
  const maxCap = Math.max(1, ...pts.map((p) => p.captures));
  const barW = Math.floor(310 / pts.length) - 2;

  const bars = pts
    .map((pt, i) => {
      const h = Math.max(6, Math.round((pt.captures / maxCap) * 38));
      const x = 16 + i * (barW + 2);
      const y = 56 - h;
      return `<rect x="${x}" y="${y}" width="${Math.max(4, barW)}" height="${h}" rx="2" fill="${accent}" opacity="0.85" />`;
    })
    .join("");

  const startMonth = pts[0]?.month ?? "";
  const endMonth = pts[pts.length - 1]?.month ?? "";

  return `<svg viewBox="0 0 360 82" width="100%" height="76" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Website Update Activity Timeline">
  <text x="16" y="13" font-family="system-ui,-apple-system,sans-serif" font-size="8.5" font-weight="600" fill="#0B1F3A">Archive cadence (${pts.length} mos)</text>
  <text x="344" y="13" text-anchor="end" font-family="system-ui,-apple-system,sans-serif" font-size="8.5" font-weight="600" fill="${textAccent}">${esc(sitemapText)}</text>
  <line x1="16" y1="57" x2="344" y2="57" stroke="#CBD5E1" stroke-width="1" />
  ${bars}
  <text x="16" y="72" font-family="system-ui,-apple-system,sans-serif" font-size="8" font-weight="500" fill="#475569">${esc(startMonth)}</text>
  <text x="344" y="72" text-anchor="end" font-family="system-ui,-apple-system,sans-serif" font-size="8" font-weight="500" fill="#475569">${esc(endMonth)}</text>
</svg>`;
}

// 6. Reusable Horizontal Comparative Bar Chart (Reviews / Domain Authority)
export interface ComparisonBarRow {
  label: string;
  value: number | null;
  subLabel?: string;
  isClient?: boolean;
}

export function renderComparisonBarsSvg(
  title: string,
  rows: ComparisonBarRow[],
  unit: string,
  highlightDomain?: string,
  accentColor = "#1D4ED8",
): string {
  const accent = safeColor(accentColor);
  const items = rows.slice(0, 4);
  const numericVals = items.map((r) => r.value ?? 0);
  const maxVal = Math.max(1, ...numericVals);

  const labelCol = 112;
  const barMaxW = 118;

  const renderedRows = items
    .map((row, idx) => {
      const y = 26 + idx * 24;
      const isHighlight = row.isClient || (highlightDomain && row.label === highlightDomain);
      const fill = isHighlight ? accent : "#94A3B8";
      const val = row.value;
      const w = val !== null && val > 0 ? Math.max(6, Math.round((val / maxVal) * barMaxW)) : 0;
      const valText =
        val !== null
          ? `${Number.isInteger(val) ? val : val.toFixed(1)}${unit ? ` ${unit}` : ""}${row.subLabel ? ` (${row.subLabel})` : ""}`
          : "N/A";

      return `<g>
        <text x="6" y="${y + 12}" font-family="system-ui,-apple-system,sans-serif" font-size="9" font-weight="${isHighlight ? "600" : "500"}" fill="${isHighlight ? "#0B1F3A" : "#475569"}">${esc(row.label.slice(0, 18))}</text>
        <rect x="${labelCol}" y="${y + 2}" width="${barMaxW}" height="12" rx="3" fill="#F1F5F9" />
        ${w > 0 ? `<rect x="${labelCol}" y="${y + 2}" width="${w}" height="12" rx="3" fill="${fill}" />` : ""}
        <text x="${labelCol + barMaxW + 8}" y="${y + 12}" font-family="system-ui,-apple-system,sans-serif" font-size="8.2" font-weight="600" fill="#0B1F3A">${esc(valText)}</text>
      </g>`;
    })
    .join("");

  const height = 34 + items.length * 24;
  return `<svg viewBox="0 0 380 ${height}" width="100%" height="${height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(title)}">
  <text x="6" y="14" font-family="system-ui,-apple-system,sans-serif" font-size="9.5" font-weight="600" fill="#0B1F3A">${esc(title)}</text>
  ${renderedRows}
</svg>`;
}

// 7a. Site Architecture Gap Map
export function renderSiteGapDiagramSvg(
  clientPageCount: number,
  missingPages: Array<{ label: string; path: string }>,
  accentColor = "#1D4ED8",
): string {
  const accent = safeColor(accentColor);
  const pages = missingPages.slice(0, 5);
  const rowPitch = 33;
  const height = Math.max(145, 22 + pages.length * rowPitch);
  const leftY = Math.round(height / 2) - 22;

  const trunc = (s: string, max: number) =>
    s.length > max ? `${s.slice(0, max - 1)}…` : s;

  const nodes = pages
    .map((p, i) => {
      const ny = 10 + i * rowPitch;
      const midY = ny + 14.5;
      return `<g>
        <path d="M 136 ${leftY + 22} C 168 ${leftY + 22}, 168 ${midY}, 198 ${midY}" fill="none" stroke="${accent}" stroke-width="1.4" stroke-dasharray="4 3" />
        <polygon points="198,${midY} 192,${midY - 3} 192,${midY + 3}" fill="${accent}" />
        <rect x="200" y="${ny}" width="172" height="28" rx="4" fill="#FEF3C7" stroke="#D97706" stroke-width="1" />
        <text x="208" y="${ny + 11}" font-family="system-ui,-apple-system,sans-serif" font-size="8.2" font-weight="600" fill="#0B1F3A">${esc(trunc(p.label, 28))}</text>
        <text x="208" y="${ny + 22}" font-family="monospace" font-size="7.2" font-weight="500" fill="#475569">${esc(trunc(p.path, 32))}</text>
      </g>`;
    })
    .join("");

  return `<svg viewBox="0 0 380 ${height}" width="100%" height="${height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Missing Money Pages Architecture Map">
  <rect x="8" y="${leftY}" width="128" height="44" rx="6" fill="#0B1F3A" />
  <text x="72" y="${leftY + 19}" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="9.5" font-weight="600" fill="#FFFFFF">Your current site</text>
  <text x="72" y="${leftY + 33}" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="8" font-weight="400" fill="#93C5FD">${clientPageCount} sampled/indexed pages</text>
  ${nodes}
</svg>`;
}

// 7b. 2x2 Impact vs. Effort Quadrant Matrix
export function renderImpactEffortMatrixSvg(
  opportunities: DecisionOpportunity[],
  accentColor = "#1D4ED8",
): string {
  const accent = safeColor(accentColor);
  const majorPinFill = contrastSafePinFill(accent);
  const items = opportunities.slice(0, 8);
  const left = 36;
  const top = 16;
  const width = 260;
  const height = 160;
  const midX = left + width / 2;
  const midY = top + height / 2;

  // Collision-avoidance jitter for pins at identical coordinates
  const seenCoords = new Map<string, number>();

  const pins = items
    .map((opp, idx) => {
      const key = `${opp.effortScore}-${opp.impactScore}`;
      const occ = seenCoords.get(key) ?? 0;
      seenCoords.set(key, occ + 1);
      const jitterX = occ === 0 ? 0 : (occ % 2 === 1 ? 11 : -11);
      const jitterY = occ < 2 ? 0 : -11;

      const x = left + ((clamp(opp.effortScore, 1, 10) - 0.5) / 10) * width + jitterX;
      const y = top + ((10.5 - clamp(opp.impactScore, 1, 10)) / 10) * height + jitterY;
      const color =
        opp.quadrant === "quick_win"
          ? "#15803D"
          : opp.quadrant === "major_project"
            ? majorPinFill
            : opp.quadrant === "fill_in"
              ? "#B45309"
              : "#475569";

      return `<g>
        <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9" fill="${color}" stroke="#FFFFFF" stroke-width="1.5" />
        <text x="${x.toFixed(1)}" y="${(y + 3).toFixed(1)}" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="8.5" font-weight="600" fill="#FFFFFF">${idx + 1}</text>
      </g>`;
    })
    .join("");

  return `<svg viewBox="0 0 320 198" width="100%" height="186" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Impact vs Effort Decision Matrix">
  <rect x="${left}" y="${top}" width="${width / 2}" height="${height / 2}" fill="#DCFCE755" />
  <rect x="${midX}" y="${top}" width="${width / 2}" height="${height / 2}" fill="#DBEAFE55" />
  <rect x="${left}" y="${midY}" width="${width / 2}" height="${height / 2}" fill="#FEF3C744" />
  <rect x="${midX}" y="${midY}" width="${width / 2}" height="${height / 2}" fill="#F1F5F9" />
  <rect x="${left}" y="${top}" width="${width}" height="${height}" fill="none" stroke="#CBD5E1" stroke-width="1.2" />
  <line x1="${midX}" y1="${top}" x2="${midX}" y2="${top + height}" stroke="#94A3B8" stroke-width="1" stroke-dasharray="3 3" />
  <line x1="${left}" y1="${midY}" x2="${left + width}" y2="${midY}" stroke="#94A3B8" stroke-width="1" stroke-dasharray="3 3" />

  <text x="${left + 6}" y="${top + 12}" font-family="system-ui,-apple-system,sans-serif" font-size="8" font-weight="600" fill="#15803D">Quick wins</text>
  <text x="${left + width - 6}" y="${top + 12}" text-anchor="end" font-family="system-ui,-apple-system,sans-serif" font-size="8" font-weight="600" fill="#03192A">Major projects</text>
  <text x="${left + 6}" y="${top + height - 6}" font-family="system-ui,-apple-system,sans-serif" font-size="8" font-weight="500" fill="#9A4A00">Fill-ins</text>
  <text x="${left + width - 6}" y="${top + height - 6}" text-anchor="end" font-family="system-ui,-apple-system,sans-serif" font-size="8" font-weight="500" fill="#475569">Long-term</text>

  <text x="${left + width / 2}" y="${top + height + 16}" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="8.5" font-weight="500" fill="#475569">Implementation effort (low to high)</text>
  <text x="14" y="${top + height / 2}" text-anchor="middle" font-family="system-ui,-apple-system,sans-serif" font-size="8.5" font-weight="500" fill="#475569" transform="rotate(-90 14 ${top + height / 2})">Business impact (low to high)</text>
  ${pins}
</svg>`;
}

export { statusColor };
