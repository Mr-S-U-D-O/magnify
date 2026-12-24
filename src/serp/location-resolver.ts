import {
  findSaGeoMentions,
  resolveSaLandlineMetro,
  resolveSaPostalCode,
} from "../constants/sa-geo-taxonomy.js";
import type {
  DiscoveryDiagnostic,
  LocationResolutionResult,
  MultiZoneEvidenceBag,
} from "../types/audit.js";

interface VoterAccum {
  metro: string;
  suburb?: string;
  province?: string;
  score: number;
  sources: string[];
}

function addVote(
  map: Map<string, VoterAccum>,
  metro: string,
  weight: number,
  source: string,
  suburb?: string,
  province?: string,
): void {
  const key = metro.trim().toLowerCase();
  if (!key) return;
  const existing = map.get(key);
  if (existing) {
    existing.score += weight;
    if (!existing.sources.includes(source)) existing.sources.push(source);
    if (!existing.suburb && suburb) existing.suburb = suburb;
    if (!existing.province && province) existing.province = province;
  } else {
    map.set(key, {
      metro: metro.trim(),
      suburb,
      province,
      score: weight,
      sources: [source],
    });
  }
}

function parseMapsEmbedCoordsOrQuery(url: string): {
  metro?: string;
  suburb?: string;
  province?: string;
} {
  try {
    const parsed = new URL(url);
    const q = parsed.searchParams.get("q") ?? parsed.searchParams.get("query") ?? "";
    const pb = parsed.searchParams.get("pb") ?? "";
    const combined = `${q} ${pb} ${parsed.pathname}`.replace(/\+/g, " ");
    const mentions = findSaGeoMentions(combined);
    if (mentions.length > 0) {
      return {
        metro: mentions[0]!.metro,
        suburb: mentions[0]!.suburb,
        province: mentions[0]!.province,
      };
    }
    const postalMatch = combined.match(/\b(\d{4})\b/);
    if (postalMatch) {
      const postal = resolveSaPostalCode(postalMatch[1]!);
      if (postal) {
        return {
          metro: postal.metro,
          suburb: postal.suburb,
          province: postal.province,
        };
      }
    }
    return {};
  } catch {
    const mentions = findSaGeoMentions(url);
    if (mentions.length > 0) {
      return {
        metro: mentions[0]!.metro,
        suburb: mentions[0]!.suburb,
        province: mentions[0]!.province,
      };
    }
    return {};
  }
}

/**
 * Evidence-first weighted location resolver for South African local service businesses.
 * Evaluates 6 independent signal voters and resolves suburb/city/metro cleanly.
 */
