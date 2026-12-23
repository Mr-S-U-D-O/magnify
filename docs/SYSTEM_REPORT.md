# Magnify — End-to-End System Report (V4.0)

---

## 1. Executive Overview & Design Philosophy

**Magnify V4.0** is a `$0/month` digital intelligence, dual-PDF client reporting, and **2-step drafts-only Gmail outreach** platform built for local South African service businesses. It runs on **Cloudflare Workers Free (D1 + R2)** for the control plane and **GitHub Actions** (plus optional local residential poller) for Playwright Chromium audits and dual-PDF compilation.

### Core V4 Deliverables & Modules
- **2-Step Outreach (`src/outreach/two-step-outreach.ts`):**
  1. **Email 1 (`email1_brief`):** Plain-text intro with real local numbers + **2-page Executive Brief PDF attached** to the Gmail draft.
  2. **Email 2 (`email2_micropage`):** Same-thread Gmail reply draft triggered after prospect reply, linking their custom dynamic **Micropage (`/r/:slug`)**.
- **Split Modular Architecture:**
  - SQL repositories split under `src/adapters/sqlite/repos/*` with atomic `SqlDriver.batch()`.
  - Outreach API routes split under `src/server/routes/outreach/*`.
  - Cloudflare Worker routes split under `src/worker/routes/*`, `src/worker/cron.ts`, `src/worker/helpers.ts`, and `src/worker/d1-report-fallback.ts`.
  - Leads Sheet SPA split under `src/server/views/sheet/*`.
  - Shared Worker-pure schemas (`src/shared/api-schemas.ts`), schema allowlist (`src/constants/schema-types.ts`), and text-guard patterns (`src/synthesis/guard-patterns.ts`).
  - Additive D1 migrations: `migrations/0001_init.sql` through `migrations/0004_two_step_outreach.sql`.
  - Legacy `tranco.ts`, `crt-subdomains.ts`, `svg-charts.ts`, `draft-scheduler.ts`, `default-sequences.ts`, and `papaparse` have been removed.

### The Non-Negotiable Accuracy Contract
1. **Tri-State `ModuleResult<T>` Isolation:** Every data module executes inside `Promise.allSettled()` with an explicit `AbortController` timeout and returns `status: "ok" | "blocked" | "insufficient_data" | "timeout" | "error" | "skipped"`.
2. **Zero False Negatives:** A `403`, WAF challenge, or timeout is never reported as "missing" — it is excluded from Health Score weighting and surfaced transparently.
3. **Evidence-Locked AI:** Gemini (`gemini-3.5-flash-lite`) receives only verified telemetry and explicit `unavailableSignals[]`, with Zod schema validation, hard word-boundary character budgets, and an automated anti-hallucination scanner.
4. **Print-Locked 2-Page A4 PDF:** Every PDF is verified before export to fit strictly within 2 A4 pages with zero layout overflow.

---

## 2. Complete Repository Map

