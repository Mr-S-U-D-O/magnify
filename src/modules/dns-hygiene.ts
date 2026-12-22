import type {
  DmarcStatus,
  DnsHygieneData,
  EmailHost,
  ModuleResult,
  NormalizedTarget,
  SpfStatus,
} from "../types/audit.js";
import { TTL_72H_MS } from "../utils/cache.js";
import { fetchWithTimeout, makeModuleResult, runWithCacheAndIsolation } from "../utils/http.js";

const SOURCE = "dnsHygiene";
const TIMEOUT_MS = 10_000;

interface DohAnswer {
  data?: string;
}

interface DohResponse {
  Status?: number;
  Answer?: DohAnswer[];
}

async function queryDoh(name: string, type: "MX" | "TXT" | "NS"): Promise<string[]> {
  const url = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`;
  const res = await fetchWithTimeout(
    url,
    { headers: { Accept: "application/dns-json" } },
    TIMEOUT_MS,
  );
  if (!res.ok) {
    throw new Error(`Cloudflare DoH ${type} ${name} returned HTTP ${res.status}`);
  }
  const json = (await res.json()) as DohResponse;
  return (json.Answer ?? [])
    .map((a) => (a.data ?? "").replace(/^"|"$/g, "").trim())
    .filter(Boolean);
}

function detectEmailHost(mxRecords: string[]): EmailHost {
  if (mxRecords.length === 0) return "None";
  const joined = mxRecords.join(" ").toLowerCase();
  if (joined.includes("google.com") || joined.includes("googlemail.com")) {
    return "Google Workspace";
  }
  if (joined.includes("outlook.com") || joined.includes("protection.outlook.com")) {
    return "Microsoft 365";
  }
  if (joined.includes("zoho.com") || joined.includes("zoho.eu")) {
    return "Zoho";
  }
  if (joined.includes("mimecast.com")) {
    return "Mimecast";
  }
  return "cPanel/Custom";
}

export async function runDnsHygiene(
  target: NormalizedTarget,
  options: { bypassCache?: boolean } = {},
): Promise<ModuleResult<DnsHygieneData>> {
  return runWithCacheAndIsolation<DnsHygieneData>(
    SOURCE,
    target.registrableDomain,
    TTL_72H_MS,
    Boolean(options.bypassCache),
    async (startedAtMs) => {
      const domain = target.registrableDomain;
      const [mxRecords, txtRecords, nsRecords, dmarcRecords] = await Promise.all([
        queryDoh(domain, "MX"),
        queryDoh(domain, "TXT"),
        queryDoh(domain, "NS"),
        queryDoh(`_dmarc.${domain}`, "TXT"),
      ]);

      const spfMatches = txtRecords.filter((r) => r.toLowerCase().startsWith("v=spf1"));
      let spfStatus: SpfStatus = "missing";
      if (spfMatches.length === 1) spfStatus = "valid";
      else if (spfMatches.length > 1) spfStatus = "multiple";

      const dmarcRecord =
        dmarcRecords.find((r) => r.toLowerCase().startsWith("v=dmarc1")) ?? null;

      let dmarcStatus: DmarcStatus = "missing";
      if (dmarcRecord) {
        if (/;\s*p=(quarantine|reject)/i.test(dmarcRecord) || /\bp=(quarantine|reject)/i.test(dmarcRecord)) {
          dmarcStatus = "enforced";
        } else {
          dmarcStatus = "monitoring_only";
        }
      }

      const recommendedDmarcRecord =
        dmarcStatus === "monitoring_only"
          ? `v=DMARC1; p=quarantine; pct=25; rua=mailto:dmarc@${domain}; adkim=r; aspf=r`
          : dmarcStatus === "missing"
            ? `v=DMARC1; p=none; rua=mailto:dmarc@${domain}; adkim=r; aspf=r`
            : null;

      return makeModuleResult<DnsHygieneData>(
        SOURCE,
        "ok",
        {
          mxRecords,
          emailHost: detectEmailHost(mxRecords),
          spfStatus,
          spfRecord: spfMatches[0] ?? null,
          dmarcStatus,
          dmarcRecord,
          recommendedDmarcRecord,
          nameservers: nsRecords,
        },
        startedAtMs,
        { httpStatus: 200 },
      );
    },
  );
}
