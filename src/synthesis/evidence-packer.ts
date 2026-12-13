import type { FullAuditReport } from "../orchestrator/full-audit.js";
import type { ModuleStatus } from "../types/audit.js";
import type { VerifiedEvidenceBundle } from "./types.js";

const ENTITY_SCHEMAS = new Set(["LocalBusiness", "Organization", "ProfessionalService"]);

function friendlyLabel(source: string, status: ModuleStatus, reason?: string): string {
  switch (source) {
    case "crux":
      return status === "insufficient_data"
        ? "CrUX real-user field data (insufficient Chrome traffic)"
        : `CrUX field data (${status})`;
    case "openPageRank":
      return `Open PageRank (${status}${reason ? `: ${reason}` : ""})`;
    case "pagespeed":
      return `Google PageSpeed Insights (${status})`;
    case "browserRecon":
      return `Playwright DOM inspection (${status})`;
    case "mdnObservatory":
      return `MDN HTTP Observatory (${status})`;
    case "tranco":
      return status === "insufficient_data"
        ? "Tranco Global Rank (unranked outside top 1M)"
        : `Tranco Rank (${status})`;
    case "rdap":
      return status === "insufficient_data"
        ? "ICANN RDAP domain age (unsupported ccTLD)"
        : `ICANN RDAP (${status})`;
    case "crtSubdomains":
      return `crt.sh subdomains (${status})`;
    case "serpGoogle":
      return `Google SERP (${status})`;
    case "serpBing":
      return `Bing SERP (${status})`;
    default:
      return `${source} (${status})`;
  }
}

/**
 * Deterministically packs only verified telemetry from Stage 1–3 into a compact
 * evidence bundle, segregating all blocked/skipped/insufficient_data modules into unavailableSignals[].
 */
