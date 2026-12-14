import { parse } from "tldts";
import { computeV3HealthScore } from "../scoring/health-score.js";
import { computeIcpFit, type IcpFitResult } from "../scoring/icp-fit.js";
import type {
  BrowserReconData,
  DnsHygieneData,
  MdnObservatoryData,
  ModuleResult,
  NormalizedTarget,
  PageSpeedData,
  RdapData,
  SitemapAiReadinessData,
  Stage1Modules,
  V3HealthScoreBreakdown,
} from "../types/audit.js";
import {
  DISPOSABLE_EMAIL_DOMAINS,
  discoverContactsFromHtml,
  EMAIL_SYNTAX_RE,
  type DiscoveredContact,
} from "../modules/contact-parser.js";
import { buildPageSpeedApiUrl, parsePsiStrategy, type PsiResponseJson } from "../modules/pagespeed-url.js";

const MAX_HOMEPAGE_BYTES = 256 * 1024;

export interface PrescreenOptions {
  fetchFn?: typeof fetch;
  pagespeedApiKey?: string;
  timeoutMs?: number;
}

export interface PrescreenAuditResult {
  tier: "prescreen";
  target: NormalizedTarget;
  v3HealthScore: V3HealthScoreBreakdown;
  icpFit: IcpFitResult;
  discoveredContacts: DiscoveredContact[];
  homepageBytesRead: number;
  modules: Stage1Modules;
  durationMs: number;
}

function normalizeEdgeUrl(rawUrl: string): NormalizedTarget {
  const trimmed = rawUrl.trim();
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const u = new URL(withScheme);
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new Error(`Unsupported protocol: ${u.protocol}`);
  }
  const host = u.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || /^(127\.|10\.|192\.168\.|169\.254\.)/.test(host)) {
    throw new Error(`Blocked local/private host: ${host}`);
  }
  const parsed = parse(host, { allowPrivateDomains: false });
  const registrableDomain = parsed.domain ?? host;
  return {
    rawInput: rawUrl,
    normalizedUrl: u.pathname === "/" && !u.search ? u.origin : u.toString(),
    origin: u.origin,
    hostname: host,
    registrableDomain,
  };
}

function makeRes<T>(
  source: string,
  status: ModuleResult<T>["status"],
  data: T | null,
  startedAtMs: number,
  reason?: string,
): ModuleResult<T> {
  return {
    source,
    status,
    data,
    fetchedAt: new Date().toISOString(),
    durationMs: Math.max(0, Date.now() - startedAtMs),
    fromCache: false,
    ...(reason ? { reason } : {}),
  };
}

