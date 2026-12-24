/**
 * Offline South African Geo & 45-Trade Local Service Taxonomy (Worker-pure, zero node:* imports).
 */

export interface SaGeoPlace {
  suburb?: string;
  city: string;
  metro: string;
  province: string;
}

export interface SaSuburbEntry {
  suburb: string;
  metro: string;
  province: string;
}

export function resolveSaPostalCode(rawCode: string): SaGeoPlace | null {
  const m = rawCode.trim().match(/^(\d{4})$/);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isInteger(n)) return null;

  // Specific East/West/North Rand & Joburg hubs
  if (n === 1459 || n === 1460) {
    return { suburb: "Boksburg", city: "Boksburg", metro: "Johannesburg", province: "Gauteng" };
  }
  if (n >= 1500 && n <= 1529) {
    return { suburb: "Benoni", city: "Benoni", metro: "Johannesburg", province: "Gauteng" };
  }
  if (n >= 1619 && n <= 1629) {
    return { suburb: "Kempton Park", city: "Kempton Park", metro: "Johannesburg", province: "Gauteng" };
  }
  if (n === 1609 || n === 1610) {
    return { suburb: "Edenvale", city: "Edenvale", metro: "Johannesburg", province: "Gauteng" };
  }
  if (n === 1685 || n === 1682 || n === 1686) {
    return { suburb: "Midrand", city: "Midrand", metro: "Johannesburg", province: "Gauteng" };
  }
  if (n >= 1447 && n <= 1458) {
    return { suburb: "Alberton", city: "Alberton", metro: "Johannesburg", province: "Gauteng" };
  }
  if (n >= 1400 && n <= 1428) {
    return { suburb: "Germiston", city: "Germiston", metro: "Johannesburg", province: "Gauteng" };
  }
  if (n >= 1724 && n <= 1738) {
    return { suburb: "Roodepoort", city: "Roodepoort", metro: "Johannesburg", province: "Gauteng" };
  }
  if (n >= 1739 && n <= 1754) {
    return { suburb: "Krugersdorp", city: "Krugersdorp", metro: "Johannesburg", province: "Gauteng" };
  }
  if (n === 2196 || n === 2146) {
    return { suburb: "Sandton", city: "Sandton", metro: "Johannesburg", province: "Gauteng" };
  }
  if (n === 2194 || n === 2125) {
    return { suburb: "Randburg", city: "Randburg", metro: "Johannesburg", province: "Gauteng" };
  }
  if (n === 2055 || n === 2191) {
    return { suburb: "Fourways", city: "Fourways", metro: "Johannesburg", province: "Gauteng" };
  }
  if (n >= 2000 && n <= 2199) {
    return { city: "Johannesburg", metro: "Johannesburg", province: "Gauteng" };
  }
  if (n === 157 || n === 46) {
    return { suburb: "Centurion", city: "Centurion", metro: "Pretoria", province: "Gauteng" };
  }
  if (n >= 1 && n <= 186) {
    return { city: "Pretoria", metro: "Pretoria", province: "Gauteng" };
  }
  if (n >= 7400 && n <= 8099) {
    return { city: "Cape Town", metro: "Cape Town", province: "Western Cape" };
  }
  if (n >= 4000 && n <= 4399) {
    return { city: "Durban", metro: "Durban", province: "KwaZulu-Natal" };
  }
  if (n >= 6000 && n <= 6099) {
    return { city: "Gqeberha", metro: "Gqeberha", province: "Eastern Cape" };
  }
  if (n >= 9300 && n <= 9399) {
    return { city: "Bloemfontein", metro: "Bloemfontein", province: "Free State" };
  }
  if (n === 699 || n === 700) {
    return { city: "Polokwane", metro: "Polokwane", province: "Limpopo" };
  }
  if (n === 1200 || n === 1201) {
    return { city: "Mbombela", metro: "Mbombela", province: "Mpumalanga" };
  }
  if (n >= 3200 && n <= 3209) {
    return { city: "Pietermaritzburg", metro: "Pietermaritzburg", province: "KwaZulu-Natal" };
  }
  if (n === 6529 || n === 6530) {
    return { city: "George", metro: "George", province: "Western Cape" };
  }
  return null;
}

