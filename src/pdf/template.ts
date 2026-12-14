import type { FullAuditReport } from "../orchestrator/full-audit.js";
import type { PillarScore } from "../types/audit.js";
import type { ActionableFix, CompiledReportNarrative, VerifiedEvidenceBundle } from "../synthesis/types.js";
import { renderDonutGaugeSvg, renderProgressBarSvg } from "./svg-charts.js";

function esc(val: unknown): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function pillClassForScore(score: number | null): string {
  if (score === null) return "pill-neutral";
  if (score >= 80) return "pill-pass";
  if (score >= 55) return "pill-warn";
  return "pill-fail";
}

function pillClassForPriority(priority: ActionableFix["priority"]): string {
  if (priority === "CRITICAL") return "pill-fail";
  if (priority === "HIGH") return "pill-warn";
  return "pill-cobalt";
}

function formatDateShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toISOString().slice(0, 10);
}

function renderPillarRow(p: PillarScore): string {
  const weightLabel = p.included ? `${p.effectiveWeight}% wt` : "Excluded";
  const scoreBadge =
    p.included && p.score !== null
      ? `<span class="pill ${pillClassForScore(p.score)}">${p.score}/100</span>`
      : `<span class="pill pill-neutral">Excluded</span>`;

  return `<div class="pillar-row">
    <div class="pillar-meta">
      <span class="pillar-name">${esc(p.label)}</span>
      <span class="pillar-wt">${esc(weightLabel)}</span>
    </div>
    <div class="pillar-bar">${renderProgressBarSvg(p.included ? p.score : null)}</div>
    <div class="pillar-score">${scoreBadge}</div>
  </div>`;
}

function renderFixCard(fix: ActionableFix, index: number): string {
  const stepsHtml = fix.steps
    .map((s, i) => `<li><span class="step-num">${i + 1}.</span> ${esc(s)}</li>`)
    .join("");
  const snippetHtml = fix.copyPasteSnippet
    ? `<div class="snippet-box"><code>${esc(fix.copyPasteSnippet)}</code></div>`
    : "";

  return `<div class="fix-card">
    <div class="fix-header">
      <div class="fix-badges">
        <span class="pill ${pillClassForPriority(fix.priority)}">${esc(fix.priority)}</span>
        <span class="pill pill-neutral">${esc(fix.category)}</span>
      </div>
      <span class="effort-tag">Effort: ${esc(fix.effort)}</span>
    </div>
    <div class="fix-title">${index + 1}. ${esc(fix.title)}</div>
    <div class="fix-evidence"><strong>Verified:</strong> ${esc(fix.verifiedEvidence)}</div>
    <div class="fix-impact"><strong>Impact:</strong> ${esc(fix.businessImpact)}</div>
    <ul class="fix-steps">${stepsHtml}</ul>
    ${snippetHtml}
  </div>`;
}

