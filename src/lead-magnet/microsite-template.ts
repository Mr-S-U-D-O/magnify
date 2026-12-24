import {
  renderConversionFrictionFunnelSvg,
  renderRadarChartSvg,
  renderScoreDonutSvg,
  renderSiteGapDiagramSvg,
  renderSpeedWaterfallSvg,
  type FrictionFunnelStep,
} from "../pdf/diagrams.js";
import type { QuickWinFixPack } from "./fix-pack.js";

export const DEFAULT_TALLY_QUALIFY_URL = "https://tally.so/r/J12rNJ";
export const DEFAULT_CALENDLY_URL =
  "https://calendly.com/mosamoleleki-dev/30-minute-website-strategy-and-discovery-call";

export interface MicrositeFixItem {
  title: string;
  effort: string;
  whatWeFound: string;
  whyItMatters: string;
  whyItHurts?: string;
  whatFixingMeans?: string;
  steps?: string[];
  priority?: string;
  roadmapPhase?: string;
  copyPasteSnippet?: string;
}

export interface MicrositePillarItem {
  key?: string;
  label: string;
  score: number | null;
}

export interface MicrositeCompetitorRow {
  domain: string;
  role: string;
  googleRank: number | null;
  mobilePerformance?: { display?: string } | null;
  mobileLcp?: { display?: string } | null;
  openPageRank?: { display?: string } | null;
  securityGrade?: { display?: string } | null;
  dmarcStatus?: { display?: string } | null;
  hasLocalOrOrgSchema?: { display?: string } | null;
}

export interface MicrositeMissingPageItem {
  topicLabel: string;
  category?: string;
  priority?: string;
  competitorExamples?: Array<{ domain: string; path: string }>;
}

export interface MicrositeVisualProof {
  desktopAsset?: string | null;
  desktopHeroAsset?: string | null;
  mobileAsset?: string | null;
  competitorAsset?: string | null;
  annotations?: Array<{
    pinNumber: number;
    severity?: string;
    label: string;
    detail?: string;
  }>;
}

export interface MicrositeDossierBreakdown {
  executiveSummary?: string | null;
  keyTakeaways?: string[];
  primaryBottleneck?: string | null;
  cmsAndStack?: string[];
  brandColors?: string[];
  uxTeardownNarrative?: string | null;
  croChecklist?: Array<{ label: string; pass: boolean; detail: string }>;
  accessibilityViolations?: number;
  speedNarrative?: string | null;
  mobilePerformance?: number | null;
  desktopPerformance?: number | null;
  mobileLcpDisplay?: string | null;
  cruxTrend?: string | null;
  topCulprits?: Array<{
    title: string;
    topAsset: string;
    savingsSec: string | null;
    wastedKb: number | null;
  }>;
  onlineActivityNarrative?: string | null;
  gbp?: {
    found: boolean;
    title: string | null;
    rating: number | null;
    reviewCount: number | null;
  } | null;
  socialChannels?: Array<{
    platform: string;
    status: string;
    handle: string | null;
    url: string | null;
  }>;
  adStack?: {
    adPixels: string[];
    analyticsTools: string[];
    crmAndEmail: string[];
    conversionTools: string[];
    leakWarning: string | null;
  } | null;
  wayback?: {
    firstArchivedYear: number | null;
    totalMonthlyCaptures: number;
    capturesLast12Months: number;
    estimatedLastMajorChangeDate: string | null;
  } | null;
  competitorShowdownNarrative?: string | null;
  googleRank?: number | null;
  bingRank?: number | null;
  googleLocalPack?: boolean;
  technicalAndAiNarrative?: string | null;
  crawlSummary?: {
    pagesAudited: number;
    brokenPagesCount: number;
    thinPagesCount: number;
    missingAltsCount: number;
    pages: Array<{
      path: string;
      statusCode: number;
      wordCount: number;
      h1Count: number;
      imgsMissingAlt: number;
      shareCardReady: boolean;
    }>;
  } | null;
  securityAndAi?: {
    emailHost: string | null;
    spfStatus: string | null;
    dmarcStatus: string | null;
    mdnGrade: string | null;
    mdnFailedTests: number | null;
    missingHeaders: string[];
    schemaTypes: string[];
    hasLlmsTxt: boolean;
    sitemapFound: boolean;
    totalUrlsSampled: number | null;
  } | null;
  buyerDemandNarrative?: string | null;
  peopleAlsoAsk?: string[];
  relatedSearches?: string[];
  roadmapIntro?: string | null;
  roadmapFixes?: MicrositeFixItem[];
}

export interface MicrositeRenderInput {
  slug: string;
  domain: string;
  companyName: string;
  healthScore: number;
  confidence?: "high" | "medium" | "low" | null;
  country?: string | null;
  headline: string;
  archetypeLabel: string;
  topCompetitorDomain?: string | null;
  topThreeFixes: MicrositeFixItem[];
  fixPack: QuickWinFixPack;
  agencyName: string;
  agencyLogoDataUri?: string | null;
  isPreview?: boolean;
  accentColor?: string;
  primaryDark?: string;
  tallyFormUrl?: string | null;
  bookingLink?: string | null;
  hasPdfAvailable?: boolean;
  visualProof?: MicrositeVisualProof | null;
  pillarBreakdown?: MicrositePillarItem[] | null;
  competitorMatrix?: MicrositeCompetitorRow[] | null;
  missingMoneyPages?: MicrositeMissingPageItem[] | null;
  dossierBreakdown?: MicrositeDossierBreakdown | null;
}

const ZAR_CURRENCY = {
  code: "ZAR",
  symbol: "R",
  defaultAvgVal: 5000,
  minVal: 1000,
  maxVal: 50000,
  stepVal: 500,
} as const;

function formatMoney(symbol: string, value: number): string {
  return `${symbol}${Math.round(value).toLocaleString("en-US")}`;
}

function escHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildAssetUrl(slug: string, filename: string): string {
  return `/r/${encodeURIComponent(slug)}/assets/${encodeURIComponent(filename)}`;
}

function parseLcpSec(display: string | null | undefined): number | null {
  if (!display) return null;
  const m = display.match(/([\d.]+)/);
  return m ? Number(m[1]) : null;
}

