import zlib from "node:zlib";
import { promisify } from "node:util";
import { XMLParser } from "fast-xml-parser";
import type {
  AiBotPolicy,
  ModuleResult,
  NormalizedTarget,
  SitemapAiReadinessData,
} from "../types/audit.js";
import { TTL_72H_MS } from "../utils/cache.js";
import { fetchWithTimeout, makeModuleResult, runWithCacheAndIsolation } from "../utils/http.js";
import { normalizeInternalPath } from "../utils/url.js";

const gunzip = promisify(zlib.gunzip);
const SOURCE = "sitemapAiReadiness";
const TOTAL_BUDGET_MS = 15_000;
const PER_FETCH_TIMEOUT_MS = 6_000;
const MAX_RECURSION_DEPTH = 2;
const MAX_URLS = 500;
const MAX_XML_BYTES = 2 * 1024 * 1024; // 2MB

const xmlParser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  // Disable XML entity expansion (XXE / billion-laughs defense)
  processEntities: false,
});

function parseRobotsTxt(content: string): {
  aiBotPolicy: AiBotPolicy;
  sitemapDirectives: string[];
} {
  const lines = content.split(/\r?\n/);
  const sitemapDirectives: string[] = [];

  const botRules: Record<string, { disallowedAll: boolean; seen: boolean }> = {
    gptbot: { disallowedAll: false, seen: false },
    "oai-searchbot": { disallowedAll: false, seen: false },
    "google-extended": { disallowedAll: false, seen: false },
    perplexitybot: { disallowedAll: false, seen: false },
    claudebot: { disallowedAll: false, seen: false },
    ccbot: { disallowedAll: false, seen: false },
  };

  let activeAgents: string[] = [];
  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) {
      activeAgents = [];
      continue;
    }

    const colonIdx = line.indexOf(":");
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const val = line.slice(colonIdx + 1).trim();

    if (key === "sitemap" && val) {
      sitemapDirectives.push(val);
    } else if (key === "user-agent") {
      activeAgents.push(val.toLowerCase());
      for (const agent of activeAgents) {
        if (botRules[agent]) botRules[agent]!.seen = true;
      }
    } else if (key === "disallow" && val === "/") {
      for (const agent of activeAgents) {
        if (botRules[agent]) botRules[agent]!.disallowedAll = true;
        if (agent === "*") {
          // Wildcard disallow applies unless explicitly overridden; mark unspecified bots cautiously
        }
      }
    }
  }

  const state = (botKey: string): "allowed" | "blocked" | "unspecified" => {
    const rule = botRules[botKey];
    if (!rule || !rule.seen) return "unspecified";
    return rule.disallowedAll ? "blocked" : "allowed";
  };

  const policy: AiBotPolicy = {
    gptBot: state("gptbot"),
    oaiSearchBot: state("oai-searchbot"),
    googleExtended: state("google-extended"),
    perplexityBot: state("perplexitybot"),
    claudeBot: state("claudebot"),
    ccBot: state("ccbot"),
    allBlockedCount: 0,
  };

  policy.allBlockedCount = [
    policy.gptBot,
    policy.oaiSearchBot,
    policy.googleExtended,
    policy.perplexityBot,
    policy.claudeBot,
    policy.ccBot,
  ].filter((s) => s === "blocked").length;

  return { aiBotPolicy: policy, sitemapDirectives };
}

async function fetchXmlText(url: string, deadlineMs: number): Promise<string | null> {
  const remaining = deadlineMs - Date.now();
  if (remaining <= 200) return null;

  const res = await fetchWithTimeout(
    url,
    { headers: { "User-Agent": "Magnify/2.0 (+sitemap-checker)" } },
    Math.min(PER_FETCH_TIMEOUT_MS, remaining),
  );
  if (!res.ok) return null;

  const contentLength = Number(res.headers.get("content-length") ?? "0");
  if (contentLength > MAX_XML_BYTES) return null;

  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength > MAX_XML_BYTES) return null;

  if (url.toLowerCase().endsWith(".gz") || (buf[0] === 0x1f && buf[1] === 0x8b)) {
    const decompressed = await gunzip(buf);
    return decompressed.slice(0, MAX_XML_BYTES).toString("utf-8");
  }
  return buf.toString("utf-8");
}

