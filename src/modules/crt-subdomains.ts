import type {
  CrtSubdomainsData,
  ModuleResult,
  NormalizedTarget,
} from "../types/audit.js";
import { TTL_72H_MS } from "../utils/cache.js";
import { fetchWithTimeout, makeModuleResult, runWithCacheAndIsolation } from "../utils/http.js";

const SOURCE = "crtSubdomains";
const TIMEOUT_MS = 10_000;

const NOTABLE_PREFIXES = [
  "staging.",
  "dev.",
  "test.",
  "old.",
  "shop.",
  "store.",
  "app.",
  "portal.",
  "booking.",
];

interface CrtEntry {
  name_value?: string;
}

export async function runCrtSubdomains(
  target: NormalizedTarget,
  options: { bypassCache?: boolean } = {},
): Promise<ModuleResult<CrtSubdomainsData>> {
  return runWithCacheAndIsolation<CrtSubdomainsData>(
    SOURCE,
    target.registrableDomain,
    TTL_72H_MS,
    Boolean(options.bypassCache),
    async (startedAtMs) => {
      const domain = target.registrableDomain;
      const url = `https://crt.sh/?q=${encodeURIComponent(`%.${domain}`)}&output=json`;
      const res = await fetchWithTimeout(
        url,
        {
          headers: {
            Accept: "application/json",
            "User-Agent": "AuditForge/0.1 (+local-recon)",
          },
        },
        TIMEOUT_MS,
      );

      if (res.status === 502 || res.status === 503 || res.status === 504) {
        return makeModuleResult<CrtSubdomainsData>(SOURCE, "error", null, startedAtMs, {
          httpStatus: res.status,
          reason: `crt.sh upstream unavailable (HTTP ${res.status})`,
        });
      }

      if (!res.ok) {
        return makeModuleResult<CrtSubdomainsData>(SOURCE, "error", null, startedAtMs, {
          httpStatus: res.status,
          reason: `crt.sh returned HTTP ${res.status}`,
        });
      }

      const json = (await res.json()) as CrtEntry[];
      const unique = new Set<string>();
      for (const entry of json) {
        const raw = entry.name_value ?? "";
        for (const line of raw.split(/\r?\n/)) {
          const cleaned = line.trim().toLowerCase().replace(/^\*\./, "");
          if (cleaned && cleaned.endsWith(domain) && cleaned !== domain) {
            unique.add(cleaned);
          }
        }
      }

      const all = Array.from(unique).sort();
      const notableSubdomains = all.filter((sub) =>
        NOTABLE_PREFIXES.some((prefix) => sub.startsWith(prefix)),
      );

      return makeModuleResult<CrtSubdomainsData>(
        SOURCE,
        "ok",
        {
          uniqueSubdomainCount: all.length,
          notableSubdomains: notableSubdomains.slice(0, 20),
          sampleSubdomains: all.slice(0, 20),
        },
        startedAtMs,
        { httpStatus: 200 },
      );
    },
  );
}
