import { buildSaLocalCitationChecklist } from "../analysis/local-citations.js";
import { resolveEffectiveSpeedProfile } from "../analysis/speed-waterfall.js";
import type { AgencyBrandingConfig } from "../config/branding.js";
import type { FullAuditReport } from "../orchestrator/full-audit.js";
import { dedupeSecurityHeaders } from "../synthesis/evidence-packer.js";
import type { ClientDualNarrative, ClientFixCard, VerifiedEvidenceBundle } from "../synthesis/types.js";
import type { V3PillarKey } from "../types/audit.js";
import type { EmbeddedVisualAssets } from "./asset-embedder.js";
import {
  renderActivityTimelineSvg,
  renderComparisonBarsSvg,
  renderConversionFrictionFunnelSvg,
  renderImpactEffortMatrixSvg,
  renderRadarChartSvg,
  renderScoreDonutSvg,
  renderSiteGapDiagramSvg,
  renderSpeedWaterfallSvg,
  type FrictionFunnelStep,
} from "./diagrams.js";
import {
  buildSharedPdfStyles,
  esc,
  renderAgencyMark,
  renderDesktopMockup,
  renderMobileMockup,
} from "./shared-styles.js";

const RADAR_PILLARS: Array<{ key: V3PillarKey; short: string }> = [
  { key: "speedAndMobile", short: "Speed" },
  { key: "uxAndConversion", short: "UX & conversion" },
  { key: "searchAndMultiPageSeo", short: "Search SEO" },
  { key: "onlineActivityBrandSocial", short: "Activity" },
  { key: "authorityAndCompetitive", short: "Authority" },
  { key: "securityEmailAiReadiness", short: "Security & AI" },
];

function pageHeader(
  clientName: string,
  domain: string,
  sectionTitle: string,
  branding: AgencyBrandingConfig,
  logoDataUri: string | null,
): string {
  return `<div>
    <div class="masthead-rule"></div>
    <div class="page-header">
      <div>
        <div style="font-size:7.6px;font-weight:500;color:#64748B;">${esc(clientName)} · ${esc(domain)}</div>
        <div style="font-size:12.5px;font-weight:600;color:${branding.primaryDark};">${esc(sectionTitle)}</div>
      </div>
      ${renderAgencyMark(branding, logoDataUri)}
    </div>
  </div>`;
}

function pageFooter(
  clientName: string,
  branding: AgencyBrandingConfig,
  pageNum: number,
): string {
  return `<div class="page-footer">
    <span>${esc(branding.agencyName)} · Growth dossier for ${esc(clientName)}</span>
    <span>Page ${pageNum} of 8</span>
  </div>`;
}

function parseLcpSec(display: string | null | undefined): number | null {
  if (!display) return null;
  const m = display.match(/([\d.]+)/);
  return m ? Number(m[1]) : null;
}

function renderDossierFixCompact(fix: ClientFixCard, idx: number, accentColor: string): string {
  const badgeCol =
    fix.priority === "CRITICAL"
      ? "#B91C1C"
      : fix.priority === "HIGH"
        ? "#B45309"
        : accentColor;
  return `<div class="card" style="padding:5px 7px;border-left:2.5px solid ${badgeCol};">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;margin-bottom:2px;">
      <div style="font-size:8.3px;font-weight:600;color:#03192A;">${idx}. ${esc(fix.title)}</div>
      <span class="pill" style="background:#F8FAFC;color:#475569;border:1px solid #E2E8F0;font-size:7px;">${esc(fix.effort)}</span>
    </div>
    <div style="font-size:7.6px;color:#334155;">${esc(fix.whyItMatters)}</div>
    <div style="font-size:7.4px;color:#475569;margin-top:2px;"><span style="font-weight:500;color:#03192A;">Step:</span> ${esc(fix.steps[0] ?? "")}</div>
    ${fix.copyPasteSnippet ? `<div class="snippet">${esc(fix.copyPasteSnippet)}</div>` : ""}
  </div>`;
}

function validAssetSrc(src: string | null | undefined): string | null {
  if (typeof src !== "string") return null;
  const trimmed = src.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("data:image/") || trimmed.startsWith("/")) return trimmed;
  return null;
}

const COMPACT_DOSSIER_STYLES = `
  table.clean thead { display: table-header-group; }
  table.clean th { white-space: nowrap; }
  table.clean tr { break-inside: avoid; }
  .card, .card-band { break-inside: avoid; }
  body.pdf-compact-recovery { font-size: 8.2px !important; line-height: 1.26 !important; }
  body.pdf-compact-recovery .page { padding: 7mm 10mm !important; }
  body.pdf-compact-recovery .page-body { gap: 4.5px !important; }
  body.pdf-compact-recovery .masthead-rule { margin-bottom: 4px !important; }
  body.pdf-compact-recovery .page-header { padding-bottom: 4px !important; }
  body.pdf-compact-recovery .section-title { font-size: 9.4px !important; margin-bottom: 2.5px !important; }
  body.pdf-compact-recovery .card,
  body.pdf-compact-recovery .card-band { padding: 4.5px 7px !important; }
  body.pdf-compact-recovery .browser-frame img { max-height: 162px !important; }
  body.pdf-compact-recovery .phone-frame img { max-height: 156px !important; }
  body.pdf-compact-recovery svg { max-height: 155px !important; }
  body.pdf-compact-recovery table.clean th,
  body.pdf-compact-recovery table.clean td { padding: 2.5px 4.5px !important; font-size: 7.3px !important; }
  body.pdf-compact-recovery .snippet { font-size: 6.7px !important; padding: 2.5px 5px !important; margin-top: 2px !important; }
`;