```text
magnify/
├── .env.example                       # Free-tier API key placeholders & signup links
├── .gitignore                         # Ignores node_modules/, .env, data/, output/, dist/
├── package.json                       # ESM project ("magnify" v2.0.0), scripts: audit, ui, typecheck, test
├── tsconfig.json                      # Strict TypeScript (ES2023, NodeNext)
├── README.md                          # Quickstart, CLI flags, UI launch instructions
├── docs/
│   ├── BRIEF.md                       # Mission, out-of-scope rules, Accuracy Contract
│   ├── ARCHITECTURE.md                # Pipeline overview, ModuleResult<T> & Stage 1–4 contracts
│   ├── DECISIONS.md                   # Architectural Decision Records (ADR-001 through ADR-026)
│   ├── PROGRESS.md                    # Phase 0–4 & V1.1–V3.1 milestone tracker
│   ├── CRAFT_RULES.md                 # Anti-Slop Craft Constitution (UI, PDFs & AI copy)
│   └── SYSTEM_REPORT.md               # This end-to-end engineering manual
├── src/
│   ├── cli.ts                         # CLI entrypoint (npm run audit)
│   ├── types/
│   │   └── audit.ts                   # Core Stage 1 & HealthScore TypeScript interfaces + Zod schemas
│   ├── constants/
│   │   └── directory-blocklist.ts     # Regional directory/marketplace presets + ./data/custom-blocklist.json
│   ├── utils/
│   │   ├── url.ts                     # URL normalization, eTLD+1 (tldts), SSRF assertSafePublicUrl()
│   │   ├── http.ts                    # Timeout fetch, redirect SSRF check, secret redaction, cache wrapper
│   │   ├── cache.ts                   # Atomic JSON file cache (48h/72h TTL) + Windows EPERM/EBUSY retry
│   │   └── browser.ts                 # Shared Playwright Browser singleton + isolated BrowserContext manager
│   ├── modules/                       # 10 Stage 1 Recon Collectors
│   │   ├── browser-recon.ts           # Playwright DOM, pixels, headers, schema, navLinks, WAF detection
│   │   ├── pagespeed.ts               # Google PSI v5 (Mobile + Desktop, p-limit(2), top 5 culprits)
│   │   ├── crux.ts                    # CrUX Record + 6-month History API (404 -> insufficient_data)
│   │   ├── dns-hygiene.ts             # Cloudflare DoH (MX, SPF, DMARC + copy-paste _dmarc generator)
│   │   ├── mdn-observatory.ts         # MDN HTTP Observatory v2 security grade (A+ to F)
│   │   ├── open-pagerank.ts           # Keywords Everywhere Open Page Rank v1 (/v1/domains/bulk + 12m trend)
│   │   ├── tranco.ts                  # Tranco Top-1M global rank & trend
│   │   ├── rdap.ts                    # ICANN RDAP domain age & registrar
│   │   ├── crt-subdomains.ts          # crt.sh Certificate Transparency subdomain discovery
│   │   └── sitemap-ai-readiness.ts    # /robots.txt AI bot policy, /llms.txt, XML/Gzip sitemap parser
│   ├── scoring/
│   │   └── health-score.ts            # 5-pillar deterministic Health Score with dynamic weight re-normalization
│   ├── serp/                          # Stage 2 SERP & Competitor Discovery
│   │   ├── types.ts                   # SerpProvider, TargetQueryInfo, CompetitorCandidate, SerpCandidateLogEntry
│   │   ├── query-builder.ts           # BusinessScope (auto/local/national_ecommerce) + comma/fluff sanitizer
│   │   ├── brightdata.ts              # Bright Data SERP API (Google 25s + Bing 35s)
│   │   ├── serper.ts                  # Serper.dev Google SERP fallback (15s)
│   │   ├── provider-factory.ts        # SERP_PROVIDER resolution (auto -> Bright Data + Serper fallback)
│   │   ├── competitor-finder.ts       # Rank locator, eTLD+1 dedup, blocklist & heuristic pre-filter
│   │   └── competitor-verifier.ts     # AI Competitor Relevance Verifier + deterministic fallback + honesty gate
│   ├── analysis/
│   │   └── page-gap-diff.ts           # Sitemap & Nav Missing Money Pages diff (Jaccard >= 0.55 + >= 2 tokens)
│   ├── orchestrator/
│   │   ├── stage1.ts                  # Parallel Stage 1 runner (Promise.allSettled)
│   │   ├── competitor-benchmark.ts    # Stage 3 parallel competitor recon + marketplace safety net
│   │   └── full-audit.ts              # Full Stages 1–4 pipeline + ADR-012 incremental swap/recompile
│   ├── synthesis/
│   │   ├── types.ts                   # ActionableFix, CompiledReportNarrative, VerifiedEvidenceBundle
│   │   ├── evidence-packer.ts         # Formats KB/MB/ms/s, clean asset paths, segregates unavailableSignals
│   │   ├── text-guard.ts              # Word-boundary truncation + anti-hallucination metric scanner
│   │   ├── fallback-compiler.ts       # 100% deterministic offline narrative compiler
│   │   └── gemini-compiler.ts         # Gemini (gemini-3.5-flash-lite) structured JSON compiler + retries
│   ├── pdf/
│   │   ├── svg-charts.ts              # Native SVG donut gauge & pillar progress bars
│   │   ├── template.ts                # Locked 2-page A4 HTML/CSS template (Magnify branding)
│   │   └── renderer.ts                # Playwright PDF compiler with network sandbox & 2-page verification
│   └── server/
│       ├── index.ts                   # Hono server entrypoint (127.0.0.1:3000) + graceful shutdown
│       ├── app.ts                     # Zod-validated REST/SSE routes, security headers, body size limits
│       ├── store.ts                   # ./output/ store with path-traversal containment
│       ├── jobs.ts                    # Sequential p-limit(1) single/batch job queue + SSE events
│       └── views/
│           ├── styles.ts              # Design tokens & responsive CSS
│           ├── layout.ts              # Semantic HTML shell, sidebar, modals, fullscreen overlay
│           ├── client-app.ts          # Hash-routed 5-page SPA client JS
│           └── index.ts               # Composes complete dashboard HTML
└── tests/
    ├── phase1.test.ts                 # URL/tldts, WAF detection, health score re-weighting, cache TTL
    ├── phase2.test.ts                 # Calibrated scoring, blocklist, SERP normalizers, Page-Gap Diff
    ├── phase3.test.ts                 # Pre-Phase-3 hardening, evidence packer, text guard, 2-page PDF
    ├── phase4.test.ts                 # Speed formatting, custom blocklist, Hono API routes
    ├── v1_1_open_pagerank.test.ts     # Keywords Everywhere v1 bulk API, 12m trend, PDF OPR column
    ├── v2_magnify.test.ts             # Query sanitizer, AI relevance verifier, DELETE/inline PDF/status
    └── v2_1_security_hardening.test.ts # SSRF, secret redaction, XSS escaping, PDF sandbox, path traversal
```

