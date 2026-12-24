import type { EffectiveSpeedProfile, Stage1Modules } from "../types/audit.js";

function cleanAssetName(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    const parts = u.pathname.split("/").filter(Boolean);
    return parts.slice(-2).join("/") || u.hostname;
  } catch {
    return rawUrl.split("?")[0]?.split("/").slice(-2).join("/") || rawUrl;
  }
}

function scoreFromLcpSeconds(sec: number, cls: number | null, isPlaywright = false): number {
  let base: number;
  if (isPlaywright) {
    if (sec <= 2.5) base = 85;
    else if (sec <= 4.0) base = 64;
    else if (sec <= 6.0) base = 42;
    else base = 24;
  } else {
    if (sec <= 2.5) base = 90;
    else if (sec <= 3.5) base = 72;
    else if (sec <= 4.5) base = 52;
    else if (sec <= 6.0) base = 36;
    else base = 22;
  }
  if (cls !== null && cls > 0.25) {
    base = Math.max(10, base - 10);
  }
  return base;
}

function ratingFromLcpSeconds(sec: number | null): EffectiveSpeedProfile["lcpRating"] {
  if (sec === null || !Number.isFinite(sec)) return "unknown";
  if (sec <= 2.5) return "good";
  if (sec <= 4.0) return "needs_improvement";
  return "poor";
}

function formatSec(sec: number): string {
  return `${sec.toFixed(1)}s`;
}

/**
 * Resolves a unified 3-Tier Speed Profile across:
 *   1. Google CrUX Real-World Mobile LCP
 *   2. Google PageSpeed Insights Lab
 *   3. Playwright Live Browser Timing + Heavy Assets (>150 KB)
 */
