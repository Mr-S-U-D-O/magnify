import type { AgencyBrandingConfig } from "../config/branding.js";
import type { FullAuditReport } from "../orchestrator/full-audit.js";
import type { ClientDualNarrative, ClientFixCard, VerifiedEvidenceBundle } from "../synthesis/types.js";
import type { V3PillarKey } from "../types/audit.js";
import type { EmbeddedVisualAssets } from "./asset-embedder.js";
import { renderScoreDonutSvg } from "./diagrams.js";
import {
  buildSharedPdfStyles,
  esc,
  renderAgencyMark,
  renderDesktopMockup,
  renderMobileMockup,
} from "./shared-styles.js";

const PILLAR_ORDER: V3PillarKey[] = [
  "speedAndMobile",
  "uxAndConversion",
  "searchAndMultiPageSeo",
  "onlineActivityBrandSocial",
  "authorityAndCompetitive",
  "securityEmailAiReadiness",
];

function renderFixCard(fix: ClientFixCard, accentColor: string): string {
  const pillCls =
    fix.priority === "CRITICAL"
      ? "pill-critical"
      : fix.priority === "HIGH"
        ? "pill-high"
        : "pill-quick";
  const priorityLabel =
    fix.priority === "CRITICAL" ? "Critical" : fix.priority === "HIGH" ? "High" : "Quick win";
  const borderCol =
    fix.priority === "CRITICAL" ? "#B91C1C" : fix.priority === "HIGH" ? "#B45309" : accentColor;

  return `<div class="card" style="padding:7px 9px;border-left:2.5px solid ${borderCol};">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:3px;">
      <div style="font-size:9.3px;font-weight:600;color:#03192A;">${esc(fix.title)}</div>
      <div style="display:flex;gap:4px;flex-shrink:0;">
        <span class="pill ${pillCls}">${priorityLabel}</span>
        <span class="pill" style="background:#F8FAFC;color:#475569;border:1px solid #E2E8F0;">${esc(fix.effort)}</span>
      </div>
    </div>
    <div style="font-size:8.2px;color:#334155;margin-bottom:2px;"><span style="font-weight:500;color:#03192A;">Finding:</span> ${esc(fix.whatWeFound)}</div>
    <div style="font-size:8.2px;color:#0F172A;margin-bottom:3px;"><span style="font-weight:500;color:#03192A;">Impact:</span> ${esc(fix.whyItMatters)}</div>
    <ol style="margin:0;padding-left:14px;font-size:8px;color:#334155;">
      ${fix.steps.slice(0, 3).map((s) => `<li style="margin-bottom:1px;">${esc(s)}</li>`).join("")}
    </ol>
    ${fix.copyPasteSnippet ? `<div class="snippet">${esc(fix.copyPasteSnippet)}</div>` : ""}
  </div>`;
}

