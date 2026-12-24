import { ENTITY_SCHEMA_TYPES } from "../constants/schema-types.js";
import { fetchWithSafeRedirects } from "../utils/http.js";
import type { RawSerpCandidateForVerification, VerifiedCandidateEvaluation } from "./competitor-verifier.js";

const PROBE_TIMEOUT_MS = 5_000;
const PROBE_CONCURRENCY = 4;

const WAF_MARKERS_RE =
  /just a moment\.\.\.|attention required!\s*\|\s*cloudflare|cf-chl-bypass|challenges\.cloudflare\.com\/turnstile|verify you are human|checking your browser before accessing/i;

const PARKED_FOR_SALE_RE =
  /domain is for sale|buy this domain|this domain may be for sale|sedoparking|hugedomains|godaddy\.com\/domainsearch/i;

const LEAD_AGGREGATOR_COPY_RE =
  /compare quotes from|get \d+ free quotes|free quotes from vetted|we connect you with|request multiple quotes/i;

export interface LiveProbeResult {
  domain: string;
  liveOk: boolean;
  rejectionReason?: string;
  httpStatus?: number;
  ttfbMs: number;
  hasH1: boolean;
  hasEntitySchema: boolean;
  hasWhatsApp: boolean;
  hasTelLink: boolean;
  hasQuoteForm: boolean;
  wordCount: number;
}

export interface ProbedRivalCandidate
  extends RawSerpCandidateForVerification,
    VerifiedCandidateEvaluation {
  probe: LiveProbeResult;
}

export interface ProspectThreatSignals {
  googleRank?: number | null;
  googleLocalPackMentioned?: boolean;
  gbpReviews?: number | null;
  gbpRating?: number | null;
  commercialPageCount?: number | null;
  sitemapUrlCount?: number | null;
  hasWhatsApp?: boolean;
  hasH1?: boolean;
  hasQuoteForm?: boolean;
  hasEntitySchema?: boolean;
  mobileLcpMs?: number | null;
  ttfbMs?: number | null;
  openPageRank?: number | null;
}

export interface RivalThreatMetrics {
  mobileLcpMs?: number | null;
  openPageRank?: number | null;
  commercialPageCount?: number | null;
  sitemapUrlCount?: number | null;
  hasEntitySchema?: boolean;
}

export interface CommercialThreatScore {
  commercialThreatScore: number;
  axesWonCount: number;
  winningDimensions: string[];
  disqualifiedAsInferior: boolean;
}

export interface SelectedRivalCandidate extends ProbedRivalCandidate, CommercialThreatScore {
  benchmarkLabel: string | null;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const runWorker = async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]!, idx);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, () => runWorker()),
  );
  return results;
}

function extractProbeSignalsFromHtml(
  domain: string,
  httpStatus: number,
  html: string,
  ttfbMs: number,
): LiveProbeResult {
  if (httpStatus >= 400) {
    return {
      domain,
      liveOk: false,
      rejectionReason: `HTTP ${httpStatus}`,
      httpStatus,
      ttfbMs,
      hasH1: false,
      hasEntitySchema: false,
      hasWhatsApp: false,
      hasTelLink: false,
      hasQuoteForm: false,
      wordCount: 0,
    };
  }

  if (WAF_MARKERS_RE.test(html)) {
    return {
      domain,
      liveOk: false,
      rejectionReason: "WAF/bot challenge detected",
      httpStatus,
      ttfbMs,
      hasH1: false,
      hasEntitySchema: false,
      hasWhatsApp: false,
      hasTelLink: false,
      hasQuoteForm: false,
      wordCount: 0,
    };
  }

  if (PARKED_FOR_SALE_RE.test(html)) {
    return {
      domain,
      liveOk: false,
      rejectionReason: "Parked or for-sale domain",
      httpStatus,
      ttfbMs,
      hasH1: false,
      hasEntitySchema: false,
      hasWhatsApp: false,
      hasTelLink: false,
      hasQuoteForm: false,
      wordCount: 0,
    };
  }

  if (LEAD_AGGREGATOR_COPY_RE.test(html)) {
    return {
      domain,
      liveOk: false,
      rejectionReason: "Disguised multi-contractor lead aggregator",
      httpStatus,
      ttfbMs,
      hasH1: false,
      hasEntitySchema: false,
      hasWhatsApp: false,
      hasTelLink: false,
      hasQuoteForm: false,
      wordCount: 0,
    };
  }

  const hasH1 = /<h1\b[^>]*>[\s\S]*?<\/h1>/i.test(html);
  const hasWhatsApp = /wa\.me\/|api\.whatsapp\.com|whatsapp/i.test(html);
  const hasTelLink = /href\s*=\s*["']tel:/i.test(html);
  const hasQuoteForm =
    /<form\b/i.test(html) && /(?:quote|contact|book|enquir|callback|message)/i.test(html);

  let hasEntitySchema = false;
  const schemaMatches = html.matchAll(/"@type"\s*:\s*"([^"]+)"/gi);
  for (const m of schemaMatches) {
    if (m[1] && ENTITY_SCHEMA_TYPES.has(m[1])) {
      hasEntitySchema = true;
      break;
    }
  }

  const plainText = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const wordCount = plainText ? plainText.split(/\s+/).length : 0;

  return {
    domain,
    liveOk: true,
    httpStatus,
    ttfbMs,
    hasH1,
    hasEntitySchema,
    hasWhatsApp,
    hasTelLink,
    hasQuoteForm,
    wordCount,
  };
}