export function renderFullDossierHtml(params: {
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

  const speed = bundle.verifiedFacts.speed;
  const crux = bundle.verifiedFacts.crux;
  const sec = bundle.verifiedFacts.securityAndEmail;
  const onPage = bundle.verifiedFacts.onPageAndAi;
  const serp = bundle.verifiedFacts.serpAndCompetitors;
  const cro = v3?.croAudit;
  const brandRep = v3?.brandReputation;
  const social = v3?.socialActivity;
  const ads = v3?.paidAdSignals;
  const wb = v3?.waybackHistory;
  const crawl = report.stage1.modules.multiPageCrawl?.data;
  const crawlOk = report.stage1.modules.multiPageCrawl?.status === "ok" && Boolean(crawl);
  const comp1 = serp.competitorMatrix.find((r) => r.role === "competitor");

  const radarAxes = RADAR_PILLARS.map((rp) => ({
    label: rp.short,
    score: v3?.v3HealthScore?.pillarScores[rp.key]?.score ?? null,
  }));
  const brandColors = v3?.brandProfile?.brandColors ?? [];

  const safeLogo = validAssetSrc(logoDataUri);
  const desktopImg = validAssetSrc(assets.desktopAnnotated) ?? validAssetSrc(assets.desktopHero);
  const mobileImg = validAssetSrc(assets.mobileAnnotated) ?? validAssetSrc(assets.mobileHero);
  const desktopHeroImg = validAssetSrc(assets.desktopHero);
  const comp1Img = validAssetSrc(assets.competitor1Desktop);
  const crop1Img = validAssetSrc(assets.crop1);
  const crop2Img = validAssetSrc(assets.crop2);
  const hasAnyVisual = Boolean(desktopImg || mobileImg);
  const annotations = (v3?.visualAnnotations ?? []).slice(0, 4);

  const croChecklist: Array<[string, boolean | undefined, string]> = [
    ["Desktop hero button", cro?.hasAboveFoldCtaDesktop, cro?.primaryCtaText ? `"${cro.primaryCtaText}"` : "Missing"],
    ["Mobile hero button", cro?.hasAboveFoldCtaMobile, cro?.hasAboveFoldCtaMobile ? "Visible" : "Missing"],
    ["Click-to-call link", cro?.hasClickToCall, cro?.hasClickToCall ? `${cro.phoneNumbersCount} link(s)` : "Missing"],
    ["WhatsApp quick lead", cro?.hasWhatsAppWidget, cro?.hasWhatsAppWidget ? "Active" : "Missing"],
    ["Lead or quote form", cro?.hasLeadOrContactForm, cro?.hasLeadOrContactForm ? "Detected" : "Missing"],
    ["Trust signals", cro?.hasTrustSignals, cro?.trustSignalDetails.join(", ") || "None detected"],
    ["Mobile width fit", cro ? !cro.mobileHorizontalOverflow : undefined, cro?.mobileHorizontalOverflow ? "Overflows 390px" : "Clean"],
    ["Mobile tap targets", cro ? cro.smallTapTargetsCount <= 2 : undefined, cro ? `${cro.smallTapTargetsCount} cramped` : "N/A"],
  ];

  const effectiveSpeed =
    v3?.effectiveSpeed ?? resolveEffectiveSpeedProfile(report.stage1.modules);
  const localCitations =
    v3?.localCitations ??
    buildSaLocalCitationChecklist({
      brandReputation: brandRep,
      socialActivity: social,
      browserRecon: report.stage1.modules.browserRecon.data,
    });
  const effectiveMobileScore = speed?.mobilePerformance ?? effectiveSpeed.effectiveScore;
  const effectiveMobileLcpDisplay =
    effectiveSpeed.mobileLcpDisplay !== "N/A"
      ? effectiveSpeed.mobileLcpDisplay
      : speed?.mobileLcpDisplay ?? "N/A";
  const clientLcpSec = effectiveSpeed.mobileLcpSeconds ?? parseLcpSec(speed?.mobileLcpDisplay);
  const fasterRivals = serp.competitorMatrix
    .filter((r) => r.role === "competitor")
    .map((r) => ({ domain: r.domain, lcpSec: parseLcpSec(r.mobileLcp.display) }))
    .filter((r): r is { domain: string; lcpSec: number } => r.lcpSec !== null)
    .sort((a, b) => a.lcpSec - b.lcpSec);
  const fastestRival = fasterRivals[0] ?? null;
  const showRivalSpeedBar =
    fastestRival !== null && (clientLcpSec === null || fastestRival.lcpSec < clientLcpSec);
  const comp1LcpSec = showRivalSpeedBar ? fastestRival.lcpSec : null;
  const comp1SpeedDomain = showRivalSpeedBar ? fastestRival.domain : null;
  const funnelSteps: FrictionFunnelStep[] = [
    {
      stage: "1. Search discovery",
      status: serp.googleRank !== null && serp.googleRank <= 10 ? "pass" : serp.googleRank !== null ? "warn" : "fail",
      detail: serp.googleRank !== null ? `Google #${serp.googleRank}` : "Outside Google Top 20",
    },
    {
      stage: "2. Mobile page load",
      status: clientLcpSec === null ? "warn" : clientLcpSec <= 2.5 ? "pass" : clientLcpSec <= 4.5 ? "warn" : "fail",
      detail: speed?.mobileLcpDisplay ? `${speed.mobileLcpDisplay} mobile LCP` : "Lab speed unavailable",
    },
    {
      stage: "3. Above-fold clarity",
      status: cro?.hasAboveFoldCtaDesktop && cro?.hasAboveFoldCtaMobile ? "pass" : cro?.hasAboveFoldCtaDesktop ? "warn" : "fail",
      detail: cro?.primaryCtaText ? `Button: "${cro.primaryCtaText}"` : "Weak or missing hero button",
    },
    {
      stage: "4. Direct contact",
      status: cro?.hasWhatsAppWidget || cro?.hasClickToCall ? "pass" : cro?.hasLeadOrContactForm ? "warn" : "fail",
      detail: cro?.hasWhatsAppWidget ? "WhatsApp + lead path" : cro?.hasClickToCall ? "Click-to-call active" : "Form only or none",
    },
  ];
  const topCulprits = (speed?.topCulprits ?? []).slice(0, 5);

  const rawReviewRows = [
    {
      label: clientName,
      value: brandRep?.prospectGbp.reviewCount ?? null,
      subLabel: brandRep?.prospectGbp.rating ? `${brandRep.prospectGbp.rating}/5 rating` : undefined,
      isClient: true,
    },
    ...(brandRep?.competitorReviews ?? [])
      .filter((cr) => cr.reviewCount !== null)
      .slice(0, 3)
      .map((cr) => ({
        label: cr.domain,
        value: cr.reviewCount,
        subLabel: cr.rating ? `${cr.rating}/5 rating` : undefined,
        isClient: false,
      })),
  ];
  const reviewRows = rawReviewRows.filter((r) => r.value !== null || r.isClient);
  const hasRivalReviews = reviewRows.some((r) => !r.isClient && r.value !== null);
  const hasReviewData =
    Boolean(brandRep?.prospectGbp.found) || reviewRows.some((r) => r.value !== null && r.value > 0);
  const hasRichWayback = Boolean(wb && wb.monthlyTimeline.length > 1);

  const authRows = serp.competitorMatrix.slice(0, 4).map((r) => {
    const num = Number.parseFloat(r.openPageRank.display);
    return {
      label: r.domain,
      value: Number.isFinite(num) ? num : null,
      subLabel: r.referringDomains !== null && r.referringDomains !== undefined ? `${r.referringDomains} ref` : undefined,
      isClient: r.role === "prospect",
    };
  });
  const hasAuthorityData = authRows.some((r) => r.value !== null && Number.isFinite(r.value));

  const crawledPages = (crawl?.pagesCrawled ?? []).slice(0, 8);
  const gaps = serp.missingMoneyPages.slice(0, 6);
  const gapNodes = gaps.slice(0, 5).map((g) => ({
    label: g.topicLabel,
    path: g.competitorExamples[0]?.path ?? "",
  }));
  const paaList = (brandRep?.peopleAlsoAsk ?? []).slice(0, 6);
  const relatedList = (brandRep?.relatedSearches ?? []).slice(0, 8);

  const phase1Fixes = dual.dossier.roadmapFixes.filter((f) => f.roadmapPhase === "days_1_30");
  const phase2Fixes = dual.dossier.roadmapFixes.filter((f) => f.roadmapPhase === "days_31_60");
  const phase3Fixes = dual.dossier.roadmapFixes.filter((f) => f.roadmapPhase === "days_61_90");
  const shownPhase1 = phase1Fixes.slice(0, 3);
  const shownPhase2 = phase2Fixes.slice(0, 3);
  const shownPhase3 = phase3Fixes.slice(0, 3);
  const displayedFixes = [...shownPhase1, ...shownPhase2, ...shownPhase3];
  const oppById = new Map((v3?.decisionEngine?.opportunities ?? []).map((o) => [o.id, o]));
  const plottedOpportunities = displayedFixes.map((f) => {
    const matched = oppById.get(f.id);
    if (matched) return matched;
    return {
      id: f.id,
      title: f.title,
      pillar: "speedAndMobile" as const,
      impactScore: f.impactScore,
      effortScore: f.effortScore,
      quadrant: (f.effortScore <= 4 ? "quick_win" : "major_project") as "quick_win" | "major_project",
      roadmapPhase: f.roadmapPhase,
      estimatedTime: f.effort,
      evidence: f.whatWeFound,
      clientImpact: f.whyItMatters,
    };
  });
  const dedupedMissingHeaders = dedupeSecurityHeaders(sec.missingSecurityHeaders);
  const contactLine = [branding.agencyEmail, branding.agencyWebsite, branding.agencyPhone]
    .filter(Boolean)
    .map(esc)
    .join(" · ");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${esc(clientName)} — Growth Dossier</title>
  <style>${buildSharedPdfStyles(branding)}${COMPACT_DOSSIER_STYLES}</style>
</head>
<body>

  <!-- PAGE 1: EDITORIAL COVER, BRAND INTELLIGENCE & 6-DIMENSION RADAR -->
  <section class="page">
    <div class="page-body">
      <div>
        <div class="masthead-rule"></div>
        <div class="page-header" style="padding-bottom:10px;">
          <div style="max-width:68%;">
            <div style="font-size:8px;font-weight:500;color:#64748B;margin-bottom:3px;">
              Digital visibility &amp; growth dossier · ${esc(dateStr)}
            </div>
            <h1 style="margin:0 0 4px 0;font-size:20px;font-weight:600;line-height:1.15;color:${branding.primaryDark};">${esc(clientName)}</h1>
            <div style="font-size:9px;color:#475569;">
              Website: <span style="font-weight:500;color:${branding.primaryDark};">${esc(bundle.prospectDomain)}</span> · Market: <span style="font-weight:500;color:${branding.primaryDark};">${esc(bundle.targetQuery)}</span> (${esc(bundle.country.toUpperCase())})
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:10px;">
            ${renderAgencyMark(branding, safeLogo)}
            ${renderScoreDonutSvg(score, confLabel, branding.accentColor)}
          </div>
        </div>
      </div>

      <div class="card-band" style="padding:9px 11px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
          <div class="section-title" style="margin:0;">Brand profile</div>
          ${archetype ? `<span class="pill pill-accent">${esc(archetype.label)}</span>` : ""}
        </div>
        <div style="font-size:8.6px;color:#0F172A;margin-bottom:4px;"><span style="font-weight:500;color:${branding.primaryDark};">Offering:</span> ${esc(v3?.brandProfile?.primaryOfferingSummary ?? v3?.brandProfile?.taglineOrDescription ?? dual.brief.brandSnapshot)}</div>
        <div style="display:flex;align-items:center;gap:14px;font-size:8px;color:#475569;">
          <span><span style="font-weight:500;color:${branding.primaryDark};">Platform:</span> ${esc(onPage.cmsAndStack.join(", ") || "Custom")}</span>
          ${
            brandColors.length > 0
              ? `<span style="display:inline-flex;align-items:center;gap:4px;">
                  <span style="font-weight:500;color:${branding.primaryDark};">Palette:</span>
                  ${brandColors
                    .map(
                      (hex) =>
                        `<span style="display:inline-flex;align-items:center;gap:2px;"><span style="width:8px;height:8px;border-radius:99px;background:${esc(hex)};border:1px solid #CBD5E1;display:inline-block;"></span>${esc(hex)}</span>`,
                    )
                    .join(" ")}
                </span>`
              : ""
          }
        </div>
      </div>

      <div class="grid-2" style="align-items:center;gap:12px;flex:1;">
        <div class="card" style="padding:8px;display:flex;flex-direction:column;align-items:center;">
          <div class="section-title" style="align-self:flex-start;">6-dimension performance radar</div>
          ${renderRadarChartSvg(radarAxes, null, branding.accentColor)}
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          <div class="card" style="padding:9px 10px;">
            <div class="section-title">Executive summary</div>
            <p style="margin:0;font-size:8.8px;color:#0F172A;line-height:1.48;">${esc(dual.dossier.executiveSummary)}</p>
          </div>
          <div class="card" style="padding:9px 10px;">
            <div class="section-title">3 key findings</div>
            <ul style="margin:0;padding-left:14px;font-size:8.4px;color:#0F172A;">
              ${dual.dossier.keyTakeaways.map((k) => `<li style="margin-bottom:4px;">${esc(k)}</li>`).join("")}
            </ul>
          </div>
          ${
            archetype
              ? `<div class="card-band" style="border-left:2.5px solid ${branding.accentColor};padding:7px 9px;">
                  <div style="font-size:7.8px;font-weight:500;color:#B45309;">Primary bottleneck</div>
                  <div style="font-size:8.8px;font-weight:600;color:#03192A;">${esc(archetype.primaryBottleneck)}</div>
                </div>`
              : ""
          }
        </div>
      </div>
    </div>
    ${pageFooter(clientName, branding, 1)}
  </section>

  <!-- PAGE 2: WEBSITE INTERFACE, UX & CONVERSION TEARDOWN -->
  <section class="page">
    <div class="page-body">
      ${pageHeader(clientName, bundle.prospectDomain, "Website interface, UX & conversion teardown", branding, safeLogo)}
      <div class="card-band" style="padding:6px 9px;font-size:8.5px;color:#0F172A;">${esc(dual.dossier.uxTeardownNarrative)}</div>

      ${
        hasAnyVisual
          ? `<div style="display:grid;grid-template-columns:${desktopImg && mobileImg ? "65% 33%" : "1fr"};gap:2%;align-items:start;">
              ${desktopImg ? renderDesktopMockup(desktopImg, bundle.prospectDomain, 210, "Desktop") : ""}
              ${mobileImg ? renderMobileMockup(mobileImg, 202, "Mobile") : ""}
            </div>`
          : ""
      }

      <div class="grid-2" style="gap:8px;">
        <div class="card" style="padding:7px 9px;">
          <div class="section-title">Interface callout notes</div>
          ${
            annotations.length > 0
              ? annotations
                  .map((a) => {
                    const col =
                      a.severity === "critical" ? "#B91C1C" : a.severity === "warning" ? "#B45309" : "#15803D";
                    return `<div style="margin-bottom:4px;font-size:8px;">
                      <span style="display:inline-flex;align-items:center;justify-content:center;width:13px;height:13px;border-radius:99px;background:${col};color:#fff;font-weight:600;font-size:7.2px;margin-right:4px;">${a.pinNumber}</span>
                      <span style="font-weight:600;color:#03192A;">${esc(a.label)}</span> — <span style="color:#475569;">${esc(a.detail)}</span>
                    </div>`;
                  })
                  .join("")
              : `<div style="font-size:8px;color:#64748B;">No visual annotations recorded for this capture.</div>`
          }
          ${
            crop1Img || crop2Img
              ? `<div style="display:flex;gap:6px;margin-top:6px;">
                  ${crop1Img ? `<img src="${crop1Img}" alt="Element crop" style="height:44px;width:48%;object-fit:cover;border:1px solid #CBD5E1;border-radius:4px;" />` : ""}
                  ${crop2Img ? `<img src="${crop2Img}" alt="Element crop" style="height:44px;width:48%;object-fit:cover;border:1px solid #CBD5E1;border-radius:4px;" />` : ""}
                </div>`
              : ""
          }
        </div>

        <div class="card" style="padding:7px 9px;">
          <div class="section-title">Conversion &amp; usability checklist</div>
          <table class="clean" style="font-size:7.8px;">
            <tbody>
              ${croChecklist
                .map(([label, ok, detail]) => {
                  const pill =
                    ok === undefined
                      ? `<span class="pill" style="background:#F8FAFC;color:#64748B;">N/A</span>`
                      : ok
                        ? `<span class="pill pill-quick">Pass</span>`
                        : `<span class="pill pill-critical">Fix</span>`;
                  return `<tr>
                    <td style="font-weight:500;color:#03192A;">${esc(label)}</td>
                    <td>${pill}</td>
                    <td style="color:#475569;">${esc(detail)}</td>
                  </tr>`;
                })
                .join("")}
            </tbody>
          </table>
          <div style="margin-top:4px;font-size:7.8px;color:#334155;">
            <span style="font-weight:500;color:#03192A;">Automated accessibility (WCAG 2.1 AA):</span> ${v3?.accessibilityViolations ?? 0} violation(s) found
          </div>
        </div>
      </div>
    </div>
    ${pageFooter(clientName, branding, 2)}
  </section>

  <!-- PAGE 3: SPEED, MOBILE DROP-OFF & CORE WEB VITALS DIAGNOSTICS -->
  <section class="page">
    <div class="page-body">
      ${pageHeader(clientName, bundle.prospectDomain, "Website speed, mobile load & asset diagnostics", branding, safeLogo)}
      <div class="card-band" style="padding:7px 9px;font-size:8.6px;color:#0F172A;">${esc(dual.dossier.speedNarrative)}</div>

      <div style="display:grid;grid-template-columns:repeat(${crux ? 4 : 3},1fr);gap:7px;">
        <div class="card" style="text-align:center;padding:6px;">
          <div style="font-size:7.6px;color:#64748B;font-weight:500;">Mobile score (vs. 90+ target)</div>
          <div style="font-size:16px;font-weight:600;color:${branding.primaryDark};">${effectiveMobileScore !== null && effectiveMobileScore !== undefined ? `${effectiveMobileScore}/100` : "N/A"}</div>
        </div>
        <div class="card" style="text-align:center;padding:6px;">
          <div style="font-size:7.6px;color:#64748B;font-weight:500;">Desktop score (vs. 90+ target)</div>
          <div style="font-size:16px;font-weight:600;color:${branding.primaryDark};">${speed?.desktopPerformance !== null && speed?.desktopPerformance !== undefined ? `${speed.desktopPerformance}/100` : "N/A"}</div>
        </div>
        <div class="card" style="text-align:center;padding:6px;">
          <div style="font-size:7.6px;color:#64748B;font-weight:500;">Mobile LCP (vs. 2.5s target)</div>
          <div style="font-size:16px;font-weight:600;color:${branding.primaryDark};">${esc(effectiveMobileLcpDisplay)}</div>
          <div style="font-size:6.8px;color:#64748B;">${esc(effectiveSpeed.sourceLabel)}</div>
        </div>
        ${
          crux
            ? `<div class="card" style="text-align:center;padding:6px;">
                <div style="font-size:7.6px;color:#64748B;font-weight:500;">6-month field trend</div>
                <div style="font-size:12px;font-weight:600;color:${branding.primaryDark};margin-top:3px;">${esc(crux.trend6Months)}</div>
              </div>`
            : ""
        }
      </div>

      ${
        ads?.adSpendLeakWarning && ads.adSpendLeakReason
          ? `<div class="card" style="padding:6px 9px;background:#FEF2F2;border-color:#FECACA;color:#991B1B;font-size:8px;">
              <span style="font-weight:600;">Paid Ad-Spend Leak Warning:</span> ${esc(ads.adSpendLeakReason)}
            </div>`
          : ""
      }

      <div class="grid-2" style="gap:8px;">
        <div class="card" style="padding:7px 9px;">
          <div class="section-title">Mobile load waterfall (vs. 2.5s target)</div>
          ${renderSpeedWaterfallSvg(clientLcpSec, comp1LcpSec, comp1SpeedDomain, branding.accentColor)}
        </div>
        <div class="card" style="padding:7px 9px;">
          <div class="section-title">Mobile visitor journey friction</div>
          ${renderConversionFrictionFunnelSvg(funnelSteps)}
        </div>
      </div>

      <div class="card" style="padding:7px 9px;">
        <div class="section-title">Top verified speed bottlenecks</div>
        ${
          topCulprits.length > 0
            ? `<table class="clean">
                <thead><tr><th>Optimization opportunity</th><th>File or asset</th><th>Time saved</th><th>Size saved</th></tr></thead>
                <tbody>
                  ${topCulprits
                    .map(
                      (c) => `<tr>
                        <td style="font-weight:500;">${esc(c.title)}</td>
                        <td style="font-family:monospace;font-size:7.5px;color:#475569;overflow-wrap:anywhere;">${esc(c.topAsset ?? "Page-wide")}</td>
                        <td>${c.overallSavingsMs ? `${(c.overallSavingsMs / 1000).toFixed(2)}s` : "—"}</td>
                        <td>${c.wastedBytes ? `${Math.round(c.wastedBytes / 1024)} KB` : "—"}</td>
                      </tr>`,
                    )
                    .join("")}
                </tbody>
              </table>`
            : effectiveSpeed.bottlenecks.length > 0
              ? `<table class="clean">
                  <thead><tr><th>Detected bottleneck</th><th>File or asset</th><th>Detail</th></tr></thead>
                  <tbody>
                    ${effectiveSpeed.bottlenecks
                      .slice(0, 4)
                      .map(
                        (b) => `<tr>
                          <td style="font-weight:500;">${esc(b.title)}</td>
                          <td style="font-family:monospace;font-size:7.5px;color:#475569;overflow-wrap:anywhere;">${esc(b.asset ?? "Page-wide")}</td>
                          <td>${esc(b.detail)}</td>
                        </tr>`,
                      )
                      .join("")}
                  </tbody>
                </table>`
              : `<div style="font-size:8.2px;color:#64748B;">No major speed bottlenecks surfaced in lab telemetry.</div>`
        }
      </div>
    </div>
    ${pageFooter(clientName, branding, 3)}
  </section>

  <!-- PAGE 4: ONLINE ACTIVITY, BRAND, SOCIAL & REPUTATION FOOTPRINT -->
  <section class="page">
    <div class="page-body">
      ${pageHeader(clientName, bundle.prospectDomain, "Online activity, brand, social & reputation footprint", branding, safeLogo)}
      <div class="card-band" style="padding:7px 9px;font-size:8.6px;color:#0F172A;">${esc(dual.dossier.onlineActivityNarrative)}</div>

      ${
        hasReviewData || hasRichWayback
          ? `<div class="grid-2" style="gap:8px;">
              ${
                hasReviewData
                  ? `<div class="card" style="padding:7px 9px;">
                      ${renderComparisonBarsSvg("Google Business Profile reviews (you vs. rivals)", reviewRows, "reviews", clientName, branding.accentColor)}
                      ${!hasRivalReviews ? `<div style="font-size:7.3px;color:#64748B;margin-top:3px;">Competitor Google review counts were unavailable for this search.</div>` : ""}
                      <div style="font-size:7.6px;color:#475569;margin-top:4px;">
                        ${
                          brandRep?.prospectGbp.found
                            ? `Verified GBP: <span style="font-weight:500;color:#03192A;">${esc(brandRep.prospectGbp.title)}</span> (${brandRep.prospectGbp.rating ?? "N/A"}/5 rating, ${brandRep.prospectGbp.reviewCount ?? 0} reviews)`
                            : "No Google Business Profile panel surfaced on brand search."
                        }
                      </div>
                    </div>`
                  : ""
              }
              ${
                hasRichWayback
                  ? `<div class="card" style="padding:7px 9px;">
                      <div class="section-title">Website update &amp; archive timeline</div>
                      ${renderActivityTimelineSvg(
                        wb!.monthlyTimeline,
                        onPage.daysSinceLastUpdate,
                        wb!.firstArchivedYear,
                        branding.accentColor,
                      )}
                      <div style="font-size:7.6px;color:#475569;margin-top:4px;">
                        Archived since <span style="font-weight:500;color:#03192A;">${wb!.firstArchivedYear ?? "N/A"}</span> · Last 12m captures: <span style="font-weight:500;color:#03192A;">${wb!.capturesLast12Months}</span>${wb!.estimatedLastMajorChangeDate ? ` · Major change: <span style="font-weight:500;color:#03192A;">${esc(wb!.estimatedLastMajorChangeDate)}</span>` : ""}
                      </div>
                    </div>`
                  : ""
              }
            </div>`
          : ""
      }

      <div class="card" style="padding:7px 9px;">
        <div class="section-title">Social channel footprint &amp; link health</div>
        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;">
          ${(social?.channels ?? [])
            .map((ch) => {
              const badge =
                ch.status === "linked_and_found"
                  ? `<span class="pill pill-quick">Active</span>`
                  : ch.status === "linked_unverified"
                    ? `<span class="pill" style="background:#EFF6FC;color:#1E40AF;border:1px solid #BFDBFE;">Linked (unverified)</span>`
                    : ch.status === "found_in_serp_not_linked"
                      ? `<span class="pill pill-high">Unlinked</span>`
                      : ch.status === "broken_link"
                        ? `<span class="pill pill-critical">Broken</span>`
                        : `<span class="pill" style="background:#F8FAFC;color:#64748B;border:1px solid #E2E8F0;">Not linked</span>`;
              return `<div style="border:1px solid #E2E8F0;border-radius:5px;padding:5px 6px;">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:2px;">
                  <span style="font-size:8.2px;font-weight:600;color:#03192A;">${esc(ch.platform)}</span>
                  ${badge}
                </div>
                <div style="font-size:7.3px;color:#475569;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(ch.handle ?? ch.status.replace(/_/g, " "))}</div>
              </div>`;
            })
            .join("")}
        </div>
      </div>

      <div class="card" style="padding:7px 9px;">
        <div class="section-title">SA local trust &amp; citation footprint</div>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:5px;">
          ${localCitations
            .map((cit) => {
              const cls =
                cit.status === "verified"
                  ? "pill-quick"
                  : cit.status === "linked"
                    ? "pill-accent"
                    : "pill-critical";
              return `<div style="border:1px solid #E2E8F0;border-radius:5px;padding:4px 6px;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:4px;">
                  <span style="font-size:7.8px;font-weight:600;color:#03192A;">${esc(cit.platform)}</span>
                  <span class="pill ${cls}">${esc(cit.status === "verified" ? "Verified" : cit.status === "linked" ? "Linked" : "Missing")}</span>
                </div>
                <div style="font-size:7px;color:#475569;margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(cit.detail)}</div>
              </div>`;
            })
            .join("")}
        </div>
      </div>

      <div class="card" style="padding:7px 9px;">
        <div class="section-title">Marketing stack &amp; site activity</div>
        <div class="grid-2" style="gap:6px;font-size:8px;">
          <div><span style="font-weight:500;color:#03192A;">Ad pixels:</span> ${esc(ads?.adPixels.join(", ") || "None detected")}</div>
          <div><span style="font-weight:500;color:#03192A;">Analytics:</span> ${esc(ads?.analyticsTools.join(", ") || "None detected")}</div>
          <div><span style="font-weight:500;color:#03192A;">CRM &amp; email:</span> ${esc(ads?.crmAndEmail.join(", ") || "None detected")}</div>
          <div><span style="font-weight:500;color:#03192A;">Conversion tools:</span> ${esc(ads?.conversionTools.join(", ") || "None detected")}</div>
        </div>
        ${
          !hasRichWayback && wb
            ? `<div style="margin-top:5px;padding-top:5px;border-top:1px solid #E2E8F0;font-size:7.8px;color:#475569;">
                <span style="font-weight:500;color:#03192A;">Archive footprint:</span> First archived ${wb.firstArchivedYear ?? "recently"} (${wb.totalMonthlyCaptures} snapshot${wb.totalMonthlyCaptures === 1 ? "" : "s"}). Sitemap updated ${onPage.daysSinceLastUpdate !== null ? `${onPage.daysSinceLastUpdate} days ago` : "date unknown"}.
              </div>`
            : ""
        }
        ${
          ads?.adSpendLeakWarning && ads.adSpendLeakReason
            ? `<div style="margin-top:6px;padding:6px 8px;background:#FEE2E2;border:1px solid #FCA5A5;border-radius:5px;font-size:8px;color:#991B1B;">
                <span style="font-weight:600;">Paid ad leak warning:</span> ${esc(ads.adSpendLeakReason)}
              </div>`
            : ""
        }
      </div>
    </div>
    ${pageFooter(clientName, branding, 4)}
  </section>

  <!-- PAGE 5: SEARCH VISIBILITY & HEAD-TO-HEAD COMPETITOR SHOWDOWN -->
  <section class="page">
    <div class="page-body">
      ${pageHeader(clientName, bundle.prospectDomain, "Search visibility & competitor showdown", branding, safeLogo)}
      <div class="card-band" style="padding:7px 9px;font-size:8.6px;color:#0F172A;">${esc(dual.dossier.competitorShowdownNarrative)}</div>

      ${
        desktopHeroImg || comp1Img
          ? `<div class="${desktopHeroImg && comp1Img ? "grid-2" : ""}" style="gap:10px;">
              ${
                desktopHeroImg
                  ? `<div>
                      <div style="font-size:8px;font-weight:600;color:${branding.primaryDark};margin-bottom:3px;">Your site (${esc(bundle.prospectDomain)})</div>
                      ${renderDesktopMockup(desktopHeroImg, bundle.prospectDomain, 138, serp.googleRank ? `Google #${serp.googleRank}` : "Unranked")}
                    </div>`
                  : ""
              }
              ${
                comp1Img
                  ? `<div>
                      <div style="font-size:8px;font-weight:600;color:#475569;margin-bottom:3px;">Top rival (${esc(comp1?.domain ?? "Competitor #1")})</div>
                      ${renderDesktopMockup(comp1Img, comp1?.domain ?? "Competitor #1", 138, comp1?.googleRank !== null && comp1?.googleRank !== undefined ? `Google #${comp1.googleRank}` : "Rival")}
                    </div>`
                  : ""
              }
            </div>`
          : ""
      }

      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;">
        <div class="card" style="padding:5px 7px;">
          <div style="font-size:7.3px;color:#64748B;font-weight:500;">Google rank</div>
          <div style="font-size:11px;font-weight:600;">${serp.googleRank ? `#${serp.googleRank}` : "Not in Top 20"}</div>
        </div>
        <div class="card" style="padding:5px 7px;">
          <div style="font-size:7.3px;color:#64748B;font-weight:500;">Bing rank</div>
          <div style="font-size:11px;font-weight:600;">${serp.bingRank ? `#${serp.bingRank}` : "Not in Top 20"}</div>
        </div>
        <div class="card" style="padding:5px 7px;">
          <div style="font-size:7.3px;color:#64748B;font-weight:500;">Local pack</div>
          <div style="font-size:11px;font-weight:600;">${serp.googleLocalPackMentioned ? "Featured" : "Not featured"}</div>
        </div>
        <div class="card" style="padding:5px 7px;">
          <div style="font-size:7.3px;color:#64748B;font-weight:500;">Rival Google ads</div>
          <div style="font-size:11px;font-weight:600;">${ads?.competitorsRunningGoogleAds.length ? `${ads.competitorsRunningGoogleAds.length} active` : "None on query"}</div>
        </div>
      </div>

      ${
        hasAuthorityData
          ? `<div class="card" style="padding:7px 9px;">
              ${renderComparisonBarsSvg("Website authority score (0–10 scale)", authRows, "/10", bundle.prospectDomain, branding.accentColor)}
            </div>`
          : `<div class="card" style="padding:6px 9px;">
              <div style="font-size:7.8px;color:#64748B;">Domain authority scores were unavailable from the external registry during this run.</div>
            </div>`
      }

      <div class="card" style="padding:6px 8px;">
        <div class="section-title">Competitor benchmark matrix</div>
        <table class="clean">
          <thead>
            <tr><th>Domain</th><th>Google</th><th>Mobile speed</th><th>Mobile LCP</th>${serp.competitorMatrix.slice(0, 4).some((r) => r.openPageRank.value !== null) ? "<th>Authority</th>" : ""}<th>Security</th><th>DMARC</th><th>Schema</th></tr>
          </thead>
          <tbody>
            ${(() => {
              const dossierCompRows = serp.competitorMatrix.slice(0, 4);
              const showDossierAuthority = dossierCompRows.some((r) => r.openPageRank.value !== null);
              return dossierCompRows
                .map(
                  (r) => `<tr style="${r.role === "prospect" ? "background:#EFF6FC;font-weight:500;" : ""}">
                  <td>${esc(r.domain)}${r.benchmarkLabel ? ` <span style="font-size:6.8px;color:#64748B;font-weight:400;">(${esc(r.benchmarkLabel)})</span>` : ""}</td>
                  <td>${r.googleRank !== null ? `#${r.googleRank}` : "Unranked"}</td>
                  <td>${esc(r.mobilePerformance.display)}</td>
                  <td>${esc(r.mobileLcp.display)}</td>
                  ${showDossierAuthority ? `<td>${esc(r.openPageRank.display === "0.0" ? "Unindexed" : r.openPageRank.display)}</td>` : ""}
                  <td>${esc(r.securityGrade.display)}</td>
                  <td>${esc(r.dmarcStatus.display)}</td>
                  <td>${esc(r.hasLocalOrOrgSchema.display)}</td>
                </tr>`,
                  )
                  .join("");
            })()}
          </tbody>
        </table>
      </div>
    </div>
    ${pageFooter(clientName, branding, 5)}
  </section>

  <!-- PAGE 6: MULTI-PAGE TECHNICAL SEO, EMAIL SECURITY & AI VISIBILITY -->
  <section class="page">
    <div class="page-body">
      ${pageHeader(clientName, bundle.prospectDomain, "Multi-page technical SEO, email security & AI visibility", branding, safeLogo)}
      <div class="card-band" style="padding:7px 9px;font-size:8.6px;color:#0F172A;">${esc(dual.dossier.technicalAndAiNarrative)}</div>

      <div class="card" style="padding:7px 9px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
          <div class="section-title" style="margin:0;">Multi-page site crawl (${crawlOk ? `${crawl!.summary.pagesAudited} pages audited` : "unavailable"})</div>
          <div style="font-size:7.6px;color:#475569;">
            ${
              crawlOk
                ? `Broken: <span style="font-weight:600;color:#03192A;">${crawl!.summary.brokenPagesCount}</span> · Thin (&lt;250w): <span style="font-weight:600;color:#03192A;">${crawl!.summary.thinContentPages.length}</span> · Missing alts: <span style="font-weight:600;color:#03192A;">${crawl!.summary.totalImgsMissingAlt}</span>`
                : `Multi-page crawl unavailable (${esc(report.stage1.modules.multiPageCrawl?.status ?? "skipped")})`
            }
          </div>
        </div>
        ${
          crawledPages.length > 0
            ? `<table class="clean">
                <thead><tr><th>Page path</th><th>Status</th><th>Words</th><th>H1s</th><th>Missing alts</th><th>Share card</th></tr></thead>
                <tbody>
                  ${crawledPages
                    .map(
                      (p) => `<tr>
                        <td style="font-family:monospace;font-size:7.6px;overflow-wrap:anywhere;">${esc(p.path)}</td>
                        <td><span class="pill ${p.statusCode >= 400 ? "pill-critical" : "pill-quick"}">${p.statusCode}</span></td>
                        <td>${p.wordCount}</td>
                        <td>${p.h1Count}</td>
                        <td>${p.imgsMissingAlt}</td>
                        <td>${p.hasOgTitle && p.hasOgImage ? "Ready" : "Incomplete"}</td>
                      </tr>`,
                    )
                    .join("")}
                </tbody>
              </table>`
            : `<div style="font-size:8px;color:#64748B;">Multi-page crawl data was restricted by the target server.</div>`
        }
      </div>

      <div class="grid-2" style="gap:8px;">
        <div class="card" style="padding:8px 10px;">
          <div class="section-title">Email deliverability &amp; browser security</div>
          <div style="font-size:8.2px;margin-bottom:4px;"><span style="font-weight:500;color:#03192A;">Email host:</span> ${esc(sec.emailHost ?? "Unknown")}</div>
          <div style="font-size:8.2px;margin-bottom:4px;"><span style="font-weight:500;color:#03192A;">SPF record:</span> ${esc(sec.spfStatus ?? "Unknown")} · <span style="font-weight:500;color:#03192A;">DMARC:</span> <span style="font-weight:600;color:${sec.dmarcStatus === "enforced" ? "#15803D" : "#B91C1C"};">${esc(sec.dmarcStatus ?? "Unknown")}</span></div>
          <div style="font-size:8.2px;margin-bottom:4px;"><span style="font-weight:500;color:#03192A;">Browser security grade:</span> ${esc(sec.mdnGrade ?? "N/A")} (${sec.mdnFailedTests ?? 0} failed checks)</div>
          ${
            dedupedMissingHeaders.length > 0
              ? `<div style="font-size:7.6px;color:#475569;">Missing headers: ${esc(dedupedMissingHeaders.slice(0, 4).join(", "))}</div>`
              : ""
          }
          ${sec.recommendedDmarcRecord ? `<div class="snippet">${esc(sec.recommendedDmarcRecord)}</div>` : ""}
        </div>

        <div class="card" style="padding:8px 10px;">
          <div class="section-title">AI search readiness (ChatGPT, Perplexity &amp; Google AI)</div>
          <div style="font-size:8.2px;margin-bottom:4px;"><span style="font-weight:500;color:#03192A;">Business entity schema:</span> ${onPage.hasLocalOrOrgSchema ? "Detected" : "Missing"} (${esc(onPage.schemaTypes.slice(0, 4).join(", ") || "None")})</div>
          <div style="font-size:8.2px;margin-bottom:4px;"><span style="font-weight:500;color:#03192A;">/llms.txt guide:</span> ${onPage.hasLlmsTxt ? "Present" : "Missing"}</div>
          <div style="font-size:8.2px;margin-bottom:4px;"><span style="font-weight:500;color:#03192A;">Blocked AI crawlers:</span> ${onPage.blockedAiBots.length > 0 ? esc(onPage.blockedAiBots.join(", ")) : "None blocked"}</div>
          <div style="font-size:8.2px;"><span style="font-weight:500;color:#03192A;">XML sitemap:</span> ${onPage.sitemapFound ? `Found (${onPage.totalUrlsSampled ?? 0} URLs sampled)` : "Not found"}</div>
        </div>
      </div>

      ${
        (bundle.v3?.discoveryDiagnostics ?? []).length > 0
          ? `<div class="card" style="padding:8px 10px;margin-top:8px;">
              <div class="section-title">How Google reads your business</div>
              ${(bundle.v3?.discoveryDiagnostics ?? [])
                .slice(0, 4)
                .map(
                  (d) => `<div style="font-size:7.8px;margin-bottom:4px;line-height:1.35;">
                    <span class="pill ${d.severity === "critical" ? "pill-critical" : "pill-high"}" style="margin-right:4px;">${esc(d.severity.toUpperCase())}</span>
                    <span style="font-weight:600;color:#03192A;">${esc(d.clientTitle)}:</span>
                    <span style="color:#334155;">${esc(d.verifiedEvidence)}</span>
                    <span style="color:#0369A1;"> Fix: ${esc(d.recommendedFix)}</span>
                  </div>`,
                )
                .join("")}
            </div>`
          : ""
      }
    </div>
    ${pageFooter(clientName, branding, 6)}
  </section>

  <!-- PAGE 7: BUYER DEMAND & MISSING MONEY PAGES BLUEPRINT -->
  <section class="page">
    <div class="page-body">
      ${pageHeader(clientName, bundle.prospectDomain, "Buyer demand & missing commercial pages", branding, safeLogo)}
      <div class="card-band" style="padding:7px 9px;font-size:8.6px;color:#0F172A;">${esc(dual.dossier.buyerDemandNarrative)}</div>

      ${
        gapNodes.length > 0
          ? `<div class="card" style="padding:7px 9px;">
              <div class="section-title">Site architecture gap map</div>
              ${renderSiteGapDiagramSvg(crawl?.summary.pagesAudited ?? onPage.totalUrlsSampled ?? 1, gapNodes, branding.accentColor)}
            </div>`
          : ""
      }

      <div class="card" style="padding:7px 9px;">
        <div class="section-title">Missing commercial pages found on competitors</div>
        ${
          gaps.length > 0
            ? `<table class="clean">
                <thead><tr><th>Topic or service page</th><th>Category</th><th>Priority</th><th>Competitor examples</th></tr></thead>
                <tbody>
                  ${gaps
                    .map(
                      (g) => `<tr>
                        <td style="font-weight:500;">${esc(g.topicLabel)}</td>
                        <td>${esc(g.category.replace("_", " "))}</td>
                        <td><span class="pill ${g.priority === "high" ? "pill-high" : "pill-accent"}">${g.priority === "high" ? "High" : "Medium"}</span></td>
                        <td style="font-size:7.5px;color:#475569;overflow-wrap:anywhere;">${esc(g.competitorExamples.slice(0, 2).map((e) => `${e.domain}${e.path}`).join(", "))}</td>
                      </tr>`,
                    )
                    .join("")}
                </tbody>
              </table>`
            : `<div style="font-size:8px;color:#15803D;">No missing commercial page clusters identified relative to sampled rivals.</div>`
        }
      </div>

      ${
        paaList.length > 0 || relatedList.length > 0
          ? `<div class="card" style="padding:7px 9px;">
              <div class="section-title">What buyers ask Google</div>
              ${
                paaList.length > 0
                  ? `<ul style="margin:0 0 6px 0;padding-left:15px;font-size:8.2px;color:#0F172A;">
                      ${paaList.map((q) => `<li style="margin-bottom:2px;font-weight:500;">${esc(q.question)}</li>`).join("")}
                    </ul>`
                  : ""
              }
              ${
                relatedList.length > 0
                  ? `<div style="display:flex;flex-wrap:wrap;gap:4px;">
                      ${relatedList.map((r) => `<span class="pill pill-accent">${esc(r)}</span>`).join("")}
                    </div>`
                  : ""
              }
            </div>`
          : ""
      }
    </div>
    ${pageFooter(clientName, branding, 7)}
  </section>

  <!-- PAGE 8: 30-60-90 DAY ACTION ROADMAP & IMPACT/EFFORT MATRIX -->
  <section class="page">
    <div class="page-body">
      ${pageHeader(clientName, bundle.prospectDomain, "30-60-90 day prioritized action roadmap", branding, safeLogo)}

      <div style="display:grid;grid-template-columns:46% 52%;gap:2%;align-items:center;">
        <div class="card" style="padding:6px;">
          ${renderImpactEffortMatrixSvg(plottedOpportunities, branding.accentColor)}
        </div>
        <div class="card-band" style="padding:9px 11px;">
          <div class="section-title">Execution sequence</div>
          <p style="margin:0 0 6px 0;font-size:8.4px;color:#0F172A;">${esc(dual.dossier.roadmapIntro)}</p>
          <div style="font-size:7.8px;color:#475569;">
            <span style="font-weight:500;color:#03192A;">Days 1–30:</span> ${shownPhase1.length} ·
            <span style="font-weight:500;color:#03192A;">Days 31–60:</span> ${shownPhase2.length} ·
            <span style="font-weight:500;color:#03192A;">Days 61–90:</span> ${shownPhase3.length}
          </div>
        </div>
      </div>

      <div class="grid-3" style="align-items:start;">
        <div>
          <div class="section-title" style="color:#15803D;">Days 1–30: Quick wins</div>
          <div style="display:flex;flex-direction:column;gap:5px;">
            ${
              shownPhase1.length > 0
                ? shownPhase1.map((f, i) => renderDossierFixCompact(f, i + 1, branding.accentColor)).join("")
                : `<div class="card" style="font-size:7.8px;color:#64748B;">No urgent Month 1 quick wins queued.</div>`
            }
          </div>
        </div>
        <div>
          <div class="section-title" style="color:${branding.primaryDark};">Days 31–60: Core growth</div>
          <div style="display:flex;flex-direction:column;gap:5px;">
            ${
              shownPhase2.length > 0
                ? shownPhase2.map((f, i) => renderDossierFixCompact(f, shownPhase1.length + i + 1, branding.accentColor)).join("")
                : `<div class="card" style="font-size:7.8px;color:#64748B;">No Month 2 core projects queued.</div>`
            }
          </div>
        </div>
        <div>
          <div class="section-title" style="color:#475569;">Days 61–90: Authority</div>
          <div style="display:flex;flex-direction:column;gap:5px;">
            ${
              shownPhase3.length > 0
                ? shownPhase3.map((f, i) => renderDossierFixCompact(f, shownPhase1.length + shownPhase2.length + i + 1, branding.accentColor)).join("")
                : `<div class="card" style="font-size:7.8px;color:#64748B;">Expand FAQ content and review velocity.</div>`
            }
          </div>
        </div>
      </div>

      <div class="card-band" style="border-left:3px solid ${branding.accentColor};padding:8px 10px;">
        <div style="font-size:9.8px;font-weight:600;color:${branding.primaryDark};margin-bottom:2px;">${esc(branding.dossierCtaHeading)}</div>
        <div style="font-size:8.2px;color:#0F172A;">${esc(branding.dossierCtaBody)}${contactLine ? ` <span style="font-weight:500;color:${branding.primaryDark};">(${contactLine})</span>` : ""}</div>
        <div style="font-size:7.2px;color:#64748B;margin-top:4px;">
          <span style="font-weight:500;">Data transparency:</span> Metrics verified from live browser, DNS, SERP, and archive checks. Unavailable signals (${bundle.unavailableSignals.length}): ${esc(bundle.unavailableSignals.slice(0, 5).map((u) => u.source).join(", ") || "None")}.
        </div>
      </div>
    </div>
    ${pageFooter(clientName, branding, 8)}
  </section>

</body>
</html>`;
}
