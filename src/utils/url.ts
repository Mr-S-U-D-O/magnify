/**
 * URL normalization, eTLD+1 domain parsing (via `tldts`), and pure-JS SSRF protection.
 * Zero `node:*` imports so Cloudflare Workers and Node.js share identical validation.
 */
import { parse } from "tldts";
import type { NormalizedTarget } from "../types/audit.js";

const TRACKING_PARAMS = new Set([
  "fbclid",
  "gclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "ref",
  "source",
]);

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

const IPV4_PART_RE = /^(?:0|[1-9]\d{0,2})$/;
const HEX_GROUP_RE = /^[0-9a-fA-F]{1,4}$/;

/**
 * Pure-JS strict IPv4 validator (rejects leading-zero octal forms like `0177.0.0.1`).
 */
export function isValidIpv4(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  for (const part of parts) {
    if (!IPV4_PART_RE.test(part)) return false;
    const n = Number(part);
    if (n < 0 || n > 255) return false;
  }
  return true;
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  if (!isValidIpv4(ip)) return null;
  const parts = ip.split(".").map((p) => Number(p));
  return parts as [number, number, number, number];
}

/**
 * Parses an IPv6 literal (with or without brackets, compressed `::`, or embedded IPv4)
 * into its 8 canonical 16-bit hextets. Returns `null` if invalid.
 */
export function parseIpv6Hextets(rawIp: string): number[] | null {
  const ip = rawIp.replace(/^\[|\]$/g, "").trim();
  if (!ip || ip.includes("%")) return null;

  const firstDouble = ip.indexOf("::");
  if (firstDouble >= 0 && ip.indexOf("::", firstDouble + 2) >= 0) {
    return null;
  }

  let leftGroups: string[];
  let rightGroups: string[];

  if (firstDouble === -1) {
    leftGroups = ip.split(":");
    rightGroups = [];
  } else {
    const leftStr = ip.slice(0, firstDouble);
    const rightStr = ip.slice(firstDouble + 2);
    leftGroups = leftStr ? leftStr.split(":") : [];
    rightGroups = rightStr ? rightStr.split(":") : [];
  }

  const expandGroups = (groups: string[], allowEmbeddedIpv4: boolean): number[] | null => {
    const out: number[] = [];
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i]!;
      if (allowEmbeddedIpv4 && i === groups.length - 1 && g.includes(".")) {
        const octets = parseIpv4Octets(g);
        if (!octets) return null;
        out.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        if (!HEX_GROUP_RE.test(g)) return null;
        out.push(Number.parseInt(g, 16));
      }
    }
    return out;
  };

  const allowLeftIpv4 = firstDouble === -1;
  const leftNums = expandGroups(leftGroups, allowLeftIpv4);
  const rightNums = expandGroups(rightGroups, firstDouble !== -1);
  if (!leftNums || !rightNums) return null;

  const total = leftNums.length + rightNums.length;
  if (firstDouble === -1) {
    return total === 8 ? leftNums : null;
  }

  if (total >= 8) return null;
  const zeros = new Array<number>(8 - total).fill(0);
  return [...leftNums, ...zeros, ...rightNums];
}

export function isValidIpv6(rawIp: string): boolean {
  return parseIpv6Hextets(rawIp) !== null;
}

/**
 * Pure-JS replacement for `node:net`'s `net.isIP()`: returns `4`, `6`, or `0`.
 */
export function isIpAddress(host: string): 0 | 4 | 6 {
  if (isValidIpv4(host)) return 4;
  if (isValidIpv6(host)) return 6;
  return 0;
}

export function isPrivateOrReservedIpv4(ip: string): boolean {
  const octets = parseIpv4Octets(ip);
  if (!octets) return true; // Fail closed on malformed IPv4
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return true; // 0.0.0.0/8, 10.0.0.0/8, 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a >= 224) return true; // Multicast 224.0.0.0/4 & reserved/broadcast 240.0.0.0/4
  return false;
}