export function resolveEffectiveSpeedProfile(
  modules?: Partial<Pick<Stage1Modules, "crux" | "pagespeed" | "browserRecon">> | null,
): EffectiveSpeedProfile {
  const cruxData = modules?.crux?.status === "ok" ? modules.crux.data : null;
  const psiData = modules?.pagespeed?.status === "ok" ? modules.pagespeed.data : null;
  const brData = modules?.browserRecon?.status === "ok" ? modules.browserRecon.data : null;
  const perf = brData?.perfTiming ?? null;

  const cruxLcpMs =
    cruxData?.lcp.p75 !== null && cruxData?.lcp.p75 !== undefined && cruxData.lcp.p75 > 0
      ? cruxData.lcp.p75
      : null;
  const psiMobLcpMs =
    psiData?.mobile?.vitals.lcpMs !== null &&
    psiData?.mobile?.vitals.lcpMs !== undefined &&
    psiData.mobile.vitals.lcpMs > 0
      ? psiData.mobile.vitals.lcpMs
      : null;
  const psiMobScore = psiData?.mobile?.scores.performance ?? null;
  const desktopScore = psiData?.desktop?.scores.performance ?? null;

  const heavyAssetBottlenecks: EffectiveSpeedProfile["bottlenecks"] = (
    perf?.topHeavyAssets ?? []
  ).map((a) => ({
    title: `Heavy ${a.resourceType} asset (${a.sizeKb >= 1024 ? `${(a.sizeKb / 1024).toFixed(1)} MB` : `${a.sizeKb} KB`})`,
    asset: cleanAssetName(a.url),
    detail: `${a.sizeKb} KB transferred during initial page load`,
  }));

  if (perf?.ttfbMs !== null && perf?.ttfbMs !== undefined && perf.ttfbMs >= 800) {
    heavyAssetBottlenecks.push({
      title: `Slow server response (TTFB ${(perf.ttfbMs / 1000).toFixed(1)}s)`,
      asset: null,
      detail: `Initial HTML took ${perf.ttfbMs}ms before rendering started`,
    });
  }

  const psiCulpritBottlenecks: EffectiveSpeedProfile["bottlenecks"] = (
    psiData?.mobile?.topCulprits ?? []
  )
    .slice(0, 5)
    .map((c) => ({
      title: c.title,
      asset: c.topAsset ? cleanAssetName(c.topAsset) : null,
      detail:
        c.overallSavingsMs !== null && c.overallSavingsMs > 0
          ? `~${(c.overallSavingsMs / 1000).toFixed(1)}s potential savings`
          : c.wastedBytes !== null && c.wastedBytes > 0
            ? `${Math.max(1, Math.round(c.wastedBytes / 1024))} KB savings`
            : "Detected by mobile speed test",
    }));

  // Case 1: Both CrUX and PageSpeed Lab succeeded -> headline CrUX real-world LCP + Lab score/culprits
  if (cruxLcpMs !== null && psiData?.mobile) {
    const lcpSec = Number((cruxLcpMs / 1000).toFixed(1));
    const cls = cruxData?.cls.p75 ?? psiData.mobile.vitals.cls ?? null;
    return {
      source: "pagespeed_and_crux",
      sourceLabel: "Real mobile visitors (Chrome field data) + Lab test",
      effectiveScore: psiMobScore ?? scoreFromLcpSeconds(lcpSec, cls),
      mobileLcpSeconds: lcpSec,
      mobileLcpDisplay: formatSec(lcpSec),
      lcpRating: ratingFromLcpSeconds(lcpSec),
      desktopScore,
      cls,
      ttfbMs: perf?.ttfbMs ?? null,
      trend6Months: cruxData?.trend6Months ?? null,
      bottlenecks:
        psiCulpritBottlenecks.length > 0 ? psiCulpritBottlenecks : heavyAssetBottlenecks,
    };
  }

  // Case 2: PageSpeed Lab timed out/errored AND CrUX succeeded (theroofco.co.za scenario)
  if (cruxLcpMs !== null) {
    const lcpSec = Number((cruxLcpMs / 1000).toFixed(1));
    const cls = cruxData?.cls.p75 ?? null;
    return {
      source: "crux_field",
      sourceLabel: "Real mobile visitors (Chrome field data)",
      effectiveScore: scoreFromLcpSeconds(lcpSec, cls, false),
      mobileLcpSeconds: lcpSec,
      mobileLcpDisplay: formatSec(lcpSec),
      lcpRating: ratingFromLcpSeconds(lcpSec),
      desktopScore,
      cls,
      ttfbMs: perf?.ttfbMs ?? null,
      trend6Months: cruxData?.trend6Months ?? null,
      bottlenecks: heavyAssetBottlenecks,
    };
  }

  // Case 3: CrUX unavailable AND PageSpeed Lab succeeded
  if (psiData?.mobile) {
    const lcpSec =
      psiMobLcpMs !== null ? Number((psiMobLcpMs / 1000).toFixed(1)) : null;
    return {
      source: "pagespeed_lab",
      sourceLabel: "Mobile speed lab test",
      effectiveScore: psiMobScore,
      mobileLcpSeconds: lcpSec,
      mobileLcpDisplay:
        psiData.mobile.vitals.lcpDisplay ?? (lcpSec !== null ? formatSec(lcpSec) : "N/A"),
      lcpRating: ratingFromLcpSeconds(lcpSec),
      desktopScore,
      cls: psiData.mobile.vitals.cls ?? null,
      ttfbMs: perf?.ttfbMs ?? null,
      trend6Months: null,
      bottlenecks:
        psiCulpritBottlenecks.length > 0 ? psiCulpritBottlenecks : heavyAssetBottlenecks,
    };
  }

  // Case 4: Both Lab & CrUX unavailable -> Playwright Live Browser Timing
  const liveMs = perf?.measuredLcpMs ?? perf?.loadEventMs ?? null;
  if (liveMs !== null && liveMs > 0) {
    const lcpSec = Number((liveMs / 1000).toFixed(1));
    return {
      source: "playwright_live",
      sourceLabel: "Live browser load check",
      effectiveScore: scoreFromLcpSeconds(lcpSec, null, true),
      mobileLcpSeconds: lcpSec,
      mobileLcpDisplay: formatSec(lcpSec),
      lcpRating: ratingFromLcpSeconds(lcpSec),
      desktopScore: null,
      cls: null,
      ttfbMs: perf?.ttfbMs ?? null,
      trend6Months: null,
      bottlenecks: heavyAssetBottlenecks,
    };
  }

  return {
    source: "unavailable",
    sourceLabel: "Speed data unavailable",
    effectiveScore: null,
    mobileLcpSeconds: null,
    mobileLcpDisplay: "N/A",
    lcpRating: "unknown",
    desktopScore,
    cls: null,
    ttfbMs: perf?.ttfbMs ?? null,
    trend6Months: null,
    bottlenecks: heavyAssetBottlenecks,
  };
}