---

## 3. End-to-End Pipeline Walkthrough

### Input & URL Normalization
`normalizeTargetUrl()` (`src/utils/url.ts`) strips tracking parameters (`utm_*`, `fbclid`, `gclid`, etc.) and hashes, rejects non-HTTP(S) schemes, validates against SSRF (`assertSafePublicUrl()`), and parses the accurate registrable domain (`eTLD+1`, e.g., `macramos.co.za`) via `tldts`.

### Stage 1 — Parallel Prospect Recon (All 10 Modules)
Executed concurrently via `Promise.allSettled()` in `src/orchestrator/stage1.ts`:

| Module | Source / Endpoint | Timeout | Cache TTL | Key Extracted Signals & Edge Mapping |
| :--- | :--- | :--- | :--- | :--- |
| `browserRecon` | Playwright Chromium | 25s | 48h | HTTP status, headers, CMS/stack, GA4/GTM/Meta/TikTok pixels, title/meta/H1, JSON-LD `@type`, top 60 navLinks; detects Cloudflare/Sucuri/Imperva WAF -> `blocked` |
| `pagespeed` | Google PSI v5 API | 45s | 48h | Mobile + Desktop category scores, LCP/CLS/TBT/FCP, top 5 concrete speed culprits; `p-limit(2)` |
| `crux` | Chrome UX Report + History | 15s | 48h | Real-user PHONE p75 LCP/INP/CLS + 6-month trend; **HTTP 404 -> `insufficient_data`** |
| `dnsHygiene` | Cloudflare DoH (`dns-query`) | 10s | 72h | MX email host, SPF status, DMARC enforcement + copy-paste `_dmarc` TXT fix |
| `mdnObservatory` | MDN Observatory v2 (`POST`) | 15s | 72h | Objective `A+`–`F` security header grade, passed/failed test counts |
| `openPageRank` | Keywords Everywhere v1 (`POST /v1/domains/bulk`) | 12s | 72h | `0–10` OPR, `referringDomains`, 12-month `authorityTrend`; `found: false -> insufficient_data`; explicit `401`/`403`/`429` |
| `tranco` | Tranco List API | 10s | 72h | Global Top-1M rank + trend; empty `ranks[] -> insufficient_data` |
| `rdap` | `rdap.org/domain/{domain}` | 10s | 72h | Registration date, domain age, registrar; unsupported ccTLD (`404/400`) -> `insufficient_data` |
| `crtSubdomains` | `crt.sh/?q=%.{domain}&output=json` | 10s | 72h | Unique subdomain count + notable prefixes (`staging.`, `dev.`, `shop.`, `portal.`, etc.) |
| `sitemapAiReadiness` | `/robots.txt`, `/llms.txt`, XML/Gzip sitemaps | 15s | 72h | AI bot policies (`GPTBot`, `Google-Extended`, `PerplexityBot`, etc.), `llms.txt`, newest `<lastmod>`, up to 500 paths (depth <= 2, `processEntities: false`) |

