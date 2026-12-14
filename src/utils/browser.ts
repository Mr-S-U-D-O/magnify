import { chromium, type Browser, type BrowserContext } from "playwright";

const REALISTIC_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

let browserPromise: Promise<Browser> | null = null;
let shutdownHooksRegistered = false;
let activeContexts = 0;
let idleTimeoutMs = 60_000;
let idleTimer: ReturnType<typeof setTimeout> | null = null;

function clearIdleTimer(): void {
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function scheduleIdleClose(): void {
  clearIdleTimer();
  if (activeContexts > 0 || !browserPromise || idleTimeoutMs <= 0) return;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (activeContexts === 0) {
      void closeBrowser();
    }
  }, idleTimeoutMs);
  if (typeof idleTimer.unref === "function") {
    idleTimer.unref();
  }
}

export function getActiveBrowserContextCount(): number {
  return activeContexts;
}

export function isBrowserLaunched(): boolean {
  return browserPromise !== null;
}

export function setBrowserIdleTimeoutMs(ms: number): void {
  idleTimeoutMs = Math.max(0, ms);
  if (activeContexts === 0 && browserPromise) {
    scheduleIdleClose();
  }
}

async function getSharedBrowser(): Promise<Browser> {
  if (browserPromise) {
    try {
      const existing = await browserPromise;
      if (existing.isConnected()) {
        return existing;
      }
    } catch {
      // Previous launch failed — reset and relaunch
    }
    browserPromise = null;
  }

  const launching = chromium
    .launch({
      headless: true,
      args: [
        "--disable-blink-features=AutomationControlled",
        "--no-sandbox",
        "--disable-dev-shm-usage",
      ],
    })
    .then((browser) => {
      browser.on("disconnected", () => {
        if (browserPromise === launching) {
          browserPromise = null;
        }
        clearIdleTimer();
      });
      return browser;
    })
    .catch((err) => {
      if (browserPromise === launching) {
        browserPromise = null;
      }
      throw err;
    });

  browserPromise = launching;
  registerShutdownHooks();
  return launching;
}

function registerShutdownHooks(): void {
  if (shutdownHooksRegistered) return;
  shutdownHooksRegistered = true;

  const cleanup = () => {
    void closeBrowser();
  };
  process.once("SIGINT", cleanup);
  process.once("SIGTERM", cleanup);
}

/**
 * Executes `fn` inside an isolated Playwright `BrowserContext` backed by
 * the single shared `Browser` singleton, guaranteeing `context.close()`.
 */
export async function withIsolatedBrowserContext<T>(
  fn: (context: BrowserContext) => Promise<T>,
): Promise<T> {
  clearIdleTimer();
  activeContexts += 1;
  try {
    const browser = await getSharedBrowser();
    const context = await browser.newContext({
      userAgent: REALISTIC_USER_AGENT,
      viewport: { width: 1366, height: 768 },
      locale: "en-US",
      ignoreHTTPSErrors: false,
    });

    // Mask basic automation flag without bypassing CAPTCHAs
    await context.addInitScript(() => {
      Object.defineProperty(navigator, "webdriver", {
        get: () => undefined,
      });
    });

    try {
      return await fn(context);
    } finally {
      await context.close().catch(() => {});
    }
  } finally {
    activeContexts = Math.max(0, activeContexts - 1);
    scheduleIdleClose();
  }
}

/**
 * Gracefully closes the shared Playwright browser instance.
 */
export async function closeBrowser(): Promise<void> {
  clearIdleTimer();
  if (!browserPromise) return;
  const pending = browserPromise;
  browserPromise = null;
  try {
    const browser = await pending;
    await browser.close();
  } catch {
    // Ignore close errors during shutdown
  }
}
