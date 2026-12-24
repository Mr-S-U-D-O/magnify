import { buildSaLocalCitationChecklist } from "../analysis/local-citations.js";
import { resolveEffectiveSpeedProfile } from "../analysis/speed-waterfall.js";
import { hasEntitySchema } from "../constants/schema-types.js";
import { cleanBrandDisplayName } from "../modules/ux-cro-brand.js";
import type { FullAuditReport } from "../orchestrator/full-audit.js";
import type { ModuleStatus, SpeedCulprit } from "../types/audit.js";
import type { FormattedSpeedCulprit, VerifiedEvidenceBundle } from "./types.js";

const CANONICAL_SECURITY_HEADERS: Record<string, string> = {
  "strict-transport-security": "Strict-Transport-Security",
  "content-security-policy": "Content-Security-Policy",
  "x-frame-options": "X-Frame-Options",
  "x-content-type-options": "X-Content-Type-Options",
  "referrer-policy": "Referrer-Policy",
  "permissions-policy": "Permissions-Policy",
};

export function dedupeSecurityHeaders(headers: string[]): string[] {
  const seen = new Map<string, string>();
  for (const raw of headers) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.set(
        key,
        CANONICAL_SECURITY_HEADERS[key] ??
          trimmed
            .split("-")
            .map((part) => (part ? part[0]!.toUpperCase() + part.slice(1).toLowerCase() : part))
            .join("-"),
      );
    }
  }
  return Array.from(seen.values());
}

/**
 * Formats raw bytes into human-readable KB / MB (e.g., "37 KB", "1.4 MB").
 */
export function formatBytesHuman(bytes: number | null | undefined): string | null {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Formats raw milliseconds into ms or s (e.g., "1.8s" if >= 1000ms, "850ms" otherwise).
 */
export function formatMsHuman(ms: number | null | undefined): string | null {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return null;
  if (ms >= 1000) {
    return `${(ms / 1000).toFixed(1)}s`;
  }
  return `${Math.round(ms)}ms`;
}

/**
 * Trims long asset URLs to a concise pathname (strips origin + query strings like `?ver=2.2.4`,
 * keeping the last 2–3 path segments e.g. `pagelayer/css/combined.css`).
 */
export function cleanAssetPath(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (segments.length === 0) return parsed.hostname;
    return segments.slice(-3).join("/");
  } catch {
    const withoutQuery = trimmed.split("?")[0]?.split("#")[0] ?? trimmed;
    const segments = withoutQuery.split("/").filter(Boolean);
    return segments.slice(-3).join("/") || withoutQuery;
  }
}