async function readBoundedText(res: Response, maxBytes: number): Promise<{ text: string; bytesRead: number }> {
  if (!res.body) {
    const t = await res.text();
    const sliced = t.slice(0, maxBytes);
    return { text: sliced, bytesRead: Math.min(maxBytes, new TextEncoder().encode(sliced).byteLength) };
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    const remaining = maxBytes - total;
    const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
    chunks.push(slice);
    total += slice.byteLength;
    if (total >= maxBytes) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return { text: new TextDecoder("utf-8", { fatal: false }).decode(merged), bytesRead: total };
}

function scanLightHtml(html: string, target: NormalizedTarget): BrowserReconData {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1]!.replace(/\s+/g, " ").trim() : null;
  const metaMatch = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i);
  const metaDescription = metaMatch ? metaMatch[1]!.trim() : null;
  const h1Matches = Array.from(html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)).map((m) =>
    m[1]!.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim(),
  );
  const trackingPixels: string[] = [];
  if (/AW-\d+|googleadservices/i.test(html)) trackingPixels.push("Google Ads");
  if (/connect\.facebook\.net|fbq\(/i.test(html)) trackingPixels.push("Meta Pixel");
  if (/gtag\(|googletagmanager\.com/i.test(html)) trackingPixels.push("GA4 / GTM");
  const cmsAndStack: string[] = [];
  if (/cdn\.shopify\.com/i.test(html)) cmsAndStack.push("Shopify");
  if (/wp-content\//i.test(html)) cmsAndStack.push("WordPress");
  if (/_next\/static/i.test(html)) cmsAndStack.push("Next.js");

  return {
    httpStatus: 200,
    finalUrl: target.normalizedUrl,
    redirected: false,
    headers: {
      server: null,
      xPoweredBy: null,
      cfRay: null,
      xVercelId: null,
      strictTransportSecurity: null,
      contentSecurityPolicy: null,
    },
    cmsAndStack,
    trackingPixels,
    title,
    titleLength: title?.length ?? 0,
    metaDescription,
    metaDescriptionLength: metaDescription?.length ?? 0,
    canonicalUrl: null,
    h1: h1Matches,
    h1Count: h1Matches.length,
    h2Count: (html.match(/<h2\b/gi) ?? []).length,
    hasViewportMeta: /<meta[^>]+name=["']viewport["']/i.test(html),
    brokenAssetCount: 0,
    hasMixedContent: false,
    schemaTypes: /"@type"\s*:\s*"Product"/i.test(html) ? ["Product"] : [],
    navLinks: [],
    socialLinks: [],
    marketingSignals: [],
  };
}

/**
 * Edge-safe Tier-A Prescreen Audit (~5-10s, 0 Playwright, 0 SERP calls, <10ms CPU).
 * Runs DNS DoH, MDN Observatory, RDAP, bounded <256KB homepage scan, /robots.txt + /llms.txt,
 * and mobile PageSpeed Insights with `fields=` projection.
 */
export async function runPrescreenAudit(
  rawUrl: string,
  options: PrescreenOptions = {},
): Promise<PrescreenAuditResult> {
  const startedAtMs = Date.now();
  const target = normalizeEdgeUrl(rawUrl);
  const fetchFn = options.fetchFn ?? globalThis.fetch;

  const [homeRes, psiRes, dnsRes, mdnRes, rdapRes, robotsRes, llmsRes] = await Promise.all([
    fetchFn(target.normalizedUrl, { redirect: "follow" }).catch(() => null),
    fetchFn(
      buildPageSpeedApiUrl(target.normalizedUrl, "mobile", {
        apiKey: options.pagespeedApiKey,
        leanFieldsProjection: true,
      }),
    ).catch(() => null),
    Promise.all([
      fetchFn(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(target.registrableDomain)}&type=MX`, {
        headers: { Accept: "application/dns-json" },
      }).catch(() => null),
      fetchFn(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(target.registrableDomain)}&type=TXT`, {
        headers: { Accept: "application/dns-json" },
      }).catch(() => null),
      fetchFn(`https://cloudflare-dns.com/dns-query?name=_dmarc.${encodeURIComponent(target.registrableDomain)}&type=TXT`, {
        headers: { Accept: "application/dns-json" },
      }).catch(() => null),
    ]),
    fetchFn(`https://observatory-api.mdn.mozilla.net/api/v2/scan?host=${encodeURIComponent(target.hostname)}`, {
      method: "POST",
      headers: { Accept: "application/json" },
    }).catch(() => null),
    fetchFn(`https://rdap.org/domain/${encodeURIComponent(target.registrableDomain)}`).catch(() => null),
    fetchFn(`${target.origin}/robots.txt`).catch(() => null),
    fetchFn(`${target.origin}/llms.txt`).catch(() => null),
  ]);

  let homepageBytesRead = 0;
  let browserRecon: ModuleResult<BrowserReconData>;
  let discoveredContacts: DiscoveredContact[] = [];

  if (!homeRes || !homeRes.ok) {
    browserRecon = makeRes<BrowserReconData>(
      "browserRecon",
      "error",
      null,
      startedAtMs,
      `HTTP ${homeRes?.status ?? "fetch_failed"}`,
    );
  } else {
    const { text: html, bytesRead } = await readBoundedText(homeRes, MAX_HOMEPAGE_BYTES);
    homepageBytesRead = bytesRead;
    const brData = scanLightHtml(html, target);
    brData.httpStatus = homeRes.status;
    browserRecon = makeRes("browserRecon", "ok", brData, startedAtMs);
    discoveredContacts = discoverContactsFromHtml(html, target.normalizedUrl, target.registrableDomain);
  }

  let pagespeed: ModuleResult<PageSpeedData>;
  if (psiRes && psiRes.ok) {
    const json = (await psiRes.json()) as PsiResponseJson;
    pagespeed = makeRes<PageSpeedData>("pagespeed", "ok", { mobile: parsePsiStrategy("mobile", json), desktop: null }, startedAtMs);
  } else {
    pagespeed = makeRes<PageSpeedData>("pagespeed", "skipped", null, startedAtMs, `PSI HTTP ${psiRes?.status ?? "unavailable"}`);
  }

  const [mxRes, txtRes, dmarcRes] = dnsRes;
  const mxJson = mxRes?.ok ? ((await mxRes.json()) as { Answer?: Array<{ data?: string }> }) : null;
  const txtJson = txtRes?.ok ? ((await txtRes.json()) as { Answer?: Array<{ data?: string }> }) : null;
  const dmarcJson = dmarcRes?.ok ? ((await dmarcRes.json()) as { Answer?: Array<{ data?: string }> }) : null;

  const mxRecords = (mxJson?.Answer ?? []).map((a) => a.data ?? "").filter(Boolean);
  const spfRecord = (txtJson?.Answer ?? []).map((a) => a.data ?? "").find((t) => /v=spf1/i.test(t)) ?? null;
  const dmarcRecord = (dmarcJson?.Answer ?? []).map((a) => a.data ?? "").find((t) => /v=DMARC1/i.test(t)) ?? null;
  const dmarcStatus: DnsHygieneData["dmarcStatus"] = !dmarcRecord
    ? "missing"
    : /p=(quarantine|reject)/i.test(dmarcRecord)
      ? "enforced"
      : "monitoring_only";

  const dnsHygiene = makeRes<DnsHygieneData>(
    "dnsHygiene",
    "ok",
    {
      mxRecords,
      emailHost: mxRecords.some((m) => /google|aspmx/i.test(m)) ? "Google Workspace" : mxRecords.length > 0 ? "cPanel/Custom" : "None",
      spfStatus: spfRecord ? "valid" : "missing",
      spfRecord,
      dmarcStatus,
      dmarcRecord,
      recommendedDmarcRecord: `v=DMARC1; p=none; rua=mailto:dmarc@${target.registrableDomain}`,
      nameservers: [],
    },
    startedAtMs,
  );

  // Mark extracted contacts using the MX check we already ran for the target domain
  for (const c of discoveredContacts) {
    const dom = c.email.split("@")[1] ?? "";
    if (!EMAIL_SYNTAX_RE.test(c.email) || DISPOSABLE_EMAIL_DOMAINS.has(dom)) {
      c.verificationStatus = "invalid";
    } else if (dom === target.registrableDomain && mxRecords.length > 0) {
      c.verificationStatus = "syntax_mx_ok";
      c.verificationProvider = "dns_doh_mx";
    }
  }
  const firstValid = discoveredContacts.find((c) => c.verificationStatus === "syntax_mx_ok");
  if (firstValid) firstValid.isPrimary = true;

  let mdnObservatory: ModuleResult<MdnObservatoryData>;
  if (mdnRes?.ok) {
    const mj = (await mdnRes.json()) as { grade?: string; score?: number; tests_passed?: number; tests_failed?: number; tests_quantity?: number };
    mdnObservatory = mj.grade
      ? makeRes<MdnObservatoryData>("mdnObservatory", "ok", {
          grade: mj.grade,
          score: mj.score ?? 0,
          testsPassed: mj.tests_passed ?? 0,
          testsFailed: mj.tests_failed ?? 0,
          testsQuantity: mj.tests_quantity ?? 0,
          failedHeaders: [],
        }, startedAtMs)
      : makeRes<MdnObservatoryData>("mdnObservatory", "error", null, startedAtMs);
  } else {
    mdnObservatory = makeRes<MdnObservatoryData>("mdnObservatory", "skipped", null, startedAtMs);
  }

  let rdap: ModuleResult<RdapData>;
  if (rdapRes?.ok) {
    const rj = (await rdapRes.json()) as { events?: Array<{ eventAction?: string; eventDate?: string }> };
    const regDate = rj.events?.find((e) => e.eventAction === "registration")?.eventDate ?? null;
    const ageYears = regDate ? Number(((Date.now() - Date.parse(regDate)) / (365.25 * 86_400_000)).toFixed(2)) : null;
    rdap = makeRes<RdapData>("rdap", "ok", { registeredAt: regDate, expiresAt: null, domainAgeYears: ageYears, registrar: null }, startedAtMs);
  } else {
    rdap = makeRes<RdapData>("rdap", "insufficient_data", null, startedAtMs);
  }

  const hasLlmsTxt = Boolean(llmsRes?.ok);
  const sitemapAiReadiness = makeRes<SitemapAiReadinessData>(
    "sitemapAiReadiness",
    "ok",
    {
      robotsTxtFound: Boolean(robotsRes?.ok),
      hasLlmsTxt,
      sitemapFound: false,
      sitemapUrlsChecked: [],
      totalUrlsSampled: 0,
      internalPaths: [],
      newestLastmod: null,
      daysSinceLastUpdate: null,
      aiBotPolicy: {
        gptBot: "unspecified",
        oaiSearchBot: "unspecified",
        googleExtended: "unspecified",
        perplexityBot: "unspecified",
        claudeBot: "unspecified",
        ccBot: "unspecified",
        allBlockedCount: 0,
      },
    },
    startedAtMs,
  );

  const skip = <T>(s: string) => makeRes<T>(s, "skipped", null, startedAtMs);
  const modules: Stage1Modules = {
    browserRecon,
    pagespeed,
    crux: skip("crux"),
    dnsHygiene,
    mdnObservatory,
    openPageRank: skip("openPageRank"),
    tranco: skip("tranco"),
    rdap,
    crtSubdomains: skip("crtSubdomains"),
    sitemapAiReadiness,
  };

  const v3HealthScore = computeV3HealthScore({ modules });
  const icpFit = computeIcpFit({ modules, v3HealthScore });

  return {
    tier: "prescreen",
    target,
    v3HealthScore,
    icpFit,
    discoveredContacts,
    homepageBytesRead,
    modules,
    durationMs: Math.max(0, Date.now() - startedAtMs),
  };
}