export function renderExecutiveBriefHtml(params: {
  report: FullAuditReport;
  bundle: VerifiedEvidenceBundle;
  dual: ClientDualNarrative;
  branding: AgencyBrandingConfig;
  logoDataUri: string | null;
  assets: EmbeddedVisualAssets;
}): string {
  const { report, bundle, dual, branding, logoDataUri, assets } = params;
  const v3 = bundle.v3;
  const clientName = v3?.clientDisplayName ?? bundle.prospectDomain;
  const score = v3?.v3HealthScore?.overallScore ?? bundle.healthScore.overallScore;
  const confidence = v3?.v3HealthScore?.confidence ?? bundle.healthScore.confidence;
  const confLabel = confidence === "high" ? "High confidence" : confidence === "medium" ? "Medium confidence" : "Partial data";
  const archetype = v3?.decisionEngine?.archetype;
  const dateStr = new Date(report.generatedAt).toLocaleDateString("en-ZA", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

  const desktopImg = assets.desktopAnnotated ?? assets.desktopHero;
  const mobileImg = assets.mobileAnnotated ?? assets.mobileHero;
  const hasAnyVisual = Boolean(desktopImg || mobileImg);
  const annotations = (v3?.visualAnnotations ?? []).slice(0, 3);

  const pillarsHtml = PILLAR_ORDER.map((key) => {
    const p = v3?.v3HealthScore?.pillarScores[key];
    if (!p) return "";
    const sc = p.score;
    const barColor =
      sc === null ? "#94A3B8" : sc >= 75 ? "#15803D" : sc >= 50 ? branding.accentColor : "#B91C1C";
    return `<div style="margin-bottom:4px;">
      <div style="display:flex;justify-content:space-between;font-size:8.2px;font-weight:500;margin-bottom:2px;">
        <span style="color:#03192A;">${esc(p.label)}</span>
        <span style="color:${sc !== null && sc >= 50 && sc < 75 ? "#B45309" : barColor};">${sc !== null ? `${sc}/100` : "Excluded"}</span>
      </div>
      <div style="height:5px;background:#E2E8F0;border-radius:99px;overflow:hidden;">
        <div style="height:100%;width:${sc !== null ? sc : 0}%;background:${barColor};border-radius:99px;"></div>
      </div>
    </div>`;
  }).join("");

  const comp1 = bundle.verifiedFacts.serpAndCompetitors.competitorMatrix.find(
    (r) => r.role === "competitor",
  );
  const compRows = bundle.verifiedFacts.serpAndCompetitors.competitorMatrix.slice(0, 4);

  const legendHtml =
    annotations.length > 0
      ? `<div style="display:grid;grid-template-columns:repeat(${annotations.length},1fr);gap:6px;margin-top:5px;">
          ${annotations
            .map((a) => {
              const col =
                a.severity === "critical"
                  ? "#B91C1C"
                  : a.severity === "warning"
                    ? "#B45309"
                    : "#15803D";
              return `<div style="background:#FFFFFF;border:1px solid #E2E8F0;border-radius:5px;padding:4px 6px;font-size:7.6px;">
                <span style="display:inline-flex;align-items:center;justify-content:center;width:13px;height:13px;border-radius:99px;background:${col};color:#fff;font-weight:600;font-size:7.2px;margin-right:4px;">${a.pinNumber}</span>
                <span style="font-weight:500;color:#03192A;">${esc(a.label)}</span>
              </div>`;
            })
            .join("")}
        </div>`
      : "";

  const contactLine = [branding.agencyEmail, branding.agencyWebsite, branding.agencyPhone]
    .filter(Boolean)
    .map(esc)
    .join(" · ");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${esc(clientName)} — Executive Brief</title>
  <style>${buildSharedPdfStyles(branding)}</style>
</head>
<body>
  <!-- PAGE 1: EDITORIAL MASTHEAD, LIVE PROOF & 6-PILLAR BREAKDOWN -->
  <section class="page">
    <div class="page-body">
      <div>
        <div class="masthead-rule"></div>
        <div class="page-header" style="padding-bottom:7px;">
          <div style="max-width:70%;">
            <div style="font-size:8px;font-weight:500;color:#64748B;margin-bottom:2px;">
              Prepared for ${esc(clientName)} · ${esc(bundle.prospectDomain)} · ${esc(dateStr)}
            </div>
            <h1 style="margin:0 0 4px 0;font-size:15px;font-weight:600;color:${branding.primaryDark};line-height:1.2;">
              ${esc(dual.brief.coverHeadline)}
            </h1>
            ${archetype ? `<span class="pill pill-accent">${esc(archetype.label)}</span>` : ""}
          </div>
          <div style="display:flex;align-items:center;gap:10px;">
            ${renderAgencyMark(branding, logoDataUri)}
            ${renderScoreDonutSvg(score, confLabel, branding.accentColor)}
          </div>
        </div>
      </div>

      <div class="card-band">
        <div style="font-size:8.6px;color:#334155;margin-bottom:3px;"><span style="font-weight:600;color:${branding.primaryDark};">Business overview:</span> ${esc(dual.brief.brandSnapshot)}</div>
        <div style="font-size:8.8px;color:#0F172A;"><span style="font-weight:600;color:${branding.primaryDark};">Summary:</span> ${esc(dual.brief.executiveVerdict)}</div>
      </div>

      ${
        hasAnyVisual
          ? `<div>
              <div class="section-title">What visitors see on your site</div>
              <div style="display:grid;grid-template-columns:${desktopImg && mobileImg ? "65% 33%" : "1fr"};gap:2%;align-items:start;">
                ${desktopImg ? renderDesktopMockup(desktopImg, bundle.prospectDomain, 232, "Desktop") : ""}
                ${mobileImg ? renderMobileMockup(mobileImg, 224, "Mobile") : ""}
              </div>
              ${legendHtml}
            </div>`
          : ""
      }

      <div class="card">
        <div class="section-title" style="margin-bottom:6px;">6-pillar health breakdown</div>
        <div class="grid-2" style="gap:4px 16px;">
          ${pillarsHtml}
        </div>
      </div>
    </div>

    <div class="page-footer">
      <span>${esc(branding.agencyName)} · Digital visibility brief for ${esc(clientName)}</span>
      <span>Page 1 of 2</span>
    </div>
  </section>

  <!-- PAGE 2: COMPETITIVE REALITY, TOP 3 PRIORITY FIXES & FULL BREAKDOWN OFFER -->
  <section class="page">
    <div class="page-body">
      <div>
        <div class="masthead-rule"></div>
        <div class="page-header">
          <div>
            <div style="font-size:8px;font-weight:500;color:#64748B;">${esc(clientName)} · ${esc(bundle.prospectDomain)}</div>
            <div style="font-size:12.5px;font-weight:600;color:${branding.primaryDark};">Competitor comparison &amp; priority fixes</div>
          </div>
          ${renderAgencyMark(branding, logoDataUri)}
        </div>
      </div>

      <div>
        <div class="section-title">Competitor comparison (${esc(bundle.targetQuery)})</div>
        <div style="display:grid;grid-template-columns:${assets.competitor1Desktop ? "67% 31%" : "1fr"};gap:2%;align-items:start;">
          <div class="card" style="padding:6px 8px;">
            <table class="clean">
              <thead>
                <tr>
                  <th>Domain</th>
                  <th>Google</th>
                  <th>Mobile speed</th>
                  <th>Authority</th>
                  <th>Schema</th>
                </tr>
              </thead>
              <tbody>
                ${compRows
                  .map(
                    (r) => `<tr style="${r.role === "prospect" ? "background:#EFF6FC;font-weight:500;" : ""}">
                      <td>${esc(r.domain)}${r.role === "prospect" ? " (You)" : ""}</td>
                      <td>${r.googleRank !== null ? `#${r.googleRank}` : "Unranked"}</td>
                      <td>${esc(r.mobilePerformance.display)}</td>
                      <td>${esc(r.openPageRank.display)}</td>
                      <td>${esc(r.hasLocalOrOrgSchema.display)}</td>
                    </tr>`,
                  )
                  .join("")}
              </tbody>
            </table>
            <div style="margin-top:5px;padding-top:5px;border-top:1px solid #E2E8F0;font-size:8px;color:#0F172A;">
              <span style="font-weight:600;color:${branding.primaryDark};">Takeaway:</span> ${esc(dual.brief.competitorTakeaway)}
            </div>
          </div>
          ${
            assets.competitor1Desktop
              ? `<div>${renderDesktopMockup(assets.competitor1Desktop, comp1?.domain ?? "Top rival", 104, "Top rival")}</div>`
              : ""
          }
        </div>
      </div>

      <div>
        <div class="section-title">Top 3 priority fixes</div>
        <div style="display:flex;flex-direction:column;gap:6px;">
          ${dual.brief.topThreeFixes.map((fix) => renderFixCard(fix, branding.accentColor)).join("")}
        </div>
      </div>

      <div class="card-band" style="border-left:3px solid ${branding.accentColor};padding:9px 11px;">
        <div style="font-size:10.5px;font-weight:600;color:${branding.primaryDark};margin-bottom:3px;">${esc(branding.briefCtaHeading)}</div>
        <div style="font-size:8.3px;color:#0F172A;margin-bottom:4px;">${esc(dual.brief.dossierBridgeTeaser)}</div>
        <div style="font-size:8px;color:#334155;">${esc(branding.briefCtaBody)}${contactLine ? ` <span style="font-weight:500;color:${branding.primaryDark};">(${contactLine})</span>` : ""}</div>
      </div>
    </div>

    <div class="page-footer">
      <span>All metrics verified from live checks · No estimated traffic or revenue figures</span>
      <span>Page 2 of 2</span>
    </div>
  </section>
</body>
</html>`;
}