/**
 * Fast 5-second live reachability & reality probe across top verified candidates.
 */
export async function probeRivalCandidates<
  T extends RawSerpCandidateForVerification & VerifiedCandidateEvaluation,
>(
  candidates: T[],
  options?: {
    timeoutMs?: number;
    concurrency?: number;
    probeHtmlFn?: (
      url: string,
      timeoutMs: number,
    ) => Promise<{ status: number; html: string; ttfbMs: number }>;
  },
): Promise<{
  liveCandidates: Array<T & { probe: LiveProbeResult }>;
  rejectedByProbe: Array<{ domain: string; reason: string }>;
}> {
  const timeoutMs = options?.timeoutMs ?? PROBE_TIMEOUT_MS;
  const concurrency = options?.concurrency ?? PROBE_CONCURRENCY;

  const probed = await mapWithConcurrency(candidates.slice(0, 6), concurrency, async (cand) => {
    const started = Date.now();
    try {
      let status: number;
      let html: string;
      let ttfbMs: number;

      if (options?.probeHtmlFn) {
        const res = await options.probeHtmlFn(cand.sampleUrl, timeoutMs);
        status = res.status;
        html = res.html;
        ttfbMs = res.ttfbMs;
      } else {
        const { response } = await fetchWithSafeRedirects(
          cand.sampleUrl,
          {
            method: "GET",
            headers: {
              "User-Agent":
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
              Accept: "text/html,application/xhtml+xml",
            },
          },
          timeoutMs,
        );
        ttfbMs = Date.now() - started;
        status = response.status;
        html = status < 400 ? await response.text() : "";
      }

      const probe = extractProbeSignalsFromHtml(cand.domain, status, html, ttfbMs);
      return { cand, probe };
    } catch (err) {
      return {
        cand,
        probe: {
          domain: cand.domain,
          liveOk: false,
          rejectionReason: err instanceof Error ? err.message : "Live probe failed",
          ttfbMs: Date.now() - started,
          hasH1: false,
          hasEntitySchema: false,
          hasWhatsApp: false,
          hasTelLink: false,
          hasQuoteForm: false,
          wordCount: 0,
        },
      };
    }
  });

  const liveCandidates: Array<T & { probe: LiveProbeResult }> = [];
  const rejectedByProbe: Array<{ domain: string; reason: string }> = [];

  for (const item of probed) {
    if (item.probe.liveOk) {
      liveCandidates.push({ ...item.cand, probe: item.probe });
    } else {
      rejectedByProbe.push({
        domain: item.cand.domain,
        reason: item.probe.rejectionReason ?? "Failed live probe",
      });
    }
  }

  return { liveCandidates, rejectedByProbe };
}

/**
 * Scores a live rival candidate across 6 commercial dominance axes vs the prospect.
 * Enforces the No-Inferior-Rival rule (`axesWonCount < 2` -> disqualifiedAsInferior).
 */
