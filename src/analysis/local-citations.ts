import type {
  BrandReputationData,
  BrowserReconData,
  SaLocalCitationItem,
  SocialActivityData,
} from "../types/audit.js";

const SA_DIRECTORY_RE =
  /\b(?:snupit|kandua|brabys|yellow\s*pages|yellowpages|cylex|hotfrog)\b/i;

/**
 * Derives a 6-platform South African local trust & citation checklist at $0 extra cost
 * from already-fetched Brand SERP, social activity, and DOM social links.
 */
export function buildSaLocalCitationChecklist(params: {
  brandReputation?: BrandReputationData | null;
  socialActivity?: SocialActivityData | null;
  browserRecon?: BrowserReconData | null;
}): SaLocalCitationItem[] {
  const br = params.brandReputation ?? null;
  const soc = params.socialActivity ?? null;
  const domSocials = params.browserRecon?.socialLinks ?? [];

  const findChannel = (platformName: string, domainRe: RegExp): SaLocalCitationItem => {
    const socialHit = soc?.channels.find(
      (c) => c.platform.toLowerCase() === platformName.toLowerCase() && c.url,
    );
    const domHit = domSocials.find((u) => domainRe.test(u));
    const serpHit = br?.discoveredSocialUrls.find((u) => domainRe.test(u));
    const url = socialHit?.url ?? domHit ?? serpHit ?? null;
    if (url) {
      return {
        platform: platformName,
        status: socialHit?.status === "linked_and_found" ? "verified" : "linked",
        detail: socialHit?.status === "broken_link" ? "Link broken" : "Linked / visible",
        url,
      };
    }
    return {
      platform: platformName,
      status: "missing",
      detail: "Not linked",
      url: null,
    };
  };

  const gbpFound = Boolean(br?.prospectGbp.found);
  const gbpDetail = gbpFound
    ? br?.prospectGbp.rating
      ? `${br.prospectGbp.rating}/5 (${br.prospectGbp.reviewCount ?? 0} reviews)`
      : "Verified listing"
    : "Not surfaced";

  const helloPeterFound = Boolean(
    br?.thirdPartyReviewSites.some((s) => /hellopeter/i.test(`${s.platform} ${s.url}`)),
  );

  const saDirSites = (br?.thirdPartyReviewSites ?? [])
    .filter((s) => SA_DIRECTORY_RE.test(`${s.platform} ${s.url}`) && !/hellopeter/i.test(s.url))
    .map((s) => s.platform || s.url);

  return [
    {
      platform: "Google Business Profile",
      status: gbpFound ? "verified" : "missing",
      detail: gbpDetail,
      url: null,
    },
    {
      platform: "HelloPeter",
      status: helloPeterFound ? "verified" : "missing",
      detail: helloPeterFound ? "Listed on brand search" : "Not visible",
      url: null,
    },
    findChannel("Facebook", /facebook\.com/i),
    findChannel("Instagram", /instagram\.com/i),
    findChannel("LinkedIn", /linkedin\.com/i),
    {
      platform: "SA Local Directories",
      status: saDirSites.length > 0 ? "verified" : "missing",
      detail:
        saDirSites.length > 0
          ? saDirSites.slice(0, 2).join(", ")
          : "Snupit / Kandua / Brabys missing",
      url: null,
    },
  ];
}
