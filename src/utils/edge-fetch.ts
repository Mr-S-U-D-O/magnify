/**
 * Edge-safe HTTP fetch & DNS-over-HTTPS (DoH) helpers.
 * Zero `node:*` or `cache.ts` imports so Cloudflare Workers and Node.js share this cleanly.
 */
import { assertSafePublicUrl, assertSafeRedirectTarget, assertSafeResolvedUrl } from "./url.js";

const MAX_REDIRECT_HOPS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function stripSensitiveHeadersOnCrossOrigin(
  headers: HeadersInit | undefined,
  fromOrigin: string,
  toOrigin: string,
): Headers {
  const out = new Headers(headers);
  if (fromOrigin !== toOrigin) {
    out.delete("authorization");
    out.delete("cookie");
  }
  return out;
}

/**
 * Edge-safe fetch with AbortController timeout and SSRF validation before the
 * request, across every manual redirect hop, and on the final `response.url`.
 */
export async function edgeFetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 10_000,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<Response> {
  const initialParsed = await assertSafeResolvedUrl(url);
  const callerRedirectMode = init.redirect;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let currentUrl = initialParsed.toString();
    let currentMethod = (init.method ?? "GET").toUpperCase();
    let currentBody = init.body;
    let currentHeaders = init.headers;

    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
      const response = await fetchFn(currentUrl, {
        ...init,
        method: currentMethod,
        body: currentBody,
        headers: currentHeaders,
        redirect: callerRedirectMode ?? "manual",
        signal: init.signal ?? controller.signal,
      });

      if (response.url) {
        await assertSafeResolvedUrl(response.url);
      }

      if (callerRedirectMode === "manual" || !REDIRECT_STATUSES.has(response.status)) {
        return response;
      }

      const location = response.headers.get("location");
      if (!location) {
        return response;
      }

      if (hop === MAX_REDIRECT_HOPS) {
        throw new Error(`Exceeded maximum redirect hops (${MAX_REDIRECT_HOPS})`);
      }

      const nextParsed = assertSafeRedirectTarget(location, currentUrl);
      await assertSafeResolvedUrl(nextParsed.toString());

      const prevOrigin = new URL(currentUrl).origin;
      currentHeaders = stripSensitiveHeadersOnCrossOrigin(
        currentHeaders,
        prevOrigin,
        nextParsed.origin,
      );

      if (
        response.status === 303 ||
        ((response.status === 301 || response.status === 302) &&
          currentMethod !== "GET" &&
          currentMethod !== "HEAD")
      ) {
        currentMethod = "GET";
        currentBody = undefined;
      }

      currentUrl = nextParsed.toString();
    }

    throw new Error("Unreachable redirect loop termination");
  } finally {
    clearTimeout(timer);
  }
}

export interface DohMxResult {
  ok: boolean;
  hasMx: boolean;
  records: string[];
  dnsStatus: number | null;
  reason?: string;
}

/**
 * Edge-safe Cloudflare DNS-over-HTTPS MX record lookup (zero `node:dns` or port-25 SMTP).
 */
export async function resolveMxOverDoh(
  domain: string,
  options: { timeoutMs?: number; fetchFn?: typeof fetch } = {},
): Promise<DohMxResult> {
  const cleanDomain = domain.trim().toLowerCase();
  if (!cleanDomain) {
    return { ok: false, hasMx: false, records: [], dnsStatus: null, reason: "Empty domain" };
  }

  const dohUrl = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(cleanDomain)}&type=MX`;
  try {
    assertSafePublicUrl(dohUrl);
    const res = await edgeFetchWithTimeout(
      dohUrl,
      { headers: { Accept: "application/dns-json" } },
      options.timeoutMs ?? 6_000,
      options.fetchFn ?? globalThis.fetch,
    );
    if (!res.ok) {
      return {
        ok: false,
        hasMx: false,
        records: [],
        dnsStatus: null,
        reason: `DoH HTTP ${res.status}`,
      };
    }

    const json = (await res.json()) as {
      Status?: number;
      Answer?: Array<{ data?: string }>;
    };
    const records = (json.Answer ?? [])
      .map((a) => (a.data ?? "").replace(/^"|"$/g, "").trim())
      .filter(Boolean);

    if (json.Status === 3 || records.length === 0) {
      return {
        ok: true,
        hasMx: false,
        records: [],
        dnsStatus: json.Status ?? 0,
        reason: "No MX records found",
      };
    }

    return {
      ok: true,
      hasMx: true,
      records,
      dnsStatus: json.Status ?? 0,
    };
  } catch (err) {
    return {
      ok: false,
      hasMx: false,
      records: [],
      dnsStatus: null,
      reason: err instanceof Error ? err.message : "DoH lookup failed",
    };
  }
}
