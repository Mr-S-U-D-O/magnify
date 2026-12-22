import pLimit from "p-limit";
import { createHash } from "node:crypto";
import type {
  ModuleResult,
  NormalizedTarget,
  SocialActivityData,
  SocialChannelPlatform,
  SocialChannelRecord,
  SocialChannelStatus,
} from "../types/audit.js";
import { TTL_72H_MS } from "../utils/cache.js";
import { fetchWithSafeRedirects, makeModuleResult, runWithCacheAndIsolation } from "../utils/http.js";
import { assertSafePublicUrl } from "../utils/url.js";

const SOURCE = "socialActivity";
const CHECK_TIMEOUT_MS = 6_000;

const PLATFORM_DOMAINS: Array<{ platform: SocialChannelPlatform; domains: string[] }> = [
  { platform: "Instagram", domains: ["instagram.com"] },
  { platform: "Facebook", domains: ["facebook.com"] },
  { platform: "LinkedIn", domains: ["linkedin.com"] },
  { platform: "TikTok", domains: ["tiktok.com"] },
  { platform: "YouTube", domains: ["youtube.com", "youtu.be"] },
  { platform: "X", domains: ["x.com", "twitter.com"] },
  { platform: "WhatsApp", domains: ["wa.me", "whatsapp.com"] },
];

const LOGIN_WALL_RE = /\/login\b|\/accounts\/login|\/authwall|\/checkpoint|\/challenge|\bsignin\b/i;

const CORE_CHANNELS: SocialChannelPlatform[] = [
  "Instagram",
  "Facebook",
  "LinkedIn",
  "TikTok",
  "YouTube",
];

export type SocialCheckResult = number | { status: number | null; finalUrl?: string } | null;

export interface SocialActivityOptions {
  bypassCache?: boolean;
  domSocialUrls?: string[];
  serpSocialUrls?: string[];
  /** Optional injectable checker for unit tests */
  checkUrlFn?: (url: string) => Promise<SocialCheckResult>;
}