export function resolveProspectLocation(params: {
  evidenceBag: MultiZoneEvidenceBag;
  typedCity?: string;
  country?: string;
  diagnostics?: DiscoveryDiagnostic[];
}): LocationResolutionResult {
  const { evidenceBag, typedCity, country = "za" } = params;
  const trimmedTypedCity = typedCity?.trim() || undefined;
  const voters = new Map<string, VoterAccum>();
  const evidenceBreakdown: string[] = [];

  // Voter 1: Verified GBP Knowledge Graph address (+45)
  if (evidenceBag.zone5GbpAddress) {
    const gbpMentions = findSaGeoMentions(evidenceBag.zone5GbpAddress);
    const gbpPostalMatch = evidenceBag.zone5GbpAddress.match(/\b(\d{4})\b/);
    const gbpPostal = gbpPostalMatch ? resolveSaPostalCode(gbpPostalMatch[1]!) : null;
    if (gbpMentions.length > 0) {
      addVote(
        voters,
        gbpMentions[0]!.metro,
        45,
        "gbp_address",
        gbpMentions[0]!.suburb,
        gbpMentions[0]!.province,
      );
      evidenceBreakdown.push(
        `GBP address: "${evidenceBag.zone5GbpAddress}" -> ${gbpMentions[0]!.suburb}, ${gbpMentions[0]!.metro}`,
      );
    } else if (gbpPostal) {
      addVote(voters, gbpPostal.metro, 45, "gbp_address", gbpPostal.suburb, gbpPostal.province);
      evidenceBreakdown.push(`GBP postal ${gbpPostalMatch![1]} -> ${gbpPostal.metro}`);
    }
  }

  // Voter 2: Google Maps embed / link (+35)
  for (const mapUrl of evidenceBag.zone3MapsEmbedUrls) {
    const parsed = parseMapsEmbedCoordsOrQuery(mapUrl);
    if (parsed.metro) {
      addVote(voters, parsed.metro, 35, "google_maps_embed", parsed.suburb, parsed.province);
      evidenceBreakdown.push(`Maps embed -> ${parsed.suburb ?? parsed.metro}`);
      break;
    }
  }

  // Voter 3: /contact or DOM address block postal code & street (+35)
  const addressTextBlob = [
    ...evidenceBag.zone3AddressTexts,
    evidenceBag.zone3ContactPageText,
  ]
    .filter(Boolean)
    .join(" ");
  if (addressTextBlob) {
    const postalMatches = addressTextBlob.match(/\b(\d{4})\b/g) ?? [];
    let resolvedViaPostal = false;
    for (const code of postalMatches) {
      const postal = resolveSaPostalCode(code);
      if (postal) {
        addVote(voters, postal.metro, 35, "contact_postal_code", postal.suburb, postal.province);
        evidenceBreakdown.push(
          `Postal code ${code} -> ${postal.suburb ?? postal.city}, ${postal.metro}`,
        );
        resolvedViaPostal = true;
        break;
      }
    }
    if (!resolvedViaPostal) {
      const addrMentions = findSaGeoMentions(addressTextBlob);
      if (addrMentions.length > 0) {
        addVote(
          voters,
          addrMentions[0]!.metro,
          35,
          "contact_address",
          addrMentions[0]!.suburb,
          addrMentions[0]!.province,
        );
        evidenceBreakdown.push(
          `Contact address -> ${addrMentions[0]!.suburb}, ${addrMentions[0]!.metro}`,
        );
      }
    }
  }

  // Voter 4: Clean JSON-LD PostalAddress (+30; 0 if poisoned)
  for (const addr of evidenceBag.jsonLdAddresses) {
    if (addr.poisoned) continue;
    const text = [addr.streetAddress, addr.addressLocality, addr.addressRegion, addr.postalCode]
      .filter(Boolean)
      .join(" ");
    const postal = addr.postalCode ? resolveSaPostalCode(addr.postalCode) : null;
    const mentions = findSaGeoMentions(text);
    if (mentions.length > 0) {
      addVote(
        voters,
        mentions[0]!.metro,
        30,
        "clean_jsonld",
        mentions[0]!.suburb,
        mentions[0]!.province,
      );
      evidenceBreakdown.push(`JSON-LD -> ${mentions[0]!.suburb}, ${mentions[0]!.metro}`);
      break;
    } else if (postal) {
      addVote(voters, postal.metro, 30, "clean_jsonld", postal.suburb, postal.province);
      evidenceBreakdown.push(`JSON-LD postal ${addr.postalCode} -> ${postal.metro}`);
      break;
    }
  }

  // Voter 5: Suburb mentions in Zone 1/2/6 copy (+15 single, +25 repeated)
  const copyBlob = [
    ...evidenceBag.zone1PageTitles,
    ...evidenceBag.zone2H2Texts,
    ...evidenceBag.zone2H3Texts,
    ...evidenceBag.zone2NavLabels,
    evidenceBag.zone6MainBodyExcerpt,
    ...evidenceBag.zone1CommercialSlugs.map((s) => s.replace(/[-_/]+/g, " ")),
  ].join(" ");
  const copyMentions = findSaGeoMentions(copyBlob);
  if (copyMentions.length > 0) {
    const countByMetro = new Map<string, number>();
    const bestByMetro = new Map<string, (typeof copyMentions)[number]>();
    for (const m of copyMentions) {
      const k = m.metro.toLowerCase();
      countByMetro.set(k, (countByMetro.get(k) ?? 0) + 1);
      if (!bestByMetro.has(k)) bestByMetro.set(k, m);
    }
    for (const [k, count] of countByMetro.entries()) {
      const m = bestByMetro.get(k)!;
      const weight = count >= 2 ? 25 : 15;
      addVote(voters, m.metro, weight, "suburb_mentions", m.suburb, m.province);
      evidenceBreakdown.push(`Site copy (${count}x) -> ${m.suburb}, ${m.metro}`);
    }
  }

  // Voter 6: SA Landline area code (+15)
  const landline = resolveSaLandlineMetro(evidenceBag.zone3Phones);
  if (landline) {
    addVote(voters, landline.metro, 15, "sa_landline_area_code", undefined, landline.province);
    evidenceBreakdown.push(`Landline prefix -> ${landline.metro}`);
  }

  const ranked = Array.from(voters.values()).sort((a, b) => b.score - a.score);
  const top = ranked[0];
  const runnerUp = ranked[1];

  if (!top) {
    return {
      suburb: null,
      city: trimmedTypedCity ?? "Johannesburg",
      metro: trimmedTypedCity ?? "Johannesburg",
      province: null,
      country,
      confidence: "low",
      source: trimmedTypedCity ? "operator_fallback" : "country_default",
      evidenceBreakdown,
    };
  }

  let suburb: string | null = top.suburb ?? null;
  const metro = top.metro;
  const province = top.province ?? null;
  let confidence: LocationResolutionResult["confidence"] = "low";
  if (top.score >= 50 && (!runnerUp || top.score - runnerUp.score >= 20)) {
    confidence = "high";
  } else if (top.score >= 30) {
    confidence = "medium";
  }

  let source: LocationResolutionResult["source"] = top.sources.includes("gbp_address")
    ? "gbp_verified"
    : top.sources.length === 1 && top.sources[0] === "sa_landline_area_code"
      ? "landline_fallback"
      : "site_evidence";

  let typedCityConflict: string | undefined;
  let city =
    suburb && suburb.toLowerCase() !== metro.toLowerCase() ? `${suburb}, ${metro}` : metro;

  if (
    trimmedTypedCity &&
    trimmedTypedCity.toLowerCase() !== metro.toLowerCase() &&
    trimmedTypedCity.toLowerCase() !== (suburb ?? "").toLowerCase()
  ) {
    const typedMention = findSaGeoMentions(trimmedTypedCity)[0];
    if (typedMention && typedMention.metro.toLowerCase() === metro.toLowerCase()) {
      suburb = typedMention.suburb;
      city = `${typedMention.suburb}, ${metro}`;
    } else if (top.score >= 35) {
      typedCityConflict = trimmedTypedCity;
      evidenceBreakdown.push(
        `Overrode typedCity "${trimmedTypedCity}" with verified site evidence "${city}"`,
      );
    } else {
      source = "operator_fallback";
      city = trimmedTypedCity;
      suburb = null;
    }
  }

  return {
    suburb,
    city,
    metro,
    province,
    country,
    confidence,
    source,
    evidenceBreakdown,
    ...(typedCityConflict ? { typedCityConflict } : {}),
  };
}
