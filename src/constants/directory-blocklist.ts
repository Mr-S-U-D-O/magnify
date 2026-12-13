import { parse } from "tldts";

export type BlocklistRegion = "global" | "za" | "us" | "uk" | "au";

const GLOBAL_BLOCKLIST: Record<string, string> = {
  // Social networks
  "facebook.com": "Social network",
  "instagram.com": "Social network",
  "linkedin.com": "Social network",
  "youtube.com": "Video platform",
  "tiktok.com": "Social network",
  "x.com": "Social network",
  "twitter.com": "Social network",
  "pinterest.com": "Social network",

  // Encyclopedias, Q&A & forums
  "wikipedia.org": "Encyclopedia",
  "reddit.com": "Forum/community",
  "quora.com": "Q&A aggregator",
  "medium.com": "Publishing platform",

  // Global review & directory aggregators
  "yelp.com": "Review directory",
  "tripadvisor.com": "Review directory",
  "trustpilot.com": "Review directory",
  "clutch.co": "B2B directory",
  "bark.com": "Lead marketplace",
  "thumbtack.com": "Lead marketplace",
  "angi.com": "Lead marketplace",
  "glassdoor.com": "Jobs/reviews directory",
  "indeed.com": "Job board",
  "yellowpages.com": "Directory aggregator",
  "foursquare.com": "Directory aggregator",
  "mapquest.com": "Maps/directory",
  "bbb.org": "Business directory",
  "g2.com": "Software directory",
  "capterra.com": "Software directory",

  // Broad marketplaces & trades lead-gen
  "amazon.com": "Marketplace",
  "ebay.com": "Marketplace",
  "alibaba.com": "Marketplace",
  "mybuilder.com": "Trades lead marketplace",
  "airtasker.com": "Trades lead marketplace",
  "homeadvisor.com": "Trades lead marketplace",
  "porch.com": "Trades lead marketplace",
  "finduslocal.com": "Directory aggregator",
  "infobel.com": "Directory aggregator",
  "bebee.com": "Job/networking platform",
  "google.com": "Search engine",
  "google.co.za": "Search engine",
  "bing.com": "Search engine",
};

const ZA_BLOCKLIST: Record<string, string> = {
  "hellopeter.com": "SA review platform",
  "snupit.co.za": "SA lead marketplace",
  "yellosa.co.za": "SA directory",
  "brabys.com": "SA directory",
  "kandua.com": "SA lead marketplace",
  "gumtree.co.za": "SA classifieds",
  "yellowpages.co.za": "SA directory",
  "sayellow.com": "SA directory",
  "hotfrog.co.za": "SA directory",
  "cylex.net.za": "SA directory",
  "bizcommunity.com": "SA business news/directory",
  "sa-venues.com": "SA travel directory",
  "showme.co.za": "SA local portal",
  "cybo.com": "Global/SA directory",
  "kompass.com": "B2B directory",
  "takealot.com": "SA marketplace",
  "pnet.co.za": "SA job board",
  "careers24.com": "SA job board",
  "news24.com": "SA news portal",
  "iol.co.za": "SA news portal",
  "procompare.co.za": "SA lead marketplace",
  "assist247.co.za": "SA business directory",
  "netpages.co.za": "SA business directory",
  "sjoh.co.za": "SA business directory",
  "yep.co.za": "SA directory (Telkom Yellow Pages)",
  "proconnectsa.co.za": "SA lead marketplace",
  "localpros.co.za": "SA lead marketplace",
  "businesslist.co.za": "SA business directory",
  "africabizinfo.com": "SA/Africa business directory",
  "sa-business.co.za": "SA business directory",
  "homify.co.za": "SA home directory",
  "checkapro.co.za": "SA trades directory",
  "getquotes.co.za": "SA lead marketplace",
  "trustedpros.co.za": "SA trades directory",
  "service.co.za": "SA lead marketplace",
  "rentuncle.co.za": "SA rental classifieds",
};

const US_BLOCKLIST: Record<string, string> = {
  "nextdoor.com": "US neighborhood network",
  "homeadvisor.com": "US lead marketplace",
  "houzz.com": "US home directory",
  "superpages.com": "US directory",
  "manta.com": "US business directory",
};

const UK_BLOCKLIST: Record<string, string> = {
  "yell.com": "UK directory",
  "checkatrade.com": "UK trades directory",
  "thomsonlocal.com": "UK directory",
  "scoot.co.uk": "UK directory",
  "trustatrader.com": "UK trades directory",
};

const AU_BLOCKLIST: Record<string, string> = {
  "truelocal.com.au": "AU directory",
  "hipages.com.au": "AU trades marketplace",
  "yellowpages.com.au": "AU directory",
  "localsearch.com.au": "AU directory",
  "oneflare.com.au": "AU lead marketplace",
};

const REGION_PRESETS: Record<BlocklistRegion, Record<string, string>> = {
  global: GLOBAL_BLOCKLIST,
  za: ZA_BLOCKLIST,
  us: US_BLOCKLIST,
  uk: UK_BLOCKLIST,
  au: AU_BLOCKLIST,
};

export interface ExclusionCheckResult {
  excluded: boolean;
  reason?: string;
}

/**
 * Checks whether a domain belongs to a directory, social platform, marketplace,
 * or government/educational TLD so it is excluded from direct business competitors.
 */
export function isExcludedCompetitorDomain(
  rawDomain: string,
  regions: string[] = ["global", "za"],
): ExclusionCheckResult {
  const cleaned = rawDomain.trim().toLowerCase();
  if (!cleaned) return { excluded: true, reason: "Empty domain" };

  const parsed = parse(cleaned);
  const registrable = parsed.domain ?? cleaned;

  // Check government / educational TLDs (e.g., .gov, .gov.za, .ac.za, .edu)
  const parts = registrable.split(".");
  if (
    parts.includes("gov") ||
    parts.includes("edu") ||
    (parts.length >= 2 && parts[parts.length - 2] === "ac")
  ) {
    return { excluded: true, reason: `Government/educational domain (${registrable})` };
  }

  // Wildcard multi-ccTLD marketplaces/directories (tripadvisor.*, amazon.*)
  if (registrable.startsWith("tripadvisor.")) {
    return { excluded: true, reason: "Review directory (tripadvisor.*)" };
  }
  if (registrable.startsWith("amazon.")) {
    return { excluded: true, reason: "Marketplace (amazon.*)" };
  }

  const activeRegions = regions.length > 0 ? regions : ["global", "za"];
  for (const region of activeRegions) {
    const preset = REGION_PRESETS[region.toLowerCase() as BlocklistRegion];
    if (!preset) continue;
    const reason = preset[registrable];
    if (reason) {
      return { excluded: true, reason: `${reason} (${region}:${registrable})` };
    }
  }

  return { excluded: false };
}