const RAW_SUBURBS: Array<[string, string, string, string]> = [
  // Gauteng — Johannesburg & Rand
  ["johannesburg", "Johannesburg", "Johannesburg", "Gauteng"],
  ["joburg", "Johannesburg", "Johannesburg", "Gauteng"],
  ["jhb", "Johannesburg", "Johannesburg", "Gauteng"],
  ["sandton", "Sandton", "Johannesburg", "Gauteng"],
  ["bryanston", "Bryanston", "Johannesburg", "Gauteng"],
  ["morningside", "Morningside", "Johannesburg", "Gauteng"],
  ["rivonia", "Rivonia", "Johannesburg", "Gauteng"],
  ["sunninghill", "Sunninghill", "Johannesburg", "Gauteng"],
  ["woodmead", "Woodmead", "Johannesburg", "Gauteng"],
  ["hyde park", "Hyde Park", "Johannesburg", "Gauteng"],
  ["sandhurst", "Sandhurst", "Johannesburg", "Gauteng"],
  ["illovo", "Illovo", "Johannesburg", "Gauteng"],
  ["parktown", "Parktown", "Johannesburg", "Gauteng"],
  ["rosebank", "Rosebank", "Johannesburg", "Gauteng"],
  ["melrose", "Melrose", "Johannesburg", "Gauteng"],
  ["houghton", "Houghton", "Johannesburg", "Gauteng"],
  ["norwood", "Norwood", "Johannesburg", "Gauteng"],
  ["greenside", "Greenside", "Johannesburg", "Gauteng"],
  ["emmarensia", "Emmarentia", "Johannesburg", "Gauteng"],
  ["emmarentia", "Emmarentia", "Johannesburg", "Gauteng"],
  ["melville", "Melville", "Johannesburg", "Gauteng"],
  ["linden", "Linden", "Johannesburg", "Gauteng"],
  ["northcliff", "Northcliff", "Johannesburg", "Gauteng"],
  ["randburg", "Randburg", "Johannesburg", "Gauteng"],
  ["ferndale", "Ferndale", "Johannesburg", "Gauteng"],
  ["blairgowrie", "Blairgowrie", "Johannesburg", "Gauteng"],
  ["fontainebleau", "Fontainebleau", "Johannesburg", "Gauteng"],
  ["randpark ridge", "Randpark Ridge", "Johannesburg", "Gauteng"],
  ["northriding", "Northriding", "Johannesburg", "Gauteng"],
  ["olivedale", "Olivedale", "Johannesburg", "Gauteng"],
  ["fourways", "Fourways", "Johannesburg", "Gauteng"],
  ["lonehill", "Lonehill", "Johannesburg", "Gauteng"],
  ["broadacres", "Broadacres", "Johannesburg", "Gauteng"],
  ["dainfern", "Dainfern", "Johannesburg", "Gauteng"],
  ["douglasdale", "Douglasdale", "Johannesburg", "Gauteng"],
  ["midrand", "Midrand", "Johannesburg", "Gauteng"],
  ["halfway house", "Midrand", "Johannesburg", "Gauteng"],
  ["kyalami", "Kyalami", "Johannesburg", "Gauteng"],
  ["waterfall", "Waterfall", "Johannesburg", "Gauteng"],
  ["roodepoort", "Roodepoort", "Johannesburg", "Gauteng"],
  ["florida", "Florida", "Johannesburg", "Gauteng"],
  ["constantia kloof", "Constantia Kloof", "Johannesburg", "Gauteng"],
  ["weltevreden park", "Weltevreden Park", "Johannesburg", "Gauteng"],
  ["honeydew", "Honeydew", "Johannesburg", "Gauteng"],
  ["ruimsig", "Ruimsig", "Johannesburg", "Gauteng"],
  ["little falls", "Little Falls", "Johannesburg", "Gauteng"],
  ["krugersdorp", "Krugersdorp", "Johannesburg", "Gauteng"],
  ["krugersdorp north", "Krugersdorp", "Johannesburg", "Gauteng"],
  ["randfontein", "Randfontein", "Johannesburg", "Gauteng"],
  ["soweto", "Soweto", "Johannesburg", "Gauteng"],
  ["orlando", "Soweto", "Johannesburg", "Gauteng"],
  ["mondeor", "Mondeor", "Johannesburg", "Gauteng"],
  ["glenvista", "Glenvista", "Johannesburg", "Gauteng"],
  ["mulbarton", "Mulbarton", "Johannesburg", "Gauteng"],
  ["meyerston", "Meyerton", "Johannesburg", "Gauteng"],
  ["meyerton", "Meyerton", "Johannesburg", "Gauteng"],
  ["boksburg", "Boksburg", "Johannesburg", "Gauteng"],
  ["benoni", "Benoni", "Johannesburg", "Gauteng"],
  ["kempton park", "Kempton Park", "Johannesburg", "Gauteng"],
  ["edenvale", "Edenvale", "Johannesburg", "Gauteng"],
  ["bedfordview", "Bedfordview", "Johannesburg", "Gauteng"],
  ["germiston", "Germiston", "Johannesburg", "Gauteng"],
  ["alberton", "Alberton", "Johannesburg", "Gauteng"],
  ["springs", "Springs", "Johannesburg", "Gauteng"],
  ["brakpan", "Brakpan", "Johannesburg", "Gauteng"],
  ["nigel", "Nigel", "Johannesburg", "Gauteng"],
  ["vereeniging", "Vereeniging", "Johannesburg", "Gauteng"],
  ["vanderbijlpark", "Vanderbijlpark", "Johannesburg", "Gauteng"],
  // Gauteng — Pretoria / Tshwane
  ["pretoria", "Pretoria", "Pretoria", "Gauteng"],
  ["tshwane", "Pretoria", "Pretoria", "Gauteng"],
  ["centurion", "Centurion", "Pretoria", "Gauteng"],
  ["irene", "Irene", "Pretoria", "Gauteng"],
  ["lyttelton", "Centurion", "Pretoria", "Gauteng"],
  ["rooi huiskraal", "Centurion", "Pretoria", "Gauteng"],
  ["wierdapark", "Centurion", "Pretoria", "Gauteng"],
  ["menlyn", "Menlyn", "Pretoria", "Gauteng"],
  ["hatfield", "Hatfield", "Pretoria", "Gauteng"],
  ["brooklyn", "Brooklyn", "Pretoria", "Gauteng"],
  ["lynnwood", "Lynnwood", "Pretoria", "Gauteng"],
  ["faerie glen", "Faerie Glen", "Pretoria", "Gauteng"],
  ["garsfontein", "Garsfontein", "Pretoria", "Gauteng"],
  ["moreleta park", "Moreleta Park", "Pretoria", "Gauteng"],
  ["silver lakes", "Silver Lakes", "Pretoria", "Gauteng"],
  ["wapadrand", "Wapadrand", "Pretoria", "Gauteng"],
  ["montana", "Montana", "Pretoria", "Gauteng"],
  ["sinoville", "Sinoville", "Pretoria", "Gauteng"],
  ["wonderboom", "Wonderboom", "Pretoria", "Gauteng"],
  ["akasia", "Akasia", "Pretoria", "Gauteng"],
  ["waterkloof", "Waterkloof", "Pretoria", "Gauteng"],
  ["groenkloof", "Groenkloof", "Pretoria", "Gauteng"],
  ["sunnyside", "Sunnyside", "Pretoria", "Gauteng"],
  ["arcadia", "Arcadia", "Pretoria", "Gauteng"],
  ["silverton", "Silverton", "Pretoria", "Gauteng"],
  // Western Cape
  ["cape town", "Cape Town", "Cape Town", "Western Cape"],
  ["sea point", "Sea Point", "Cape Town", "Western Cape"],
  ["green point", "Green Point", "Cape Town", "Western Cape"],
  ["camps bay", "Camps Bay", "Cape Town", "Western Cape"],
  ["claremont", "Claremont", "Cape Town", "Western Cape"],
  ["newlands", "Newlands", "Cape Town", "Western Cape"],
  ["rondebosch", "Rondebosch", "Cape Town", "Western Cape"],
  ["wynberg", "Wynberg", "Cape Town", "Western Cape"],
  ["constantia", "Constantia", "Cape Town", "Western Cape"],
  ["tokai", "Tokai", "Cape Town", "Western Cape"],
  ["plumstead", "Plumstead", "Cape Town", "Western Cape"],
  ["muizenberg", "Muizenberg", "Cape Town", "Western Cape"],
  ["fish hoek", "Fish Hoek", "Cape Town", "Western Cape"],
  ["hout bay", "Hout Bay", "Cape Town", "Western Cape"],
  ["bellville", "Bellville", "Cape Town", "Western Cape"],
  ["durbanville", "Durbanville", "Cape Town", "Western Cape"],
  ["parow", "Parow", "Cape Town", "Western Cape"],
  ["goodwood", "Goodwood", "Cape Town", "Western Cape"],
  ["brackenfell", "Brackenfell", "Cape Town", "Western Cape"],
  ["kraaifontein", "Kraaifontein", "Cape Town", "Western Cape"],
  ["kuils river", "Kuils River", "Cape Town", "Western Cape"],
  ["table view", "Table View", "Cape Town", "Western Cape"],
  ["blouberg", "Blouberg", "Cape Town", "Western Cape"],
  ["bloubergstrand", "Blouberg", "Cape Town", "Western Cape"],
  ["parklands", "Parklands", "Cape Town", "Western Cape"],
  ["milnerton", "Milnerton", "Cape Town", "Western Cape"],
  ["century city", "Century City", "Cape Town", "Western Cape"],
  ["montague gardens", "Montague Gardens", "Cape Town", "Western Cape"],
  ["epping", "Epping", "Cape Town", "Western Cape"],
  ["somerset west", "Somerset West", "Cape Town", "Western Cape"],
  ["strand", "Strand", "Cape Town", "Western Cape"],
  ["gordons bay", "Gordon's Bay", "Cape Town", "Western Cape"],
  ["stellenbosch", "Stellenbosch", "Stellenbosch", "Western Cape"],
  ["paarl", "Paarl", "Paarl", "Western Cape"],
  ["george", "George", "George", "Western Cape"],
  ["knysna", "Knysna", "Knysna", "Western Cape"],
  ["mossel bay", "Mossel Bay", "Mossel Bay", "Western Cape"],
  // KwaZulu-Natal
  ["durban", "Durban", "Durban", "KwaZulu-Natal"],
  ["umhlanga", "Umhlanga", "Durban", "KwaZulu-Natal"],
  ["umhlanga rocks", "Umhlanga", "Durban", "KwaZulu-Natal"],
  ["la lucia", "La Lucia", "Durban", "KwaZulu-Natal"],
  ["ballito", "Ballito", "Durban", "KwaZulu-Natal"],
  ["pinetown", "Pinetown", "Durban", "KwaZulu-Natal"],
  ["westville", "Westville", "Durban", "KwaZulu-Natal"],
  ["hillcrest", "Hillcrest", "Durban", "KwaZulu-Natal"],
  ["kloof", "Kloof", "Durban", "KwaZulu-Natal"],
  ["amanzimtoti", "Amanzimtoti", "Durban", "KwaZulu-Natal"],
  ["durban north", "Durban North", "Durban", "KwaZulu-Natal"],
  ["morningside durban", "Durban", "Durban", "KwaZulu-Natal"],
  ["phoenix", "Phoenix", "Durban", "KwaZulu-Natal"],
  ["chatsworth", "Chatsworth", "Durban", "KwaZulu-Natal"],
  ["pietermaritzburg", "Pietermaritzburg", "Pietermaritzburg", "KwaZulu-Natal"],
  ["richards bay", "Richards Bay", "Richards Bay", "KwaZulu-Natal"],
  // Eastern Cape
  ["gqeberha", "Gqeberha", "Gqeberha", "Eastern Cape"],
  ["port elizabeth", "Gqeberha", "Gqeberha", "Eastern Cape"],
  ["walmer", "Walmer", "Gqeberha", "Eastern Cape"],
  ["summerstrand", "Summerstrand", "Gqeberha", "Eastern Cape"],
  ["east london", "East London", "East London", "Eastern Cape"],
  ["beacon bay", "Beacon Bay", "East London", "Eastern Cape"],
  // Free State, Limpopo, Mpumalanga, North West, Northern Cape
  ["bloemfontein", "Bloemfontein", "Bloemfontein", "Free State"],
  ["polokwane", "Polokwane", "Polokwane", "Limpopo"],
  ["nelspruit", "Mbombela", "Mbombela", "Mpumalanga"],
  ["mbombela", "Mbombela", "Mbombela", "Mpumalanga"],
  ["witbank", "eMalahleni", "eMalahleni", "Mpumalanga"],
  ["emalahleni", "eMalahleni", "eMalahleni", "Mpumalanga"],
  ["rustenburg", "Rustenburg", "Rustenburg", "North West"],
  ["potchefstroom", "Potchefstroom", "Potchefstroom", "North West"],
  ["kimberley", "Kimberley", "Kimberley", "Northern Cape"],
];

