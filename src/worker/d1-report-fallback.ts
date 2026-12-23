import type {
  AuditArtifactRecord,
  AuditRecord,
  LeadRecord,
} from "../core/ports/repositories.js";
import { parseEvidenceSummary } from "../outreach/crm-outreach-state.js";

const UNAVAILABLE_SUMMARY_NOTE =
  "Full raw audit JSON unavailable — displaying saved summary only";

/**
 * Reconstructs a read-only UI summary object from D1 when R2 `full_json` is absent.
 * Marks missing module signals honestly as `"insufficient_data"` instead of fabricating `"ok"`.
 */
export function buildSynthesizedReportFromD1(
  lead: LeadRecord,
  audit: AuditRecord,
  artifacts: AuditArtifactRecord[] = [],
) {
  const summary = parseEvidenceSummary(audit.evidenceSummaryJson);
  const topThreeFixes = Array.isArray(summary["topThreeFixes"])
    ? summary["topThreeFixes"]
    : [];
  const score = audit.v3HealthScore ?? audit.v2HealthScore ?? 50;
  const confidence = audit.confidence ?? "medium";
  const workflow = summary["workflow"] as
    | { status?: string; note?: string; updatedAt?: string }
    | undefined;

  const hasKind = (kind: AuditArtifactRecord["kind"]) =>
    artifacts.some((a) => a.kind === kind);
  const briefArt = artifacts.find((a) => a.kind === "brief_pdf");
  const dossierArt = artifacts.find((a) => a.kind === "dossier_pdf");

  return {
    schemaVersion: "3.0.0",
    reconstructedFromSummary: true,
    generatedAt: audit.completedAt || audit.createdAt,
    totalDurationMs: audit.durationMs ?? 0,
    publicSlug: audit.publicSlug,
    micrositeEnabled: audit.micrositeEnabled,
    workflow: {
      status: workflow?.status ?? "new",
      note: workflow?.note ?? "",
      updatedAt: workflow?.updatedAt ?? audit.completedAt,
    },
    stage1: {
      schemaVersion: "1.0.0",
      generatedAt: audit.completedAt || audit.createdAt,
      totalDurationMs: audit.durationMs ?? 0,
      target: {
        rawInput: lead.normalizedUrl,
        normalizedUrl: lead.normalizedUrl,
        origin: new URL(lead.normalizedUrl).origin,
        hostname: new URL(lead.normalizedUrl).hostname,
        registrableDomain: lead.registrableDomain,
      },
      healthScore: {
        overallScore: score,
        confidence,
        availableWeightPercent: 100,
        pillarScores: summary["v3ScoreBreakdown"] ?? {},
        excludedSignals: ["full_json_unavailable"],
      },
      v3HealthScore: {
        overallScore: score,
        confidence,
        availableWeightPercent: 100,
        pillarScores: summary["v3ScoreBreakdown"] ?? {},
        excludedSignals: ["full_json_unavailable"],
      },
      modules: {
        browserRecon: {
          source: "browserRecon",
          status: "insufficient_data",
          reason: UNAVAILABLE_SUMMARY_NOTE,
          data: {
            httpStatus: null,
            finalUrl: lead.normalizedUrl,
            redirected: false,
            headers: {},
            cmsAndStack: [],
            trackingPixels: [],
            title: (summary["title"] as string | null) ?? null,
            titleLength: typeof summary["title"] === "string" ? summary["title"].length : 0,
            metaDescription: (summary["metaDescription"] as string | null) ?? null,
            metaDescriptionLength:
              typeof summary["metaDescription"] === "string" ? summary["metaDescription"].length : 0,
            canonicalUrl: null,
            h1: [],
            h1Count: 0,
            h2Count: 0,
            hasViewportMeta: null,
            brokenAssetCount: null,
            hasMixedContent: null,
            schemaTypes: [],
            navLinks: Array.isArray(summary["commercialPaths"])
              ? (summary["commercialPaths"] as string[]).map((p) => ({ label: p, path: p }))
              : [],
            socialLinks: Array.isArray(summary["socialLinks"]) ? summary["socialLinks"] : [],
          },
        },
        pagespeed: {
          source: "pagespeed",
          status: typeof summary["mobileLcpSeconds"] === "number" ? "insufficient_data" : "skipped",
          reason: UNAVAILABLE_SUMMARY_NOTE,
          data:
            typeof summary["mobileLcpSeconds"] === "number"
              ? {
                  mobile: {
                    strategy: "mobile",
                    scores: {
                      performance: null,
                      seo: null,
                      accessibility: null,
                      bestPractices: null,
                    },
                    vitals: {
                      lcpMs: summary["mobileLcpSeconds"] * 1000,
                      lcpDisplay: `${summary["mobileLcpSeconds"]}s`,
                      cls: null,
                      tbtMs: null,
                      fcpMs: null,
                    },
                    topCulprits: [],
                  },
                  desktop: null,
                }
              : null,
        },
        dnsHygiene: {
          source: "dnsHygiene",
          status: summary["dmarcStatus"] ? "insufficient_data" : "skipped",
          reason: UNAVAILABLE_SUMMARY_NOTE,
          data: summary["dmarcStatus"]
            ? {
                mxRecords: [],
                emailHost: null,
                spfStatus: "unknown",
                spfRecord: null,
                dmarcStatus: summary["dmarcStatus"],
                dmarcRecord: (summary["existingDmarcRecord"] as string | null) ?? null,
                recommendedDmarcRecord:
                  (summary["recommendedDmarcRecord"] as string | null) ?? null,
                nameservers: [],
              }
            : null,
        },
      },
    },
    stage2: {
      query: {
        query: lead.targetKeyword ?? lead.registrableDomain,
        primaryQuery: lead.targetKeyword ?? lead.registrableDomain,
        queriesUsed: [],
        businessScope: lead.businessScope,
        requestedScope: lead.businessScope,
        country: lead.country,
        city: lead.city ?? undefined,
        source: "user",
        confidence: "medium",
        rationale: "",
      },
      selection: {
        prospectRanks: {
          googleRank: null,
          googleRankingUrl: null,
          bingRank: null,
          bingRankingUrl: null,
          googleLocalPackMentioned: false,
        },
        selectedCompetitors: [],
        backupCandidates: [],
        filteredOut: [],
      },
    },
    stage3: {
      matrix: Array.isArray(summary["competitorMatrix"]) ? summary["competitorMatrix"] : [],
      competitors: [],
      pageGapDiff: {
        status: "insufficient_data",
        gaps: Array.isArray(summary["missingMoneyPages"]) ? summary["missingMoneyPages"] : [],
      },
    },
    decisionEngine: {
      archetype: {
        id: audit.archetypeId ?? "full_audit",
        label: (summary["archetypeLabel"] as string | undefined) ?? "Growth Audit",
      },
      primaryOutreachHook: (summary["topFinding1"] as string | null) ?? "",
      opportunities: [],
    },
    stage4: {
      dualNarrative: {
        brief: {
          coverHeadline: (summary["headline"] as string | undefined) ?? lead.registrableDomain,
          brandSnapshot: (summary["primaryOfferingSummary"] as string | null) ?? "",
          executiveVerdict: "",
          competitorTakeaway: "",
          topThreeFixes,
          dossierBridgeTeaser: "",
        },
      },
      pdfArtifacts: {
        ...(hasKind("brief_pdf") || hasKind("brief_html")
          ? {
              brief: {
                available: hasKind("brief_pdf"),
                htmlAvailable: hasKind("brief_html"),
                pageCount: briefArt?.pageCount ?? null,
                overflowCount: briefArt?.overflowCount ?? 0,
              },
            }
          : {}),
        ...(hasKind("dossier_pdf") || hasKind("dossier_html")
          ? {
              dossier: {
                available: hasKind("dossier_pdf"),
                htmlAvailable: hasKind("dossier_html"),
                pageCount: dossierArt?.pageCount ?? null,
                overflowCount: dossierArt?.overflowCount ?? 0,
              },
            }
          : {}),
      },
    },
  };
}