export function detectSocialPlatform(urlStr: string): SocialChannelPlatform | null {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    for (const entry of PLATFORM_DOMAINS) {
      if (entry.domains.some((d) => host === d || host.endsWith(`.${d}`))) {
        return entry.platform;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function extractSocialHandle(urlStr: string, platform: SocialChannelPlatform): string | null {
  try {
    const u = new URL(urlStr);
    const segments = u.pathname.split("/").filter(Boolean);
    if (platform === "WhatsApp") {
      return segments[0] ?? u.searchParams.get("phone") ?? null;
    }
    if (segments.length === 0) return null;
    if (segments[0] === "company" || segments[0] === "in" || segments[0] === "channel" || segments[0] === "c") {
      return segments[1] ?? segments[0] ?? null;
    }
    return segments[0]!.replace(/^@/, "");
  } catch {
    return null;
  }
}

export function classifySocialHttpStatus(
  httpStatus: number | null,
  fromSerpOnly: boolean,
  finalUrl?: string,
): SocialChannelStatus {
  if (fromSerpOnly) return "found_in_serp_not_linked";
  if (finalUrl && LOGIN_WALL_RE.test(finalUrl)) return "linked_unverified";
  if (httpStatus === null) return "linked_unverified";
  if (httpStatus === 404 || httpStatus === 410) return "broken_link";
  if (httpStatus === 403 || httpStatus === 429 || httpStatus === 999) return "linked_unverified";
  if (httpStatus >= 200 && httpStatus < 400) return "linked_and_found";
  return "linked_unverified";
}

async function defaultCheckSocialUrl(
  urlStr: string,
): Promise<{ status: number | null; finalUrl?: string }> {
  try {
    assertSafePublicUrl(urlStr);
    const { response: res, finalUrl } = await fetchWithSafeRedirects(
      urlStr,
      {
        method: "HEAD",
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; MagnifyAuditBot/3.0)",
        },
      },
      CHECK_TIMEOUT_MS,
    );
    if (res.status === 405) {
      const { response: getRes, finalUrl: getFinalUrl } = await fetchWithSafeRedirects(
        urlStr,
        {
          method: "GET",
          headers: { "User-Agent": "Mozilla/5.0 (compatible; MagnifyAuditBot/3.0)" },
        },
        CHECK_TIMEOUT_MS,
      );
      return { status: getRes.status, finalUrl: getFinalUrl };
    }
    return { status: res.status, finalUrl };
  } catch {
    return { status: null };
  }
}

export async function analyzeSocialActivity(
  domSocialUrls: string[],
  serpSocialUrls: string[],
  checkUrlFn: (url: string) => Promise<SocialCheckResult> = defaultCheckSocialUrl,
): Promise<SocialActivityData> {
  const domByPlatform = new Map<SocialChannelPlatform, string>();
  const serpByPlatform = new Map<SocialChannelPlatform, string>();

  for (const raw of domSocialUrls) {
    const plat = detectSocialPlatform(raw);
    if (plat && !domByPlatform.has(plat)) {
      domByPlatform.set(plat, raw);
    }
  }
  for (const raw of serpSocialUrls) {
    const plat = detectSocialPlatform(raw);
    if (plat && !serpByPlatform.has(plat)) {
      serpByPlatform.set(plat, raw);
    }
  }

  const limit = pLimit(3);
  const allPlatforms: SocialChannelPlatform[] = [
    "Instagram",
    "Facebook",
    "LinkedIn",
    "TikTok",
    "YouTube",
    "X",
    "WhatsApp",
  ];

  const channels = await Promise.all(
    allPlatforms.map((platform) =>
      limit(async (): Promise<SocialChannelRecord> => {
        const domUrl = domByPlatform.get(platform);
        const serpUrl = serpByPlatform.get(platform);

        if (domUrl) {
          const checked =
            platform === "WhatsApp" ? { status: 200 } : await checkUrlFn(domUrl);
          const httpStatus =
            typeof checked === "number" || checked === null ? checked : checked.status;
          const finalUrl =
            typeof checked === "object" && checked !== null ? checked.finalUrl : undefined;
          const status = classifySocialHttpStatus(httpStatus, false, finalUrl);
          return {
            platform,
            status,
            url: domUrl,
            handle: extractSocialHandle(domUrl, platform),
            ...(httpStatus !== null ? { httpStatus } : {}),
          };
        }

        if (serpUrl) {
          return {
            platform,
            status: "found_in_serp_not_linked",
            url: serpUrl,
            handle: extractSocialHandle(serpUrl, platform),
          };
        }

        return {
          platform,
          status: "not_detected",
          url: null,
          handle: null,
        };
      }),
    ),
  );

  const activeChannelsCount = channels.filter(
    (c) =>
      c.status === "linked_and_found" ||
      c.status === "linked_unverified" ||
      c.status === "found_in_serp_not_linked",
  ).length;

  const missingCoreChannels = CORE_CHANNELS.filter((core) => {
    const rec = channels.find((c) => c.platform === core);
    return !rec || rec.status === "not_detected" || rec.status === "broken_link";
  });

  const brokenSocialLinks = channels
    .filter((c) => c.status === "broken_link" && c.url)
    .map((c) => c.url!);

  return {
    channels,
    activeChannelsCount,
    missingCoreChannels,
    brokenSocialLinks,
  };
}

export function buildSocialActivityCacheKey(
  target: NormalizedTarget,
  domSocialUrls: string[],
  serpSocialUrls: string[],
): string {
  const uniqueSorted = Array.from(
    new Set(
      [...domSocialUrls, ...serpSocialUrls]
        .map((u) => u.trim().toLowerCase())
        .filter(Boolean),
    ),
  ).sort();
  const digest = createHash("sha256")
    .update(uniqueSorted.join("\n"))
    .digest("hex")
    .slice(0, 16);
  return `${target.normalizedUrl}::${digest}`;
}

export async function runSocialActivity(
  target: NormalizedTarget,
  options: SocialActivityOptions = {},
): Promise<ModuleResult<SocialActivityData>> {
  const domUrls = options.domSocialUrls ?? [];
  const serpUrls = options.serpSocialUrls ?? [];
  const cacheKey = buildSocialActivityCacheKey(target, domUrls, serpUrls);

  return runWithCacheAndIsolation<SocialActivityData>(
    SOURCE,
    cacheKey,
    TTL_72H_MS,
    Boolean(options.bypassCache),
    async (startedAtMs) => {
      const data = await analyzeSocialActivity(domUrls, serpUrls, options.checkUrlFn);
      return makeModuleResult<SocialActivityData>(SOURCE, "ok", data, startedAtMs);
    },
  );
}