### Deterministic 5-Pillar Health Score Engine (`src/scoring/health-score.ts`)
- **Weights:** Speed & CWV (`30%`), On-Page & Technical SEO (`25%`), Security & Email Hygiene (`15%`), Authority & Freshness (`15%`, split 60% OPR / 40% freshness), AI Search Readiness (`15%`).
- **Calibration Rules:** Missing DMARC deducts `-30` (`p=none` `-15`); missing `LocalBusiness`/`Organization` schema deducts `-35`; missing `/llms.txt` deducts `-15`. When OPR is unavailable, Authority & Freshness contributes only its `40%` freshness share (`6%` of total weight).
- **Dynamic Re-Normalization:** Unavailable pillars are excluded (never scored `0`), weights re-normalize to `100%`, and confidence is reported as `HIGH` (`>= 80%` weight), `MEDIUM` (`>= 50%`), or `LOW` (`< 50%`).

### Stage 2 — Smart Query Builder, SERP & Competitor Relevance Verifier
1. **Business Scope & Query Sanitizer (`src/serp/query-builder.ts`):** Resolves `businessScope` (`local` vs `national_ecommerce` vs `auto` inspecting Shopify/WooCommerce/Product schema). Strips commas and marketing fluff (`"premium brand"`, `"best"`, `"top"`), producing up to 2 clean queries (`queriesUsed[]`, `primaryQuery`).
2. **SERP Providers (`src/serp/`):** Runs Google & Bing via Bright Data (`25s` Google / `35s` Bing) with automatic fallback to Serper.dev (`15s`, Google-only).
3. **3-Layer Filtering & AI Relevance Verifier (`src/serp/competitor-finder.ts`, `competitor-verifier.ts`):**
   - Layer 1: Built-in regional presets (`global`, `za`, `us`, `uk`, `au`) + `./data/custom-blocklist.json`.
   - Layer 2: SERP title/snippet listicle & directory regex (`serp_directory_heuristic`).
   - Layer 3: Gemini (`gemini-3.5-flash-lite`, 48h cache) or deterministic fallback classifies up to 15 candidates, rejecting `directory_or_aggregator`, `agency_or_vendor`, `editorial_or_news`, `unrelated`, or `relevanceScore < 55`. Ranks `direct_competitor` > `indirect_competitor`, then Google rank presence, then `relevanceScore DESC`. Logs all candidates in `serpCandidatesLog[]` and attaches an honesty `reviewWarning` if `< 3` verified competitors remain.

### Stage 3 — Parallel Competitor Benchmarking & Page-Gap Diff
- **Benchmarking (`src/orchestrator/competitor-benchmark.ts`):** Single batched `fetchOpenPageRank([prospect, ...competitors])` call + `p-limit(2)` per-competitor recon (Mobile-only PSI by default per `ADR-006`). Includes a post-recon marketplace nav cue safety net (`isLikelyMarketplace`) that auto-promotes 1 `backupCandidate`.
- **Page-Gap Diff (`src/analysis/page-gap-diff.ts`):** Strips legal/blog/utility boilerplate, tokenizes paths & nav labels, checks prospect coverage (`>= 0.6` overlap), clusters gaps across competitors only when exact match OR (`Jaccard >= 0.55` AND `>= 2` shared tokens), and ranks the Top 8 commercial missing pages (`service > location > trust_conversion > content`). Returns `insufficient_data` if prospect DOM and sitemap are both unavailable.

