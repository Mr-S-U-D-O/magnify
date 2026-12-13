import type { ModuleResult, NormalizedTarget, RdapData } from "../types/audit.js";
import { TTL_72H_MS } from "../utils/cache.js";
import { fetchWithTimeout, makeModuleResult, runWithCacheAndIsolation } from "../utils/http.js";

const SOURCE = "rdap";
const TIMEOUT_MS = 10_000;

interface RdapEvent {
  eventAction?: string;
  eventDate?: string;
}

interface RdapEntity {
  roles?: string[];
  vcardArray?: [string, Array<[string, Record<string, unknown>, string, unknown]>];
}

interface RdapResponse {
  events?: RdapEvent[];
  entities?: RdapEntity[];
}

function extractRegistrar(entities: RdapEntity[] | undefined): string | null {
  if (!entities) return null;
  for (const entity of entities) {
    if (!entity.roles?.includes("registrar")) continue;
    const vcardItems = entity.vcardArray?.[1];
    if (!Array.isArray(vcardItems)) continue;
    for (const item of vcardItems) {
      if (item[0] === "fn" && typeof item[3] === "string") {
        return item[3].trim();
      }
    }
  }
  return null;
}

export async function runRdap(
  target: NormalizedTarget,
  options: { bypassCache?: boolean } = {},
): Promise<ModuleResult<RdapData>> {
  return runWithCacheAndIsolation<RdapData>(
    SOURCE,
    target.registrableDomain,
    TTL_72H_MS,
    Boolean(options.bypassCache),
    async (startedAtMs) => {
      const url = `https://rdap.org/domain/${encodeURIComponent(target.registrableDomain)}`;
      const res = await fetchWithTimeout(
        url,
        {
          headers: {
            Accept: "application/rdap+json, application/json",
            "User-Agent": "AuditForge/0.1 (+local-recon)",
          },
          redirect: "follow",
        },
        TIMEOUT_MS,
      );

      if (res.status === 404 || res.status === 400) {
        return makeModuleResult<RdapData>(SOURCE, "insufficient_data", null, startedAtMs, {
          httpStatus: res.status,
          reason: `RDAP unsupported or not found for ${target.registrableDomain} (HTTP ${res.status})`,
        });
      }

      if (!res.ok) {
        return makeModuleResult<RdapData>(SOURCE, "error", null, startedAtMs, {
          httpStatus: res.status,
          reason: `RDAP returned HTTP ${res.status}`,
        });
      }

      const json = (await res.json()) as RdapResponse;
      const events = json.events ?? [];
      const regEvent = events.find((e) => e.eventAction === "registration");
      const expEvent = events.find((e) => e.eventAction === "expiration");

      const registeredAt = regEvent?.eventDate ?? null;
      const expiresAt = expEvent?.eventDate ?? null;

      let domainAgeYears: number | null = null;
      if (registeredAt) {
        const regMs = Date.parse(registeredAt);
        if (Number.isFinite(regMs)) {
          const years = (Date.now() - regMs) / (1000 * 60 * 60 * 24 * 365.25);
          domainAgeYears = Number(years.toFixed(1));
        }
      }

      const registrar = extractRegistrar(json.entities);

      return makeModuleResult<RdapData>(
        SOURCE,
        "ok",
        {
          registeredAt,
          domainAgeYears,
          expiresAt,
          registrar,
        },
        startedAtMs,
        { httpStatus: 200 },
      );
    },
  );
}
