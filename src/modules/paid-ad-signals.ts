import type { SerpPaidAdEntry } from "../serp/types.js";
import type {
  BrowserReconData,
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
  const mobPerf = input.pagespeed?.mobile?.scores.performance ?? null;
  const weakAboveFoldCta = cro ? !cro.hasAboveFoldCtaMobile || !cro.hasAboveFoldCtaDesktop : false;

  let adSpendLeakWarning = false;
  let adSpendLeakReason: string | null = null;

  if (hasActivePaidPixels && ((mobPerf !== null && mobPerf < 60) || weakAboveFoldCta)) {
    adSpendLeakWarning = true;
    const reasons: string[] = [];
    if (mobPerf !== null && mobPerf < 60) {
      reasons.push(`Mobile speed is ${mobPerf}/100 (< 60)`);
    }
    if (weakAboveFoldCta) {
      reasons.push("no clear above-the-fold CTA");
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
