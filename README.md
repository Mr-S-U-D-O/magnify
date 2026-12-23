# Magnify (V4.0)

**Magnify** is a `$0/month` local South African service-business digital intelligence & 2-step Gmail outreach platform. It audits real business websites using free tools, benchmarks true local competitors, compiles a **2-page Executive Snapshot Brief PDF** and a **custom dynamic Micropage (`/r/:slug`)**, and manages a strictly drafts-only 2-step Gmail outreach workflow on **Cloudflare Workers Free (D1 + R2)** and **GitHub Actions** / local residential runners.

## Core V4 Workflow (2-Step Outreach)
1. **URL In -> Real Numbers & Local Competitors:** Enter a prospect URL (or paste/upload a CSV) in `#/sheet`. Magnify runs Playwright DOM/UX/CRO/accessibility (`@axe-core/playwright`), desktop/mobile visual captures, multi-page crawl, Google PageSpeed Insights v5, CrUX, DNS/DMARC/SPF, MDN Observatory, Open PageRank, RDAP, Sitemap/`llms.txt` AI readiness, Google/Bing SERP competitor verification, Brand Reputation/GBP reviews, Social channels, Paid Ad signals, and Wayback history.
2. **Email 1 (`email1_brief`):** Plain-text intro summarizing 1–2 verified local numbers with the **2-page Executive Brief PDF attached** to the Gmail draft (drafts-only — Magnify never auto-sends emails).
3. **Reply Detection:** Gmail inbox sync (`*/5 * * * *` Worker Cron or manual **Sync Gmail**) detects prospect replies, bounces, and sent confirmations.
4. **Email 2 (`email2_micropage`):** Same-thread Gmail reply draft containing the prospect's custom dynamic **Micropage (`/r/:slug`)** with interactive quick-win fixes, competitor breakdown, and Tally qualification CTA.

---

## 1. Local Setup

Requires **Node.js >= 22.5.0** (for unflagged `node:sqlite`).

```bash
npm install
npx playwright install chromium
cp .env.example .env
```

Fill in your free-tier keys in `.env` (see `.env.example` for full details):
- `GEMINI_API_KEY` (`GEMINI_MODEL=gemini-3.5-flash-lite`)
- `GOOGLE_PAGESPEED_API_KEY`
- `SERPER_API_KEY` (and optional `BRIGHTDATA_API_KEY` + `BRIGHTDATA_SERP_ZONE`, `SERP_PROVIDER`)
- `OPEN_PAGERANK_API_KEY`

---

## 2. NPM Scripts

| Script | Purpose |
|---|---|
| `npm run audit` | Run a single CLI audit (`tsx src/cli.ts <url>`) |
| `npm run ui` | Start local Node Hono dashboard (`http://127.0.0.1:3000`) |
| `npm run typecheck` | Run strict TypeScript check (`tsc --noEmit`) |
| `npm test` | Run Vitest suite (isolated to `:memory:` & `os.tmpdir()`) |
| `npm run preflight` | Verify `wrangler.jsonc`, Worker bundle purity (< 3 MB Free limit), drafts-only invariant, and D1 migrations |
| `npm run preflight:deploy` | Strict deploy gate (also fails if `wrangler.jsonc` still has `REPLACE_WITH_D1_DATABASE_ID`) |
| `npm run worker:poll` | Run local residential runner poller (`src/runner/poll-local.ts`) |
| `npm run worker:dev` | Start local Wrangler Worker dev server |
| `npm run worker:deploy` | Deploy Cloudflare Worker control plane |
| `npm run db:migrate:local` | Apply D1 migrations locally |
| `npm run db:migrate:remote` | Apply D1 migrations to remote Cloudflare D1 |

---

## 3. Cloudflare Workers Free Deployment

1. **Create D1 database & R2 bucket:**
   ```bash
   npx wrangler d1 create magnify-outreach-db
   npx wrangler r2 bucket create magnify-outreach-artifacts
   ```
   Copy the returned `database_id` into `wrangler.jsonc` (replacing `REPLACE_WITH_D1_DATABASE_ID`).
2. **Apply D1 migrations:**
   ```bash
   npm run db:migrate:remote
   ```
3. **Configure Worker secrets:**
   ```bash
   npx wrangler secret put OPERATOR_EMAIL
   npx wrangler secret put SESSION_HMAC_SECRET
   npx wrangler secret put TOKEN_ENCRYPTION_KEY
   npx wrangler secret put RUNNER_CALLBACK_SECRET
   npx wrangler secret put GOOGLE_OAUTH_CLIENT_ID
   npx wrangler secret put GOOGLE_OAUTH_CLIENT_SECRET
   npx wrangler secret put GEMINI_API_KEY
   npx wrangler secret put GH_DISPATCH_PAT
   npx wrangler secret put GH_REPO_OWNER
   npx wrangler secret put GH_REPO_NAME
   ```
   In Google Cloud Console OAuth2 credentials, register both:
   - `https://<your-worker-subdomain>.workers.dev/auth/google/callback`
   - `https://<your-worker-subdomain>.workers.dev/api/oauth/gmail/callback`
4. **Configure GitHub Actions repository secrets** (for `.github/workflows/run-audit.yml`):
   - `MAGNIFY_CONTROL_PLANE_URL`, `RUNNER_CALLBACK_SECRET`, `GEMINI_API_KEY`, `GOOGLE_PAGESPEED_API_KEY`, `SERPER_API_KEY`, `OPEN_PAGERANK_API_KEY` (and optional `BRIGHTDATA_API_KEY`, `BRIGHTDATA_SERP_ZONE`).
5. **Verify & deploy:**
   ```bash
   npm run preflight:deploy
   npm run worker:deploy
   ```