export const SA_SUBURB_TO_METRO: Record<string, SaSuburbEntry> = Object.fromEntries(
  RAW_SUBURBS.map(([key, suburb, metro, province]) => [key, { suburb, metro, province }]),
);

const SORTED_SUBURB_KEYS = Object.keys(SA_SUBURB_TO_METRO).sort((a, b) => b.length - a.length);

export function findSaGeoMentions(text: string): SaSuburbEntry[] {
  if (!text.trim()) return [];
  const lower = text.toLowerCase();
  const found: SaSuburbEntry[] = [];
  const seen = new Set<string>();
  for (const key of SORTED_SUBURB_KEYS) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`\\b${escaped}\\b`, "i");
    if (re.test(lower)) {
      const entry = SA_SUBURB_TO_METRO[key]!;
      const dedupeKey = `${entry.suburb}|${entry.metro}`;
      if (!seen.has(dedupeKey)) {
        seen.add(dedupeKey);
        found.push(entry);
      }
    }
  }
  return found;
}

export function resolveSaLandlineMetro(
  phones: string[],
): { city: string; metro: string; province: string } | null {
  for (const raw of phones) {
    const digits = raw.replace(/[^\d+]/g, "");
    let national = digits;
    if (digits.startsWith("+27")) national = "0" + digits.slice(3);
    else if (digits.startsWith("27") && digits.length >= 11) national = "0" + digits.slice(2);

    // Ignore SA mobile numbers (06x, 07x, 08x)
    if (/^0[678]/.test(national)) continue;
    if (/^01[01]/.test(national)) {
      return { city: "Johannesburg", metro: "Johannesburg", province: "Gauteng" };
    }
    if (national.startsWith("012")) {
      return { city: "Pretoria", metro: "Pretoria", province: "Gauteng" };
    }
    if (national.startsWith("021")) {
      return { city: "Cape Town", metro: "Cape Town", province: "Western Cape" };
    }
    if (national.startsWith("031")) {
      return { city: "Durban", metro: "Durban", province: "KwaZulu-Natal" };
    }
    if (national.startsWith("041")) {
      return { city: "Gqeberha", metro: "Gqeberha", province: "Eastern Cape" };
    }
    if (national.startsWith("051")) {
      return { city: "Bloemfontein", metro: "Bloemfontein", province: "Free State" };
    }
  }
  return null;
}