### Stage 4 — Evidence-Locked Narrative & Locked 2-Page A4 PDF
- **Evidence Packer (`src/synthesis/evidence-packer.ts`):** Converts bytes to `KB`/`MB`, milliseconds to `ms`/`s`, trims asset URLs to 2–3 path segments, and segregates unavailable modules into `unavailableSignals[]`.
- **Compilers (`gemini-compiler.ts` & `fallback-compiler.ts`):** Generates 4 fixes + headline + verdict + 3 bullets; retries `429`/`503` twice before falling back to `buildDeterministicNarrative()`.
- **Text Guard (`src/synthesis/text-guard.ts`):** Truncates cleanly at word boundaries and replaces any fix containing hallucinated search volume or currency figures.
- **PDF Engine (`src/pdf/template.ts`, `renderer.ts`):** Self-contained HTML/CSS/SVG rendered via Playwright (`page.pdf({ format: "A4", printBackground: true, margin: 0 })`) inside a network-isolated context (`page.route("**/*", abort)`), asserting `scrollHeight <= clientHeight + 2` and `pageCount === 2`.

---

## 4. Caching, Persistence & Incremental Recompile
- **Cache (`./data/cache/<source>/<sha256>.json`):** `48h` TTL for volatile layers (`browserRecon`, `pagespeed`, `crux`, SERP, `serp-verifier`); `72h` TTL for slow-changing layers (`dnsHygiene`, `mdnObservatory`, `open-pagerank`, `tranco`, `rdap`, `crtSubdomains`, `sitemapAiReadiness`). Writes use `writeFileAtomic()` with 3-attempt Windows `EPERM`/`EBUSY` retry.
- **Custom Blocklist (`./data/custom-blocklist.json`):** Serialized via an in-process write queue + atomic rename.
- **Output Artifacts (`./output/`):** `<id>-full.json`, `<id>-audit.html`, `<id>-audit.pdf`.
- **Incremental Recompile (`ADR-012`):** Inline text edits (`PATCH /api/audits/:id/narrative`) re-render the 2-page PDF in ~`0.9s`; competitor swaps (`POST /api/audits/:id/swap-competitor`) benchmark only the newly added domain and recompile in ~`8–20s`.

---

## 5. Local Web UI & Hono API Reference (`http://127.0.0.1:3000`)

| Method & Route | Purpose |
| :--- | :--- |
| `GET /` | Serves the 5-page hash-routed Magnify UI (`#/dashboard`, `#/new`, `#/batch`, `#/audits/:id`, `#/settings`) |
| `GET /api/system/status` | Integration readiness booleans & counts (never exposes secrets) |
| `GET /api/audits` | Lists saved audits in `./output/` |
| `GET /api/audits/:id` | Returns full audit JSON, custom blocklist, and export URLs |
| `POST /api/audits/run` | Enqueues a single audit job (`{ jobId }`) |
| `POST /api/audits/parse-csv` | Parses Outscraper/lead CSV or multi-line text into leads |
| `POST /api/audits/batch` | Enqueues up to 50 leads sequentially (`p-limit(1)`) |
| `POST /api/audits/:id/rerun` | Re-runs an audit with updated query/scope flags |
| `DELETE /api/audits/:id` | Deletes `-full.json`, `-audit.html`, and `-audit.pdf` |
| `POST /api/audits/:id/swap-competitor` | Benchmarks replacement domain, optionally blocks old domain, recompiles PDF |
| `PATCH /api/audits/:id/narrative` | Enforces character budgets & recompiles 2-page PDF (~1s) |
| `POST /api/audits/:id/resynthesize` | Re-runs Stage 4 narrative + PDF from existing Stage 1–3 data |
| `GET /api/audits/:id/preview` | Serves `<id>-audit.html` for iframe proof (`Cache-Control: no-store`) |
| `GET /api/audits/:id/pdf` | Streams `<domain>-magnify-audit.pdf` (`?inline=1` for browser tab viewer) |
| `GET /api/audits/:id/json` | Streams `<domain>-magnify-audit.json` download |
| `GET /api/jobs/:jobId` & `/events` | Job polling & SSE live progress stream |
| `GET / POST / DELETE /api/blocklist` | Manage `./data/custom-blocklist.json` |