export function formatSpeedCulprit(c: SpeedCulprit): FormattedSpeedCulprit {
  return {
    auditId: c.auditId,
    title: c.title,
    topAsset: cleanAssetPath(c.topAsset),
    overallSavingsMs: c.overallSavingsMs,
    savingsFormatted: formatMsHuman(c.overallSavingsMs),
    wastedBytes: c.wastedBytes,
    wastedFormatted: formatBytesHuman(c.wastedBytes),
  };
}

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
    if (mod && mod.status !== "ok") {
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
  const opr = m.openPageRank.status === "ok" ? m.openPageRank.data : null;
  const rdap = m.rdap.status === "ok" ? m.rdap.data : null;
  const crt = m.crtSubdomains?.status === "ok" ? m.crtSubdomains.data : null;

  const rawMissingHeaders: string[] = [];
  if (br) {
    if (!br.headers.strictTransportSecurity) rawMissingHeaders.push("Strict-Transport-Security");
    if (!br.headers.contentSecurityPolicy) rawMissingHeaders.push("Content-Security-Policy");
  }
  if (mdn?.failedHeaders) {
    for (const h of mdn.failedHeaders) rawMissingHeaders.push(h);
  }
  const missingSecurityHeaders = dedupeSecurityHeaders(rawMissingHeaders);

  if (report.stage2.brandReputation && report.stage2.brandReputation.status !== "ok") {
    unavailableSignals.push({
      source: "brandReputation",
      status: report.stage2.brandReputation.status,
      label: friendlyLabel(
        "brandReputation",
        report.stage2.brandReputation.status,
        report.stage2.brandReputation.reason,
      ),
    });
  }
  if (report.stage3.pageGapDiff && report.stage3.pageGapDiff.status !== "ok") {
    unavailableSignals.push({
      source: "pageGapDiff",
      status: report.stage3.pageGapDiff.status,
      label: friendlyLabel(
        "pageGapDiff",
        report.stage3.pageGapDiff.status,
        "Insufficient competitor page-gap data",
      ),
    });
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
              topCulprits: (psi.mobile?.topCulprits ?? []).slice(0, 5).map(formatSpeedCulprit),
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
          ? hasEntitySchema(br.schemaTypes)
          : null,
        hasLlmsTxt: sm?.hasLlmsTxt ?? null,
        blockedAiBots,
        sitemapFound: sm?.sitemapFound ?? null,
        totalUrlsSampled: sm?.totalUrlsSampled ?? null,
        daysSinceLastUpdate: sm?.daysSinceLastUpdate ?? null,
        domainAgeYears: rdap?.domainAgeYears ?? null,
        notableSubdomains: crt?.notableSubdomains ?? [],
      },
      ...(opr
        ? {
            authorityAndLinks: {
              openPageRank: opr.pageRankDecimal,
              referringDomainsLabel: "authority-weighted referring domains via Open Page Rank",
              referringDomains: opr.referringDomains ?? null,
              authorityTrend: opr.authorityTrend ?? "unknown",
              delta12m: opr.delta12m ?? null,
            },
          }
        : {}),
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
    v3: (() => {
      const domain = report.stage1.target.registrableDomain;
      const ux = m.uxCroBrand?.status === "ok" ? m.uxCroBrand.data : null;
      const vis = m.visualCapture?.status === "ok" ? m.visualCapture.data : null;
      const crawl = m.multiPageCrawl?.status === "ok" ? m.multiPageCrawl.data : null;
      const soc = m.socialActivity?.status === "ok" ? m.socialActivity.data : null;
      const ads = m.paidAdSignals?.status === "ok" ? m.paidAdSignals.data : null;
      const wb = m.waybackHistory?.status === "ok" ? m.waybackHistory.data : null;
      const brandRep =
        report.stage2.brandReputation?.status === "ok"
          ? report.stage2.brandReputation.data
          : null;

      const rawTitleName = ux?.brandProfile.businessName ?? domain;
      const cleanFromUx = cleanBrandDisplayName(rawTitleName, domain);
      const gbpTitle =
        brandRep?.prospectGbp.found && brandRep.prospectGbp.title
          ? cleanBrandDisplayName(brandRep.prospectGbp.title, domain)
          : null;
      const clientDisplayName =
        gbpTitle && gbpTitle.length >= 2 && gbpTitle.length <= cleanFromUx.length
          ? gbpTitle
          : cleanFromUx;

      const quickWinOpp = report.decisionEngine?.opportunities.find(
        (o) => o.quadrant === "quick_win",
      ) ?? report.decisionEngine?.opportunities[0];
      const outreachSnippets = report.decisionEngine
        ? {
            revenueLeakSummary:
              ads?.adSpendLeakReason ??
              report.decisionEngine.observableLeakChain ??
              report.decisionEngine.archetype.summary,
            quickWinFixTitle: quickWinOpp?.title ?? "Add DMARC email protection",
          }
        : undefined;

      return {
        clientDisplayName,
        ...(ux
          ? {
              brandProfile: ux.brandProfile,
              croAudit: ux.croAudit,
              accessibilityViolations: ux.accessibility.totalViolations,
              accessibilityDetail: {
                criticalCount: ux.accessibility.criticalCount,
                seriousCount: ux.accessibility.seriousCount,
                topViolations: ux.accessibility.topViolations.slice(0, 3).map((v) => ({
                  id: v.id,
                  impact: v.impact,
                  help: v.help.slice(0, 120),
                })),
              },
            }
          : {}),
        visualAnnotations: vis?.annotations ?? [],
        ...(crawl
          ? {
              multiPageSummary: crawl.summary,
              problematicPages: crawl.pagesCrawled
                .filter(
                  (p) =>
                    p.statusCode >= 400 ||
                    p.statusCode === 0 ||
                    p.h1Count !== 1 ||
                    p.metaLength === 0 ||
                    p.wordCount < 250,
                )
                .slice(0, 4)
                .map((p) => ({
                  path: p.path,
                  statusCode: p.statusCode,
                  h1Count: p.h1Count,
                  metaLength: p.metaLength,
                  wordCount: p.wordCount,
                })),
            }
          : {}),
        ...(brandRep ? { brandReputation: brandRep } : {}),
        ...(soc ? { socialActivity: soc } : {}),
        ...(ads ? { paidAdSignals: ads } : {}),
        ...(wb ? { waybackHistory: wb } : {}),
        ...(report.v3HealthScore ? { v3HealthScore: report.v3HealthScore } : {}),
        ...(report.decisionEngine ? { decisionEngine: report.decisionEngine } : {}),
        effectiveSpeed: resolveEffectiveSpeedProfile(m),
        localCitations: buildSaLocalCitationChecklist({
          brandReputation: brandRep,
          socialActivity: soc,
          browserRecon: br,
        }),
        ...(report.stage1.discoveryDiagnostics?.length
          ? { discoveryDiagnostics: report.stage1.discoveryDiagnostics }
          : {}),
        ...(report.stage1.locationResolution
          ? { locationResolution: report.stage1.locationResolution }
          : {}),
        ...(outreachSnippets ? { outreachSnippets } : {}),
      };
    })(),
  };
}
