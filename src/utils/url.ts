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

/**
 * Normalizes a raw user-provided URL or domain into a canonical HTTPS URL,
 * origin, hostname, and eTLD+1 registrable domain via `tldts`.
 */
export function normalizeTargetUrl(rawInput: string): NormalizedTarget {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error("Target URL cannot be empty.");
  }

  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(withScheme);
  } catch {
    throw new Error(`Invalid URL: "${rawInput}"`);
  }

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

  // Strip trailing slash on root path only so origin + normalizedUrl stay clean
  const normalizedUrl =
    parsedUrl.pathname === "/" && !parsedUrl.search
      ? parsedUrl.origin
      : parsedUrl.toString();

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
 * if it belongs to the same registrable domain (or is relative). Returns null for external/non-http links.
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