export function isPrivateOrReservedIpv6(rawIp: string): boolean {
  const stripped = rawIp.replace(/^\[|\]$/g, "").trim();
  const zoneIdx = stripped.indexOf("%");
  if (zoneIdx >= 0) {
    return true; // Scoped IPv6 literals (e.g. fe80::1%eth0) are link-local/non-public
  }

  const h = parseIpv6Hextets(stripped);
  if (!h) return true; // Fail closed on malformed IPv6

  // Unspecified ::
  if (h.every((x) => x === 0)) return true;

  // Loopback ::1
  if (
    h[0] === 0 &&
    h[1] === 0 &&
    h[2] === 0 &&
    h[3] === 0 &&
    h[4] === 0 &&
    h[5] === 0 &&
    h[6] === 0 &&
    h[7] === 1
  ) {
    return true;
  }

  // Unique local fc00::/7 (fc00:: - fdff::) and link-local fe80::/10 (fe80:: - febf::)
  if ((h[0]! & 0xfe00) === 0xfc00) return true;
  if ((h[0]! & 0xffc0) === 0xfe80) return true;
  if ((h[0]! & 0xff00) === 0xff00) return true; // Multicast ff00::/8

  const mappedIpv4FromLastTwo = () => {
    const hi = h[6]!;
    const lo = h[7]!;
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  };

  // IPv4-mapped ::ffff:0:0/96
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff) {
    return isPrivateOrReservedIpv4(mappedIpv4FromLastTwo());
  }

  // IPv4-compatible ::/96
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
    return isPrivateOrReservedIpv4(mappedIpv4FromLastTwo());
  }

  // NAT64 well-known prefix 64:ff9b::/96
  if (h[0] === 0x0064 && h[1] === 0xff9b && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
    return isPrivateOrReservedIpv4(mappedIpv4FromLastTwo());
  }

  return false;
}

/**
 * Validates that a URL uses HTTP(S) and does not target localhost, `.local`,
 * private RFC-1918/CGNAT networks, link-local / cloud metadata endpoints, or
 * reserved/mapped IPv6 ranges.
 */
export function assertSafePublicUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new UnsafeUrlError("URL cannot be empty.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new UnsafeUrlError(`Invalid URL: "${rawUrl}"`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new UnsafeUrlError(`Unsupported URL protocol "${parsed.protocol}" — only http/https allowed.`);
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) {
    throw new UnsafeUrlError("URL hostname is empty.");
  }

  const cleanHost = host.replace(/\.+$/, "");
  if (
    cleanHost === "localhost" ||
    cleanHost.endsWith(".localhost") ||
    cleanHost.endsWith(".local") ||
    cleanHost === "metadata.google.internal"
  ) {
    throw new UnsafeUrlError(`Blocked local/loopback hostname: "${host}"`);
  }

  const ipVersion = isIpAddress(host);
  if (ipVersion === 4 && isPrivateOrReservedIpv4(host)) {
    throw new UnsafeUrlError(`Blocked private/reserved IPv4 address: "${host}"`);
  }
  if (ipVersion === 6 && isPrivateOrReservedIpv6(host)) {
    throw new UnsafeUrlError(`Blocked private/reserved IPv6 address: "${host}"`);
  }

  return parsed;
}

/**
 * Resolves a redirect `Location` header relative to `baseUrl` and enforces SSRF safety.
 */
export function assertSafeRedirectTarget(location: string, baseUrl: string): URL {
  let resolved: string;
  try {
    resolved = new URL(location, baseUrl).toString();
  } catch {
    throw new UnsafeUrlError(`Invalid redirect URL: "${location}"`);
  }
  return assertSafePublicUrl(resolved);
}

export type LookupAllFn = (
  hostname: string,
) => Promise<Array<{ address: string; family: number }>>;

let defaultLookup: LookupAllFn | null = null;