function toArray<T>(val: T | T[] | undefined): T[] {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

export async function runSitemapAiReadiness(
  target: NormalizedTarget,
  options: { bypassCache?: boolean } = {},
): Promise<ModuleResult<SitemapAiReadinessData>> {
  return runWithCacheAndIsolation<SitemapAiReadinessData>(
    SOURCE,
    target.origin,
    TTL_72H_MS,
    Boolean(options.bypassCache),
    async (startedAtMs) => {
      const deadlineMs = startedAtMs + TOTAL_BUDGET_MS;

      const [robotsRes, llmsRes] = await Promise.all([
        fetchWithTimeout(`${target.origin}/robots.txt`, {}, PER_FETCH_TIMEOUT_MS).catch(() => null),
        fetchWithTimeout(`${target.origin}/llms.txt`, {}, PER_FETCH_TIMEOUT_MS).catch(() => null),
      ]);

      const robotsTxtFound = Boolean(robotsRes && robotsRes.ok);
      const robotsBody = robotsTxtFound && robotsRes ? await robotsRes.text() : "";
      const hasLlmsTxt = Boolean(llmsRes && llmsRes.ok);

      const { aiBotPolicy, sitemapDirectives } = parseRobotsTxt(robotsBody);

      const candidateSitemaps = Array.from(
        new Set([
          ...sitemapDirectives,
          `${target.origin}/sitemap.xml`,
          `${target.origin}/sitemap_index.xml`,
        ]),
      );

      const visitedSitemaps = new Set<string>();
      const collectedPaths = new Set<string>();
      let newestLastmodMs = 0;
      let newestLastmod: string | null = null;
      let sitemapFound = false;

      async function walkSitemap(url: string, depth: number): Promise<void> {
        if (depth > MAX_RECURSION_DEPTH) return;
        if (collectedPaths.size >= MAX_URLS) return;
        if (Date.now() >= deadlineMs) return;
        if (visitedSitemaps.has(url)) return;
        visitedSitemaps.add(url);

        const xmlText = await fetchXmlText(url, deadlineMs).catch(() => null);
        if (!xmlText) return;

        let parsed: Record<string, unknown>;
        try {
          parsed = xmlParser.parse(xmlText) as Record<string, unknown>;
        } catch {
          return;
        }

        // Check sitemapindex
        const indexNode = parsed["sitemapindex"] as { sitemap?: unknown } | undefined;
        if (indexNode && indexNode.sitemap) {
          sitemapFound = true;
          const children = toArray(
            indexNode.sitemap as Array<{ loc?: string; lastmod?: string }>,
          );
          for (const child of children) {
            if (collectedPaths.size >= MAX_URLS || Date.now() >= deadlineMs) break;
            if (child.lastmod) {
              const ms = Date.parse(child.lastmod);
              if (Number.isFinite(ms) && ms > newestLastmodMs) {
                newestLastmodMs = ms;
                newestLastmod = new Date(ms).toISOString();
              }
            }
            if (typeof child.loc === "string" && child.loc.startsWith("http")) {
              await walkSitemap(child.loc, depth + 1);
            }
          }
        }

        // Check urlset
        const urlsetNode = parsed["urlset"] as { url?: unknown } | undefined;
        if (urlsetNode && urlsetNode.url) {
          sitemapFound = true;
          const entries = toArray(
            urlsetNode.url as Array<{ loc?: string; lastmod?: string }>,
          );
          for (const entry of entries) {
            if (collectedPaths.size >= MAX_URLS) break;
            if (typeof entry.loc === "string") {
              const p = normalizeInternalPath(
                entry.loc,
                target.origin,
                target.registrableDomain,
              );
              if (p) collectedPaths.add(p);
            }
            if (entry.lastmod) {
              const ms = Date.parse(entry.lastmod);
              if (Number.isFinite(ms) && ms > newestLastmodMs) {
                newestLastmodMs = ms;
                newestLastmod = new Date(ms).toISOString();
              }
            }
          }
        }
      }

      for (const smUrl of candidateSitemaps) {
        if (collectedPaths.size >= MAX_URLS || Date.now() >= deadlineMs) break;
        // If we already found a valid sitemap from robots.txt, skip redundant defaults unless empty
        if (sitemapFound && smUrl.endsWith("/sitemap_index.xml") && collectedPaths.size > 0) {
          continue;
        }
        await walkSitemap(smUrl, 0);
      }

      const daysSinceLastUpdate =
        newestLastmodMs > 0
          ? Math.max(0, Math.floor((Date.now() - newestLastmodMs) / (1000 * 60 * 60 * 24)))
          : null;

      const internalPaths = Array.from(collectedPaths);

      return makeModuleResult<SitemapAiReadinessData>(
        SOURCE,
        "ok",
        {
          robotsTxtFound,
          hasLlmsTxt,
          aiBotPolicy,
          sitemapFound,
          sitemapUrlsChecked: Array.from(visitedSitemaps),
          totalUrlsSampled: internalPaths.length,
          newestLastmod,
          daysSinceLastUpdate,
          internalPaths,
        },
        startedAtMs,
        { httpStatus: 200 },
      );
    },
  );
}
