# Magnify (V3.0)

**Magnify** is a `$0/month` recurring-cost, local-first digital intelligence & client-reporting engine that analyzes 18 live signals (SEO, Speed, UX/CRO, Brand, Social, Paid Ads, Wayback History, and Competitor Visibility) and compiles **two client-facing A4 PDFs**: a **2-Page Executive Snapshot Brief** (`<domain>-executive-brief.pdf`) and an **8-Page Full Strategic Growth Dossier** (`<domain>-full-dossier.pdf`).

## Features
- **18-Module $0 Deep Intelligence Engine:** Playwright DOM + `@axe-core/playwright` WCAG 2.1 AA + desktop/mobile annotated screenshots & element crops (`./output/<id>-assets/`), 6–8 page commercial site crawl, Google PageSpeed Insights v5, CrUX 6-month field vitals, Cloudflare DoH (MX, SPF, DMARC), MDN Observatory v2, Open PageRank, Tranco, RDAP, `crt.sh`, Sitemap/`llms.txt`/AI Bot Readiness, Brand SERP & GBP Reviews + People Also Ask, Social Channel & Link Health, Paid Ad Pixels & Leak Detection, and Wayback Machine CDX History.
- **6-Pillar Client Scoring & Strategic Decision Engine:** Scores businesses across 6 client-facing pillars with dynamic weight re-normalization, classifies a Strategic Archetype, and generates a prioritized 30-60-90 Day Impact/Effort roadmap.
- **7 Native Vector SVG Diagrams & Dual Client-Facing PDFs:** Renders Radar, LCP Waterfall, Friction Funnel, Review/Authority Comparison Bars, Wayback Timeline, Site-Gap Architecture Map, and 2×2 Impact/Effort Matrix inside Playwright's offline network sandbox.
- **Configurable Agency Branding:** Customize Agency Name, Tagline, Website, Email, Phone, Accent/Primary Colors, Logo (`<= 250 KB`), and CTA copy via `./data/branding.json` or `.env`.
- **Magnify V3.1 Command Center UI (`http://127.0.0.1:3000`):** 6-tab Audit Workspace, Agency Branding Studio (`#/settings`), persistent form drafts, global live job pill, crash-safe batch queue, monthly free-quota tracker, and [Anti-Slop Craft Rules](docs/CRAFT_RULES.md).

---

## 1. Setup

Requires **Node.js 22+** (tested on Node `v24.20.0`).

```bash
npm install
npx playwright install chromium
cp .env.example .env
```

Fill in your free-tier API keys in `.env` (see comments in `.env.example` for signup links):
- `GOOGLE_PAGESPEED_API_KEY` — Google PageSpeed Insights v5 & CrUX API
- `GEMINI_API_KEY` — Google AI Studio (`GEMINI_MODEL=gemini-3.5-flash-lite`)
- `BRIGHTDATA_API_KEY` + `BRIGHTDATA_SERP_ZONE` — Primary Google & Bing SERP API
- `SERPER_API_KEY` — Automatic Google SERP fallback
- `OPEN_PAGERANK_API_KEY` — Keywords Everywhere Open Page Rank v1 (`https://keywordseverywhere.com/openpagerank`, `opr_live_...` key; free tier is bound to a single public IPv4 address)

*(Note: Magnify degrades gracefully if any optional key is unset, dynamically re-normalizing Health Score weights without false `0` penalties.)*

---

## 2. Launch the Local Review-Gate Web UI

```bash
npm run ui
```

Open **`http://127.0.0.1:3000`** in your browser to:
- Run single business audits with live stage-by-stage SSE progress
- Upload Outscraper/lead CSVs or paste `url, keyword, city` batches (sequential queue)
- Swap & permanently block junk directories from the Competitor Gate in 1 click
- Edit headlines, verdicts, and DIY fixes inline with live character meters and instant ~1.5s PDF recompilation
- Preview and download the final 2-page A4 PDF

---

## 3. CLI Usage

```bash
# Full end-to-end competitive audit + 2-page A4 PDF
npm run audit -- --url="https://macramos.co.za" --keyword="plumber" --city="Johannesburg" --country="za"

# Fast Stage 4 re-synthesis / PDF re-render from existing JSON (deterministic offline mode)
npm run audit -- --from-json="./output/macramos.co.za-full.json" --no-ai --pdf-out="./output/macramos-fallback.pdf"

# Manual competitors override + bypass local cache
npm run audit -- --url="https://macramos.co.za" --competitors="drainsurgeon.co.za,plumbersroodepoort.co.za" --no-cache
```

### CLI Flags
- `--url="https://..."` — Target prospect URL
- `--keyword="..."` / `--city="..."` / `--country="za"` — Search query & regional blocklist preset
- `--competitors="a.co.za,b.co.za"` — Manual competitor override (up to 3)
- `--full-competitor-psi` — Run Desktop + Mobile PSI on competitors (default: Mobile-only per `ADR-006`)
- `--stage1-only` — Run Stage 1 prospect recon only
- `--no-cache` — Bypass 48h/72h `./data/cache/` reads while refreshing cache
- `--no-ai` — Force deterministic fallback narrative compiler (zero LLM calls)
- `--no-pdf` — Skip PDF generation (JSON output only)
- `--from-json="./output/<domain>-full.json"` — Re-run Stage 4 synthesis + PDF directly from saved JSON
- `--pdf-out="..."` / `--out="..."` — Custom PDF or JSON output paths

---

## 4. Development & Verification

```bash
npm run typecheck   # tsc --noEmit (strict mode)
npm test            # Vitest unit, PDF binary, and Hono API test suite
npm run preflight   # Verify Wrangler config, Worker bundle purity, drafts-only invariant, and 16-table D1 schema
```

---

## 5. Magnify V4 — Drafts-Only Cold Outreach & Cloud Deployment

Magnify V4 adds a complete **lead-to-booked-client** outreach engine with a **strict Drafts-Only / Human-Sends** guardrail:

- **Gmail OAuth2 (`gmail.compose` + `gmail.readonly` only):** Magnify never requests `gmail.send` and never calls `users.messages.send`. It creates Gmail Drafts (`users.drafts.create`), notifies you in `#/inbox`, and begins tracking (`sent_at`, pixel opens, follow-up delays, KPIs) only after Gmail `SENT` label sync confirms you clicked Send.
- **7-View Command Center SPA:** `#/dashboard`, `#/intake` (2-Mode Run Selector + CSV contact import), `#/audits/:id` (with 7th `Lead Magnet & Outreach Prep` tab & inline competitor swap modal), `#/outreach` (16-variable picker + live anti-slop linter), `#/inbox` (unified replies/bounces/1st-party intent + same-thread reply draft composer), `#/pipeline` (4-column Deals Kanban + 11-metric KPIs), and `#/settings`.
- **Interactive Prospect Microsite (`/r/:slug`):** Delivers copy-paste Quick-Win Fix Packs (DMARC, JSON-LD, `llms.txt`), 2-page Executive Brief download, and an embedded Tally qualification popup (`https://tally.so/r/J12rNJ`) redirecting qualified leads to Calendly.
- **Free-Tier Cloud Stack:** Cloudflare Workers + D1 (`migrations/0001_init.sql`) + R2 + 5-min Cron (`wrangler.jsonc`), plus GitHub Actions Playwright runner (`.github/workflows/run-audit.yml`) and automatic residential fallback (`npm run worker:poll`) for WAF-blocked sites.

```bash
npm run db:migrate:local
npm run worker:dev
npm run worker:deploy
```
