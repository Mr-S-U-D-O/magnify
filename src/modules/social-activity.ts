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
import { fetchWithTimeout, makeModuleResult, runWithCacheAndIsolation } from "../utils/http.js";
import { assertSafePublicUrl } from "../utils/url.js";

const SOURCE = "socialActivity";
const CHECK_TIMEOUT_MS = 6_000;

const PLATFORM_PATTERNS: Array<{ platform: SocialChannelPlatform; re: RegExp }> = [
  { platform: "Instagram", re: /(?:^|\.)instagram\.com\//i },
  { platform: "Facebook", re: /(?:^|\.)facebook\.com\//i },
  { platform: "LinkedIn", re: /(?:^|\.)linkedin\.com\//i },
  { platform: "TikTok", re: /(?:^|\.)tiktok\.com\//i },
  { platform: "YouTube", re: /(?:^|\.)(?:youtube\.com|youtu\.be)\//i },
  { platform: "X", re: /(?:^|\.)(?:x\.com|twitter\.com)\//i },
  { platform: "WhatsApp", re: /(?:wa\.me\/|api\.whatsapp\.com|whatsapp\.com)/i },
];

const CORE_CHANNELS: SocialChannelPlatform[] = [
  "Instagram",
  "Facebook",
  "LinkedIn",
  "TikTok",
  "YouTube",
];

export interface SocialActivityOptions {
  bypassCache?: boolean;
  domSocialUrls?: string[];
  serpSocialUrls?: string[];
  /** Optional injectable checker for unit tests */
  checkUrlFn?: (url: string) => Promise<number | null>;
}

export function detectSocialPlatform(urlStr: string): SocialChannelPlatform | null {
  for (const p of PLATFORM_PATTERNS) {
    if (p.re.test(urlStr)) return p.platform;
  }
  return null;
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
): SocialChannelStatus {
  if (fromSerpOnly) return "found_in_serp_not_linked";
  if (httpStatus === null) return "linked_unverified";
  if (httpStatus === 404 || httpStatus === 410) return "broken_link";
  if (httpStatus === 403 || httpStatus === 429 || httpStatus === 999) return "linked_unverified";
  if (httpStatus >= 200 && httpStatus < 400) return "linked_and_found";
  return "linked_unverified";
}

async function defaultCheckSocialUrl(urlStr: string): Promise<number | null> {
  try {
    assertSafePublicUrl(urlStr);
    const res = await fetchWithTimeout(
      urlStr,
      {
        method: "HEAD",
        redirect: "follow",
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; MagnifyAuditBot/3.0)",
        },
      },
      CHECK_TIMEOUT_MS,
    );
    if (res.status === 405) {
      const getRes = await fetchWithTimeout(
        urlStr,
        {
          method: "GET",
          redirect: "follow",
          headers: { "User-Agent": "Mozilla/5.0 (compatible; MagnifyAuditBot/3.0)" },
        },
        CHECK_TIMEOUT_MS,
      );
      return getRes.status;
    }
    return res.status;
  } catch {
    return null;
  }
}

export async function analyzeSocialActivity(
  domSocialUrls: string[],
  serpSocialUrls: string[],
  checkUrlFn: (url: string) => Promise<number | null> = defaultCheckSocialUrl,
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
          const httpStatus =
            platform === "WhatsApp" ? 200 : await checkUrlFn(domUrl);
          const status = classifySocialHttpStatus(httpStatus, false);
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
