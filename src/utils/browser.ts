import { chromium, type Browser, type BrowserContext } from "playwright";

const REALISTIC_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

let browserPromise: Promise<Browser> | null = null;
let shutdownHooksRegistered = false;

async function getSharedBrowser(): Promise<Browser> {
  if (!browserPromise) {
    browserPromise = chromium.launch({
      headless: true,
      args: [
        "--disable-blink-features=AutomationControlled",
        "--no-sandbox",
        "--disable-dev-shm-usage",
      ],
    });
  }
  registerShutdownHooks();
  return browserPromise;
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
}

/**
 * Gracefully closes the shared Playwright browser instance.
 */
export async function closeBrowser(): Promise<void> {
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