export function renderAuditMicrositeHtml(input: MicrositeRenderInput): string {
  const accent = /^#[0-9a-fA-F]{6}$/.test(input.accentColor ?? "")
    ? input.accentColor!
    : "#FE8C08";
  const ink = /^#[0-9a-fA-F]{6}$/.test(input.primaryDark ?? "")
    ? input.primaryDark!
    : "#03192A";

  const confidenceLabel =
    input.confidence === "high"
      ? "High confidence"
      : input.confidence === "medium"
        ? "Medium confidence"
        : input.confidence === "low"
          ? "Partial data"
          : "Verified audit";

function safeNum(val: unknown, fallback = 0): number {
  const n = typeof val === "number" ? val : Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function resolveCurrency(country?: string | null): {
  code: string;
  symbol: string;
  defaultAvgVal: number;
  minVal: number;
  maxVal: number;
  stepVal: number;
} {
  const c = (country ?? "za").trim().toLowerCase();
  if (c === "us" || c === "usa") {
    return { code: "USD", symbol: "$", defaultAvgVal: 350, minVal: 100, maxVal: 5000, stepVal: 50 };
  }
  if (c === "gb" || c === "uk") {
    return { code: "GBP", symbol: "£", defaultAvgVal: 300, minVal: 100, maxVal: 4000, stepVal: 50 };
  }
  if (c === "eu" || c === "de" || c === "fr" || c === "nl" || c === "es" || c === "it") {
    return { code: "EUR", symbol: "€", defaultAvgVal: 300, minVal: 100, maxVal: 4000, stepVal: 50 };
  }
  return ZAR_CURRENCY;
}

function sanitizeQualifyUrl(rawUrl: string | null | undefined, fallbackUrl: string): string {
  const candidate = rawUrl?.trim();
  if (!candidate) return fallbackUrl;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:") return fallbackUrl;
    const host = parsed.hostname.toLowerCase();
    const allowed =
      host === "tally.so" ||
      host.endsWith(".tally.so") ||
      host === "calendly.com" ||
      host.endsWith(".calendly.com");
    return allowed ? parsed.toString() : fallbackUrl;
  } catch {
    return fallbackUrl;
  }
}

  const currency = resolveCurrency(input.country);
  const initialUpside = Math.round(1500 * 0.01 * currency.defaultAvgVal);
  const db = input.dossierBreakdown ?? null;

  const tallyBase = sanitizeQualifyUrl(
    input.tallyFormUrl?.trim() || input.bookingLink?.trim(),
    DEFAULT_TALLY_QUALIFY_URL,
  );
  const tallyParams = new URLSearchParams({
    domain: input.domain,
    company: input.companyName,
    score: String(safeNum(input.healthScore)),
    slug: input.slug,
  });
  const tallySrc = `${tallyBase}${tallyBase.includes("?") ? "&" : "?"}${tallyParams.toString()}`;
  const donutSvg = renderScoreDonutSvg(safeNum(input.healthScore), confidenceLabel, accent);

  /* Section 1: Executive Summary, 3 Key Findings & 6-Pillar Breakdown */
  const validPillars = (input.pillarBreakdown ?? []).filter(
    (p) => Boolean(p?.label) && (p.score !== null || (input.pillarBreakdown ?? []).some((x) => x.score !== null)),
  );
  const radarHtml =
    validPillars.length >= 4
      ? `<div class="radar-box">${renderRadarChartSvg(
          validPillars.slice(0, 6).map((p) => ({
            label: p.label.split("&")[0]!.trim().slice(0, 14),
            score: p.score,
          })),
          null,
          accent,
        )}</div>`
      : "";

  const execSummaryHtml =
    db?.executiveSummary || (db?.keyTakeaways && db.keyTakeaways.length > 0)
      ? `
    <h2 class="section-title">1. Executive summary &amp; key findings</h2>
    <div class="card">
      ${db.executiveSummary ? `<p class="lead-p">${escHtml(db.executiveSummary)}</p>` : ""}
      ${
        db.keyTakeaways && db.keyTakeaways.length > 0
          ? `<ul class="key-list">${db.keyTakeaways.slice(0, 3).map((k) => `<li>${escHtml(k)}</li>`).join("")}</ul>`
          : ""
      }
      ${
        db.primaryBottleneck
          ? `<div class="callout-band"><strong>Primary bottleneck:</strong> ${escHtml(db.primaryBottleneck)}</div>`
          : ""
      }
      ${
        db.cmsAndStack && db.cmsAndStack.length > 0
          ? `<div class="meta-strip"><span><strong>Platform:</strong> ${escHtml(db.cmsAndStack.join(", "))}</span></div>`
          : ""
      }
    </div>`
      : "";

  const pillarsHtml =
    validPillars.length > 0
      ? `
    <h2 class="section-title">6-pillar health breakdown</h2>
    <div class="card ${radarHtml ? "split-card" : ""}">
      ${radarHtml}
      <div class="pillar-grid">
        ${validPillars
          .slice(0, 6)
          .map((p) => {
            const sc = p.score;
            const barCol =
              sc === null ? "#94A3B8" : sc >= 75 ? "#15803D" : sc >= 50 ? accent : "#B91C1C";
            const textCol =
              sc === null ? "#52606D" : sc >= 75 ? "#15803D" : sc >= 50 ? "#9A4A00" : "#B91C1C";
            return `<div class="pillar-item">
              <div class="pillar-head">
                <span>${escHtml(p.label)}</span>
                <strong style="color:${textCol}">${sc !== null ? `${Math.round(sc)}/100` : "Excluded"}</strong>
              </div>
              <div class="pillar-track"><div class="pillar-fill" style="width:${sc !== null ? Math.max(0, Math.min(100, Math.round(sc))) : 0}%;background:${barCol};"></div></div>
            </div>`;
          })
          .join("")}
      </div>
    </div>`
      : "";

  /* Section 2: Website Interface, UX & Conversion Teardown */
  const desktopAsset = input.visualProof?.desktopAsset?.trim() || null;
  const desktopHeroAsset = input.visualProof?.desktopHeroAsset?.trim() || desktopAsset;
  const mobileAsset = input.visualProof?.mobileAsset?.trim() || null;
  const competitorAsset = input.visualProof?.competitorAsset?.trim() || null;
  const annotations = (input.visualProof?.annotations ?? []).slice(0, 4);
  const croChecks = db?.croChecklist ?? [];
  const hasVisualSection = Boolean(desktopAsset || mobileAsset || croChecks.length > 0);

  const visualProofHtml = hasVisualSection
    ? `
    <h2 class="section-title">${desktopAsset || mobileAsset ? "Live site capture &amp; conversion teardown" : "Conversion &amp; usability teardown"}</h2>
    <div class="card">
      ${db?.uxTeardownNarrative ? `<p class="muted" style="margin-bottom:14px">${escHtml(db.uxTeardownNarrative)}</p>` : ""}
      ${
        desktopAsset || mobileAsset
          ? `<div class="visual-grid ${desktopAsset && mobileAsset ? "two-col" : "one-col"}">
              ${
                desktopAsset
                  ? `<figure class="frame-box">
                      <div class="frame-bar"><span class="frame-url">${escHtml(input.domain)}</span><span class="frame-tag">Desktop</span></div>
                      <img src="${escHtml(buildAssetUrl(input.slug, desktopAsset))}" alt="${escHtml(input.companyName)} desktop website capture" loading="lazy" decoding="async" />
                    </figure>`
                  : ""
              }
              ${
                mobileAsset
                  ? `<figure class="frame-box frame-mobile">
                      <div class="frame-bar"><span class="frame-url">Mobile 390px</span></div>
                      <img src="${escHtml(buildAssetUrl(input.slug, mobileAsset))}" alt="${escHtml(input.companyName)} mobile website capture" loading="lazy" decoding="async" />
                    </figure>`
                  : ""
              }
            </div>`
          : ""
      }
      ${
        annotations.length > 0
          ? `<div class="annotation-grid">
              ${annotations
                .map((a) => {
                  const tone =
                    a.severity === "critical"
                      ? "tone-critical"
                      : a.severity === "warning"
                        ? "tone-warning"
                        : "tone-positive";
                  return `<div class="annotation-item">
                    <span class="pin ${tone}">${escHtml(String(safeNum(a.pinNumber)))}</span>
                    <div>
                      <strong>${escHtml(a.label)}</strong>${a.detail ? `<span class="muted"> — ${escHtml(a.detail)}</span>` : ""}
                    </div>
                  </div>`;
                })
                .join("")}
            </div>`
          : ""
      }
      ${
        croChecks.length > 0
          ? `<div class="cro-grid">
              ${croChecks
                .map(
                  (chk) => `<div class="cro-item">
                    <div><strong>${escHtml(chk.label)}</strong><div class="muted" style="margin:2px 0 0;font-size:12.5px">${escHtml(chk.detail)}</div></div>
                    <span class="pill ${chk.pass ? "pill-ok" : "pill-warn"}">${chk.pass ? "Pass" : "Fix"}</span>
                  </div>`,
                )
                .join("")}
            </div>
            <div class="meta-strip"><span><strong>Automated WCAG 2.1 AA accessibility:</strong> ${escHtml(String(safeNum(db?.accessibilityViolations, 0)))} violation(s) detected</span></div>`
          : ""
      }
    </div>`
    : "";

  /* Section 3: Speed, Mobile Drop-Off & Core Web Vitals */
  const compRows = (input.competitorMatrix ?? []).slice(0, 5);
  const comp1Row = compRows.find((r) => r.role === "competitor");
  const clientLcpSec = parseLcpSec(db?.mobileLcpDisplay);
  const comp1LcpSec = parseLcpSec(comp1Row?.mobileLcp?.display);
  const hasSpeedSection = Boolean(
    db &&
      (db.speedNarrative ||
        db.mobilePerformance !== null && db.mobilePerformance !== undefined ||
        db.mobileLcpDisplay ||
        (db.topCulprits && db.topCulprits.length > 0)),
  );
  const funnelSteps: FrictionFunnelStep[] = [
    {
      stage: "1. Search discovery",
      status:
        db?.googleRank !== null && db?.googleRank !== undefined && db.googleRank <= 10
          ? "pass"
          : db?.googleRank
            ? "warn"
            : "fail",
      detail: db?.googleRank ? `Google #${db.googleRank}` : "Outside Google Top 20",
    },
    {
      stage: "2. Mobile page load",
      status: clientLcpSec === null ? "warn" : clientLcpSec <= 2.5 ? "pass" : clientLcpSec <= 4.5 ? "warn" : "fail",
      detail: db?.mobileLcpDisplay ? `${db.mobileLcpDisplay} mobile LCP` : "Lab speed pending",
    },
    {
      stage: "3. Above-fold clarity",
      status: croChecks.find((c) => c.label.includes("Mobile hero"))?.pass ? "pass" : "warn",
      detail: croChecks.find((c) => c.label.includes("Desktop hero"))?.detail ?? "Hero CTA check",
    },
    {
      stage: "4. Direct contact",
      status:
        croChecks.find((c) => c.label.includes("WhatsApp"))?.pass ||
        croChecks.find((c) => c.label.includes("Click-to-call"))?.pass
          ? "pass"
          : "warn",
      detail: croChecks.find((c) => c.label.includes("WhatsApp"))?.pass
        ? "WhatsApp + direct contact"
        : "Phone / form lead path",
    },
  ];

  const speedHtml = hasSpeedSection
    ? `
    <h2 class="section-title">Speed, mobile load &amp; Core Web Vitals</h2>
    <div class="card">
      ${db?.speedNarrative ? `<p class="muted" style="margin-bottom:14px">${escHtml(db.speedNarrative)}</p>` : ""}
      <div class="stat-row">
        <div class="stat-box"><span class="stat-lbl">Mobile PageSpeed</span><strong>${db?.mobilePerformance != null ? `${escHtml(String(safeNum(db.mobilePerformance)))}/100` : "N/A"}</strong></div>
        <div class="stat-box"><span class="stat-lbl">Desktop PageSpeed</span><strong>${db?.desktopPerformance != null ? `${escHtml(String(safeNum(db.desktopPerformance)))}/100` : "N/A"}</strong></div>
        <div class="stat-box"><span class="stat-lbl">Mobile LCP</span><strong>${escHtml(db?.mobileLcpDisplay ?? "N/A")}</strong></div>
        ${db?.cruxTrend ? `<div class="stat-box"><span class="stat-lbl">6-month field trend</span><strong>${escHtml(db.cruxTrend)}</strong></div>` : ""}
      </div>
      <div class="grid" style="margin-top:14px">
        <div class="sub-box">
          <div class="sub-title">Mobile load waterfall (vs 2.5s target)</div>
          ${renderSpeedWaterfallSvg(clientLcpSec, comp1LcpSec, comp1Row?.domain ?? null, accent)}
        </div>
        <div class="sub-box">
          <div class="sub-title">Mobile visitor journey friction</div>
          ${renderConversionFrictionFunnelSvg(funnelSteps)}
        </div>
      </div>
      ${
        db?.topCulprits && db.topCulprits.length > 0
          ? `<div class="table-wrapper" style="margin-top:14px">
              <table>
                <thead><tr><th scope="col">Optimization opportunity</th><th scope="col">Asset</th><th scope="col">Time saved</th><th scope="col">Size saved</th></tr></thead>
                <tbody>
                  ${db.topCulprits
                    .map(
                      (c) => `<tr>
                        <th scope="row">${escHtml(c.title)}</th>
                        <td class="mono">${escHtml(c.topAsset)}</td>
                        <td>${c.savingsSec ? `${escHtml(c.savingsSec)}s` : "—"}</td>
                        <td>${c.wastedKb ? `${escHtml(String(safeNum(c.wastedKb)))} KB` : "—"}</td>
                      </tr>`,
                    )
                    .join("")}
                </tbody>
              </table>
            </div>`
          : ""
      }
    </div>`
    : "";

  /* Section 4: Online Activity, Brand, Social & Reputation */
  const hasActivitySection = Boolean(
    db &&
      (db.onlineActivityNarrative ||
        (db.socialChannels && db.socialChannels.length > 0) ||
        db.gbp ||
        db.adStack),
  );
  const activityHtml = hasActivitySection
    ? `
    <h2 class="section-title">Online activity, reputation &amp; social footprint</h2>
    <div class="card">
      ${db?.onlineActivityNarrative ? `<p class="muted" style="margin-bottom:14px">${escHtml(db.onlineActivityNarrative)}</p>` : ""}
      <div class="stat-row">
        <div class="stat-box">
          <span class="stat-lbl">Google Business Profile</span>
          <strong>${db?.gbp?.found ? `${db.gbp.rating != null ? `${escHtml(String(safeNum(db.gbp.rating)))}/5 rating` : "N/A"} (${escHtml(String(safeNum(db.gbp.reviewCount, 0)))} reviews)` : "Not surfaced"}</strong>
        </div>
        <div class="stat-box">
          <span class="stat-lbl">Archive history</span>
          <strong>${db?.wayback?.firstArchivedYear ? `Since ${escHtml(String(safeNum(db.wayback.firstArchivedYear)))} (${escHtml(String(safeNum(db.wayback.capturesLast12Months, 0)))} in 12m)` : "Recent"}</strong>
        </div>
        <div class="stat-box">
          <span class="stat-lbl">Paid ad pixels</span>
          <strong>${escHtml(db?.adStack?.adPixels.join(", ") || "None detected")}</strong>
        </div>
        <div class="stat-box">
          <span class="stat-lbl">Analytics stack</span>
          <strong>${escHtml(db?.adStack?.analyticsTools.join(", ") || "None detected")}</strong>
        </div>
      </div>
      ${
        db?.socialChannels && db.socialChannels.length > 0
          ? `<div class="cro-grid" style="margin-top:14px">
              ${db.socialChannels
                .map((ch) => {
                  const ok = ch.status === "linked_and_found" || ch.status === "linked_unverified";
                  const lbl = ok
                    ? "Linked"
                    : ch.status === "found_in_serp_not_linked"
                      ? "Unlinked on site"
                      : ch.status === "broken_link"
                        ? "Broken (404)"
                        : "Not detected";
                  return `<div class="cro-item">
                    <div><strong>${escHtml(ch.platform)}</strong><div class="muted" style="margin:2px 0 0;font-size:12px">${escHtml(ch.handle || "—")}</div></div>
                    <span class="pill ${ok ? "pill-ok" : ch.status === "not_found" ? "" : "pill-warn"}">${lbl}</span>
                  </div>`;
                })
                .join("")}
            </div>`
          : ""
      }
      ${
        db?.adStack?.leakWarning
          ? `<div class="callout-band callout-warn" style="margin-top:12px"><strong>Ad spend leak warning:</strong> ${escHtml(db.adStack.leakWarning)}</div>`
          : ""
      }
    </div>`
    : "";

  /* Section 5: Search Visibility & Competitor Showdown */
  const competitorTableHtml =
    compRows.length > 0
      ? `
    <h2 class="section-title" id="comp-table-title">Competitor showdown</h2>
    <div class="card">
      ${db?.competitorShowdownNarrative ? `<p class="muted" style="margin-bottom:14px">${escHtml(db.competitorShowdownNarrative)}</p>` : ""}
      ${
        desktopHeroAsset && competitorAsset
          ? `<div class="visual-grid" style="grid-template-columns:repeat(auto-fit,minmax(260px,1fr));margin-bottom:16px">
              <figure class="frame-box">
                <div class="frame-bar"><span class="frame-url">${escHtml(input.domain)} (You)</span></div>
                <img src="${escHtml(buildAssetUrl(input.slug, desktopHeroAsset))}" alt="${escHtml(input.domain)} homepage" loading="lazy" decoding="async" />
              </figure>
              <figure class="frame-box">
                <div class="frame-bar"><span class="frame-url">${escHtml(comp1Row?.domain ?? input.topCompetitorDomain ?? "Top competitor")}</span><span class="frame-tag">Top rival</span></div>
                <img src="${escHtml(buildAssetUrl(input.slug, competitorAsset))}" alt="Top competitor homepage" loading="lazy" decoding="async" />
              </figure>
            </div>`
          : ""
      }
      <div class="table-wrapper" tabindex="0" role="region" aria-labelledby="comp-table-title">
        <table>
          <thead>
            <tr>
              <th scope="col">Domain</th>
              <th scope="col">Google rank</th>
              <th scope="col">Mobile speed</th>
              <th scope="col">Mobile LCP</th>
              <th scope="col">Authority</th>
              <th scope="col">DMARC</th>
              <th scope="col">Schema</th>
            </tr>
          </thead>
          <tbody>
            ${compRows
              .map((r) => {
                const isYou = r.role === "prospect";
                return `<tr class="${isYou ? "row-highlight" : ""}">
                  <th scope="row">${escHtml(r.domain)}${isYou ? " (You)" : ""}</th>
                  <td>${r.googleRank !== null && r.googleRank !== undefined ? `#${escHtml(String(safeNum(r.googleRank)))}` : "Unranked"}</td>
                  <td>${escHtml(r.mobilePerformance?.display ?? "N/A")}</td>
                  <td>${escHtml(r.mobileLcp?.display ?? "N/A")}</td>
                  <td>${escHtml(r.openPageRank?.display ?? "N/A")}</td>
                  <td>${escHtml(r.dmarcStatus?.display ?? "N/A")}</td>
                  <td>${escHtml(r.hasLocalOrOrgSchema?.display ?? "N/A")}</td>
                </tr>`;
              })
              .join("")}
          </tbody>
        </table>
      </div>
    </div>`
      : "";

  /* Section 6: Multi-Page Technical SEO, Email Security & AI Readiness */
  const hasTechSection = Boolean(db && (db.technicalAndAiNarrative || db.crawlSummary || db.securityAndAi));
  const techHtml = hasTechSection
    ? `
    <h2 class="section-title">Multi-page technical SEO, email security &amp; AI readiness</h2>
    <div class="card">
      ${db?.technicalAndAiNarrative ? `<p class="muted" style="margin-bottom:14px">${escHtml(db.technicalAndAiNarrative)}</p>` : ""}
      ${
        db?.securityAndAi
          ? `<div class="stat-row" style="margin-bottom:14px">
              <div class="stat-box"><span class="stat-lbl">Email &amp; DMARC</span><strong>${escHtml(db.securityAndAi.dmarcStatus ?? "Unknown")} (${escHtml(db.securityAndAi.emailHost ?? "DNS")})</strong></div>
              <div class="stat-box"><span class="stat-lbl">HTTP security grade</span><strong>${escHtml(db.securityAndAi.mdnGrade ?? "N/A")}</strong></div>
              <div class="stat-box"><span class="stat-lbl">Schema.org markup</span><strong>${escHtml(db.securityAndAi.schemaTypes.join(", ") || "Missing")}</strong></div>
              <div class="stat-box"><span class="stat-lbl">AI /llms.txt &amp; sitemap</span><strong>${db.securityAndAi.hasLlmsTxt ? "/llms.txt active" : "No /llms.txt"} · ${db.securityAndAi.sitemapFound ? "Sitemap OK" : "No sitemap"}</strong></div>
            </div>`
          : ""
      }
      ${
        db?.crawlSummary && db.crawlSummary.pagesAudited > 0 && db.crawlSummary.pages.length > 0
          ? `<div class="sub-title" style="margin-bottom:8px">Multi-page site crawl (${escHtml(String(safeNum(db.crawlSummary.pagesAudited)))} pages · ${escHtml(String(safeNum(db.crawlSummary.brokenPagesCount)))} broken · ${escHtml(String(safeNum(db.crawlSummary.thinPagesCount)))} thin · ${escHtml(String(safeNum(db.crawlSummary.missingAltsCount)))} missing alts)</div>
            <div class="table-wrapper">
              <table>
                <thead><tr><th scope="col">Page path</th><th scope="col">HTTP</th><th scope="col">Words</th><th scope="col">H1s</th><th scope="col">Missing alts</th><th scope="col">Social card</th></tr></thead>
                <tbody>
                  ${db.crawlSummary.pages
                    .map(
                      (p) => `<tr>
                        <th scope="row" class="mono">${escHtml(p.path)}</th>
                        <td><span class="pill ${safeNum(p.statusCode) >= 400 ? "pill-warn" : "pill-ok"}">${escHtml(String(safeNum(p.statusCode)))}</span></td>
                        <td>${escHtml(String(safeNum(p.wordCount)))}</td>
                        <td>${escHtml(String(safeNum(p.h1Count)))}</td>
                        <td>${escHtml(String(safeNum(p.imgsMissingAlt)))}</td>
                        <td>${p.shareCardReady ? "Ready" : "Incomplete"}</td>
                      </tr>`,
                    )
                    .join("")}
                </tbody>
              </table>
            </div>`
          : db?.crawlSummary !== undefined
            ? `<div class="sub-title" style="margin-bottom:8px">Multi-page site crawl: Unavailable</div>`
            : ""
      }
    </div>`
    : "";

  /* Section 7: Buyer Demand & Missing Commercial Pages */
  const missingPages = (input.missingMoneyPages ?? []).slice(0, 6);
  const paaQuestions = db?.peopleAlsoAsk ?? [];
  const relatedSearches = db?.relatedSearches ?? [];
  const gapNodes = missingPages.slice(0, 5).map((g) => ({
    label: g.topicLabel,
    path: g.competitorExamples?.[0]?.path ?? "",
  }));

  const missingPagesHtml =
    missingPages.length > 0 || paaQuestions.length > 0
      ? `
    <h2 class="section-title" id="missing-pages-title">Buyer demand &amp; missing commercial pages found on competitors</h2>
    <div class="card">
      ${db?.buyerDemandNarrative ? `<p class="muted" style="margin-bottom:14px">${escHtml(db.buyerDemandNarrative)}</p>` : ""}
      ${
        gapNodes.length > 0
          ? `<div class="sub-box" style="margin-bottom:14px">
              ${renderSiteGapDiagramSvg(db?.crawlSummary?.pagesAudited ?? 1, gapNodes, accent)}
            </div>`
          : ""
      }
      ${
        missingPages.length > 0
          ? `<div class="table-wrapper" tabindex="0" role="region" aria-labelledby="missing-pages-title">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Service or buyer page</th>
                    <th scope="col">Priority</th>
                    <th scope="col">Competitor examples</th>
                  </tr>
                </thead>
                <tbody>
                  ${missingPages
                    .map((g) => {
                      const examples = (g.competitorExamples ?? [])
                        .slice(0, 2)
                        .map((e) => `${e.domain}${e.path}`)
                        .join(", ");
                      const pri = g.priority === "high" ? "High" : "Medium";
                      return `<tr>
                        <th scope="row">${escHtml(g.topicLabel)}</th>
                        <td><span class="pill ${g.priority === "high" ? "pill-warn" : ""}">${pri}</span></td>
                        <td class="muted">${escHtml(examples || "Observed on competing sites")}</td>
                      </tr>`;
                    })
                    .join("")}
                </tbody>
              </table>
            </div>`
          : ""
      }
      ${
        paaQuestions.length > 0 || relatedSearches.length > 0
          ? `<div style="margin-top:14px">
              <div class="sub-title">What local buyers ask Google</div>
              ${paaQuestions.length > 0 ? `<ul class="key-list">${paaQuestions.map((q) => `<li>${escHtml(q)}</li>`).join("")}</ul>` : ""}
              ${relatedSearches.length > 0 ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">${relatedSearches.map((r) => `<span class="pill">${escHtml(r)}</span>`).join("")}</div>` : ""}
            </div>`
          : ""
      }
    </div>`
      : "";

  /* Section 8: 30-60-90 Day Prioritized Roadmap (or Top 3 Fixes fallback) */
  const roadmapList =
    db?.roadmapFixes && db.roadmapFixes.length > 0 ? db.roadmapFixes : input.topThreeFixes.slice(0, 3);
  const phaseLabel = (ph?: string) =>
    ph === "days_31_60" ? "Days 31–60" : ph === "days_61_90" ? "Days 61–90" : "Days 1–30";

  const fixesHtml = roadmapList
    .map(
      (f, idx) => `
      <div class="card">
        <div class="row-between">
          <span class="badge"><span class="dot" aria-hidden="true"></span>${f.roadmapPhase ? `${phaseLabel(f.roadmapPhase)} · ` : `Priority ${idx + 1} · `}${escHtml(f.effort)}</span>
        </div>
        <h3>${escHtml(f.title)}</h3>
        <p class="muted">${escHtml(f.whatWeFound)}</p>
        <p class="impact">${escHtml(f.whyItHurts || f.whyItMatters)}</p>
        ${f.whatFixingMeans ? `<p class="impact" style="color:#15803d;font-weight:500;">What fixing it unlocks: ${escHtml(f.whatFixingMeans)}</p>` : ""}
        ${f.steps && f.steps[0] ? `<p class="muted" style="margin-top:8px;font-size:13px"><strong>Next step:</strong> ${escHtml(f.steps[0])}</p>` : ""}
      </div>`,
    )
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>${escHtml(input.companyName)} — Full 8-Page Growth Dossier</title>
  <style>
    :root { --bg: #F7F8FA; --card: #FFFFFF; --ink: ${ink}; --accent: ${accent}; --accent-ink: #9A4A00; --muted: #52606D; --border: rgba(3, 25, 42, 0.09); }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--ink); line-height: 1.55; padding-bottom: 88px; font-variant-numeric: tabular-nums; -webkit-font-smoothing: antialiased; }
    h1, h2, h3 { text-wrap: balance; }
    p { text-wrap: pretty; }
    .mono { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px; }
    .wrap { max-width: 980px; margin: 0 auto; padding: 28px 20px; }
    .topbar { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 24px; font-size: 13px; color: var(--muted); }
    .hero { background: var(--card); border: 1px solid var(--border); border-top: 3px solid var(--accent); border-radius: 16px; padding: 28px; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 24px; align-items: center; }
    .hero h1 { margin: 10px 0 10px; font-size: 25px; font-weight: 600; line-height: 1.24; }
    .pill { display: inline-block; padding: 4px 10px; border-radius: 6px; font-size: 12px; font-weight: 500; background: #FFF4E5; color: var(--accent-ink); border: 1px solid rgba(154, 74, 0, 0.14); }
    .pill-warn { background: #FEF3C7; color: #9A4A00; }
    .pill-ok { background: #DCFCE7; color: #15803D; border-color: rgba(21, 128, 61, 0.2); }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; margin-top: 16px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 20px; min-inline-size: 0; }
    .split-card { display: grid; grid-template-columns: minmax(220px, 280px) minmax(0, 1fr); gap: 20px; align-items: center; }
    .radar-box svg { max-width: 100%; height: auto; display: block; margin: 0 auto; }
    .card h3 { margin: 8px 0 6px; font-size: 16px; font-weight: 600; }
    .lead-p { font-size: 15px; margin: 0 0 12px; color: var(--ink); }
    .key-list { margin: 0 0 12px; padding-left: 18px; font-size: 14px; color: var(--ink); }
    .key-list li { margin-bottom: 6px; }
    .callout-band { padding: 10px 14px; border-radius: 8px; background: #FFF8EE; border-left: 3px solid var(--accent); font-size: 13.5px; }
    .callout-warn { background: #FEE2E2; border-left-color: #B91C1C; color: #991B1B; }
    .meta-strip { margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--border); font-size: 13px; color: var(--muted); display: flex; gap: 16px; flex-wrap: wrap; }
    .stat-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 12px; }
    .stat-box { padding: 12px 14px; border-radius: 10px; background: #F8FAFC; border: 1px solid var(--border); display: flex; flex-direction: column; gap: 4px; }
    .stat-lbl { font-size: 12px; color: var(--muted); font-weight: 500; }
    .stat-box strong { font-size: 16px; font-weight: 600; }
    .sub-box { padding: 14px; border-radius: 10px; border: 1px solid var(--border); background: #FAFBFD; }
    .sub-box svg { max-width: 100%; height: auto; display: block; }
    .sub-title { font-size: 13.5px; font-weight: 600; margin-bottom: 8px; color: var(--ink); }
    .cro-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 10px; margin-top: 14px; }
    .cro-item { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; background: #FAFBFD; font-size: 13.5px; }
    .muted { color: var(--muted); font-size: 14px; margin: 0 0 8px; }
    .impact { font-size: 14px; margin: 0; font-weight: 500; }
    .badge { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted); font-weight: 500; }
    .dot { width: 6px; height: 6px; border-radius: 99px; background: var(--accent); display: inline-block; }
    .section-title { margin: 32px 0 12px; font-size: 18px; font-weight: 600; }
    pre { background: #0B1B2B; color: #E2E8F0; padding: 14px; border-radius: 8px; overflow-x: auto; font-size: 12px; margin: 10px 0 12px; }
    .btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 40px; padding: 8px 16px; border-radius: 8px; font-size: 14px; font-weight: 500; cursor: pointer; border: 1px solid var(--border); background: var(--card); color: var(--ink); text-decoration: none; transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, transform 140ms ease; }
    .btn:hover { background: #F1F5F9; }
    .btn:active { transform: scale(0.97); }
    .btn-primary { background: var(--ink); border-color: var(--ink); color: #FFFFFF; }
    .btn-primary:hover { background: #0B2A45; }
    .visual-grid { display: grid; gap: 16px; align-items: start; }
    .visual-grid.two-col { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); }
    .visual-grid.one-col { grid-template-columns: minmax(0, 1fr); }
    .frame-box { margin: 0; border: 1px solid var(--border); border-radius: 10px; overflow: hidden; background: #FFFFFF; }
    .frame-bar { height: 28px; background: #F8FAFC; border-bottom: 1px solid var(--border); padding: 0 10px; display: flex; align-items: center; justify-content: space-between; font-size: 12px; color: var(--muted); }
    .frame-url { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .frame-tag { font-weight: 500; color: var(--accent-ink); }
    .frame-box img { display: block; width: 100%; height: auto; max-height: 360px; object-fit: cover; object-position: top; }
    .frame-mobile img { max-height: 360px; }
    .annotation-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; margin-top: 14px; }
    .annotation-item { display: flex; align-items: flex-start; gap: 8px; padding: 10px; border: 1px solid var(--border); border-radius: 8px; font-size: 13px; background: #F8FAFC; }
    .pin { flex-shrink: 0; width: 20px; height: 20px; border-radius: 99px; display: inline-flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 600; color: #FFFFFF; }
    .tone-critical { background: #B91C1C; }
    .tone-warning { background: #B45309; }
    .tone-positive { background: #15803D; }
    .pillar-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 14px 20px; }
    .pillar-head { display: flex; justify-content: space-between; font-size: 13px; margin-bottom: 6px; }
    .pillar-head strong { font-weight: 600; }
    .pillar-track { height: 7px; border-radius: 99px; background: #E2E8F0; overflow: hidden; }
    .pillar-fill { height: 100%; border-radius: 99px; }
    .table-wrapper { overflow-x: auto; max-inline-size: 100%; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; text-align: left; }
    thead th { padding: 10px 12px; font-weight: 600; color: var(--ink); background: #F8FAFC; border-bottom: 1px solid var(--border); white-space: nowrap; }
    tbody th, tbody td { padding: 10px 12px; border-bottom: 1px solid var(--border); font-weight: 400; vertical-align: top; }
    tbody th { font-weight: 500; }
    tr.row-highlight { background: #EFF6FC; }
    .copy-wrap { display: inline-flex; align-items: center; gap: 8px; }
    .copy-tip { font-size: 12px; color: #15803D; font-weight: 500; opacity: 0; transition: opacity 140ms ease; }
    .copy-tip.is-visible { opacity: 1; }
    .sticky-bar { position: fixed; bottom: 0; left: 0; right: 0; background: rgba(255,255,255,0.96); backdrop-filter: blur(8px); border-top: 1px solid var(--border); padding: 12px 20px; display: flex; justify-content: center; gap: 12px; z-index: 40; }
    .modal-backdrop { position: fixed; inset: 0; background: rgba(3, 25, 42, 0.72); backdrop-filter: blur(4px); display: none; align-items: center; justify-content: center; z-index: 100; padding: 24px; }
    .modal-backdrop.open { display: flex; }
    .modal-box { background: #FFFFFF; border-radius: 16px; width: 100%; max-width: 760px; height: min(90vh, 840px); display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 28px 70px rgba(3, 25, 42, 0.34); border: 1px solid var(--border); }
    .modal-head { display: flex; justify-content: space-between; align-items: center; gap: 16px; padding: 16px 24px; border-bottom: 1px solid var(--border); font-weight: 600; font-size: 15px; background: #F9FBFD; }
    .modal-head-actions { display: flex; gap: 12px; align-items: center; flex-shrink: 0; }
    .modal-body-frame { flex: 1; min-height: 0; padding: 16px 24px 24px; background: #FFFFFF; display: flex; flex-direction: column; }
    .modal-body-frame iframe { flex: 1; min-height: 0; width: 100%; border: 0; }
    @media (max-width: 720px) {
      .hero, .split-card { grid-template-columns: 1fr; }
      .visual-grid.two-col { grid-template-columns: 1fr; }
      .modal-backdrop { padding: 10px; }
      .modal-box { height: 92vh; border-radius: 14px; }
      .modal-head { padding: 14px 16px; }
      .modal-body-frame { padding: 10px 12px 16px; }
    }
    @media (prefers-reduced-motion: reduce) {
      .btn, .copy-tip { transition: none; }
    }
  </style>
</head>
<body data-slug="${escHtml(input.slug)}" data-currency-symbol="${escHtml(currency.symbol)}" data-preview="${input.isPreview ? "1" : "0"}">
  <div class="wrap">
    <div class="topbar">
      <span>Full 8-page growth breakdown prepared for <strong>${escHtml(input.companyName)}</strong> (${escHtml(input.domain)})</span>
      <span style="display:inline-flex;align-items:center;gap:8px">${input.agencyLogoDataUri ? `<img src="${escHtml(input.agencyLogoDataUri)}" alt="${escHtml(input.agencyName)}" style="height:20px;max-width:96px;object-fit:contain" />` : ""}${escHtml(input.agencyName)}</span>
    </div>

    <section class="hero">
      <div>
        <span class="pill">${escHtml(input.archetypeLabel)}</span>
        <h1>${escHtml(input.headline)}</h1>
        <p class="muted">
          ${input.topCompetitorDomain ? `Benchmarked against ${escHtml(input.topCompetitorDomain)} and verified public telemetry.` : "Verified public speed, UX, SEO, and deliverability telemetry."}
        </p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:14px;">
          <button type="button" class="btn btn-primary" id="btn-open-tally-hero">Book 30-min strategy call</button>
          <a class="btn" id="btn-download-pdf" href="/r/${encodeURIComponent(input.slug)}/pdf">Download full 8-page dossier PDF</a>
        </div>
      </div>
      <div>${donutSvg}</div>
    </section>

    ${execSummaryHtml}
    ${pillarsHtml}
    ${visualProofHtml}
    ${speedHtml}
    ${activityHtml}
    ${competitorTableHtml}
    ${techHtml}
    ${missingPagesHtml}

    <h2 class="section-title">${db?.roadmapFixes && db.roadmapFixes.length > 0 ? "30-60-90 day prioritized action roadmap" : "Top priority fixes"}</h2>
    ${db?.roadmapIntro ? `<p class="muted" style="margin-bottom:12px">${escHtml(db.roadmapIntro)}</p>` : ""}
    <div class="grid">${fixesHtml}</div>

    <h2 class="section-title">Quick-win fix pack (copy and paste)</h2>
    <div class="grid">
      <div class="card">
        <h3>1. DMARC email protection (${escHtml(input.fixPack.dmarcHost)})</h3>
        <pre id="snip-dmarc">${escHtml(input.fixPack.dmarcRecord)}</pre>
        <span class="copy-wrap">
          <button type="button" class="btn copy-btn" data-copy-target="snip-dmarc" data-kind="dmarc">Copy DMARC record</button>
          <span class="copy-tip" role="status"></span>
        </span>
      </div>
      <div class="card">
        <h3>2. Verified business schema (JSON-LD)</h3>
        <pre id="snip-jsonld">${escHtml(input.fixPack.jsonLdSnippet)}</pre>
        <span class="copy-wrap">
          <button type="button" class="btn copy-btn" data-copy-target="snip-jsonld" data-kind="jsonld">Copy JSON-LD</button>
          <span class="copy-tip" role="status"></span>
        </span>
      </div>
      <div class="card">
        <h3>3. AI search index (/llms.txt)</h3>
        <pre id="snip-llms">${escHtml(input.fixPack.llmsTxt)}</pre>
        <span class="copy-wrap">
          <button type="button" class="btn copy-btn" data-copy-target="snip-llms" data-kind="llms">Copy /llms.txt</button>
          <span class="copy-tip" role="status"></span>
        </span>
      </div>
      <div class="card">
        <h3>4. Clean homepage meta tags</h3>
        ${input.fixPack.metaDiagnosis ? `<p class="muted">${escHtml(input.fixPack.metaDiagnosis)}</p>` : ""}
        <pre id="snip-meta">${escHtml(input.fixPack.metaTagsSnippet)}</pre>
        <span class="copy-wrap">
          <button type="button" class="btn copy-btn" data-copy-target="snip-meta" data-kind="meta">Copy meta tags</button>
          <span class="copy-tip" role="status"></span>
        </span>
      </div>
    </div>

    <h2 class="section-title">Prospect Estimate calculator (your own numbers)</h2>
    <div class="card">
      <p class="muted">Adjust your own monthly visitor count and average client value to see a transparent Prospect Estimate. Magnify never invents your revenue.</p>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px;margin-top:12px;">
        <label>Monthly visitors: <strong id="lbl-vis">1,500</strong>
          <input id="rng-vis" type="range" min="200" max="15000" step="100" value="1500" style="width:100%" />
        </label>
        <label>Avg client value (${escHtml(currency.code)}): <strong id="lbl-val">${escHtml(formatMoney(currency.symbol, currency.defaultAvgVal))}</strong>
          <input id="rng-val" type="range" min="${currency.minVal}" max="${currency.maxVal}" step="${currency.stepVal}" value="${currency.defaultAvgVal}" style="width:100%" />
        </label>
      </div>
      <p style="margin-top:12px;font-weight:600;">Estimated upside from +1% conversion lift: <span id="est-out">${escHtml(formatMoney(currency.symbol, initialUpside))}</span> / month (Prospect Estimate)</p>
    </div>
  </div>

  <div class="sticky-bar">
    <a class="btn" id="btn-download-pdf-sticky" href="/r/${encodeURIComponent(input.slug)}/pdf">Download 8-page PDF</a>
    <button type="button" class="btn btn-primary" id="btn-open-tally-sticky">Book 30-min strategy call</button>
  </div>

  <div class="modal-backdrop" id="tally-modal" role="dialog" aria-modal="true" aria-label="Strategy Call Qualification">
    <div class="modal-box">
      <div class="modal-head">
        <span>Audit walkthrough and 30-min call qualification</span>
        <div class="modal-head-actions">
          <button type="button" class="btn" id="btn-close-tally" style="padding:6px 14px;font-size:13px;">Close</button>
        </div>
      </div>
      <div class="modal-body-frame">
        <iframe id="tally-iframe" data-src="${escHtml(tallySrc)}" title="Qualification Form"></iframe>
      </div>
    </div>
  </div>

  <script>
    (function () {
      var bodyEl = document.body;
      var slug = bodyEl.getAttribute("data-slug") || "";
      var currencySymbol = bodyEl.getAttribute("data-currency-symbol") || "R";
      var isPreview = bodyEl.getAttribute("data-preview") === "1";
      function sendEv(type, detail) {
        if (isPreview) return;
        try {
          fetch("/r/" + encodeURIComponent(slug) + "/event", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ eventType: type, detail: detail || undefined }),
            keepalive: true
          }).catch(function () {});
        } catch (e) {}
      }
      sendEv("microsite_view");
      window.addEventListener("message", function (ev) {
        if (isPreview) return;
        if (ev.origin !== "https://tally.so") return;
        try {
          var payload = typeof ev.data === "string" ? JSON.parse(ev.data) : ev.data;
          if (payload && (payload.event === "Tally.FormSubmitted" || payload.type === "Tally.FormSubmitted")) {
            sendEv("tally_submitted", payload.payload && payload.payload.submissionId ? String(payload.payload.submissionId) : undefined);
          }
        } catch (e) {}
      });

      var scrolled75 = false;
      window.addEventListener("scroll", function () {
        if (scrolled75) return;
        var ratio = (window.scrollY + window.innerHeight) / Math.max(1, document.documentElement.scrollHeight);
        if (ratio >= 0.75) { scrolled75 = true; sendEv("microsite_scroll_75"); }
      }, { passive: true });

      var lastCopyMsg = "";
      var copyTimers = new WeakMap();
      document.querySelectorAll(".copy-btn").forEach(function (btn) {
        btn.addEventListener("click", async function () {
          var targetId = btn.getAttribute("data-copy-target");
          var kind = btn.getAttribute("data-kind");
          var el = targetId ? document.getElementById(targetId) : null;
          var tip = btn.nextElementSibling;
          var ok = false;
          if (el && navigator.clipboard) {
            try {
              await navigator.clipboard.writeText((el.innerText || el.textContent || "").trim());
              ok = true;
            } catch (e) { ok = false; }
          }
          if (ok) sendEv("fix_snippet_copied", kind);
          if (tip) {
            clearTimeout(copyTimers.get(btn));
            var msg = ok ? "Copied" : "Copy failed";
            if (msg === lastCopyMsg) msg += "\u00A0";
            lastCopyMsg = msg;
            tip.textContent = "";
            tip.classList.add("is-visible");
            requestAnimationFrame(function () { tip.textContent = msg; });
            copyTimers.set(btn, setTimeout(function () {
              tip.classList.remove("is-visible");
              tip.textContent = "";
            }, 1800));
          }
        });
      });

      var modal = document.getElementById("tally-modal");
      var iframe = document.getElementById("tally-iframe");
      function openTally() {
        if (iframe && !iframe.getAttribute("src")) {
          iframe.setAttribute("src", iframe.getAttribute("data-src") || "");
        }
        if (modal) modal.classList.add("open");
        sendEv("cta_booking_clicked", "tally_popup");
      }
      function closeTally() {
        if (modal) modal.classList.remove("open");
      }
      var heroBtn = document.getElementById("btn-open-tally-hero");
      var stickyBtn = document.getElementById("btn-open-tally-sticky");
      var closeBtn = document.getElementById("btn-close-tally");
      if (heroBtn) heroBtn.addEventListener("click", openTally);
      if (stickyBtn) stickyBtn.addEventListener("click", openTally);
      if (closeBtn) closeBtn.addEventListener("click", closeTally);
      if (modal) {
        modal.addEventListener("click", function (ev) {
          if (ev.target === modal) closeTally();
        });
      }
      document.addEventListener("keydown", function (ev) {
        if (ev.key === "Escape" && modal && modal.classList.contains("open")) {
          closeTally();
        }
      });

      var rVis = document.getElementById("rng-vis");
      var rVal = document.getElementById("rng-val");
      function recalc() {
        var v = Number((rVis && rVis.value) || 1500);
        var val = Number((rVal && rVal.value) || 5000);
        var lblVis = document.getElementById("lbl-vis");
        var lblVal = document.getElementById("lbl-val");
        var estOut = document.getElementById("est-out");
        if (lblVis) lblVis.textContent = v.toLocaleString("en-US");
        if (lblVal) lblVal.textContent = currencySymbol + val.toLocaleString("en-US");
        if (estOut) estOut.textContent = currencySymbol + Math.round(v * 0.01 * val).toLocaleString("en-US");
      }
      if (rVis) rVis.addEventListener("input", recalc);
      if (rVal) rVal.addEventListener("input", recalc);
    })();
  </script>
</body>
</html>`;
}