export interface SaTradeDefinition {
  id: string;
  label: string;
  keywords: RegExp;
  specific: string;
  category: string;
  broad: string;
}

export const SA_TRADE_TAXONOMY: SaTradeDefinition[] = [
  {
    id: "roofing",
    label: "Roofing",
    keywords: /\b(?:roof|roofing|roofers|re-?roof|ridging|flashing|valley\s*flashing|truss|ibr|corrugated|thatch|slate\s*roof|tile\s*roof|roof\s*leaks?)\b/i,
    specific: "roof repairs",
    category: "roofing contractors",
    broad: "roofers",
  },
  {
    id: "waterproofing",
    label: "Waterproofing",
    keywords: /\b(?:waterproofing|damp\s*proofing|rising\s*damp|torch-?on|sealant|leaking\s*balcony)\b/i,
    specific: "roof waterproofing",
    category: "waterproofing contractors",
    broad: "waterproofing",
  },
  {
    id: "plumbing",
    label: "Plumbing",
    keywords: /\b(?:plumb|plumber|plumbers|plumbing|geyser|burst\s*pipe|blocked\s*drain|leak\s*detection|coc\s*plumbing)\b/i,
    specific: "emergency plumber",
    category: "plumbing services",
    broad: "plumbers",
  },
  {
    id: "electrical",
    label: "Electrical",
    keywords: /\b(?:electrician|electrical|coc\s*certificate|db\s*board|tripping\s*power|rewiring|three\s*phase)\b/i,
    specific: "electrician",
    category: "electrical contractors",
    broad: "electricians",
  },
  {
    id: "solar",
    label: "Solar & Inverters",
    keywords: /\b(?:solar|inverter|lithium\s*battery|sunsynk|deye|victron|load\s*shedding\s*backup|pv\s*panels?)\b/i,
    specific: "solar installation",
    category: "solar installers",
    broad: "solar companies",
  },
  {
    id: "hvac",
    label: "Air Conditioning & HVAC",
    keywords: /\b(?:aircon|air\s*conditioning|hvac|chiller|ventilation|refrigeration|regas)\b/i,
    specific: "aircon installation",
    category: "air conditioning services",
    broad: "hvac contractors",
  },
  {
    id: "painting",
    label: "Painting",
    keywords: /\b(?:painter|painters|painting|exterior\s*painting|interior\s*painting|coatings)\b/i,
    specific: "house painters",
    category: "painting contractors",
    broad: "painters",
  },
  {
    id: "building",
    label: "Building & Renovations",
    keywords: /\b(?:builder|builders|building\s*contractor|renovations|home\s*extensions|alterations|bricklaying|plastering)\b/i,
    specific: "home renovations",
    category: "building contractors",
    broad: "builders",
  },
  {
    id: "paving",
    label: "Paving & Driveways",
    keywords: /\b(?:paving|pavers|driveway|cobblestone|tar\s*surfacing|asphalt)\b/i,
    specific: "driveway paving",
    category: "paving contractors",
    broad: "paving",
  },
  {
    id: "fencing",
    label: "Electric Fencing & Gate Motors",
    keywords: /\b(?:electric\s*fence|fencing|palisade|clearvu|gate\s*motor|centurion\s*gate|intercom)\b/i,
    specific: "electric fencing",
    category: "gate motor and fencing",
    broad: "fencing contractors",
  },
  {
    id: "locksmith",
    label: "Locksmith",
    keywords: /\b(?:locksmith|key\s*cutting|transponder\s*key|lockout|safe\s*opening)\b/i,
    specific: "24 hour locksmith",
    category: "locksmith services",
    broad: "locksmith",
  },
  {
    id: "tree_felling",
    label: "Tree Felling",
    keywords: /\b(?:tree\s*felling|stump\s*removal|arborist|tree\s*trimming|pruning)\b/i,
    specific: "tree felling",
    category: "tree felling services",
    broad: "tree fellers",
  },
  {
    id: "pest_control",
    label: "Pest Control",
    keywords: /\b(?:pest\s*control|fumigation|termites|cockroach|rodent|beetle\s*certificate)\b/i,
    specific: "pest control",
    category: "pest control services",
    broad: "exterminators",
  },
  {
    id: "pools",
    label: "Swimming Pools",
    keywords: /\b(?:swimming\s*pool|pool\s*repair|fibreglass\s*pool|marbelite|pool\s*pump|pool\s*renovation)\b/i,
    specific: "pool repairs",
    category: "swimming pool contractors",
    broad: "pool services",
  },
  {
    id: "landscaping",
    label: "Landscaping & Garden",
    keywords: /\b(?:landscaping|garden\s*service|instant\s*lawn|artificial\s*grass|roll-?on\s*lawn)\b/i,
    specific: "landscaping",
    category: "landscaping companies",
    broad: "garden services",
  },
  {
    id: "cleaning",
    label: "Carpet & Cleaning Services",
    keywords: /\b(?:carpet\s*cleaning|upholstery\s*cleaning|deep\s*cleaning|commercial\s*cleaning|office\s*cleaning)\b/i,
    specific: "carpet cleaning",
    category: "cleaning services",
    broad: "cleaners",
  },
  {
    id: "moving",
    label: "Furniture Removals",
    keywords: /\b(?:furniture\s*removal|movers|moving\s*company|relocation|storage\s*units)\b/i,
    specific: "furniture removals",
    category: "moving companies",
    broad: "movers",
  },
  {
    id: "auto_repair",
    label: "Auto Repair & Mechanic",
    keywords: /\b(?:mechanic|auto\s*repair|car\s*service|brake|clutch|gearbox|engine\s*overhaul|diagnostics)\b/i,
    specific: "car service",
    category: "auto repair workshop",
    broad: "mechanics",
  },
  {
    id: "panel_beating",
    label: "Panel Beating",
    keywords: /\b(?:panel\s*beater|panel\s*beating|spray\s*painting|dent\s*repair|autobody|hail\s*damage)\b/i,
    specific: "panel beater",
    category: "panel beaters",
    broad: "autobody repair",
  },
  {
    id: "glass_aluminium",
    label: "Glass & Aluminium",
    keywords: /\b(?:aluminium\s*windows|aluminium\s*doors|glass\s*repair|glazier|shower\s*door|sliding\s*door)\b/i,
    specific: "aluminium windows",
    category: "glass and aluminium",
    broad: "glaziers",
  },
  {
    id: "security_cctv",
    label: "CCTV & Alarms",
    keywords: /\b(?:cctv|alarm\s*system|hikvision|dahua|access\s*control|armed\s*response|biometric)\b/i,
    specific: "cctv installation",
    category: "security system installers",
    broad: "cctv companies",
  },
  {
    id: "boreholes",
    label: "Boreholes & Irrigation",
    keywords: /\b(?:borehole|irrigation|jojo\s*tank|water\s*pump|booster\s*pump|filtration)\b/i,
    specific: "borehole drilling",
    category: "borehole and irrigation",
    broad: "boreholes",
  },
  {
    id: "garage_doors",
    label: "Garage Doors",
    keywords: /\b(?:garage\s*door|roll-?up\s*door|sectional\s*door|garage\s*motor)\b/i,
    specific: "garage door repairs",
    category: "garage door installers",
    broad: "garage doors",
  },
  {
    id: "tiling",
    label: "Tiling & Flooring",
    keywords: /\b(?:tiling|tiler|porcelain\s*tile|laminate\s*flooring|vinyl\s*flooring|epoxy\s*floor)\b/i,
    specific: "tiling contractor",
    category: "flooring and tiling",
    broad: "tilers",
  },
  {
    id: "kitchens",
    label: "Kitchens & Carpentry",
    keywords: /\b(?:kitchen\s*cupboards|built-?in\s*cupboards|carpentry|joinery|cabinetry|shopfitting)\b/i,
    specific: "kitchen cupboards",
    category: "kitchen renovators",
    broad: "carpenters",
  },
  {
    id: "gutters",
    label: "Guttering",
    keywords: /\b(?:gutter|gutters|seamless\s*gutter|fascia|barge\s*board|downpipe)\b/i,
    specific: "seamless gutters",
    category: "gutter installation",
    broad: "gutters",
  },
  {
    id: "rubble_removal",
    label: "Rubble Removal & Skip Hire",
    keywords: /\b(?:rubble\s*removal|skip\s*hire|waste\s*removal|garden\s*refuse)\b/i,
    specific: "rubble removal",
    category: "skip hire services",
    broad: "rubble removal",
  },
  {
    id: "drain_cleaning",
    label: "Septic & Drain Cleaning",
    keywords: /\b(?:septic\s*tank|honey\s*sucker|drain\s*jetting|high\s*pressure\s*drain)\b/i,
    specific: "drain cleaning",
    category: "septic tank services",
    broad: "drain cleaners",
  },
  {
    id: "appliance_repair",
    label: "Appliance Repair",
    keywords: /\b(?:appliance\s*repair|fridge\s*repair|washing\s*machine\s*repair|dishwasher\s*repair|oven\s*repair)\b/i,
    specific: "appliance repair",
    category: "appliance repair technicians",
    broad: "appliance repairs",
  },
  {
    id: "signage",
    label: "Signage & Vehicle Branding",
    keywords: /\b(?:signage|vehicle\s*wrap|vinyl\s*branding|light\s*box|3d\s*lettering|billboard)\b/i,
    specific: "business signage",
    category: "signage companies",
    broad: "signage",
  },
  {
    id: "dentistry",
    label: "Dentistry",
    keywords: /\b(?:dentist|dental|orthodontist|teeth\s*whitening|root\s*canal|implants|smile\s*clinic)\b/i,
    specific: "dentist",
    category: "dental clinic",
    broad: "dentists",
  },
  {
    id: "optometry",
    label: "Optometry",
    keywords: /\b(?:optometrist|optometry|eye\s*test|spectacles|contact\s*lenses|eyewear)\b/i,
    specific: "optometrist",
    category: "optometry practice",
    broad: "optometrists",
  },
  {
    id: "physiotherapy",
    label: "Physiotherapy",
    keywords: /\b(?:physiotherapist|physiotherapy|physio|sports\s*injury|rehabilitation|dry\s*needling)\b/i,
    specific: "physiotherapist",
    category: "physiotherapy clinic",
    broad: "physiotherapists",
  },
  {
    id: "chiropractic",
    label: "Chiropractic",
    keywords: /\b(?:chiropractor|chiropractic|spinal\s*adjustment|back\s*pain\s*clinic)\b/i,
    specific: "chiropractor",
    category: "chiropractic clinic",
    broad: "chiropractors",
  },
  {
    id: "veterinary",
    label: "Veterinary",
    keywords: /\b(?:vet|veterinary|animal\s*hospital|pet\s*clinic|vaccination)\b/i,
    specific: "veterinary clinic",
    category: "vet clinic",
    broad: "veterinarians",
  },
  {
    id: "accounting",
    label: "Accounting & Tax",
    keywords: /\b(?:accountant|accounting|bookkeeping|tax\s*practitioner|sars|cipc|payroll)\b/i,
    specific: "tax accountant",
    category: "accounting firm",
    broad: "accountants",
  },
  {
    id: "legal",
    label: "Attorneys & Conveyancers",
    keywords: /\b(?:attorney|attorneys|law\s*firm|conveyancer|family\s*law|litigation|notary)\b/i,
    specific: "attorneys",
    category: "law firm",
    broad: "lawyers",
  },
  {
    id: "real_estate",
    label: "Real Estate",
    keywords: /\b(?:estate\s*agent|real\s*estate|property\s*management|houses\s*for\s*sale|rentals)\b/i,
    specific: "estate agents",
    category: "real estate agency",
    broad: "property agents",
  },
  {
    id: "catering",
    label: "Catering",
    keywords: /\b(?:catering|spitbraai|event\s*catering|corporate\s*catering|platter)\b/i,
    specific: "event catering",
    category: "catering company",
    broad: "caterers",
  },
  {
    id: "car_detailing",
    label: "Car Detailing & Valet",
    keywords: /\b(?:car\s*detailing|ceramic\s*coating|paint\s*correction|valet|car\s*wash)\b/i,
    specific: "car detailing",
    category: "auto detailing",
    broad: "car wash",
  },
  {
    id: "solar_geyser",
    label: "Solar Geysers",
    keywords: /\b(?:solar\s*geyser|heat\s*pump|evacuated\s*tube|geyser\s*conversion)\b/i,
    specific: "solar geyser",
    category: "solar geyser installation",
    broad: "solar geysers",
  },
  {
    id: "ceilings",
    label: "Ceilings & Drywall",
    keywords: /\b(?:ceiling|ceilings|drywall|partitioning|cornice|rhinolite|skim\s*coat)\b/i,
    specific: "ceiling installation",
    category: "ceiling and drywall contractors",
    broad: "ceilings",
  },
  {
    id: "welding",
    label: "Welding & Steelwork",
    keywords: /\b(?:welding|steelwork|burglar\s*bars|security\s*gate|balustrade|carport)\b/i,
    specific: "steel fabrication",
    category: "welding and steelwork",
    broad: "welders",
  },
  {
    id: "blinds",
    label: "Blinds & Shutters",
    keywords: /\b(?:blinds|roller\s*blinds|venetian\s*blinds|security\s*shutters|awnings)\b/i,
    specific: "custom blinds",
    category: "blinds and shutters",
    broad: "blinds",
  },
  {
    id: "scaffolding",
    label: "Scaffolding & Plant Hire",
    keywords: /\b(?:scaffolding|plant\s*hire|tlb\s*hire|excavator\s*hire|compactor)\b/i,
    specific: "scaffolding hire",
    category: "plant hire",
    broad: "scaffolding",
  },
];

