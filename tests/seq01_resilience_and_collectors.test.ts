/**
 * Sequence 01 — Security (DNS SSRF), Browser Crash/Idle Resilience & Collector Accuracy Fixes.
 * See docs/IMPLEMENTATION_PLAN.md (Sequence 01) and ADR-027.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildSocialActivityCacheKey } from "../src/modules/social-activity.js";
import { WAYBACK_TIMEOUT_MS } from "../src/modules/wayback-history.js";
import {
  deriveMissingSecurityHeaders,
  runMdnObservatory,
} from "../src/modules/mdn-observatory.js";
import { fetchOpenPageRank } from "../src/modules/open-pagerank.js";
import {
  closeBrowser,
  getActiveBrowserContextCount,
  isBrowserLaunched,
  setBrowserIdleTimeoutMs,
  withIsolatedBrowserContext,
} from "../src/utils/browser.js";
import { fetchWithTimeout, makeModuleResult, runWithCacheAndIsolation } from "../src/utils/http.js";
import {
  assertSafeResolvedUrl,
  setDefaultDnsLookup,
  UnsafeUrlError,
  type LookupAllFn,
} from "../src/utils/url.js";
import type { NormalizedTarget } from "../src/types/audit.js";

function fakeLookup(map: Record<string, string[]>): LookupAllFn {
  return async (hostname: string) => {
    const ips = map[hostname];
    if (!ips) throw Object.assign(new Error(`ENOTFOUND ${hostname}`), { code: "ENOTFOUND" });
    return ips.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  };
}

function target(host: string): NormalizedTarget {
  return {
    rawInput: `https://${host}`,
    normalizedUrl: `https://${host}`,
    origin: `https://${host}`,
    hostname: host,
    registrableDomain: host,
  };
}

describe("Seq01 — DNS-resolved SSRF protection", () => {
  afterEach(() => setDefaultDnsLookup(null));

  it("blocks public hostnames resolving to loopback, metadata, private and IPv4-mapped IPv6", async () => {
    const lookup = fakeLookup({
      "rebind-loopback.example": ["127.0.0.1"],
      "rebind-metadata.example": ["169.254.169.254"],
      "rebind-mapped.example": ["::ffff:10.0.0.1"],
      "rebind-mixed.example": ["93.184.216.34", "192.168.1.10"],
      "rebind-cgnat.example": ["100.64.1.1"],
    });
    for (const host of Object.keys({
      "rebind-loopback.example": 1,
      "rebind-metadata.example": 1,
      "rebind-mapped.example": 1,
      "rebind-mixed.example": 1,
      "rebind-cgnat.example": 1,
    })) {
      await expect(assertSafeResolvedUrl(`https://${host}/`, lookup)).rejects.toBeInstanceOf(
        UnsafeUrlError,
      );
    }
  });

  it("allows hostnames resolving only to public IPs and lets unresolvable hosts fail naturally later", async () => {
    const lookup = fakeLookup({ "public.example": ["93.184.216.34", "2606:2800:220:1::1"] });
    const ok = await assertSafeResolvedUrl("https://public.example/path", lookup);
    expect(ok.hostname).toBe("public.example");
    const unresolved = await assertSafeResolvedUrl("https://does-not-resolve.example/", lookup);
    expect(unresolved.hostname).toBe("does-not-resolve.example");
  });

  it("still rejects literal private IPs and non-http schemes without DNS", async () => {
    await expect(assertSafeResolvedUrl("http://10.0.0.5/", fakeLookup({}))).rejects.toBeInstanceOf(
      UnsafeUrlError,
    );
    await expect(assertSafeResolvedUrl("file:///etc/passwd", fakeLookup({}))).rejects.toBeInstanceOf(
      UnsafeUrlError,
    );
  });

  it("fetchWithTimeout refuses to fetch a hostname that resolves to a private IP", async () => {
    setDefaultDnsLookup(fakeLookup({ "rebind-fetch.example": ["127.0.0.1"] }));
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await expect(fetchWithTimeout("https://rebind-fetch.example/", {}, 1000)).rejects.toBeInstanceOf(
      UnsafeUrlError,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("Seq01 — Playwright browser crash recovery & idle close", () => {
  afterAll(async () => {
    setBrowserIdleTimeoutMs(60_000);
    await closeBrowser();
  });

  it("relaunches Chromium after the shared browser crashes or disconnects", async () => {
    await withIsolatedBrowserContext(async (ctx) => {
      expect(getActiveBrowserContextCount()).toBe(1);
      await ctx.browser()?.close(); // simulate crash
    });
    expect(getActiveBrowserContextCount()).toBe(0);
    const title = await withIsolatedBrowserContext(async (ctx) => {
      const page = await ctx.newPage();
      await page.setContent("<title>alive</title>");
      return page.title();
    });
    expect(title).toBe("alive");
  }, 60_000);

  it("closes the idle browser after the idle timeout when no contexts are active", async () => {
    setBrowserIdleTimeoutMs(150);
    await withIsolatedBrowserContext(async () => undefined);
    expect(isBrowserLaunched()).toBe(true);
    await new Promise((r) => setTimeout(r, 600));
    expect(isBrowserLaunched()).toBe(false);
  }, 60_000);
});

describe("Seq01 — MDN Observatory failedHeaders", () => {
  beforeEach(() => setDefaultDnsLookup(async () => [{ address: "93.184.216.34", family: 4 }]));
  afterEach(() => {
    setDefaultDnsLookup(null);
    vi.restoreAllMocks();
  });

  it("derives missing security headers from response headers", () => {
    const missing = deriveMissingSecurityHeaders({
      "content-type": "text/html",
      "x-content-type-options": "nosniff",
    });
    expect(missing).toEqual(
      expect.arrayContaining([
        "content-security-policy",
        "strict-transport-security",
        "x-frame-options",
        "referrer-policy",
      ]),
    );
    expect(missing).not.toContain("x-content-type-options");
    // CSP frame-ancestors satisfies clickjacking protection
    expect(
      deriveMissingSecurityHeaders({ "content-security-policy": "frame-ancestors 'self'" }),
    ).not.toContain("x-frame-options");
  });

  it("populates non-empty failedHeaders when the grade has failed tests", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("observatory-api.mdn.mozilla.net")) {
        return new Response(
          JSON.stringify({ grade: "D", score: 30, tests_passed: 6, tests_failed: 4, tests_quantity: 10 }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("<html></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    });
    const res = await runMdnObservatory(target("seq01-mdn-test.example"), { bypassCache: true });
    expect(res.status).toBe("ok");
    expect(res.data?.failedHeaders.length).toBeGreaterThan(0);
    expect(res.data?.failedHeaders).toContain("content-security-policy");
  });
});

describe("Seq01 — social-activity cache key", () => {
  it("differs for same-length but different URL sets and ignores ordering", () => {
    const t = target("acme.example");
    const a = buildSocialActivityCacheKey(t, ["https://facebook.com/acme"], ["https://instagram.com/acme"]);
    const b = buildSocialActivityCacheKey(t, ["https://facebook.com/other"], ["https://instagram.com/acme"]);
    const c = buildSocialActivityCacheKey(
      t,
      ["https://instagram.com/acme"],
      ["https://facebook.com/acme"],
    );
    expect(a).not.toBe(b);
    expect(a).toBe(c);
  });
});

describe("Seq01 — Wayback timeout", () => {
  it("caps the CDX timeout at 8 seconds", () => {
    expect(WAYBACK_TIMEOUT_MS).toBe(8_000);
  });
});

describe("Seq01 — Open PageRank dynamic-IP 403 skip", () => {
  const savedEnv = { ...process.env };
  beforeEach(() => setDefaultDnsLookup(async () => [{ address: "93.184.216.34", family: 4 }]));
  afterEach(() => {
    process.env = { ...savedEnv };
    setDefaultDnsLookup(null);
    vi.restoreAllMocks();
  });

  it("maps 403 IP-mismatch to skipped on GitHub Actions / dynamic-IP runners", async () => {
    process.env["OPEN_PAGERANK_API_KEY"] = "opr_live_testkey123";
    process.env["GITHUB_ACTIONS"] = "true";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("forbidden", { status: 403 }));
    const res = await fetchOpenPageRank(["seq01-opr-test.example"], { bypassCache: true });
    expect(res.status).toBe("skipped");
  });

  it("keeps 403 as an error on a local residential run", async () => {
    process.env["OPEN_PAGERANK_API_KEY"] = "opr_live_testkey123";
    delete process.env["GITHUB_ACTIONS"];
    delete process.env["MAGNIFY_DYNAMIC_IP"];
    delete process.env["CLOUDFLARE_WORKERS"];
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("forbidden", { status: 403 }));
    const res = await fetchOpenPageRank(["seq01-opr-test.example"], { bypassCache: true });
    expect(res.status).toBe("error");
  });
});

describe("Seq01 — Cache isolation & bypassCache disk write guard (R5-07)", () => {
  const savedCacheDir = process.env["MAGNIFY_CACHE_DIR"];
  let tmpCacheDir: string | null = null;

  afterEach(() => {
    if (savedCacheDir === undefined) delete process.env["MAGNIFY_CACHE_DIR"];
    else process.env["MAGNIFY_CACHE_DIR"] = savedCacheDir;
    if (tmpCacheDir) {
      fs.rmSync(tmpCacheDir, { recursive: true, force: true });
      tmpCacheDir = null;
    }
  });

  it("does not write to disk cache when bypassCache is true, and respects MAGNIFY_CACHE_DIR when false", async () => {
    tmpCacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "magnify-cache-test-"));
    process.env["MAGNIFY_CACHE_DIR"] = tmpCacheDir;

    const bypassRes = await runWithCacheAndIsolation(
      "test-source",
      "key-bypass",
      60_000,
      true,
      async (startedAtMs) => makeModuleResult("test-source", "ok", { v: 1 }, startedAtMs),
    );
    expect(bypassRes.status).toBe("ok");
    expect(fs.readdirSync(tmpCacheDir)).toEqual([]);

    const cachedRes = await runWithCacheAndIsolation(
      "test-source",
      "key-write",
      60_000,
      false,
      async (startedAtMs) => makeModuleResult("test-source", "ok", { v: 2 }, startedAtMs),
    );
    expect(cachedRes.status).toBe("ok");
    expect(fs.readdirSync(tmpCacheDir)).toContain("test-source");
  });
});