---

## 6. CLI Reference

```bash
# Full audit (auto-detects local vs national_ecommerce scope)
npm run audit -- --url="https://shopdivinitycosmetics.co.za" --keyword="cosmetics, body lotion" --country="za"

# Force local scope with city
npm run audit -- --url="https://macramos.co.za" --keyword="plumber" --city="Johannesburg" --scope="local"

# Recompile PDF offline from existing JSON
npm run audit -- --from-json="./output/macramos.co.za-full.json" --no-ai --pdf-out="./output/custom.pdf"
```

Supported flags: `--url`, `--keyword`, `--city`, `--country`, `--scope` (`auto|local|national_ecommerce`), `--competitors`, `--no-cache`, `--no-ai`, `--no-pdf`, `--full-competitor-psi`, `--stage1-only`, `--from-json`, `--out`, `--pdf-out`.

---

## 7. Security Posture & Threat Model

| Risk | Mitigation Implemented |
| :--- | :--- |
| **SSRF (Internal/Cloud Metadata)** | `assertSafePublicUrl()` rejects non-HTTP(S) schemes, `localhost`, `127.0.0.0/8`, `169.254.0.0/16`, RFC-1918 private ranges, and private/mapped IPv6 both pre-request (`normalizeTargetUrl`, `fetchWithTimeout`, `browserRecon`) and post-redirect (`response.url`, `page.url()`). |
| **Secret Leakage** | `redactSecrets()` scrubs `key=...`, `Bearer ...`, `API-OPR`, and loaded `.env` key values from error messages before logging/caching/returning HTTP responses. `/api/system/status` exposes booleans only. |
| **XSS / HTML Injection** | Server-side `esc()` in `pdf/template.ts` and client-side `esc()` in `views/client-app.ts` escape all scraped titles, URLs, snippets, and user edits. |
| **Chromium PDF Exfiltration** | `pdf/renderer.ts` intercepts all network requests (`page.route("**/*", abort)`) during HTML-to-PDF rendering, allowing only `about:blank` and `data:`. |
| **Path Traversal & Oversized Bodies** | `store.ts` enforces `assertSafeAuditId()` + `path.resolve()` prefix containment. `app.ts` enforces `2 MB` max on batch/CSV routes and `256 KB` on JSON routes. |
| **XML XXE & Network Exposure** | `sitemap-ai-readiness.ts` sets `processEntities: false` and `2 MB` byte caps. Hono binds strictly to `127.0.0.1` with `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `X-Frame-Options: SAMEORIGIN`. |

---

## 8. External Free APIs, Quotas & Operational Runbook

| Env Key | Service & Free Tier | Common Issues & Fixes |
| :--- | :--- | :--- |
| `GOOGLE_PAGESPEED_API_KEY` | Google Cloud PSI v5 & CrUX | Enable both *PageSpeed Insights API* and *Chrome UX Report API*. `404` from CrUX is normal for low-traffic SMBs. |
| `OPEN_PAGERANK_API_KEY` | Keywords Everywhere Open Page Rank v1 (`https://keywordseverywhere.com/openpagerank`, `opr_live_...`) | Free tier binds to a **single public IPv4**. `403` means your public IP changed—update it in Keywords Everywhere's Open Page Rank tab. |
| `BRIGHTDATA_API_KEY` + `BRIGHTDATA_SERP_ZONE` | Bright Data SERP API (5,000/mo free, Full JSON) | `403 zone_not_found` means `BRIGHTDATA_SERP_ZONE` does not match your zone name. Bing uses a `35s` timeout. |
| `SERPER_API_KEY` | Serper.dev (2,500 free queries) | Automatic Google fallback if Bright Data fails in `SERP_PROVIDER=auto` mode. |
| `GEMINI_API_KEY` | Google AI Studio (`GEMINI_MODEL=gemini-3.5-flash-lite`) | Retries `429`/`503` twice; falls back to `fallback-compiler.ts` if rate-limited or unset. |

