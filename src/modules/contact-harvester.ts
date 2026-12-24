import pLimit from "p-limit";
import { fetchWithSafeRedirects } from "../utils/http.js";

export type AuxiliaryPageBucket = "team" | "about" | "contact" | "popia";

export interface AuxiliaryContactTarget {
  url: string;
  bucket: AuxiliaryPageBucket;
}

export interface HarvestedAuxiliaryPage {
  url: string;
  html: string;
  bucket: AuxiliaryPageBucket;
}

const BUCKET_CANDIDATE_PATHS: Array<{ bucket: AuxiliaryPageBucket; paths: string[] }> = [
  {
    bucket: "team",
    paths: ["/team", "/our-team", "/leadership", "/management", "/people", "/directors"],
  },
  {
    bucket: "about",
    paths: ["/about", "/about-us", "/who-we-are", "/company", "/our-story"],
  },
  {
    bucket: "contact",
    paths: ["/contact", "/contact-us", "/get-in-touch"],
  },
  {
    bucket: "popia",
    paths: ["/privacy-policy", "/privacy", "/popia", "/paia", "/paia-manual", "/legal"],
  },
];

function normalizePathKey(rawUrlOrPath: string): string {
  try {
    const u = rawUrlOrPath.startsWith("http")
      ? new URL(rawUrlOrPath)
      : new URL(rawUrlOrPath, "https://example.com");
    return u.pathname.replace(/\/+$/, "").toLowerCase() || "/";
  } catch {
    return rawUrlOrPath.replace(/\/+$/, "").toLowerCase() || "/";
  }
}

/**
 * Selects up to 4 distinct high-yield URLs (max 1 per bucket: team, about, contact, popia)
 * not already captured by multiPageCrawl.
 */
export function selectAuxiliaryContactPages(
  origin: string,
  internalPaths: string[],
  alreadyCapturedUrls: string[],
): AuxiliaryContactTarget[] {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const capturedSet = new Set(alreadyCapturedUrls.map(normalizePathKey));
  const internalSet = new Set(internalPaths.map(normalizePathKey));
  const selected: AuxiliaryContactTarget[] = [];

  for (const group of BUCKET_CANDIDATE_PATHS) {
    // Prefer a path that actually appeared in navLinks / sitemap / crawl if available
    const discoveredPath = group.paths.find(
      (p) => internalSet.has(p) && !capturedSet.has(p),
    );
    const chosenPath =
      discoveredPath ?? group.paths.find((p) => !capturedSet.has(p));

    if (chosenPath) {
      capturedSet.add(chosenPath);
      selected.push({
        url: `${cleanOrigin}${chosenPath}`,
        bucket: group.bucket,
      });
    }
    if (selected.length >= 4) break;
  }

  return selected;
}

/**
 * Concurrently harvests up to 4 auxiliary pages (`pLimit(4)`, 5s timeout, SSRF-safe redirects),
 * cleanly skipping 404s/timeouts without aborting the audit.
 */
export async function harvestAuxiliaryContactHtml(
  targets: AuxiliaryContactTarget[],
  options?: {
    timeoutMs?: number;
    fetchHtmlFn?: (url: string, timeoutMs: number) => Promise<{ status: number; html: string }>;
  },
): Promise<HarvestedAuxiliaryPage[]> {
  const timeoutMs = options?.timeoutMs ?? 5_000;
  const limit = pLimit(4);

  const settled = await Promise.all(
    targets.slice(0, 4).map((t) =>
      limit(async (): Promise<HarvestedAuxiliaryPage | null> => {
        try {
          if (options?.fetchHtmlFn) {
            const res = await options.fetchHtmlFn(t.url, timeoutMs);
            if (res.status >= 400 || !res.html) return null;
            return { url: t.url, html: res.html, bucket: t.bucket };
          }

          const { response } = await fetchWithSafeRedirects(
            t.url,
            {
              method: "GET",
              headers: {
                "User-Agent":
                  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
                Accept: "text/html,application/xhtml+xml",
              },
            },
            timeoutMs,
          );
          if (!response.ok) return null;
          const ct = (response.headers.get("content-type") ?? "").toLowerCase();
          if (ct && !ct.includes("html") && !ct.includes("text/plain")) return null;
          const html = await response.text();
          if (!html) return null;
          return { url: t.url, html, bucket: t.bucket };
        } catch {
          return null;
        }
      }),
    ),
  );

  return settled.filter((item): item is HarvestedAuxiliaryPage => item !== null);
}