export function packVerifiedEvidence(report: FullAuditReport): VerifiedEvidenceBundle {
  const m = report.stage1.modules;
  const unavailableSignals: VerifiedEvidenceBundle["unavailableSignals"] = [];

  for (const mod of Object.values(m)) {
    if (mod.status !== "ok") {
      unavailableSignals.push({
        source: mod.source,
        status: mod.status,
        label: friendlyLabel(mod.source, mod.status, mod.reason),
      });
    }
  }
  if (report.stage2.googleSerp.status !== "ok") {
    unavailableSignals.push({
      source: "serpGoogle",
      status: report.stage2.googleSerp.status,
      label: friendlyLabel("serpGoogle", report.stage2.googleSerp.status, report.stage2.googleSerp.reason),
    });
  }
  if (report.stage2.bingSerp.status !== "ok") {
    unavailableSignals.push({
      source: "serpBing",
      status: report.stage2.bingSerp.status,
      label: friendlyLabel("serpBing", report.stage2.bingSerp.status, report.stage2.bingSerp.reason),
    });
  }

  const psi = m.pagespeed.status === "ok" ? m.pagespeed.data : null;
  const crux = m.crux.status === "ok" ? m.crux.data : null;
  const br = m.browserRecon.status === "ok" ? m.browserRecon.data : null;
  const dns = m.dnsHygiene.status === "ok" ? m.dnsHygiene.data : null;
  const mdn = m.mdnObservatory.status === "ok" ? m.mdnObservatory.data : null;
  const sm = m.sitemapAiReadiness.status === "ok" ? m.sitemapAiReadiness.data : null;
  const rdap = m.rdap.status === "ok" ? m.rdap.data : null;
  const crt = m.crtSubdomains.status === "ok" ? m.crtSubdomains.data : null;

  const missingSecurityHeaders: string[] = [];
  if (br) {
    if (!br.headers.strictTransportSecurity) missingSecurityHeaders.push("Strict-Transport-Security");
    if (!br.headers.contentSecurityPolicy) missingSecurityHeaders.push("Content-Security-Policy");
  }

  const blockedAiBots: string[] = [];
  if (sm) {
    const p = sm.aiBotPolicy;
    if (p.gptBot === "blocked") blockedAiBots.push("GPTBot");
    if (p.oaiSearchBot === "blocked") blockedAiBots.push("OAI-SearchBot");
    if (p.googleExtended === "blocked") blockedAiBots.push("Google-Extended");
    if (p.perplexityBot === "blocked") blockedAiBots.push("PerplexityBot");
    if (p.claudeBot === "blocked") blockedAiBots.push("ClaudeBot");
    if (p.ccBot === "blocked") blockedAiBots.push("CCBot");
  }

  return {
    prospectDomain: report.stage1.target.registrableDomain,
    normalizedUrl: report.stage1.target.normalizedUrl,
    targetQuery: report.stage2.query.query,
    city: report.stage2.query.city,
    country: report.stage2.query.country,
    generatedAt: report.generatedAt,
    healthScore: report.stage1.healthScore,
    verifiedFacts: {
      ...(psi
        ? {
            speed: {
              mobilePerformance: psi.mobile?.scores.performance ?? null,
              desktopPerformance: psi.desktop?.scores.performance ?? null,
              mobileLcpDisplay: psi.mobile?.vitals.lcpDisplay ?? null,
              mobileCls: psi.mobile?.vitals.cls ?? null,
              topCulprits: (psi.mobile?.topCulprits ?? []).slice(0, 5),
            },
          }
        : {}),
      ...(crux
        ? {
            crux: {
              lcpP75: crux.lcp.p75,
              lcpRating: crux.lcp.rating,
              inpP75: crux.inp.p75,
              inpRating: crux.inp.rating,
              clsP75: crux.cls.p75,
              clsRating: crux.cls.rating,
              trend6Months: crux.trend6Months,
            },
          }
        : {}),
      securityAndEmail: {
        mdnGrade: mdn?.grade ?? null,
        mdnFailedTests: mdn?.testsFailed ?? null,
        missingSecurityHeaders,
        emailHost: dns?.emailHost ?? null,
        spfStatus: dns?.spfStatus ?? null,
        dmarcStatus: dns?.dmarcStatus ?? null,
        recommendedDmarcRecord: dns?.recommendedDmarcRecord ?? null,
      },
      onPageAndAi: {
        cmsAndStack: br?.cmsAndStack ?? [],
        trackingPixels: br?.trackingPixels ?? [],
        title: br?.title ?? null,
        titleLength: br?.titleLength ?? null,
        metaDescriptionLength: br?.metaDescriptionLength ?? null,
        h1Count: br?.h1Count ?? null,
        hasViewportMeta: br?.hasViewportMeta ?? null,
        schemaTypes: br?.schemaTypes ?? [],
        hasLocalOrOrgSchema: br
          ? br.schemaTypes.some((t) => ENTITY_SCHEMAS.has(t))
          : null,
        hasLlmsTxt: sm?.hasLlmsTxt ?? null,
        blockedAiBots,
        sitemapFound: sm?.sitemapFound ?? null,
        totalUrlsSampled: sm?.totalUrlsSampled ?? null,
        daysSinceLastUpdate: sm?.daysSinceLastUpdate ?? null,
        domainAgeYears: rdap?.domainAgeYears ?? null,
        notableSubdomains: crt?.notableSubdomains ?? [],
      },
      serpAndCompetitors: {
        googleRank: report.stage2.selection.prospectRanks.googleRank,
        bingRank: report.stage2.selection.prospectRanks.bingRank,
        googleLocalPackMentioned: report.stage2.selection.prospectRanks.googleLocalPackMentioned,
        competitorMatrix: report.stage3.matrix,
        missingMoneyPages:
          report.stage3.pageGapDiff.status === "ok"
            ? report.stage3.pageGapDiff.gaps.slice(0, 6)
            : [],
      },
    },
    unavailableSignals,
  };
}