export interface TradeClassificationResult {
  trade: SaTradeDefinition | null;
  score: number;
  secondaryTrades: SaTradeDefinition[];
}

export function classifyLocalTrade(evidence: {
  gbpCategory?: string | null;
  commercialSlugs?: string[];
  headingsAndNav?: string[];
  imageClues?: string[];
  domainStem?: string;
  bodyText?: string;
}): TradeClassificationResult {
  const buckets: Array<{ text: string; weight: number }> = [
    { text: evidence.gbpCategory ?? "", weight: 5 },
    { text: (evidence.commercialSlugs ?? []).join(" "), weight: 4 },
    { text: (evidence.headingsAndNav ?? []).join(" "), weight: 3 },
    { text: (evidence.imageClues ?? []).join(" "), weight: 2 },
    { text: evidence.domainStem ?? "", weight: 2 },
    { text: evidence.bodyText ?? "", weight: 1 },
  ];

  const scored: Array<{ trade: SaTradeDefinition; score: number }> = [];
  for (const trade of SA_TRADE_TAXONOMY) {
    let score = 0;
    const globalRe = new RegExp(trade.keywords.source, "gi");
    for (const b of buckets) {
      if (!b.text) continue;
      const matches = b.text.match(globalRe);
      if (matches && matches.length > 0) {
        score += Math.min(3, matches.length) * b.weight;
      }
    }
    if (score > 0) {
      scored.push({ trade, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return {
    trade: scored[0]?.trade ?? null,
    score: scored[0]?.score ?? 0,
    secondaryTrades: scored.slice(1, 3).map((s) => s.trade),
  };
}
