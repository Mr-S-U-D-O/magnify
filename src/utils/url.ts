/**
 * URL normalization, eTLD+1 domain parsing (via `tldts`), and SSRF protection.
 * Rejects non-HTTP(S) schemes and private/loopback/link-local/metadata IP ranges
 * before any outbound `fetch()` or Playwright navigation occurs.
 */
import net from "node:net";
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

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true; // 0.0.0.0/8, 10.0.0.0/8, 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  return false;
}

function isPrivateOrReservedIpv6(rawIp: string): boolean {
  const ip = rawIp.replace(/^\[|\]$/g, "").toLowerCase();
  if (ip === "::1" || ip === "::") return true;
  if (ip.startsWith("fe80:") || ip.startsWith("fc") || ip.startsWith("fd")) return true;

  // Handle IPv4-mapped IPv6 addresses (dotted ::ffff:127.0.0.1 or Node URL hex ::ffff:7f00:1)
  if (ip.startsWith("::ffff:")) {
    const mapped = ip.slice("::ffff:".length);
    if (net.isIPv4(mapped)) return isPrivateOrReservedIpv4(mapped);
    const hexParts = mapped.split(":");
    if (hexParts.length === 2) {
      const hi = Number.parseInt(hexParts[0]!, 16);
      const lo = Number.parseInt(hexParts[1]!, 16);
      if (Number.isInteger(hi) && Number.isInteger(lo)) {
        const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isPrivateOrReservedIpv4(ipv4);
      }
    }
  }
  return false;
}

/**
 * Validates that a URL uses HTTP(S) and does not target localhost, private RFC-1918
 * networks, link-local / cloud metadata endpoints, or reserved IPv6 ranges.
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

  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    throw new UnsafeUrlError(`Blocked local/loopback hostname: "${host}"`);
  }

  const ipVersion = net.isIP(host);
  if (ipVersion === 4 && isPrivateOrReservedIpv4(host)) {
    throw new UnsafeUrlError(`Blocked private/reserved IPv4 address: "${host}"`);
  }
  if (ipVersion === 6 && isPrivateOrReservedIpv6(host)) {
    throw new UnsafeUrlError(`Blocked private/reserved IPv6 address: "${host}"`);
  }

  return parsed;
}

export type LookupAllFn = (
  hostname: string,
) => Promise<Array<{ address: string; family: number }>>;

const nodeLookupAll: LookupAllFn = async (hostname) => {
  const dns = await import("node:dns");
  return dns.promises.lookup(hostname, { all: true, verbatim: true });
};

let defaultLookup: LookupAllFn = nodeLookupAll;

/**
 * Overrides the DNS resolver used by `assertSafeResolvedUrl()` when no explicit
 * lookup is passed (tests, or a DoH resolver on runtimes without `node:dns`).
 * Pass `null` to restore the Node.js resolver.
 */
export function setDefaultDnsLookup(fn: LookupAllFn | null): void {
  defaultLookup = fn ?? nodeLookupAll;
}

/**
 * DNS-rebinding-safe variant of `assertSafePublicUrl()`: resolves every A/AAAA
 * record for the hostname and rejects the URL if ANY address is private,
 * loopback, link-local/metadata, CGNAT or IPv4-mapped private IPv6.
 * Unresolvable hostnames pass through (the request itself will fail).
 */
export async function assertSafeResolvedUrl(
  rawUrl: string,
  lookupFn?: LookupAllFn,
): Promise<URL> {
  const parsed = assertSafePublicUrl(rawUrl);
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (net.isIP(host)) return parsed;

  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await (lookupFn ?? defaultLookup)(host);
  } catch {
    return parsed;
  }

  for (const { address } of addresses) {
    const version = net.isIP(address);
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