export function renderAuditHtml(params: {
  report: FullAuditReport;
  bundle: VerifiedEvidenceBundle;
  narrative: CompiledReportNarrative;
}): string {
  const { report, bundle, narrative } = params;
  const { healthScore, verifiedFacts, unavailableSignals } = bundle;

  const confidenceClass =
    healthScore.confidence === "high"
      ? "pill-pass"
      : healthScore.confidence === "medium"
        ? "pill-warn"
        : "pill-fail";

  const pillarsHtml = Object.values(healthScore.pillarScores)
    .map(renderPillarRow)
    .join("");

  // 5 Telemetry Cards
  const speedCardVal = verifiedFacts.speed?.mobilePerformance !== null && verifiedFacts.speed?.mobilePerformance !== undefined
    ? `${verifiedFacts.speed.mobilePerformance}/100`
    : "N/A";
  const speedCardSub = verifiedFacts.speed?.mobileLcpDisplay
    ? `LCP ${verifiedFacts.speed.mobileLcpDisplay}`
    : "PSI unavailable";

  const rankCardVal =
    verifiedFacts.serpAndCompetitors.googleRank !== null
      ? `#${verifiedFacts.serpAndCompetitors.googleRank}`
      : "Not Top 20";
  const rankCardSub = verifiedFacts.serpAndCompetitors.googleLocalPackMentioned
    ? "In Local Pack"
    : `Bing: ${verifiedFacts.serpAndCompetitors.bingRank ? `#${verifiedFacts.serpAndCompetitors.bingRank}` : "N/A"}`;

  const secCardVal = verifiedFacts.securityAndEmail.mdnGrade ?? "N/A";
  const secCardSub =
    verifiedFacts.securityAndEmail.mdnFailedTests !== null
      ? `${verifiedFacts.securityAndEmail.mdnFailedTests} failed checks`
      : "MDN unavailable";

  const emailCardVal =
    verifiedFacts.securityAndEmail.dmarcStatus === "enforced"
      ? "Enforced"
      : verifiedFacts.securityAndEmail.dmarcStatus === "monitoring_only"
        ? "p=none"
        : verifiedFacts.securityAndEmail.dmarcStatus === "missing"
          ? "No DMARC"
          : "N/A";
  const emailCardSub = `SPF: ${verifiedFacts.securityAndEmail.spfStatus ?? "N/A"}`;

  const aiCardVal = verifiedFacts.onPageAndAi.hasLocalOrOrgSchema ? "Schema OK" : "No Entity";
  const aiCardSub = `llms.txt: ${verifiedFacts.onPageAndAi.hasLlmsTxt ? "Yes" : "No"} • ${verifiedFacts.onPageAndAi.blockedAiBots.length} blocked`;

  // Competitor Matrix
  const matrixRowsHtml = verifiedFacts.serpAndCompetitors.competitorMatrix
    .map((row) => {
      const isProspect = row.role === "prospect";
      const oprCell =
        row.openPageRank.value !== null
          ? row.referringDomains !== null && row.referringDomains !== undefined
            ? `${row.openPageRank.value.toFixed(1)} <span style="color:#64748B;font-size:7.5px">(${row.referringDomains} ref)</span>`
            : row.openPageRank.value.toFixed(1)
          : esc(row.openPageRank.display);
      return `<tr class="${isProspect ? "prospect-row" : ""}">
        <td class="col-domain">${esc(row.domain)}${isProspect ? ' <span class="you-tag">YOU</span>' : ""}</td>
        <td>${row.googleRank !== null ? `#${row.googleRank}` : "—"}</td>
        <td>${esc(row.mobilePerformance.display)}</td>
        <td>${oprCell}</td>
        <td>${esc(row.securityGrade.display)}</td>
        <td>${esc(row.dmarcStatus.display)}</td>
        <td>${esc(row.hasLocalOrOrgSchema.display)}</td>
        <td>${esc(row.sitemapUrlCount.display)} (${esc(row.daysSinceLastUpdate.display)})</td>
      </tr>`;
    })
    .join("");

  // Page 2: Missing Money Pages
  const pageGap = report.stage3.pageGapDiff;
  let missingPagesHtml = "";
  if (pageGap.status !== "ok") {
    missingPagesHtml = `<div class="info-box">${esc(pageGap.reason ?? "No comparable competitor sitemaps/navs available.")}</div>`;
  } else if (pageGap.gaps.length === 0) {
    missingPagesHtml = `<div class="info-box">No high-confidence missing commercial pages detected against benchmarked competitors.</div>`;
  } else {
    const rows = pageGap.gaps
      .slice(0, 6)
      .map((g) => {
        const ex = g.competitorExamples[0];
        const exStr = ex ? `${ex.domain}${ex.path}` : "";
        return `<tr>
          <td><strong>${esc(g.topicLabel)}</strong></td>
          <td><span class="pill pill-neutral">${esc(g.category)}</span></td>
          <td><span class="pill ${g.priority === "high" ? "pill-fail" : "pill-warn"}">${esc(g.priority.toUpperCase())}</span></td>
          <td class="mono-cell">${esc(exStr)}</td>
        </tr>`;
      })
      .join("");
    missingPagesHtml = `<table class="compact-table">
      <thead>
        <tr>
          <th>Missing Commercial Topic</th>
          <th>Intent</th>
          <th>Priority</th>
          <th>Verified Competitor Example</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>`;
  }

  const fixesHtml = narrative.priorityFixes.slice(0, 4).map(renderFixCard).join("");
  const bulletsHtml = narrative.quickSummaryBullets.map((b) => `<li>${esc(b)}</li>`).join("");

  const cmsText = verifiedFacts.onPageAndAi.cmsAndStack.join(", ") || "Custom / Unidentified";
  const pixelsText = verifiedFacts.onPageAndAi.trackingPixels.join(", ") || "None detected";
  const sitemapText = verifiedFacts.onPageAndAi.sitemapFound
    ? `${verifiedFacts.onPageAndAi.totalUrlsSampled ?? 0} URLs (${verifiedFacts.onPageAndAi.daysSinceLastUpdate ?? "?"}d ago)`
    : "Not found";
  const subAgeText = [
    verifiedFacts.onPageAndAi.domainAgeYears !== null
      ? `Age: ${verifiedFacts.onPageAndAi.domainAgeYears}y`
      : null,
    verifiedFacts.onPageAndAi.notableSubdomains.length > 0
      ? `Subdomains: ${verifiedFacts.onPageAndAi.notableSubdomains.slice(0, 2).join(", ")}`
      : "No flagged subdomains",
  ]
    .filter(Boolean)
    .join(" • ");

  const unavailableText =
    unavailableSignals.length > 0
      ? `Excluded / unavailable signals (not penalized): ${unavailableSignals.map((u) => u.label).join("; ")}.`
      : "All 10 Stage 1 telemetry sources and SERP feeds verified live.";

  const auditDate = formatDateShort(bundle.generatedAt);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>Magnify Report — ${esc(bundle.prospectDomain)}</title>
<style>
  @page { size: A4 portrait; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    color: #111827;
    background: #FFFFFF;
    font-size: 9.5px;
    line-height: 1.38;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .page {
    width: 210mm;
    height: 297mm;
    padding: 12mm 13mm;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    page-break-after: always;
    background: #FFFFFF;
  }
  .page:last-child { page-break-after: auto; }
  .page-body { display: flex; flex-direction: column; gap: 9px; }

  /* Header Banner */
  .banner {
    background: #0B1F3A;
    color: #FFFFFF;
    border-radius: 8px;
    padding: 12px 15px;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .kicker { font-size: 8px; letter-spacing: 0.1em; font-weight: 700; color: #93C5FD; text-transform: uppercase; }
  .domain-title { font-size: 20px; font-weight: 800; color: #FFFFFF; margin: 2px 0; }
  .banner-sub { font-size: 9px; color: #CBD5E1; }
  .gauge-wrap {
    background: #FFFFFF;
    border-radius: 8px;
    padding: 6px 10px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
  }

  /* Verdict & Sections */
  .card {
    background: #F8FAFC;
    border: 1px solid #E2E8F0;
    border-radius: 7px;
    padding: 9px 11px;
  }
  .section-title {
    font-size: 10px;
    font-weight: 800;
    color: #0B1F3A;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    margin-bottom: 5px;
  }
  .headline { font-size: 12px; font-weight: 800; color: #0B1F3A; margin-bottom: 4px; }
  .verdict-text { font-size: 9.5px; color: #1F2937; margin-bottom: 5px; }
  .bullet-list { padding-left: 14px; color: #334155; font-size: 9px; }
  .bullet-list li { margin-bottom: 2px; }

  /* Pillars */
  .pillars-grid { display: flex; flex-direction: column; gap: 5px; }
  .pillar-row { display: grid; grid-template-columns: 165px 1fr 68px; align-items: center; gap: 8px; }
  .pillar-meta { display: flex; justify-content: space-between; align-items: baseline; }
  .pillar-name { font-weight: 600; color: #0B1F3A; font-size: 9px; }
  .pillar-wt { font-size: 8px; color: #64748B; }
  .pillar-score { text-align: right; }

  /* Telemetry Strip */
  .telemetry-strip { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; }
  .metric-card {
    background: #FFFFFF;
    border: 1px solid #E2E8F0;
    border-radius: 6px;
    padding: 7px 8px;
  }
  .metric-label { font-size: 7.5px; font-weight: 700; color: #64748B; text-transform: uppercase; }
  .metric-val { font-size: 12.5px; font-weight: 800; color: #0B1F3A; margin: 2px 0; }
  .metric-sub { font-size: 7.8px; color: #4B5563; }

  /* Tables */
  .compact-table { width: 100%; border-collapse: collapse; font-size: 8.5px; background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 6px; overflow: hidden; }
  .compact-table th {
    background: #0B1F3A;
    color: #FFFFFF;
    text-align: left;
    padding: 5px 7px;
    font-size: 8px;
    font-weight: 700;
  }
  .compact-table td { padding: 5px 7px; border-bottom: 1px solid #E2E8F0; color: #1F2937; }
  .compact-table tr:last-child td { border-bottom: none; }
  .prospect-row td { background: #EFF6FF; font-weight: 700; }
  .col-domain { max-width: 150px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .mono-cell { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 8px; color: #2563EB; }
  .you-tag { background: #2563EB; color: #FFFFFF; font-size: 7px; padding: 1px 4px; border-radius: 3px; font-weight: 700; }

  .gap-callout {
    margin-top: 6px;
    background: #FFF7ED;
    border-left: 3px solid #EA580C;
    padding: 5px 8px;
    font-size: 8.8px;
    color: #7C2D12;
  }

  /* Page 2 */
  .p2-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-bottom: 2px solid #0B1F3A;
    padding-bottom: 6px;
  }
  .p2-title { font-size: 14px; font-weight: 800; color: #0B1F3A; }
  .p2-sub { font-size: 8.5px; color: #4B5563; }

  .fixes-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .fix-card {
    background: #F8FAFC;
    border: 1px solid #E2E8F0;
    border-radius: 7px;
    padding: 8px 9px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .fix-header { display: flex; justify-content: space-between; align-items: center; }
  .fix-badges { display: flex; gap: 4px; }
  .effort-tag { font-size: 7.8px; font-weight: 600; color: #475569; }
  .fix-title { font-size: 10px; font-weight: 800; color: #0B1F3A; line-height: 1.25; }
  .fix-evidence, .fix-impact { font-size: 8.3px; color: #1F2937; line-height: 1.3; }
  .fix-steps { list-style: none; font-size: 8.2px; color: #334155; display: flex; flex-direction: column; gap: 2px; }
  .step-num { font-weight: 700; color: #2563EB; }
  .snippet-box {
    background: #0F172A;
    color: #E2E8F0;
    padding: 4px 6px;
    border-radius: 4px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 7.4px;
    word-break: break-all;
  }

  .infra-strip { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
  .info-box { background: #F3F4F6; border: 1px solid #E2E8F0; border-radius: 6px; padding: 7px 9px; font-size: 8.5px; color: #4B5563; }

  /* Pills */
  .pill { display: inline-block; padding: 1.5px 6px; border-radius: 999px; font-size: 7.5px; font-weight: 700; }
  .pill-pass { background: #DCFCE7; color: #15803D; }
  .pill-warn { background: #FEF3C7; color: #B45309; }
  .pill-fail { background: #FEE2E2; color: #B91C1C; }
  .pill-neutral { background: #E2E8F0; color: #475569; }
  .pill-cobalt { background: #DBEAFE; color: #1D4ED8; }

  /* Footer */
  .page-footer {
    border-top: 1px solid #E2E8F0;
    padding-top: 5px;
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 10px;
    font-size: 7.5px;
    color: #64748B;
  }
</style>
</head>
<body>

  <!-- PAGE 1 -->
  <section class="page">
    <div class="page-body">
      <div class="banner">
        <div>
          <div class="kicker">Magnify &bull; Website &amp; Search Visibility Audit</div>
          <div class="domain-title">${esc(bundle.prospectDomain)}</div>
          <div class="banner-sub">Target Query: &ldquo;${esc(bundle.targetQuery)}&rdquo; &bull; Country: ${esc(bundle.country.toUpperCase())} &bull; Audited: ${esc(auditDate)}</div>
        </div>
        <div class="gauge-wrap">
          ${renderDonutGaugeSvg(healthScore.overallScore, 78)}
          <span class="pill ${confidenceClass}">${esc(healthScore.confidence.toUpperCase())} CONFIDENCE (${healthScore.availableWeightPercent}%)</span>
        </div>
      </div>

      <div class="card">
        <div class="headline">${esc(narrative.headline)}</div>
        <div class="verdict-text">${esc(narrative.executiveVerdict)}</div>
        <ul class="bullet-list">${bulletsHtml}</ul>
      </div>

      <div class="card">
        <div class="section-title">5-Pillar Health Breakdown</div>
        <div class="pillars-grid">${pillarsHtml}</div>
      </div>

      <div class="telemetry-strip">
        <div class="metric-card">
          <div class="metric-label">Mobile Speed</div>
          <div class="metric-val">${esc(speedCardVal)}</div>
          <div class="metric-sub">${esc(speedCardSub)}</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Google Rank</div>
          <div class="metric-val">${esc(rankCardVal)}</div>
          <div class="metric-sub">${esc(rankCardSub)}</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Security Grade</div>
          <div class="metric-val">${esc(secCardVal)}</div>
          <div class="metric-sub">${esc(secCardSub)}</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Email Hygiene</div>
          <div class="metric-val">${esc(emailCardVal)}</div>
          <div class="metric-sub">${esc(emailCardSub)}</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">AI Readiness</div>
          <div class="metric-val">${esc(aiCardVal)}</div>
          <div class="metric-sub">${esc(aiCardSub)}</div>
        </div>
      </div>

      <div>
        <div class="section-title">Side-by-Side Competitor Benchmark</div>
        <table class="compact-table">
          <thead>
            <tr>
              <th>Domain</th>
              <th>G-Rank</th>
              <th>Mobile PSI</th>
              <th>OPR (Ref)</th>
              <th>Sec</th>
              <th>DMARC</th>
              <th>Schema</th>
              <th>Sitemap</th>
            </tr>
          </thead>
          <tbody>${matrixRowsHtml}</tbody>
        </table>
        <div class="gap-callout"><strong>Key Competitive Takeaway:</strong> ${esc(narrative.biggestCompetitiveGap)}</div>
      </div>
    </div>

    <div class="page-footer">
      <span>Magnify &bull; Website &amp; Search Visibility Audit &bull; ${esc(bundle.normalizedUrl)}</span>
      <span>Page 1 of 2</span>
    </div>
  </section>

  <!-- PAGE 2 -->
  <section class="page">
    <div class="page-body">
      <div class="p2-header">
        <div>
          <div class="p2-title">${esc(bundle.prospectDomain)} &mdash; Action Plan &amp; Competitive Gaps</div>
          <div class="p2-sub">Evidence-locked fixes for business owners &amp; web developers &bull; Synthesis: ${esc(narrative.source)}</div>
        </div>
        <span class="pill pill-cobalt">${esc(auditDate)}</span>
      </div>

      <div>
        <div class="section-title">Missing Commercial &ldquo;Money&rdquo; Pages (vs. Benchmarked Competitors)</div>
        ${missingPagesHtml}
      </div>

      <div>
        <div class="section-title">Top 4 Priority DIY Fixes</div>
        <div class="fixes-grid">${fixesHtml}</div>
      </div>

      <div class="infra-strip">
        <div class="metric-card">
          <div class="metric-label">Tech Stack / CMS</div>
          <div class="metric-sub">${esc(cmsText)}</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Analytics &amp; Pixels</div>
          <div class="metric-sub">${esc(pixelsText)}</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Sitemap Freshness</div>
          <div class="metric-sub">${esc(sitemapText)}</div>
        </div>
        <div class="metric-card">
          <div class="metric-label">Domain &amp; Subdomains</div>
          <div class="metric-sub">${esc(subAgeText)}</div>
        </div>
      </div>
    </div>

    <div class="page-footer">
      <span><strong>Magnify Data Transparency:</strong> ${esc(unavailableText)}</span>
      <span style="white-space: nowrap;">Page 2 of 2</span>
    </div>
  </section>

</body>
</html>`;
}