---

## 9. Honest Limitations & Future Roadmap
- **CrUX Coverage:** Low-traffic local SMBs lack sufficient Chrome field data (`insufficient_data`) and are scored on Lab PSI only.
- **Strict WAF Sites:** Sites behind Cloudflare Turnstile or strict `403` rules return `status: "blocked"` (never bypassed), excluding On-Page SEO from Health Score weighting.
- **No Raw Backlink Lists:** Magnify provides authority-weighted referring domain counts and 12-month OPR momentum, not individual referring backlink URLs.
- **Future V2.2+ Extension Points:** Multi-page crawl depth for deeper technical audits, scheduled recurring re-audits via cron, and optional SQLite index if saved audits exceed several hundred reports.

---

## 10. V3.0 Architecture Summary (Sprints 1–3)
- **18 Intelligence Modules (`src/modules/`):** Adds `ux-cro-brand.ts` (`@axe-core/playwright`), `visual-capture.ts` (compressed JPEGs + numbered DOM pins + Competitor #1 hero captures), `multi-page-crawl.ts`, `brand-reputation.ts` (GBP reviews, PAA, Related Searches, `site:` coverage), `social-activity.ts`, `paid-ad-signals.ts`, and `wayback-history.ts`.
- **6-Pillar Scoring & Decision Engine (`src/scoring/health-score.ts`, `src/analysis/decision-engine.ts`):** Dynamic weight re-normalization across 6 client-facing pillars + Strategic Archetype + 30-60-90 Day Impact/Effort matrix.
- **Native SVG Diagrams & Dual-PDF Engine (`src/pdf/`):** `diagrams.ts` (7 offline-safe vector SVGs), `asset-embedder.ts`, `brief-template.ts` (2p), `dossier-template.ts` (8p), and `src/config/branding.ts`.
- **V3.0 Command Center UI (`src/server/`):** 6-tab Audit Workspace (`Overview & Telemetry`, `Visual UX & Crawl`, `Brand, Social & Activity`, `Competitors & Demand`, `Edit Client Copy`, `Dual-PDF Proof Studio`), Agency Branding Studio (`#/settings`), and safe local asset streaming (`GET /api/audits/:id/assets/:filename`).

---

## 11. V3.1 Finish-Line Upgrades (Craft, Persistence & Quota Awareness)
- **Anti-Slop Craft Constitution (`docs/CRAFT_RULES.md`):** Enforces calm, peer-to-peer copy, sentence case, `400/500/600` weights, `tabular-nums`, zero emojis, and zero exclamation marks across UI, PDFs, `gemini-compiler.ts`, `fallback-compiler.ts`, and `lintAndCleanClientCopy()` in `src/synthesis/text-guard.ts`.
- **Smart Persistence & Quota Awareness:** `localStorage` drafts (`#/new`, `#/batch`), duplicate URL guard, global floating background job pill (`GET /api/jobs/active`), crash-safe batch queue (`./data/queue-state.json`, `/api/batch/state|resume|clear`), monthly uncached free-quota tracker (`src/utils/usage-tracker.ts`, `./data/usage-YYYY-MM.json`, `--lean-serp`), and lightweight lead workflow status/notes (`PATCH /api/audits/:id/workflow`).
- **Editorial Dual PDFs & Studio UI:** Paper-and-ink `#03192A` / `#FE8C08` visual system with adaptive suppression of empty Wayback/CrUX/Crops cards and a Free Quota Meter in `#/settings`.
