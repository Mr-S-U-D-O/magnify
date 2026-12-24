import type { SerpPaidAdEntry } from "../serp/types.js";
import type {
  BrowserReconData,
  EffectiveSpeedProfile,
  ModuleResult,
  NormalizedTarget,
  PageSpeedData,
  PaidAdSignalsData,
  UxCroBrandData,
} from "../types/audit.js";
import { makeModuleResult } from "../utils/http.js";

const SOURCE = "paidAdSignals";

export interface PaidAdSignalsInput {
  target: NormalizedTarget;
  browserRecon: BrowserReconData | null;
  uxCroBrand?: UxCroBrandData | null;
  pagespeed?: PageSpeedData | null;
  effectiveSpeed?: EffectiveSpeedProfile | null;
  hasWhatsAppTextOnly?: boolean;
  h1Count?: number;
  paidAds?: SerpPaidAdEntry[];
}

export function computePaidAdSignals(input: PaidAdSignalsInput): PaidAdSignalsData {
  const pixels = input.browserRecon?.trackingPixels ?? [];
  const signals = input.browserRecon?.marketingSignals ?? [];
  const cms = input.browserRecon?.cmsAndStack ?? [];
  const cro = input.uxCroBrand?.croAudit;

  const adPixels = pixels.filter((p) =>
    ["Google Ads", "Meta Pixel", "TikTok Pixel", "LinkedIn Insight", "Microsoft UET"].includes(p),
  );

  const analyticsTools = Array.from(
    new Set([
      ...pixels.filter((p) => ["GA4", "GTM", "Hotjar", "Microsoft Clarity"].includes(p)),
      ...signals.filter((s) => ["Mixpanel", "Plausible"].includes(s)),
    ]),
  );

  const crmAndEmail = signals.filter((s) =>
    ["Klaviyo", "HubSpot", "Mailchimp", "ActiveCampaign", "Brevo", "Zoho CRM"].includes(s),
  );

  const conversionTools = Array.from(
    new Set([
      ...signals.filter((s) =>
        ["Calendly", "Acuity", "Intercom", "Tawk.to", "Crisp", "Drift", "Zendesk", "Tidio", "LiveChat"].includes(s),
      ),
      ...(cms.includes("Shopify") ? ["Shopify Checkout"] : []),
      ...(cms.includes("WooCommerce") ? ["WooCommerce Checkout"] : []),
      ...(cro?.hasWhatsAppWidget ? ["WhatsApp"] : []),
      ...(cro?.hasLiveChat && cro.liveChatProvider ? [cro.liveChatProvider] : []),
    ]),
  );

  const ads = input.paidAds ?? [];
  const prospectRunningGoogleAdsOnTargetQuery = ads.some(
    (ad) => ad.domain === input.target.registrableDomain,
  );
  const competitorsRunningGoogleAds = ads
    .filter((ad) => ad.domain && ad.domain !== input.target.registrableDomain)
    .map((ad) => ({ domain: ad.domain, adTitle: ad.title }));

  const hasActivePaidPixels =
    adPixels.includes("Google Ads") || adPixels.includes("Meta Pixel");
  const mobPerf =
    input.effectiveSpeed?.effectiveScore ?? input.pagespeed?.mobile?.scores.performance ?? null;
  const effLcpSec = input.effectiveSpeed?.mobileLcpSeconds ?? null;
  const weakAboveFoldCta = cro ? !cro.hasAboveFoldCtaMobile || !cro.hasAboveFoldCtaDesktop : false;
  const missingH1 = (input.h1Count ?? input.browserRecon?.h1Count ?? 1) === 0;
  const waTextOnly = Boolean(input.hasWhatsAppTextOnly);

  let adSpendLeakWarning = false;
  let adSpendLeakReason: string | null = null;

  if (
    hasActivePaidPixels &&
    ((effLcpSec !== null && effLcpSec >= 4.0) ||
      (mobPerf !== null && mobPerf < 60) ||
      weakAboveFoldCta ||
      missingH1 ||
      waTextOnly)
  ) {
    adSpendLeakWarning = true;
    const reasons: string[] = [];
    if (effLcpSec !== null && effLcpSec >= 4.0) {
      reasons.push(`mobile takes ${effLcpSec.toFixed(1)}s to load`);
    } else if (mobPerf !== null && mobPerf < 60) {
      reasons.push(`Mobile speed is ${mobPerf}/100 (< 60)`);
    }
    if (missingH1) {
      reasons.push("the homepage has 0 H1 headlines");
    }
    if (weakAboveFoldCta) {
      reasons.push("there is no clear above-the-fold CTA");
    }
    if (waTextOnly) {
      reasons.push("WhatsApp is plain text instead of a tap-to-chat link");
    }
    adSpendLeakReason = `Active ad pixels (${adPixels.join(", ")}) detected while ${reasons.join(" and ")}. Paid clicks risk bouncing before converting.`;
  }

  return {
    adPixels,
    analyticsTools,
    crmAndEmail,
    conversionTools,
    prospectRunningGoogleAdsOnTargetQuery,
    competitorsRunningGoogleAds,
    adSpendLeakWarning,
    adSpendLeakReason,
    googleAdsTransparencyUrl: `https://adstransparency.google.com/?domain=${encodeURIComponent(input.target.registrableDomain)}`,
  };
}

export function runPaidAdSignals(input: PaidAdSignalsInput): ModuleResult<PaidAdSignalsData> {
  const startedAtMs = Date.now();
  const data = computePaidAdSignals(input);
  return makeModuleResult<PaidAdSignalsData>(SOURCE, "ok", data, startedAtMs);
}