/**
 * Registers or clears the default DNS resolver used by `assertSafeResolvedUrl()`
 * when no explicit `lookupFn` is passed. Node.js registers `dns.promises.lookup`
 * from `src/utils/http.ts`; Cloudflare Workers leaves this `null` so `url.ts`
 * remains 100% free of `node:*` imports.
 */
export function setDefaultDnsLookup(fn: LookupAllFn | null): void {
  defaultLookup = fn;
}

/**
 * DNS-rebinding-safe variant of `assertSafePublicUrl()`: resolves every A/AAAA
 * record for the hostname (when a lookup function is provided or registered) and
 * rejects the URL if ANY address is private, loopback, link-local/metadata, CGNAT,
 * or IPv4-mapped private IPv6. Unresolvable hostnames pass through cleanly.
 */
export async function assertSafeResolvedUrl(
  rawUrl: string,
  lookupFn?: LookupAllFn,
): Promise<URL> {
  const parsed = assertSafePublicUrl(rawUrl);
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (isIpAddress(host) !== 0) return parsed;

  const resolver = lookupFn ?? defaultLookup;
  if (!resolver) return parsed;

  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await resolver(host);
  } catch {
    return parsed;
  }

  for (const { address } of addresses) {
    const version = isIpAddress(address);
    if (
      (version === 4 && isPrivateOrReservedIpv4(address)) ||
      (version === 6 && isPrivateOrReservedIpv6(address))
    ) {
      throw new UnsafeUrlError(
        `Blocked hostname "${host}" resolving to private/reserved address "${address}"`,
      );
    }
  }
  return parsed;
}

/**
 * Normalizes a raw user-provided URL or domain into a canonical HTTPS URL,
 * origin, hostname, and eTLD+1 registrable domain via `tldts`.
 */
export function normalizeTargetUrl(rawInput: string): NormalizedTarget {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new UnsafeUrlError("Target URL cannot be empty.");
  }

  // Reject explicit non-http schemes before defaulting bare domains to https://
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    throw new UnsafeUrlError(`Blocked unsafe URL scheme in "${rawInput}"`);
  }

  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const parsedUrl = assertSafePublicUrl(withScheme);

  parsedUrl.hash = "";
  for (const key of Array.from(parsedUrl.searchParams.keys())) {
    const lower = key.toLowerCase();
    if (lower.startsWith("utm_") || TRACKING_PARAMS.has(lower)) {
      parsedUrl.searchParams.delete(key);
    }
  }

  const hostname = parsedUrl.hostname.toLowerCase();
  const domainInfo = parse(hostname, { allowPrivateDomains: false });
  const registrableDomain = domainInfo.domain ?? hostname;

  const normalizedUrl =
    parsedUrl.pathname === "/" && !parsedUrl.search ? parsedUrl.origin : parsedUrl.toString();

  return {
    rawInput,
    normalizedUrl,
    origin: parsedUrl.origin,
    hostname,
    registrableDomain,
  };
}

/**
 * Extracts a clean normalized path (e.g., "/services/plumbing") from an href
 * if it belongs to the same registrable domain (or is relative).
 */
export function normalizeInternalPath(
  href: string,
  baseOrigin: string,
  registrableDomain: string,
): string | null {
  const trimmed = href.trim();
  if (
    !trimmed ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("mailto:") ||
    trimmed.startsWith("tel:") ||
    trimmed.startsWith("javascript:")
  ) {
    return null;
  }

  try {
    const resolved = new URL(trimmed, baseOrigin);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
      return null;
    }
    const info = parse(resolved.hostname.toLowerCase());
    const targetDomain = info.domain ?? resolved.hostname.toLowerCase();
    if (targetDomain !== registrableDomain) {
      return null;
    }
    let pathname = resolved.pathname.replace(/\/+$/, "");
    if (!pathname) pathname = "/";
    return pathname;
  } catch {
    return null;
  }
}