export function scoreCommercialThreat(
  prospect: ProspectThreatSignals,
  candidate: ProbedRivalCandidate,
  metrics?: RivalThreatMetrics,
): CommercialThreatScore {
  let score = 0;
  let axesWonCount = 0;
  const winningDimensions: string[] = [];

  // Axis 1: Search Visibility Dominance (+30)
  const candInLocalPack = candidate.source === "local_pack";
  const candTop10 = candidate.googleRank !== null && candidate.googleRank <= 10;
  const beatsRank =
    candInLocalPack && !prospect.googleLocalPackMentioned
      ? true
      : candTop10 &&
        (prospect.googleRank == null || (candidate.googleRank ?? 99) < prospect.googleRank);
  if (beatsRank) {
    score += 30;
    axesWonCount += 1;
    winningDimensions.push(
      candInLocalPack
        ? "Ranks in Google Local 3-Pack"
        : `Ranks #${candidate.googleRank} on Google`,
    );
  }

  // Axis 2: Reputation & Review Dominance (+25)
  const candReviews = candidate.gbpReviews ?? 0;
  const prospReviews = prospect.gbpReviews ?? 0;
  const beatsReviews =
    candReviews > prospReviews ||
    (candReviews >= 5 &&
      candReviews >= prospReviews &&
      (candidate.gbpRating ?? 0) > (prospect.gbpRating ?? 0));
  if (beatsReviews) {
    score += 25;
    axesWonCount += 1;
    winningDimensions.push(`${candReviews} Google reviews`);
  }

  // Axis 3: Service-Page Breadth (+20)
  const candPages = metrics?.sitemapUrlCount ?? metrics?.commercialPageCount ?? null;
  const prospPages = prospect.sitemapUrlCount ?? prospect.commercialPageCount ?? null;
  const beatsBreadth =
    candPages !== null && prospPages !== null
      ? candPages > prospPages
      : candPages !== null && candPages >= 8;
  if (beatsBreadth) {
    score += 20;
    axesWonCount += 1;
    winningDimensions.push(`${candPages} indexed pages`);
  }

  // Axis 4: Conversion & UX Readiness (+15)
  const uxEdges: string[] = [];
  if (candidate.probe.hasWhatsApp && !prospect.hasWhatsApp) uxEdges.push("WhatsApp");
  if (candidate.probe.hasH1 && !prospect.hasH1) uxEdges.push("H1");
  if (candidate.probe.hasQuoteForm && !prospect.hasQuoteForm) uxEdges.push("quote form");
  if ((metrics?.hasEntitySchema ?? candidate.probe.hasEntitySchema) && !prospect.hasEntitySchema) {
    uxEdges.push("LocalBusiness schema");
  }
  if (uxEdges.length > 0) {
    score += 15;
    axesWonCount += 1;
    winningDimensions.push(`Has ${uxEdges.slice(0, 2).join(" + ")}`);
  }

  // Axis 5: Speed / Responsiveness Edge (+15)
  const candLcp = metrics?.mobileLcpMs ?? null;
  const prospLcp = prospect.mobileLcpMs ?? null;
  const beatsSpeed =
    candLcp !== null && prospLcp !== null
      ? candLcp < prospLcp
      : prospLcp !== null && prospLcp > 3000 && candidate.probe.ttfbMs < 1200;
  if (beatsSpeed) {
    score += 15;
    axesWonCount += 1;
    winningDimensions.push(
      candLcp !== null
        ? `Faster mobile load (${(candLcp / 1000).toFixed(1)}s)`
        : `Faster server response (${candidate.probe.ttfbMs}ms)`,
    );
  }

  // Axis 6: Domain Authority Edge (+10)
  const candOpr = metrics?.openPageRank ?? null;
  const prospOpr = prospect.openPageRank ?? 0;
  if (candOpr !== null && candOpr > prospOpr) {
    score += 10;
    axesWonCount += 1;
    winningDimensions.push(`Higher authority (${candOpr.toFixed(1)}/10)`);
  }

  const isExactSuburb =
    candidate.geoTier === "suburb" || candidate.sameGeography === "exact_suburb";
  if (isExactSuburb && axesWonCount >= 2) {
    score += 15;
  }

  const disqualifiedAsInferior = axesWonCount < 2;

  return {
    commercialThreatScore: score,
    axesWonCount,
    winningDimensions,
    disqualifiedAsInferior,
  };
}

/**
 * Selects up to 3 Urgency-First featured rivals (plus up to 2 live backups),
 * prioritizing exact-suburb qualifying rivals and tagging promoted metro benchmarks transparently.
 */
export function selectUrgencyFirstRivals(
  prospect: ProspectThreatSignals,
  evaluatedCandidates: ProbedRivalCandidate[],
  metroLabel: string,
): {
  featured: SelectedRivalCandidate[];
  backupBench: SelectedRivalCandidate[];
  disqualified: Array<{ domain: string; axesWonCount: number; reason: string }>;
} {
  const scored: SelectedRivalCandidate[] = [];
  const disqualified: Array<{ domain: string; axesWonCount: number; reason: string }> = [];

  for (const cand of evaluatedCandidates) {
    const threat = scoreCommercialThreat(prospect, cand);
    if (threat.disqualifiedAsInferior) {
      disqualified.push({
        domain: cand.domain,
        axesWonCount: threat.axesWonCount,
        reason: `Disqualified under No-Inferior-Rival rule (won ${threat.axesWonCount} axis)`,
      });
      continue;
    }

    const isMetroEscalated =
      cand.geoTier === "metro" || cand.sameGeography === "same_metro";
    scored.push({
      ...cand,
      ...threat,
      benchmarkLabel: isMetroEscalated ? `${metroLabel} benchmark` : null,
    });
  }

  scored.sort((a, b) => {
    const aSuburb = a.benchmarkLabel === null ? 1 : 0;
    const bSuburb = b.benchmarkLabel === null ? 1 : 0;
    if (aSuburb !== bSuburb) return bSuburb - aSuburb;
    return b.commercialThreatScore - a.commercialThreatScore;
  });

  return {
    featured: scored.slice(0, 3),
    backupBench: scored.slice(3, 5),
    disqualified,
  };
}
