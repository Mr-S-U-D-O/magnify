> [!NOTE]
> **Superseded by V4 2-Step Architecture:** Historical V4 planning spec. Refer to [README.md](../README.md), [ARCHITECTURE.md](./ARCHITECTURE.md), and [SYSTEM_REPORT.md](./SYSTEM_REPORT.md) for the implemented 2-step outreach system (4-step campaigns and `prescreen.ts` were removed).

# Magnify — Comprehensive System Walkthrough, Improvement Plan & Free-Tier Outreach Platform Specification

**Status:** Canonical Architecture & Engineering Specification (No Code Edits)  
**Target Codebase:** Magnify (`c:\Users\launc\Documents\auditforge`, currently `magnify@2.0.0` / App V3.1)  
**Audience:** Single Operator / Solo Agency  
**Non-Modification Guarantee:** Every existing repository file path, exported symbol, interface, timeout, scoring weight, and HTTP route cited below was verified directly from `c:\Users\launc\Documents\auditforge`; zero repository files were created, modified, or deleted. All proposed new files and modules for the target architecture are explicitly marked **`[Proposed New]`**.

---

## Executive Summary & Table of Contents

Magnify V3.1 is a local-first, `$0/month` digital intelligence and dual-PDF reporting engine (`src/orchestrator/full-audit.ts`, `src/pdf/brief-template.ts`, `src/pdf/dossier-template.ts`). Built around strict evidence-locked guarantees (`ModuleResult<T>`, `VerifiedEvidenceBundle`, `text-guard.ts`, and `docs/CRAFT_RULES.md`), it currently terminates at local disk export (`./output/<domain>-full.json` and PDFs), lacks persistent lead/contact entities and outreach execution, and couples heavy Playwright Chromium execution to a local stateful Hono server (`127.0.0.1:3000`).

This specification documents how Magnify works today (**R1**), diagnoses stage-by-stage gaps with prioritized `P0`/`P1`/`P2` fixes (**R2**), and defines the complete target architecture to evolve Magnify into a connected, persistent, **$0/month hosted cold-email outreach platform** (**R3–R5**) using **Cloudflare Workers + D1 + R2** for the zero-sleep control plane/tracking/microsites, **GitHub Actions (`ubuntu-latest`)** for heavy Playwright/Dual-PDF execution, **Gmail API (OAuth2)** for threaded sending and reply/bounce sync, and interactive **Audit Microsites (`/r/:slug`)** as high-converting lead magnets.

### Requirement-to-Section Map

| Requirement | Specification Section | Core Scope |
| :--- | :--- | :--- |
| **R1** | [Part 1: Full System Walkthrough & Why-It-Was-Built-That-Way Analysis (R1)](#part-1-full-system-walkthrough--why-it-was-built-that-way-analysis-r1) | Philosophy, entrypoints, CLI, Hono API/UI, 18-module Stage 1–4 pipeline, persistence, and test coverage |
| **R2** | [Part 2: Stage-by-Stage Gap Diagnosis & Improvement Plan (R2)](#part-2-stage-by-stage-gap-diagnosis--improvement-plan-r2) | Stage 0–7 bottlenecks and prioritized `P0`/`P1`/`P2` fixes using `codebase-design` seams |
| **R3** | [Part 3: Connected Lead-to-Booked-Client Pipeline & KPI Tracking (R3)](#part-3-connected-lead-to-booked-client-pipeline--kpi-tracking-r3) | 15-table relational schema, lead lifecycle state machine, 7-view SPA workflow, dynamic variables, and solo-agency KPIs |
| **R4** | [Part 4: Smarter Audits, Higher-Value Lead Magnets & Gmail Outreach with Read Tracking (R4)](#part-4-smarter-audits-higher-value-lead-magnets--gmail-outreach-with-read-tracking-r4) | ICP fit scoring, 2-tier execution, contact discovery/verification, `/r/:slug` microsites, Gmail OAuth2 engine, and `/t/o/:token.gif` pixel caveats |
| **R5** | [Part 5: Hosted Internal Tool Architecture on a $0/Free-Tier Stack (R5)](#part-5-hosted-internal-tool-architecture-on-a-0free-tier-stack-r5) | Serverless bottleneck diagnosis, Workers+D1+R2 + GitHub Actions topology, auth boundaries, and Phase 0–3 migration roadmap |
| **Verification** | [Part 6: Free-Tier Assumptions & Verification Checklist](#part-6-free-tier-assumptions--verification-checklist) | Explicit quotas, billing-card rules, IPv4 allowlists, OAuth expiry checks, and pre-implementation verification |

---

## Part 1: Full System Walkthrough & Why-It-Was-Built-That-Way Analysis (R1)

### 1.1 Product Evolution & Design Philosophy

Magnify began as **AuditForge** (V1 Phases 1–4) and evolved through V1.1, V2.0/V2.1 (rebrand + security hardening), V3.0 (Sprints 1–3: 18-module intelligence, SVG diagrams, dual PDFs, Command Center UI), and V3.1 (signature curved palette, anti-slop craft rules, quota tracking, crash-safe batch queue). Grounded in `docs/BRIEF.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md` (`ADR-001`–`ADR-026`), `docs/CRAFT_RULES.md`, `docs/PROGRESS.md`, `docs/SYSTEM_REPORT.md`, and `README.md`, five load-bearing design principles shaped the codebase:

1. **$0/Month OSINT-First Economics (`docs/BRIEF.md`, `ADR-006`, `ADR-013`, `ADR-026`):** All telemetry comes from free public endpoints (Cloudflare DoH, MDN Observatory v2, RDAP, `crt.sh`, Tranco, Wayback CDX, `/robots.txt`, `/llms.txt`, XML sitemaps), free-tier APIs (`GOOGLE_PAGESPEED_API_KEY`, `OPEN_PAGERANK_API_KEY`, `BRIGHTDATA_API_KEY` + `BRIGHTDATA_SERP_ZONE`, `SERPER_API_KEY`, `GEMINI_API_KEY`), and local Playwright Chromium (`@axe-core/playwright`, DOM recon, JPEG screenshots).
2. **Deterministic Evidence & Accuracy Contract Before LLM Synthesis (`docs/BRIEF.md`, `ADR-005`, `ADR-009`):** Every collector returns a tri-state `ModuleResult<T>` (`"ok" | "blocked" | "insufficient_data" | "timeout" | "error" | "skipped"`) inside `Promise.allSettled()`. WAF blocks (`403`/`429`), low-traffic CrUX `404`s, and timeouts are never reported as "missing" site features and never penalized as `0` in scoring—weights dynamically re-normalize (`src/scoring/health-score.ts`). Gemini (`gemini-3.5-flash-lite`) only receives packed verified facts (`VerifiedEvidenceBundle`) and is constrained by Zod schemas, word-boundary truncation, and deterministic fallback (`src/synthesis/fallback-compiler.ts`).
3. **Local-First, Zero-Infra Execution (`ADR-001`, `ADR-002`, `ADR-003`, `ADR-011`):** Built for a single operator running on a residential IP (`NodeNext` ESM + `tsx`, `127.0.0.1:3000` Hono server, zero-build template-literal SPA, local `./data/cache/` JSON TTL cache, `./output/` JSON/HTML/PDF artifacts) to avoid serverless timeouts, datacenter WAF blocks, and Open PageRank single-IPv4 constraints.
4. **Dual-PDF Lead-Magnet Positioning (`ADR-008`, `ADR-022`, `ADR-023`):** Separates cold-outreach value-drop (**2-page Executive Brief** `<domain>-executive-brief.pdf`) from deep discovery consulting (**8-page Full Growth Dossier** `<domain>-full-dossier.pdf`), compiled inside Playwright's offline network sandbox (`page.route("**/*", abort)`) using native inline SVG diagrams (`src/pdf/diagrams.ts`) and locally embedded JPEG captures (`src/pdf/asset-embedder.ts`).
5. **Anti-Slop Craft & Zero-Outreach Boundary (`docs/CRAFT_RULES.md`, `docs/BRIEF.md`, `ADR-026`):** `BRIEF.md` deliberately excluded email sending, SMTP, CRM automation, auth, and cloud hosting in V1–V3.1. `CRAFT_RULES.md` + `lintAndCleanClientCopy()` enforce plain, baseline-anchored peer copy, zero exclamation marks, restrained typography (`400`/`500`/`600`), and omission of empty cards.

---

### 1.2 Entrypoints & Execution Surfaces

#### A. Package Scripts & CLI (`package.json`, `src/cli.ts`)
- **Scripts (`package.json`):**
  - `npm run audit` → `tsx src/cli.ts`
  - `npm run ui` → `tsx src/server/index.ts`
  - `npm run typecheck` → `tsc --noEmit` (strict ESM `NodeNext`, `noUncheckedIndexedAccess: true`)
  - `npm test` → `vitest run --hookTimeout=30000`
- **CLI Modes & Flags (`parseCliArgs` & `main` in `src/cli.ts`):**
  - **Full Audit (default):** `runFullAudit(args.url, ...)` → writes `./output/<registrableDomain>-full.json` (or `--out`) + PDFs.
  - **Stage 1 Only (`--stage1-only`):** `runStage1Recon(args.url, ...)` → writes `./output/<registrableDomain>-stage1.json`.
  - **Offline Re-synthesis / Re-render (`--from-json="..."`):** Loads existing `FullAuditReport` JSON, re-runs `runStage4SynthesisAndPdf()`, and overwrites `--out` or source JSON.
  - **All Flags:** `--url`, `--keyword`, `--city`, `--country` (default `"za"`), `--scope` (`"auto" | "local" | "national_ecommerce"`), `--competitors` (comma-separated, up to 3), `--full-competitor-psi`, `--stage1-only`, `--no-cache`, `--skip-visuals`, `--lean-serp`, `--no-pdf`, `--pdf-mode` (`"both" | "brief" | "dossier" | "none"`), `--no-ai`, `--pdf-out`, `--from-json`, `--out`.

#### B. HTTP Server, Job Queue, SSE & Store (`src/server/`)
- **Server Boot (`src/server/index.ts`):** Binds `createApp()` via `@hono/node-server` (`serve`) strictly to `127.0.0.1` on `Number(process.env["PORT"] ?? 3000)`. Registers `SIGINT`/`SIGTERM` shutdown calling `server.close()` and `closeBrowser()`.
- **Hono App & Routes (`createApp` in `src/server/app.ts`):**
  - **Middleware:** Security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: SAMEORIGIN`), `bodyLimit` (`2 MB` on `/api/audits/batch` and `/api/audits/parse-csv`, `350 KB` on `/api/branding/logo`, `256 KB` on `/api/*`), and `app.onError` mapping `PathTraversalError` / `UnsafeUrlError` to HTTP `400` and scrubbing secrets via `redactSecrets()`.
  - **UI & Health:** `GET /` (`renderDashboardHtml()`), `GET /api/system/status` (integration booleans, custom blocklist count, saved audits count, `loadMonthlyUsage()`, `USAGE_CAPS`).
  - **Audit Lifecycle & Queue:** `GET /api/audits`, `POST /api/audits/run` (202 `{ jobId, job }`), `POST /api/audits/parse-csv` (PapaParse header or positional CSV parser, capped at 50 leads), `POST /api/audits/batch`, `GET /api/batch/state`, `POST /api/batch/resume`, `POST /api/batch/clear`, `GET /api/audits/:id`, `DELETE /api/audits/:id`, `POST /api/audits/:id/rerun`.
  - **Streaming & Proofs:** `GET /api/audits/:id/preview` (legacy HTML or Brief HTML fallback), `GET /api/audits/:id/brief/preview`, `GET /api/audits/:id/dossier/preview`, `GET /api/audits/:id/assets/:filename` (regex `SAFE_ASSET_FILENAME_RE` + path containment, `Cache-Control: no-store`), `GET /api/audits/:id/json`, `GET /api/audits/:id/brief/pdf`, `GET /api/audits/:id/dossier/pdf`, `GET /api/audits/:id/pdf` (`?inline=1` switches `Content-Disposition`).
  - **Review Gate, Narrative & Workflow:** `POST /api/audits/:id/swap-competitor`, `PATCH /api/audits/:id/narrative`, `PATCH /api/audits/:id/dual-narrative`, `POST /api/audits/:id/resynthesize`, `POST /api/audits/:id/recompile-pdfs`, `PATCH /api/audits/:id/workflow` (`status: "new" | "reviewed" | "brief_sent" | "dossier_sent" | "replied"`, `note`).
  - **Jobs & SSE:** `GET /api/jobs/active` (registered before `:jobId`), `GET /api/jobs/:jobId`, `GET /api/jobs/:jobId/events` (`streamSSE` subscribing to `subscribeToJob`).
  - **Branding & Blocklist:** `GET/PUT /api/branding`, `POST/DELETE /api/branding/logo`, `GET/POST/DELETE /api/blocklist`.
- **Sequential Job Queue (`src/server/jobs.ts`):**
  - `jobQueueLimiter = pLimit(1)` ensures sequential execution across leads so free APIs avoid `429` bursts.
  - `jobs = new Map<string, AuditJobState>()` (capped at `MAX_RETAINED_JOBS = 100` via `pruneFinishedJobs()`).
  - Batch persistence (`saveBatchQueueState`, `loadBatchQueueState`, `resumeBatchQueue`, `clearBatchQueueState`) writes `./data/queue-state.json` via `writeFileAtomic()`. On reload, `loadBatchQueueState()` resets any `"running"` item lacking an active in-memory job back to `"pending"`.
- **Audit File Store (`src/server/store.ts`):**
  - `assertSafeAuditId()` (`SAFE_ID_REGEX = /^[a-zA-Z0-9._-]+$/`, rejects `..`) and `resolveAuditPaths()` enforce directory containment inside `./output/`.
  - `listSavedAudits()` scans `*-full.json`, parses every JSON file in full to build `SavedAuditSummary[]`, and sorts descending by `auditedAt`. `deleteSavedAudit()` unlinks JSON/HTML/PDFs and recursively deletes `<id>-assets/`.

#### C. Zero-Build Web UI (`src/server/views/`)
Composed via string concatenation in `renderDashboardHtml()` (`src/server/views/index.ts`), loading Google Fonts (`Outfit` + `JetBrains Mono`) and embedding:
- `styles.ts` (`DASHBOARD_CSS`): V3.1 `#F7F8FA` canvas, `#03192A` deep ink, `#FE8C08` signal orange, `notched-card` CSS radial-gradient scooped corners, `dot-meter-5`, collapsible sidebar, fullscreen proof overlay, lightbox dialog, floating background job pill.
- `layout.ts` (`DASHBOARD_LAYOUT_HTML`): Static shell (`#sidebar`, `#topbar`, `#app-view`, `#dlg-delete`, `#fullscreen-overlay`, `#dlg-lightbox`, `#floating-job-pill`, `#toast`).
- `client-app.ts` (`DASHBOARD_CLIENT_JS`): Hash router (`#/dashboard`, `#/new`, `#/batch`, `#/audits/:id`, `#/settings`), `Cards | Table` toggle + workflow status filter chips, `localStorage` form drafts (`magnify.draft.newAudit`, `magnify.draft.batch`), duplicate domain warning on `#/new`, SSE floating pill (`syncActiveJobs()` / `watchBackgroundJob()`), CSV upload/resume, and Branding/Quota/Blocklist studio.
- `client-audit-tabs.ts` (`DASHBOARD_AUDIT_TABS_JS`): 6-tab Audit Command Center (`Overview & Telemetry`, `Visual UX & Crawl`, `Brand, Social & Activity`, `Competitors & Demand`, `Edit Client Copy`, `Dual-PDF Proof Studio`).

---

### 1.3 End-to-End Pipeline Walkthrough (All Stages)

#### Stage 1: URL Normalization & 18-Module Recon (`src/orchestrator/stage1.ts`, `src/modules/*.ts`)
First, `normalizeTargetUrl()` (`src/utils/url.ts`) strips tracking params (`utm_*`, `fbclid`, `gclid`, `msclkid`, `mc_cid`, `mc_eid`, `ref`, `source`), rejects non-HTTP(S) schemes, validates against SSRF (`assertSafePublicUrl()` blocking localhost, `127.0.0.0/8`, `169.254.0.0/16`, RFC-1918, CGNAT `100.64.0.0/10`, and private/mapped IPv6), and computes `registrableDomain` via `tldts`.

`runStage1Recon()` runs 11 collectors concurrently via `Promise.allSettled()`, triggers `uxCroBrand` inside `browserRecon.onPageReady`, and then runs `multiPageCrawl` and `visualCapture` concurrently:

| # | Module (`src/modules/*.ts`) & Entry Symbol | Endpoint / Mechanism | Timeout | Cache TTL | Collected Signals & Failure/Fallback Mapping |
|---|---|---|---|---|---|
| 1 | `browser-recon.ts` (`runBrowserRecon`) | Playwright Chromium (`withIsolatedBrowserContext`) | 25s (`20s` goto + `5s` networkidle) | 48h | HTTP status, headers, CMS/stack (`WordPress`, `Shopify`, `Next.js`, etc.), pixels (`GA4`, `GTM`, `Meta`, `Google Ads`, `TikTok`, `LinkedIn`, `Hotjar`, `Clarity`, `UET`), `marketingSignals` (Klaviyo, HubSpot, Calendly, chats), title/meta/canonical/H1/H2/viewport, JSON-LD `@type`, top 60 `navLinks`, up to 30 `socialLinks`, `brokenAssetCount`, `hasMixedContent`. `detectWafChallenge()` maps Cloudflare/Sucuri/Imperva/Akamai/403/429 → `blocked`. |
| 2 | `pagespeed.ts` (`runPageSpeed`) | Google PSI v5 API (`pLimit(2)`) | 45s | 48h | Mobile + Desktop category scores, LCP/CLS/TBT/FCP, top 5 `SpeedCulprit`s sorted by `overallSavingsMs` then `wastedBytes`. Keyless `429` → `skipped`. |
| 3 | `crux.ts` (`runCrux`) | CrUX `queryRecord` + `queryHistoryRecord` (`PHONE`) | 15s | 48h | Real-user p75 LCP/INP/CLS + ratings + 6-month trend (`±10%` delta across `>= 4` valid points). HTTP `404` → `insufficient_data`; missing key → `skipped`. |
| 4 | `dns-hygiene.ts` (`runDnsHygiene`) | Cloudflare DoH (`dns-query`, `MX`/`TXT`/`NS`/`_dmarc`) | 10s | 72h | `emailHost` (`Google Workspace`, `Microsoft 365`, `Zoho`, `Mimecast`, `cPanel/Custom`), `spfStatus` (`valid`/`missing`/`multiple`), `dmarcStatus` (`enforced`/`monitoring_only`/`missing`), copy-paste `recommendedDmarcRecord`. |
| 5 | `mdn-observatory.ts` (`runMdnObservatory`) | MDN Observatory v2 `POST /api/v2/scan` | 15s | 72h | Grade (`A+`–`F`), `score`, `testsPassed`/`testsFailed`/`testsQuantity` (`failedHeaders` is currently always `[]`). `429` → `blocked`. |
| 6 | `open-pagerank.ts` (`runOpenPageRank` / `fetchOpenPageRank`) | Keywords Everywhere `POST /v1/domains/bulk` (`include_history: true`) | 12s | 72h (per-domain) | `0–10` OPR, `globalRank`, `referringDomains`, 12-month `authorityTrend` (`±0.25` delta `>= 90d` prior). `found:false` → `insufficient_data`; explicit `401`/`403` (single-IPv4 mismatch)/`429` errors. |
| 7 | `tranco.ts` (`runTranco`) | `tranco-list.eu/api/ranks/domain/{domain}` | 10s | 72h | Global Top-1M rank + trend (`±5%`). Empty `ranks[]` → `insufficient_data`. |
| 8 | `rdap.ts` (`runRdap`) | `rdap.org/domain/{domain}` | 10s | 72h | `registeredAt`, `domainAgeYears`, `expiresAt`, registrar vCard `fn`. `404`/`400` (unsupported ccTLD like `.co.za`) → `insufficient_data`. |
| 9 | `crt-subdomains.ts` (`runCrtSubdomains`) | `crt.sh/?q=%.{domain}&output=json` | 10s | 72h | Unique subdomain count + notable prefixes (`staging.`, `dev.`, `test.`, `old.`, `shop.`, `store.`, `app.`, `portal.`, `booking.`). `502`/`503`/`504` → `error`. |
| 10 | `sitemap-ai-readiness.ts` (`runSitemapAiReadiness`) | `/robots.txt`, `/llms.txt`, XML/Gzip sitemaps (`fast-xml-parser`, `processEntities: false`) | 15s total (`6s`/fetch) | 72h | `aiBotPolicy` for `GPTBot`, `OAI-SearchBot`, `Google-Extended`, `PerplexityBot`, `ClaudeBot`, `CCBot`; `hasLlmsTxt`; `newestLastmod` / `daysSinceLastUpdate`; up to 500 `internalPaths` (`depth <= 2`, `2 MB` cap). |
| 11 | `ux-cro-brand.ts` (`runUxCroBrand` / `analyzeUxCroBrandOnPage`) | Reuses `browserRecon` `Page` (or new context) + `@axe-core/playwright` | 25s (`10s` Axe cap) | 48h | `brandProfile` (`businessName` cleaned via `cleanBrandDisplayName`, `brandColors`, `logoUrl`, tagline), `croAudit` (desktop `1440×900` & mobile `390×844` above-fold CTA, `tel:`, WhatsApp, forms, live chat, trust signals, pricing cues, horizontal overflow, `<40px` tap targets, broken images), WCAG 2.1 AA violations. |
| 12 | `visual-capture.ts` (`runVisualCapture` / `captureCompetitor1Screenshots`) | New Playwright context (`page.screenshot` JPEG `<= 350 KB`, quality `78→62→48`) | 25s | Not cached | Dismisses cookie banners; captures `desktop-hero.jpg`, `mobile-hero.jpg`, injects up to 4 deterministic pin overlays (`desktop-annotated.jpg`, `mobile-annotated.jpg`), saves up to 2 element crops (`crop-1.jpg`, `crop-2.jpg`) in `./output/<id>-assets/`. In Stage 3, `captureCompetitor1Screenshots` captures `competitor1-desktop.jpg` & `competitor1-mobile.jpg`. |
| 13 | `multi-page-crawl.ts` (`runMultiPageCrawl`) | `fetchWithTimeout` (`pLimit(3)`, up to 8 pages) | 25s total (`12s`/page) | 48h | `selectCommercialPaths()` prioritizes commercial nav/sitemap paths; regex-parses status, redirect, title, meta, H1, word count (excluding nav/footer/script/style), missing image alts, OG tags, internal links; summarizes broken/thin/duplicate groups. All failed → `blocked`. |
| 14 | `wayback-history.ts` (`runWaybackHistory`) | Internet Archive CDX API (`collapse=timestamp:6&limit=36`) | 25s | 72h | `firstArchivedYear`, `latestSnapshotDate`, `capturesLast12Months`, `estimatedLastMajorChangeDate` (`>35%` monthly avgBytes jump), `monthlyTimeline`. Empty/header-only → `insufficient_data`; `429` → `blocked`. |
| 15 | `brand-reputation.ts` (`runBrandReputationRecon`) | Reuses `SerpProvider` (Stage 2b) | Provider timeout | 48h | Runs `"${businessName}" ${location}` for Knowledge Graph / GBP rating & reviews, 3rd-party review sites, Brand #1 ownership, competitor brand-bidding ads, social URLs; plus `site:${domain}` for `indexCoverage` (skipped if `leanSerpMode && sitemapFound`). |
| 16 | `social-activity.ts` (`runSocialActivity`) | `HEAD` (fallback `GET` on `405`) via `pLimit(3)` (Stage 2b) | 6s/URL | 72h | Checks 7 platforms (`Instagram`, `Facebook`, `LinkedIn`, `TikTok`, `YouTube`, `X`, `WhatsApp`). Maps `404`/`410` → `broken_link`, `403`/`429`/`999` → `linked_unverified`, `2xx–3xx` → `linked_and_found`, SERP-only → `found_in_serp_not_linked`. |
| 17 | `paid-ad-signals.ts` (`runPaidAdSignals`) | Pure deterministic synthesis (Stage 2b) | Sync | N/A | Categorizes `adPixels`, `analyticsTools`, `crmAndEmail`, `conversionTools`, SERP paid ads, Google Ads Transparency link, and flags `adSpendLeakWarning` if `Google Ads` or `Meta Pixel` runs alongside `mobPerf < 60` or missing above-fold CTA. |
| 18 | *(Logical module #18 in UI/docs)* | `@axe-core/playwright` + Decision/Scoring layer | — | — | Note: `src/modules/` has 17 files (`brand-reputation`, `browser-recon`, `crt-subdomains`, `crux`, `dns-hygiene`, `mdn-observatory`, `multi-page-crawl`, `open-pagerank`, `pagespeed`, `paid-ad-signals`, `rdap`, `sitemap-ai-readiness`, `social-activity`, `tranco`, `ux-cro-brand`, `visual-capture`, `wayback-history`); `docs/SYSTEM_REPORT.md` & `client-audit-tabs.ts` refer to the combined recon + Axe/Decision telemetry as "18 sources/modules". |

*Why built this way:* Isolating each collector behind the `ModuleResult<T>` seam (`runWithCacheAndIsolation` in `src/utils/http.ts`) guarantees one flaky OSINT endpoint (`crt.sh`, Wayback, CrUX) never crashes an audit (`ADR-005`), while `onPageReady` in `browserRecon` avoids opening a second browser for `uxCroBrand`.

#### Stage 2: Query Building, SERP Discovery, Blocklist & Verification (`src/serp/*`, `src/constants/directory-blocklist.ts`)
1. **Query Builder (`src/serp/query-builder.ts`):** `resolveBusinessScope()` inspects Shopify/WooCommerce/Product schema/shop nav links when `scope="auto"` to pick `"local"` vs `"national_ecommerce"`. `sanitizeKeywordTerms()` splits comma/semicolon terms, runs `stripMarketingFluff()`, sorts multi-word concrete terms first, and keeps up to 2 queries (`queriesUsed[]`). `buildTargetQuery()` appends city (local) or country label (national e-commerce), or falls back to `<title>`/`<h1>`/domain stem.
2. **SERP Providers (`src/serp/provider-factory.ts`, `brightdata.ts`, `serper.ts`):** `createSerpProvider()` selects `BrightDataSerpProvider` (primary Google `25s` + Bing `35s`, `brd_json=1`, `num=20`) with `SerperSerpProvider` (`15s`, Google-only, skips Bing) as automatic fallback in `auto` mode. Both normalize organic, local pack, Knowledge Graph, PAA, related searches, paid ads, and `estimatedTotalResults`.
3. **3-Layer Competitor Filtering (`src/constants/directory-blocklist.ts`, `src/serp/competitor-finder.ts`, `src/serp/competitor-verifier.ts`):**
   - **Layer 1 (`isExcludedCompetitorDomain`):** Checks `./data/custom-blocklist.json`, `.gov`/`.edu`/`.ac.*` TLDs, `tripadvisor.*`/`amazon.*`, and regional presets (`global`, `za`, `us`, `uk`, `au`).
   - **Layer 2 (`isSerpDirectoryHeuristic`):** Regex filters listicles/quote-aggregators (`top 10`, `compare quotes`, `business directory`).
   - **Layer 3 (`verifySerpCompetitors`):** Sends up to 15 candidates + `ProspectVerificationProfile` to Gemini (`gemini-3.5-flash-lite`, 48h cache in `serp-verifier`) or `evaluateCandidateDeterministically()`. Rejects `directory_or_aggregator`, `agency_or_vendor`, `editorial_or_news`, `unrelated`, or `relevanceScore < 55`. Ranks `direct_competitor` > `indirect_competitor` > Google rank presence > `relevanceScore DESC`. Top 3 become `selectedCompetitors`, next 3 become `backupCandidates`, all 15 are logged in `serpCandidatesLog[]`, and `< 3` survivors attaches an honesty `reviewWarning`.
   - *Why built this way:* Local SMB SERPs in South Africa/global markets are flooded with lead marketplaces (`snupit`, `hellopeter`, `bark`) and marketing agencies; 3-layer filtering + the honesty gate prevent benchmarking the prospect against a directory (`ADR-007`, `ADR-015`).

#### Stage 3: Competitor Benchmarking & Page-Gap Diff (`src/orchestrator/competitor-benchmark.ts`, `src/analysis/page-gap-diff.ts`)
1. **`benchmarkCompetitors()` (`competitor-benchmark.ts`):** Runs one batched `fetchOpenPageRank([prospect, ...competitors])` call (`ADR-013`), then `pLimit(2)` across the top 3 competitors running 5 modules each (`browserRecon`, `pagespeed` Mobile-only default per `ADR-006`, `sitemapAiReadiness`, `dnsHygiene`, `mdnObservatory`). A post-recon marketplace safety net (`detectMarketplaceFromNav`) checks nav labels (`become a pro`, `post a job`, etc.) and auto-promotes `backupCandidates[0]` if triggered. In `full-audit.ts`, `captureCompetitor1Screenshots()` runs concurrently to capture rival #1's desktop/mobile hero shots.
2. **`computePageGapDiff()` (`page-gap-diff.ts`):** Guarded by `insufficient_data` if prospect DOM failed AND sitemap has 0 URLs. Strips boilerplate/blog/utility paths (`isBoilerplatePath`), tokenizes/singularizes paths and nav labels, checks prospect coverage (`tokenOverlapRatio >= 0.6`), clusters competitor gaps across domains (`exact` OR `jaccard >= 0.55 && shared >= 2`), and returns the Top 8 ranked by competitor count, nav presence, and category (`service > location > trust_conversion > content`).

#### Stage 3.5: Scoring & Strategic Decision Engine (`src/scoring/health-score.ts`, `src/analysis/decision-engine.ts`)
- **Legacy 5-Pillar Score (`computeHealthScore`):** `speedAndCwv` (30%), `onPageTechnicalSeo` (25%), `securityAndEmail` (15%: 50% MDN + 50% SPF, `-30` missing DMARC / `-15` `p=none`), `authorityAndFreshness` (15%: 60% OPR + 40% sitemap freshness), `aiSearchReadiness` (15%: `-35` missing entity schema, `-10` per blocked AI bot up to `-40`, `-15` missing `/llms.txt`).
- **V3 6-Pillar Client Score (`computeV3HealthScore`, `ADR-020`):**
  - `speedAndMobile` (**20%**): Mobile PSI score (`+10` if all 3 CrUX metrics good; `-5` per poor CrUX metric).
  - `uxAndConversion` (**20%**): Starts at 100; deducts for missing desktop/mobile above-fold CTA (`-15`/`-15`), no click-to-call/WhatsApp/form (`-20`, or `-8` no tel/WA), no trust signals (`-10`), mobile horizontal overflow (`-15`), `>3` small tap targets (`-8`), broken images (`-12`), critical/serious Axe violations (`-5` each up to `-15`, or `-6` if `>2` serious).
  - `searchAndMultiPageSeo` (**20%**): 50% `scoreOnPageTechnicalSeo` + 30% `multiPageCrawl` (`-15`/broken page max 35, `-7`/thin page max 20, `-10` dup titles, `-10` missing alts `>3`, `-5` missing OG) + 20% Google target rank (`<=3`: 100, `<=10`: 75, `<=20`: 50, unranked: 25).
  - `onlineActivityBrandSocial` (**15%**): 35% `socialActivity` (`35 + active*15`, `-25` broken links) + 35% `brandReputation` (`40`, `+25` Rank #1, `+15` GBP found, `+20` `>=10` reviews / `+10` `>0`) + 15% `waybackHistory` (`>=6` captures/12m: 90, `>=2`: 70, else 45) + 15% `paidAdSignals` (`35` if `adSpendLeakWarning` else `85`).
  - `authorityAndCompetitive` (**10%**): Re-scaled `scoreAuthorityAndFreshness` (60% OPR / 40% freshness).
  - `securityEmailAiReadiness` (**15%**): 60% `scoreSecurityAndEmail` + 40% `scoreAiSearchReadiness`.
  - **Dynamic Re-Normalization:** Sub-weights and pillar weights sum to `availableWeightPercent`; confidence is `high` (`>=80%`), `medium` (`>=50%`), or `low` (`<50%`).
- **Decision Engine (`runDecisionEngine` in `decision-engine.ts`):**
  - Classifies 1 of 5 **Strategic Archetypes** (`paying_for_clicks_leaky_site`, `invisible_on_search_solid_site`, `outpaced_by_faster_rivals`, `trust_and_deliverability_risk`, `growth_optimization_ready`), with an explicit speed guard (`lcp <= 4.0s`) preventing slow sites from being mislabeled "solid site".
  - Evaluates up to 10 deterministic opportunity rules, scores Impact (1–10) & Effort (1–10), assigns 4 quadrants (`classifyQuadrant`) and `days_1_30` / `days_31_60` / `days_61_90` (`assignRoadmapPhase`), and caps at top 8.
  - *Why deterministic scoring precedes LLM:* Ensures repeatable, auditable numbers and roadmap prioritization before any generative text runs (`ADR-020`).

#### Stage 4: Evidence Packing, Synthesis, Guardrails & Dual-PDF Rendering (`src/synthesis/*`, `src/pdf/*`, `src/config/branding.ts`)
1. **Evidence Packing (`packVerifiedEvidence` in `src/synthesis/evidence-packer.ts`):** Formats bytes (`KB`/`MB`), ms (`ms`/`s`), trims asset URLs to 3 path segments, resolves `clientDisplayName` (preferring shorter cleaned GBP title over `<title>`), and segregates all non-`ok` modules into `unavailableSignals[]`.
2. **Narrative Compilation (`gemini-compiler.ts`, `fallback-compiler.ts`, `text-guard.ts`):**
   - `runStage4SynthesisAndPdf()` (`full-audit.ts:267`) runs `compileReportNarrative()` (legacy `CompiledReportNarrative`) and `compileDualReportNarrative()` (`ClientDualNarrative`) concurrently via `Promise.all()`.
   - Gemini (`gemini-3.5-flash-lite`, `25s` timeout, 2 retries `[1500ms, 4000ms]` on `429`/`503`) returns JSON validated by Zod (`CompiledReportNarrativeSchema`, `ClientDualNarrativeSchema`), automatically falling back to `buildDeterministicNarrative()` / `buildDeterministicDualNarrative()`.
   - `applyTextGuardAndAntiHallucination()` and `applyDualTextGuardAndAntiHallucination()` truncate at word boundaries (`truncateAtWordBoundary`), run `lintAndCleanClientCopy()` (replaces 11 slop phrases, detects 24 banned words, strips `!` and trailing periods on titles), and replace any string matching `containsHallucinatedMetric()` or `containsInternalJargon()` with the deterministic fallback.
3. **Branding, Assets & SVG Diagrams (`src/config/branding.ts`, `src/pdf/asset-embedder.ts`, `src/pdf/diagrams.ts`, `src/pdf/svg-charts.ts`):**
   - `loadBrandingConfig()` merges `./data/branding.json` > `AGENCY_*` env > `DEFAULT_BRANDING` (`#03192A` / `#FE8C08`), embedding local logos `<= 250 KB` as `data:` URIs (`loadBrandingLogoDataUri`).
   - `embedAuditVisualAssets()` reads up to 8 JPEGs (`<= 500 KB` each) from `./output/<id>-assets/` as base64 `data:image/jpeg` URIs.
   - `diagrams.ts` renders 8 XSS-escaped inline SVGs (`1`–`6`, `7a`, `7b`: `renderScoreDonutSvg`, `renderRadarChartSvg`, `renderSpeedWaterfallSvg`, `renderConversionFrictionFunnelSvg`, `renderActivityTimelineSvg`, `renderComparisonBarsSvg`, `renderSiteGapDiagramSvg`, `renderImpactEffortMatrixSvg`).
4. **PDF Rendering (`src/pdf/renderer.ts`, `brief-template.ts`, `dossier-template.ts`, `template.ts`, `shared-styles.ts`):**
   - `renderAuditPdf()` writes the self-contained HTML, opens an isolated Playwright `BrowserContext`, aborts all non-`data:`/`about:blank` network requests (`ADR-017`), checks `.page` `scrollHeight <= clientHeight + 2`, calls `page.pdf({ format: "A4", printBackground: true, margin: 0 })`, and verifies `countPdfPages()` (`2` for Brief/legacy, `8` for Dossier).
   - `brief-template.ts` (2p): Page 1 = Masthead + Score Donut + Brand/Verdict + Annotated Desktop/Mobile Hero + 6-Pillar Breakdown; Page 2 = Competitor Matrix + Top Rival Hero + Top 3 Priority Fixes + Dossier Teaser CTA.
   - `dossier-template.ts` (8p): P1 Cover/Radar/Archetype; P2 UX Teardown + Callouts + Crops + CRO/Axe; P3 Speed/CWV/Waterfall/Friction Funnel/Culprits; P4 Brand/GBP/Wayback/Social/Marketing Stack; P5 Rival Showdown + Authority Bars + Matrix; P6 Multi-Page Crawl + Email/Security + AI Readiness; P7 Site Gap Map + Missing Pages + PAA/Related; P8 30-60-90 Roadmap + 2×2 Matrix + CTA.

#### Full Audit Orchestration (`runFullAudit` in `src/orchestrator/full-audit.ts`)
Execution order: `recordApiUsage("auditsRunThisMonth")` → `stage1_recon` (`runStage1Recon` with `keepBrowserOpen: true`) → `stage2_serp` (`buildTargetQuery` → parallel Google/Bing queries with Serper fallback → `prepareSerpCandidatePool` → `verifySerpCompetitors` → `runBrandReputationRecon` → `runSocialActivity` → `runPaidAdSignals`) → `stage3_competitors` (`Promise.all([benchmarkCompetitors, captureCompetitor1Screenshots])` → `computePageGapDiff` → `computeV3HealthScore` → `runDecisionEngine`) → `stage4_synthesis` + `stage4_pdf` (`runStage4SynthesisAndPdf`) → `completed` → `finally closeBrowser()`. Also supports `swapCompetitorAndRecompile()`, `updateDualNarrativeAndRecompilePdfs()`, and `recompileAuditPdfsWithCurrentBranding()` (`ADR-012`).

---

### 1.4 Persistence, Caching, Rate-Limiting & Utilities

| State Type | Location & Module | Mechanism & Limits | Where It Breaks Down for Hosted Outreach |
|---|---|---|---|
| **Collector TTL Cache** | `./data/cache/<source>/<sha256>.json` (`src/utils/cache.ts`) | Atomic `.tmp` + `fs.rename()` (3-attempt Windows `EPERM`/`EBUSY` retry); `48h` volatile / `72h` slow TTL. | Ephemeral cloud filesystems wipe cache on redeploy; no shared cache across worker + web processes; unbounded disk growth (no LRU/eviction). |
| **Saved Audits & Assets** | `./output/<id>-full.json`, `-audit.*`, `-executive-brief.*`, `-full-dossier.*`, `<id>-assets/` (`src/server/store.ts`) | `id = registrableDomain`; `listSavedAudits()` reads & parses every `-full.json` on disk; `saveAuditReport()` overwrites in place. | **Single-snapshot overwrite:** re-auditing erases prior history/score deltas. **O(N) full-JSON reads** on every dashboard load. Local disk breaks on stateless hosts. |
| **Job Queue & Batch State** | In-memory `Map` + `./data/queue-state.json` (`src/server/jobs.ts`) | `pLimit(1)` sequential limiter; max 100 in-memory jobs; batch state saved atomically; no retry/backoff queue. | Single-audit jobs vanish on restart; SSE requires sticky single process; no scheduled follow-up/campaign job engine. |
| **Quota / Usage Tracker** | `./data/usage-YYYY-MM.json` (`src/utils/usage-tracker.ts`) | In-process write queue + atomic rename tracking uncached calls (`brightDataSerp`, `serperSerp`, `openPageRankDomains`, `pageSpeedCalls`, `geminiCalls`, `auditsRunThisMonth`). | File-locked to one instance; misses Gemini verifier calls (`competitor-verifier.ts`); no hard pre-flight budget enforcement. |
| **Branding & Blocklist** | `./data/branding.json`, `./data/agency-logo.*`, `./data/custom-blocklist.json` | File-backed JSON + serialized write queue for blocklist. | Local disk only; no multi-domain sender identities or OAuth token encryption/persistence. |
| **Browser Singleton** | `src/utils/browser.ts` (`withIsolatedBrowserContext`) | Single headless Chromium process (`--no-sandbox`, `--disable-dev-shm-usage`), isolated `BrowserContext` per target. | No crash recovery if Chromium dies (`browserPromise` stays rejected forever until restart); heavy RAM (~300–500 MB) for $0 serverless tiers. |

---

### 1.5 Test Coverage Overview (`tests/*.ts`)

The Vitest suite comprises **11 files (48+ assertions)** running fast unit, mocked-API, and real Playwright PDF binary tests:
- `phase1.test.ts`: URL/`tldts` parsing, `detectWafChallenge`, 5-pillar dynamic re-weighting, atomic cache TTL.
- `phase2.test.ts`: Calibrated scoring guards, regional directory blocklist, Serper/BrightData normalizers, Page-Gap Diff clustering & `insufficient_data` guard.
- `phase3.test.ts`: Pre-Phase-3 listicle/directory heuristics, `packVerifiedEvidence`, `applyTextGuardAndAntiHallucination`, 2-page PDF binary compilation.
- `phase4.test.ts`: Speed/byte/asset formatting, custom blocklist CRUD, Hono `/api/audits`, traversal `400`, `PATCH /narrative` recompile, `/api/blocklist`, `/api/audits/parse-csv`.
- `v1_1_open_pagerank.test.ts`: `computeAuthorityTrend`, mocked `fetchOpenPageRank` bulk + 72h cache + `401`/`403`/`429`, OPR PDF rendering.
- `v2_magnify.test.ts`: Query sanitizer & scope detection, deterministic competitor verifier + honesty warning, `DELETE`, inline PDF, JSON export, `/api/system/status`.
- `v2_1_security_hardening.test.ts`: SSRF IP/protocol rejection, `redactSecrets`, `assertSafeAuditId` traversal, XSS escaping + Playwright PDF offline network sandbox.
- `v3_sprint1_intelligence.test.ts`: Wayback CDX parsing, multi-page crawl summary, social WAF `999`/`403` vs `404`, paid ad spend leak, 6-pillar scoring + Decision Engine archetype, `-assets/` deletion.
- `v3_sprint2_dual_pdf.test.ts`: `cleanBrandDisplayName`, archetype speed guard, branding config/hex validation, all 8 SVG diagrams + XSS escaping, `ClientDualNarrative` + Brief (2p) & Dossier (8p) PDF binaries.
- `v3_sprint3_ui.test.ts`: Branding CRUD, asset path containment, `PATCH /dual-narrative`, `POST /recompile-pdfs`, Brief/Dossier inline PDF streaming.
- `v3_1_craft_and_persistence.test.ts`: `lintAndCleanClientCopy`, zero-slop deterministic dual narrative, `usage-tracker.ts`, `/api/jobs/active`, batch queue crash recovery, `PATCH /workflow`, editorial PDF HTML checks.

**Untested Surfaces:**
1. Zero automated tests for live/mocked orchestrators (`runStage1Recon`, `runFullAudit`, `benchmarkCompetitors`, `swapCompetitorAndRecompile`).
2. Zero unit/integration tests for 12 of 17 collector modules (`browser-recon` network/DOM path, `pagespeed`, `crux`, `dns-hygiene`, `mdn-observatory`, `tranco`, `rdap`, `crt-subdomains`, `sitemap-ai-readiness`, `ux-cro-brand`, `visual-capture`, `brand-reputation`).
3. Zero tests for `gemini-compiler.ts` (API response parsing, `429`/`503` retry, fallback trigger).
4. Zero tests for `jobs.ts` background execution, `enqueueBatchJobs` + `resumeBatchQueue` execution, or SSE event streaming.
5. Zero automated Playwright browser tests for the SPA UI (`client-app.ts`, `client-audit-tabs.ts`).

---

## Part 2: Stage-by-Stage Gap Diagnosis & Improvement Plan (R2)

Using the `codebase-design` vocabulary (**module**, **interface**, **depth**, **seam**, **adapter**, **leverage**, **locality**), below is the stage-by-stage diagnosis and prioritized (`P0` = critical correctness/cost/persistence fix, `P1` = high-leverage upgrade, `P2` = polish/completeness) improvement plan.

---

### Stage 0: Lead Intake, Batch CSV & UI Shell (`src/server/views/*`, `src/server/app.ts`)
- **Diagnosed Gaps:**
  1. **No Contact / Outreach Fields:** `RunAuditSchema` and `parseLeadsFromCsvText()` (`app.ts:54, 164`) drop contact name, contact email, phone, company name, and Outscraper ratings/place IDs—discarding cold-email personalization data right at intake.
  2. **Shallow Unchecked Client JS:** `client-app.ts` (945 lines) and `client-audit-tabs.ts` (377 lines) are raw template strings with zero TypeScript checking, global mutable state (`activeAudit`, `auditsCache`), and native `prompt()`/`confirm()` dialogs for competitor swap (`client-app.ts:25`).
  3. **CDN Font Coupling:** `renderDashboardHtml()` (`index.ts:126`) depends on `fonts.googleapis.com`, breaking offline typography consistency.
- **Improvement Plan:**
  - `P0` Extend `RunAuditSchema` & `parseLeadsFromCsvText()` (`src/server/app.ts`) to ingest and validate contact fields (`contactName`, `contactEmail`, `contactTitle`, `companyName`, `sourceUrl`, `industryVertical`), storing leads as first-class records before audits run.
  - `P1` Replace browser `prompt()`/`confirm()` swap flow (`client-app.ts`) with an inline modal suggesting `backupCandidates[]` and one-click block+swap.
  - `P2` Add lightweight TypeScript-checked client bundle (e.g., `esbuild` single-file compile or strict typed API client) and self-host `Outfit`/`JetBrains Mono` WOFF2 subsets.

---

### Stage 1: Prospect Recon, Browser Capture & Collectors (`src/orchestrator/stage1.ts`, `src/modules/*.ts`, `src/utils/browser.ts`)
- **Diagnosed Gaps:**
  1. **Duplicate Chromium Navigation (`stage1.ts:114` vs `68`):** `runVisualCapture` runs *after* `browserRecon` closes its `BrowserContext`, forcing a second full `page.goto()` to the prospect homepage (adding 5–25s latency and doubling WAF block risk). When `browserRecon` hits cache, `uxCroBrand` + `visualCapture` can trigger up to 2–3 separate loads.
  2. **Silent Crash on Dead Browser Singleton (`utils/browser.ts:9`):** If Chromium crashes or OOMs, `browserPromise` remains cached forever, failing every subsequent audit until process restart.
  3. **Hardcoded Empty `failedHeaders` (`mdn-observatory.ts:74`):** `runMdnObservatory` discards failed test names (`failedHeaders: []`), leaving `decision-engine.ts:324` printing empty parentheses `()` in security recommendations.
  4. **Weak Cache Key & Plain-Fetch Crawl (`social-activity.ts:211`, `multi-page-crawl.ts:253`):** `social-activity` keys only on URL *counts* (`domUrls.length::serpUrls.length`), serving stale links if URLs change; `multi-page-crawl` uses plain `fetch` + regex, returning 0 words on JS-rendered SPAs (React/Next CSR/Wix).
  5. **Latency & SSRF Gaps (`wayback-history.ts`, `url.ts`):** Wayback CDX has a 25s timeout that drags down Stage 1 tail latency; `assertSafePublicUrl` checks URL strings only—not DNS-resolved A/AAAA IPs (vulnerable to DNS rebinding in hosted environments).
  6. **Unlinked Collector Output (`tranco.ts`, `crt-subdomains.ts`):** Collected in every Stage 1 run but omitted from V3 scoring and PDFs.
- **Improvement Plan:**
  - `P0` Unify `browserRecon`, `uxCroBrand`, and `visualCapture` behind a single deep **Page Inspection Session** seam inside `runStage1Recon` (`stage1.ts`) so uncached runs execute `page.goto()` **once** (`onPageReady` runs `analyzeUxCroBrandOnPage` → `captureVisualsOnPage`), cutting Stage 1 browser time by ~50%.
  - `P0` Add Chromium `browser.on("disconnected")` reset + DNS-resolution SSRF guard (`dns.lookup` IP check before `fetch`/navigation) in `src/utils/browser.ts` and `src/utils/url.ts`.
  - `P1` Fix `runMdnObservatory` (`mdn-observatory.ts`) to fetch `/api/v2/analyze` or derive missing headers from `browserRecon.headers`; fix `social-activity.ts` cache key to hash actual sorted URLs; cap Wayback CDX timeout at `8_000ms` (`wayback-history.ts`) with early non-blocking settlement.
  - `P2` Add Playwright fallback in `multi-page-crawl.ts` when plain `fetch` returns `<100` words on a detected JS framework (`Next.js`/`React`/`Wix`); extract **email addresses & contact forms/pages** via `[Proposed New]` `src/modules/contact-discovery.ts` during `multi-page-crawl` to enrich cold outreach lead discovery.

---

### Stage 2: Query Building, SERP Discovery & Competitor Verification (`src/serp/*`, `src/modules/brand-reputation.ts`)
- **Diagnosed Gaps:**
  1. **Missing Serper Fallback on Brand/Index Queries (`full-audit.ts:942`):** `runBrandReputationRecon` receives only `serpRes.provider`—if Bright Data fails or times out, Brand SERP & GBP reviews fail instead of falling back to `serpRes.fallbackProvider`.
  2. **Uncounted Gemini Usage (`competitor-verifier.ts:267`):** `verifySerpCompetitors` calls Gemini without `recordApiUsage("geminiCalls", 1)`, skewing the Free Quota Meter.
  3. **High SERP Credit Burn:** Default mode burns up to 6 SERP requests per audit (2 queries × Google/Bing + Brand SERP + `site:`), exhausting Serper's 2,500 lifetime credits in ~400 audits.
- **Improvement Plan:**
  - `P0` Wrap `SerpProvider` + `fallbackProvider` into a single **ResilientSerpAdapter** behind the `SerpProvider` interface (`provider-factory.ts`), giving `runBrandReputationRecon` and `full-audit.ts` automatic fallback locality.
  - `P0` Call `recordApiUsage("geminiCalls", 1)` in `competitor-verifier.ts`.
  - `P1` Add a `local_pack_only` / 1-query smart budget mode (`leanSerpMode` default for batch outreach) and extract Google Business Profile contact/category/website fields into the unified Lead profile.

---

### Stage 3: Competitor Benchmarking & Page-Gap Diff (`src/orchestrator/competitor-benchmark.ts`, `src/analysis/page-gap-diff.ts`)
- **Diagnosed Gaps:**
  1. **Duplicate Competitor #1 Browser Load (`full-audit.ts:997-1008`):** `benchmarkCompetitors` runs `runBrowserRecon` on Competitor #1, and `captureCompetitor1Screenshots` concurrently launches a *second* Playwright context to load the exact same URL.
  2. **Double Prospect OPR Lookup on `--no-cache` (`stage1.ts:78` + `competitor-benchmark.ts:230`):** Prospect OPR is fetched in Stage 1 and included again in Stage 3's bulk call.
  3. **Incomplete `swapCompetitorAndRecompile` (`full-audit.ts:632-765`):** Does not pass `auditId` or `outputDir` to `runStage4SynthesisAndPdf`, breaking custom output directories and missing `<auditId>-assets/` embedding; also fails to re-capture `competitor1-desktop.jpg` when Competitor #1 is swapped.
  4. **Region-Biased Page-Gap Heuristics (`page-gap-diff.ts:95-152`):** `LOCATION_HINTS` and `SERVICE_HINTS` are hardcoded to South African suburbs and home-services terms (`geyser`, `sandton`, `roodepoort`).
- **Improvement Plan:**
  - `P0` Fix `swapCompetitorAndRecompile()` (`full-audit.ts`) to forward `auditId`, `outputDir`, and re-capture `captureCompetitor1Screenshots` if rank #1 changed.
  - `P1` Capture Competitor #1 screenshots inside `benchmarkCompetitors` during Competitor #1's `runBrowserRecon` `onPageReady` hook (eliminating 1 full Chromium navigation per audit) and pass Stage 1 prospect OPR directly to `benchmarkCompetitors` instead of re-querying it.
  - `P2` Parameterize `page-gap-diff.ts` location/service dictionaries by `country` and vertical, and expose competitor comparison deltas as structured **email merge variables** (e.g., `{{top_competitor}}`, `{{missing_pages_count}}`).

---

### Stage 3.5: Scoring & Strategic Decision Engine (`src/scoring/health-score.ts`, `src/analysis/decision-engine.ts`)
- **Diagnosed Gaps:**
  1. **Dual Scoring Split:** `stage1.ts` computes the V1/V2 5-pillar `healthScore`, while `full-audit.ts` computes the V3 6-pillar `v3HealthScore` at the end of Stage 3; `--stage1-only` never gets `v3HealthScore`, and legacy `template.ts` vs V3 PDFs disagree on score numbers.
  2. **Unused Rich Signals in Decision Engine (`decision-engine.ts`):** Hardcoded 10 `if`-branches ignore `@axe-core/playwright` accessibility violations (`ux.accessibility.criticalCount`), `multiPageCrawl` duplicate titles/metas/missing OG tags, and `rdap` expiry risk; also lacks an **ICP fit / outreach hook** ranking (which finding makes the best cold email opener).
- **Improvement Plan:**
  - `P1` Consolidate scoring behind one unified V3 6-pillar interface (`computeV3HealthScore` supporting partial Stage 1 inputs cleanly) and phase out legacy 5-pillar duplication.
  - `P1` Add Decision Engine rules for critical WCAG violations, duplicate titles/metas, missing OG tags, and rank a deterministic `primaryOutreachHook` (highest-contrast, easiest-to-verify pain point) alongside `[Proposed New]` `src/scoring/icp-fit.ts`.

---

### Stage 4: Evidence Packing, AI Synthesis & Guardrails (`src/synthesis/*`)
- **Diagnosed Gaps:**
  1. **Wasted Double LLM Synthesis (`full-audit.ts:267-270`):** Every audit invokes **two** Gemini calls (`compileReportNarrative` + `compileDualReportNarrative`) in parallel—even though V3 Dual PDFs only consume `dualNarrative`.
  2. **Incomplete Anti-Hallucination & Slop Enforcement (`text-guard.ts:21, 166`):** `HALLUCINATED_METRIC_PATTERNS` catches `monthly searches/visitors/clicks/backlinks` and `$`/`R` amounts, but misses `£`/`€` currency, fabricated conversion `%` claims, and doesn't cross-check numbers against `VerifiedEvidenceBundle`. Furthermore, 13 of 24 `BANNED_SLOP_WORDS` are only logged in `slopHits` rather than replaced, and `guardFix` never logs `slopHits`.
  3. **No Cold-Email Copy/Snippet Synthesis Seam:** Synthesis outputs PDF narratives only—not verified, anti-slop outreach hooks or PS lines grounded in the same `VerifiedEvidenceBundle`.
- **Improvement Plan:**
  - `P0` Stop calling legacy `compileReportNarrative` when `pdfMode` is `"both" | "brief" | "dossier"` unless legacy `-audit.pdf` is explicitly requested (cuts Gemini calls per audit by **50%**).
  - `P1` Upgrade `text-guard.ts` to cover `£`/`€` and unverified `%` lift claims, auto-replace or trigger deterministic fallback on any remaining `BANNED_SLOP_WORDS`, and validate every cited domain/score against `VerifiedEvidenceBundle`.
  - `P2` Add an optional `outreachSnippets` block (`verifiedHook`, `peerComparisonLine`, `quickWinTeaser`) to `ClientDualNarrative` / `VerifiedEvidenceBundle` so email templates draw from the exact same anti-slop verified facts as the Brief PDF.

---

### Stage 5: PDF & Lead-Magnet Rendering (`src/pdf/*`, `src/config/branding.ts`)
- **Diagnosed Gaps:**
  1. **Triple PDF Compilation in UI Runs (`jobs.ts:152` + `full-audit.ts:296-338`):** Because `jobs.ts` passes `pdfOut: "${auditId}-audit.pdf"`, every UI run compiles **3 PDFs** (legacy 2p + Brief 2p + Dossier 8p) in 3 sequential `BrowserContext`s.
  2. **Overflow Detection Without Recovery (`renderer.ts:72-80, 116-140`):** `renderAuditPdf` detects `scrollHeight > clientHeight + 2` and wrong page counts (`!== 2` or `!== 8`) but only pushes a warning string and still writes a broken PDF.
  3. **Linux Font Drift Risk (`shared-styles.ts:67`):** Uses `"Inter", "Segoe UI", system-ui` without embedded `@font-face`, causing line-wrap and height differences when migrating from Windows to Linux cloud containers.
  4. **Unused Visual Assets (`embedAuditVisualAssets`):** Loads `competitor1Mobile` into memory on every render even though neither `brief-template.ts` nor `dossier-template.ts` embeds it (note: `assets.mobileHero` is referenced as a fallback via `assets.mobileAnnotated ?? assets.mobileHero` in `brief-template.ts:75` and `dossier-template.ts:129`); PDFs are static attachments with zero clickable web-view/CTA tracking links.
- **Improvement Plan:**
  - `P0` Remove legacy `pdfOut` from `jobs.ts` so UI runs render only Brief (2p) + Dossier (8p) inside **one shared `BrowserContext`** (2 pages/tabs or sequential `setContent` on 1 page), cutting PDF render overhead by >40%.
  - `P0` Add deterministic **overflow auto-recovery** in `renderBriefPdf`/`renderDossierPdf` (e.g., step down image height / compact padding class / tighten fix card body if `overflows` or `pageCount` mismatches, and fail/flag clearly if still overflowing).
  - `P1` Embed a clean subsetted WOFF2 font (`Inter` / `JetBrains Mono` as base64 `@font-face` in `shared-styles.ts`) so A4 pagination is pixel-identical across Windows and Linux Docker hosts (essential for GitHub Actions `ubuntu-latest`).
  - `P2` Evolve static PDF attachments into **hosted interactive Audit Microsites (`/r/:slug`)** + Quick-Win Fix Packs + 2-tier delivery (detailed in Part 4).

---

### Stage 6: Persistence, Caching, Jobs & Server/API (`src/server/*`, `src/utils/*`)
- **Diagnosed Gaps:**
  1. **Domain-Slug Overwrite & O(N) Directory Scans (`store.ts:92`, `jobs.ts:135`):** Using `registrableDomain` as the sole `auditId` overwrites prior audits on re-run, and `listSavedAudits()` reads + JSON-parses every multi-hundred-KB `-full.json` file on every request.
  2. **Non-Atomic Batch Status & Volatile Job Map (`jobs.ts:126, 284, 333`):** `enqueueBatchJobs` marks all queued items `"running"` instead of `"pending"`, `updateBatchItemStatus` lacks a write mutex, single jobs live only in RAM (`Map`), and `enqueueAuditJob` leaves Playwright open indefinitely (`keepBrowserOpen: true`).
  3. **Zero Auth / Single-Local-Disk Assumption (`app.ts`, `cache.ts`, `usage-tracker.ts`):** No login/session/API-token guard (unsafe if exposed beyond `127.0.0.1`), and all state lives on local `./data/` and `./output/` disks—incompatible with ephemeral $0 cloud tiers and multi-step outreach workflows.
- **Improvement Plan:**
  - `P0` Introduce repository/port seams under `[Proposed New]` `src/core/ports/` (`LeadRepository`, `AuditRepository`, `CacheRepository`, `ArtifactStore`, `JobDispatcher`) separating domain logic from storage, implemented by **`LocalFsAdapter`** (preserving existing local CLI/UI behavior) and **`Cloudflare D1 + R2 Adapter`** (primary $0 hosted stack, with **`Neon Postgres Adapter`** as portable alternative; avoiding Supabase Free's 7-day inactivity pause). Audits become immutable timestamped `audits` rows linked to persistent `leads` records.
  - `P0` Fix `jobs.ts` batch state (`"pending"` on enqueue, serialized status updates) and close Playwright after idle timeout (e.g., 60s inactivity) to bound RAM.
  - `P1` Add single-operator Google OAuth2 allowlist session auth (or Cloudflare Access) and CSRF/origin checks before hosting beyond `127.0.0.1`.
  - `P2` Add structured JSON logging + audit run telemetry (`stageDurations`, `apiErrors`, `cacheHitRate`) and cache eviction (TTL sweep on `./data/cache/` or R2/D1 cache rows).

---

### Stage 7: Testing & Observability (`tests/*.ts`)
- **Diagnosed Gaps:**
  1. Zero orchestration tests (`runStage1Recon`, `runFullAudit`, `swapCompetitorAndRecompile`) with mocked HTTP/Playwright adapters.
  2. Zero tests for `gemini-compiler.ts` (Zod failures, `429` retries, fallback) and `jobs.ts` SSE/batch recovery execution.
  3. Zero Playwright browser E2E smoke tests covering the 6-tab UI (`client-app.ts`, `client-audit-tabs.ts`).
- **Improvement Plan:**
  - `P1` Add contract tests for `runStage1Recon`, `runFullAudit`, `swapCompetitorAndRecompile`, `gemini-compiler.ts`, and `jobs.ts` SSE using injected mock adapters.
  - `P2` Add a headless Playwright UI smoke test verifying `#/dashboard`, `#/new`, `#/audits/:id` (all tabs), and `#/settings` at `1280×800` with zero console/page errors.

---

## Part 3: Connected Lead-to-Booked-Client Pipeline & KPI Tracking (R3)

### 3.1 Unified Relational Data Model (`[Proposed New]` `migrations/0001_init.sql`)

The schema below targets **SQLite / Cloudflare D1** as primary (with exact portable equivalents for **PostgreSQL / Neon** if chosen). Primary keys use UUIDv7 or ULID strings (`TEXT`) for chronological sorting and edge generation without sequence contention.

#### Core Tables, Columns, Keys, Enums & Indexes

1. **`operators`** (Single-operator workspace profile & agency branding; replaces `./data/branding.json` from `src/config/branding.ts`)
   - `id` (`TEXT PK`)
   - `email` (`TEXT UNIQUE NOT NULL`) — Google OAuth allowlist identity
   - `display_name` (`TEXT NOT NULL`)
   - `agency_name` (`TEXT NOT NULL DEFAULT 'Magnify'`)
   - `agency_tagline` (`TEXT`)
   - `agency_website` (`TEXT`)
   - `agency_phone` (`TEXT`)
   - `physical_postal_address` (`TEXT NOT NULL DEFAULT ''`) — Required for CAN-SPAM / cold-email footer compliance
   - `booking_link` (`TEXT`) — e.g., Cal.com / Calendly / Google Appointment Schedule URL
   - `accent_color` (`TEXT NOT NULL DEFAULT '#FE8C08'`)
   - `primary_dark` (`TEXT NOT NULL DEFAULT '#03192A'`)
   - `logo_r2_key` (`TEXT`)
   - `daily_send_cap` (`INTEGER NOT NULL DEFAULT 30`)
   - `send_window_start_utc` (`TEXT NOT NULL DEFAULT '07:00'`)
   - `send_window_end_utc` (`TEXT NOT NULL DEFAULT '16:00'`)
   - `timezone` (`TEXT NOT NULL DEFAULT 'Africa/Johannesburg'`)
   - `created_at`, `updated_at` (`TEXT NOT NULL`, ISO-8601 UTC)

2. **`oauth_connections`** (Encrypted Gmail OAuth2 credentials)
   - `id` (`TEXT PK`)
   - `operator_id` (`TEXT NOT NULL FK -> operators.id`)
   - `provider` (`TEXT NOT NULL CHECK (provider IN ('gmail'))`)
   - `sender_email` (`TEXT NOT NULL`)
   - `sender_name` (`TEXT NOT NULL`)
   - `account_type` (`TEXT NOT NULL CHECK (account_type IN ('gmail_consumer', 'google_workspace'))`)
   - `scopes` (`TEXT NOT NULL`) — JSON array of granted scopes
   - `access_token_enc` (`TEXT NOT NULL`) — AES-256-GCM ciphertext (`iv:tag:ciphertext`)
   - `refresh_token_enc` (`TEXT NOT NULL`) — AES-256-GCM ciphertext
   - `token_expires_at` (`TEXT NOT NULL`)
   - `gmail_history_id` (`TEXT`) — Last synced `users.history.list` watermark
   - `last_synced_at` (`TEXT`)
   - `status` (`TEXT NOT NULL CHECK (status IN ('connected', 'expired_needs_reauth', 'revoked', 'error'))`)
   - `daily_sent_count` (`INTEGER NOT NULL DEFAULT 0`)
   - `daily_sent_reset_date` (`TEXT NOT NULL`) — `YYYY-MM-DD` evaluated in `operators.timezone` (never UTC midnight) so daily caps reset cleanly at local midnight
   - `created_at`, `updated_at` (`TEXT NOT NULL`)
   - **Indexes:** `UNIQUE(operator_id, sender_email)`

3. **`leads`** (Company/account record; canonical unit in Magnify)
   - `id` (`TEXT PK`)
   - `operator_id` (`TEXT NOT NULL FK -> operators.id`)
   - `registrable_domain` (`TEXT NOT NULL`) — eTLD+1 from `normalizeTargetUrl()` (`src/utils/url.ts`)
   - `normalized_url` (`TEXT NOT NULL`)
   - `company_name` (`TEXT`)
   - `industry_vertical` (`TEXT`) — e.g., `local_trades`, `ecommerce_dtc`, `b2b_services`, `saas`
   - `target_keyword` (`TEXT`)
   - `city` (`TEXT`)
   - `country` (`TEXT NOT NULL DEFAULT 'za'`)
   - `business_scope` (`TEXT NOT NULL DEFAULT 'auto' CHECK (business_scope IN ('auto', 'local', 'national_ecommerce'))`)
   - `source_type` (`TEXT NOT NULL CHECK (source_type IN ('manual', 'csv_import', 'serp_prospecting', 'inbound'))`)
   - `source_url` (`TEXT`) — Compliance lineage URL (GDPR/CAN-SPAM provenance)
   - `lifecycle_state` (`TEXT NOT NULL`) — Enum defined in Section 3.2
   - `icp_fit_score` (`INTEGER`) — `0..100` (Section 4.1)
   - `icp_tier` (`TEXT CHECK (icp_tier IN ('hot', 'warm', 'cold', 'skip'))`)
   - `latest_audit_id` (`TEXT`) — Indexed nullable pointer to latest `audits.id` (no inline FK to avoid circular `CREATE TABLE` order and `PRAGMA foreign_keys = ON` cascade conflicts; updated inside the audit completion transaction)
   - `latest_health_score` (`INTEGER`) — V3 6-pillar score (`0..100`)
   - `latest_archetype_id` (`TEXT`)
   - `owner_notes` (`TEXT NOT NULL DEFAULT ''`)
   - `tags_json` (`TEXT NOT NULL DEFAULT '[]'`)
   - `last_contacted_at` (`TEXT`)
   - `last_replied_at` (`TEXT`)
   - `created_at`, `updated_at` (`TEXT NOT NULL`)
   - **Indexes:** `UNIQUE(operator_id, registrable_domain)`, `INDEX idx_leads_state (operator_id, lifecycle_state)`, `INDEX idx_leads_tier (operator_id, icp_tier, icp_fit_score DESC)`

4. **`lead_contacts`** (Decision-makers & verified email targets per lead)
   - `id` (`TEXT PK`)
   - `lead_id` (`TEXT NOT NULL FK -> leads.id ON DELETE CASCADE`)
   - `full_name` (`TEXT`)
   - `first_name` (`TEXT`)
   - `role_title` (`TEXT`) — e.g., `Founder`, `Managing Director`, `Marketing Lead`
   - `email` (`TEXT NOT NULL`)
   - `email_type` (`TEXT NOT NULL CHECK (email_type IN ('named_personal', 'role_inbox', 'generic_info'))`)
   - `verification_status` (`TEXT NOT NULL CHECK (verification_status IN ('unverified', 'syntax_mx_ok', 'verified_deliverable', 'catch_all', 'risky', 'invalid'))`)
   - `verification_provider` (`TEXT`) — `dns_doh_mx`, `truelist`, `hunter`, `manual`
   - `verified_at` (`TEXT`)
   - `source_url` (`TEXT`) — Exact page/directory URL where found
   - `linkedin_url` (`TEXT`)
   - `is_primary` (`INTEGER NOT NULL DEFAULT 0`) — Boolean `0|1`
   - `do_not_contact` (`INTEGER NOT NULL DEFAULT 0`)
   - `created_at`, `updated_at` (`TEXT NOT NULL`)
   - **Indexes:** `UNIQUE(lead_id, email)`, `INDEX idx_contacts_email (email)`

5. **`audits`** (Historical audit snapshots; replaces single overwrite `<domain>-full.json`)
   - `id` (`TEXT PK`)
   - `lead_id` (`TEXT NOT NULL FK -> leads.id ON DELETE CASCADE`)
   - `tier` (`TEXT NOT NULL CHECK (tier IN ('prescreen', 'full_deep'))`)
   - `status` (`TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed'))`)
   - `schema_version` (`TEXT NOT NULL DEFAULT '3.1.0'`)
   - `v2_health_score` (`INTEGER`)
   - `v3_health_score` (`INTEGER`)
   - `confidence` (`TEXT CHECK (confidence IN ('high', 'medium', 'low'))`)
   - `archetype_id` (`TEXT`)
   - `top_competitor_domain` (`TEXT`)
   - `report_r2_key` (`TEXT`) — Full `FullAuditReport` JSON stored in R2 (avoids D1 1MB row limits & keeps DB small)
   - `evidence_summary_json` (`TEXT`) — Compact JSON of key metrics + `VerifiedEvidenceBundle` highlights for fast template merging & KPI queries
   - `public_slug` (`TEXT UNIQUE`) — Unpredictable 12–16 char slug for `/r/:slug` lead-magnet microsite
   - `microsite_enabled` (`INTEGER NOT NULL DEFAULT 1`)
   - `microsite_views_count` (`INTEGER NOT NULL DEFAULT 0`)
   - `microsite_last_viewed_at` (`TEXT`)
   - `delta_vs_previous_json` (`TEXT`) — Computed score/LCP/DMARC/page-gap diff vs prior `audits` row
   - `duration_ms` (`INTEGER`)
   - `reviewed_by_operator_at` (`TEXT`) — Timestamp of 30-Second Review Gate sign-off
   - `created_at`, `completed_at` (`TEXT NOT NULL`)
   - **Indexes:** `INDEX idx_audits_lead (lead_id, created_at DESC)`, `UNIQUE(public_slug)`

6. **`audit_artifacts`** (R2-backed PDFs, HTML proofs, and compressed JPEG screenshots)
   - `id` (`TEXT PK`)
   - `audit_id` (`TEXT NOT NULL FK -> audits.id ON DELETE CASCADE`)
   - `kind` (`TEXT NOT NULL CHECK (kind IN ('brief_pdf', 'brief_html', 'dossier_pdf', 'dossier_html', 'desktop_hero', 'mobile_hero', 'desktop_annotated', 'mobile_annotated', 'competitor1_desktop', 'competitor1_mobile', 'crop'))`)
   - `r2_key` (`TEXT NOT NULL`)
   - `mime_type` (`TEXT NOT NULL`)
   - `size_bytes` (`INTEGER NOT NULL`)
   - `page_count` (`INTEGER`)
   - `overflow_count` (`INTEGER DEFAULT 0`)
   - `created_at` (`TEXT NOT NULL`)
   - **Indexes:** `INDEX idx_artifacts_audit (audit_id, kind)`

7. **`email_templates`** (Reusable variable-driven outreach templates & step snippets)
   - `id` (`TEXT PK`)
   - `operator_id` (`TEXT NOT NULL FK -> operators.id`)
   - `name` (`TEXT NOT NULL`)
   - `archetype_filter` (`TEXT`) — Optional match to `StrategicArchetypeId` or `all`
   - `subject_template` (`TEXT NOT NULL`)
   - `body_text_template` (`TEXT NOT NULL`)
   - `body_html_template` (`TEXT`) — Optional minimal HTML override; auto-derived from plain text if null
   - `include_tracking_pixel` (`INTEGER NOT NULL DEFAULT 0`) — Default off per `cold-email` best practice; toggleable per template/campaign
   - `created_at`, `updated_at` (`TEXT NOT NULL`)

8. **`campaigns`** (Outreach sequence definitions)
   - `id` (`TEXT PK`)
   - `operator_id` (`TEXT NOT NULL FK -> operators.id`)
   - `oauth_connection_id` (`TEXT NOT NULL FK -> oauth_connections.id`)
   - `name` (`TEXT NOT NULL`)
   - `status` (`TEXT NOT NULL CHECK (status IN ('draft', 'active', 'paused', 'archived'))`)
   - `require_manual_review` (`INTEGER NOT NULL DEFAULT 1`) — Forces Email 1 human approval before scheduling
   - `stop_on_reply` (`INTEGER NOT NULL DEFAULT 1`)
   - `stop_on_domain_reply` (`INTEGER NOT NULL DEFAULT 1`) — Stops sibling contacts at same company
   - `stop_on_bounce` (`INTEGER NOT NULL DEFAULT 1`)
   - `track_opens` (`INTEGER NOT NULL DEFAULT 0`)
   - `track_microsite_clicks` (`INTEGER NOT NULL DEFAULT 1`)
   - `daily_limit` (`INTEGER NOT NULL DEFAULT 25`)
   - `created_at`, `updated_at` (`TEXT NOT NULL`)

9. **`campaign_steps`** (Ordered touches in a sequence, e.g., Day 0, Day 3, Day 7, Day 14)
   - `id` (`TEXT PK`)
   - `campaign_id` (`TEXT NOT NULL FK -> campaigns.id ON DELETE CASCADE`)
   - `step_order` (`INTEGER NOT NULL`) — `1, 2, 3...`
   - `delay_days` (`INTEGER NOT NULL DEFAULT 0`) — Business days after previous step (`0` for step 1)
   - `reply_in_same_thread` (`INTEGER NOT NULL DEFAULT 1`) — Step 2+ replies in Step 1's Gmail `threadId`
   - `template_id` (`TEXT NOT NULL FK -> email_templates.id`)
   - `subject_override` (`TEXT`)
   - **Indexes:** `UNIQUE(campaign_id, step_order)`

10. **`outreach_emails`** (Concrete per-lead, per-step scheduled/sent email instances)
    - `id` (`TEXT PK`)
    - `campaign_id` (`TEXT NOT NULL FK -> campaigns.id`)
    - `step_id` (`TEXT NOT NULL FK -> campaign_steps.id`)
    - `lead_id` (`TEXT NOT NULL FK -> leads.id`)
    - `contact_id` (`TEXT NOT NULL FK -> lead_contacts.id`)
    - `audit_id` (`TEXT FK -> audits.id ON DELETE SET NULL`)
    - `oauth_connection_id` (`TEXT NOT NULL FK -> oauth_connections.id`)
    - `step_order` (`INTEGER NOT NULL`)
    - `status` (`TEXT NOT NULL CHECK (status IN ('pending_approval', 'scheduled', 'sending', 'sent', 'skipped_halted', 'failed', 'bounced'))`)
    - `rendered_subject` (`TEXT NOT NULL`)
    - `rendered_text` (`TEXT NOT NULL`)
    - `rendered_html` (`TEXT`)
    - `tracking_token` (`TEXT UNIQUE`) — Opaque 24-char random token for `/t/o/:trackingToken.gif`
    - `gmail_message_id` (`TEXT`)
    - `gmail_thread_id` (`TEXT`)
    - `rfc_message_id` (`TEXT`) — `<uuid@domain>` used for `In-Reply-To` / `References`
    - `scheduled_for` (`TEXT`)
    - `sending_started_at` (`TEXT`) — Timestamp set atomically when claimed for in-flight crash recovery
    - `sent_at` (`TEXT`)
    - `first_opened_at` (`TEXT`)
    - `last_opened_at` (`TEXT`)
    - `open_count` (`INTEGER NOT NULL DEFAULT 0`)
    - `human_likely_open_count` (`INTEGER NOT NULL DEFAULT 0`)
    - `replied_at` (`TEXT`)
    - `reply_classification` (`TEXT CHECK (reply_classification IN ('positive', 'neutral', 'info_request', 'objection', 'not_now', 'ooo', 'negative', 'unsubscribe', 'bounce'))`)
    - `reply_snippet` (`TEXT`)
    - `error_message` (`TEXT`)
    - `created_at`, `updated_at` (`TEXT NOT NULL`)
    - **Indexes:** `INDEX idx_outreach_due (status, scheduled_for)`, `INDEX idx_outreach_sending (status, sending_started_at)`, `INDEX idx_outreach_thread (gmail_thread_id)`, `UNIQUE(tracking_token)`, `INDEX idx_outreach_lead (lead_id, step_order)`

11. **`email_events`** (Immutable append-only telemetry log for opens, microsite views, clicks, replies, bounces)
    - `id` (`TEXT PK`)
    - `outreach_email_id` (`TEXT FK -> outreach_emails.id ON DELETE CASCADE`)
    - `lead_id` (`TEXT NOT NULL FK -> leads.id ON DELETE CASCADE`)
    - `audit_id` (`TEXT FK -> audits.id ON DELETE SET NULL`)
    - `event_type` (`TEXT NOT NULL CHECK (event_type IN ('sent', 'pixel_open_likely_human', 'pixel_open_proxy_or_bot', 'microsite_view', 'microsite_scroll_75', 'fix_snippet_copied', 'pdf_downloaded', 'cta_booking_clicked', 'reply_received', 'bounced', 'unsubscribed'))`)
    - `user_agent` (`TEXT`)
    - `ip_hash` (`TEXT`) — Salted SHA-256 hash; never stores raw recipient IP
    - `metadata_json` (`TEXT`)
    - `occurred_at` (`TEXT NOT NULL`)
    - **Indexes:** `INDEX idx_events_lead (lead_id, occurred_at DESC)`, `INDEX idx_events_type_time (event_type, occurred_at)`

12. **`suppression_list`** (Global opt-outs, hard bounces, and do-not-email domains)
    - `id` (`TEXT PK`)
    - `operator_id` (`TEXT NOT NULL FK -> operators.id`)
    - `entry_type` (`TEXT NOT NULL CHECK (entry_type IN ('email', 'domain'))`)
    - `value` (`TEXT NOT NULL`) — Lowercased email or eTLD+1 domain
    - `reason` (`TEXT NOT NULL CHECK (reason IN ('unsubscribed', 'hard_bounce', 'negative_reply', 'manual_block', 'competitor_or_client'))`)
    - `source_outreach_email_id` (`TEXT FK -> outreach_emails.id ON DELETE SET NULL`)
    - `created_at` (`TEXT NOT NULL`)
    - **Indexes:** `UNIQUE(operator_id, entry_type, value)`

13. **`deals`** (Booked client & revenue pipeline; replaces external CRM)
    - `id` (`TEXT PK`)
    - `operator_id` (`TEXT NOT NULL FK -> operators.id`)
    - `lead_id` (`TEXT NOT NULL FK -> leads.id`)
    - `primary_contact_id` (`TEXT FK -> lead_contacts.id`)
    - `attributed_campaign_id` (`TEXT FK -> campaigns.id`)
    - `stage` (`TEXT NOT NULL CHECK (stage IN ('meeting_booked', 'proposal_sent', 'client_won', 'client_lost'))`)
    - `title` (`TEXT NOT NULL`) — e.g., `MacRamos Plumbing — Speed & Local SEO Retainer`
    - `one_time_value_cents` (`INTEGER NOT NULL DEFAULT 0`)
    - `mrr_value_cents` (`INTEGER NOT NULL DEFAULT 0`)
    - `currency` (`TEXT NOT NULL DEFAULT 'ZAR'`)
    - `meeting_at` (`TEXT`)
    - `proposal_sent_at` (`TEXT`)
    - `closed_at` (`TEXT`)
    - `loss_reason` (`TEXT`)
    - `notes` (`TEXT NOT NULL DEFAULT ''`)
    - `created_at`, `updated_at` (`TEXT NOT NULL`)
    - **Indexes:** `INDEX idx_deals_stage (operator_id, stage)`

14. **`usage_quotas`** (Replaces `./data/usage-YYYY-MM.json` in `src/utils/usage-tracker.ts`)
    - `month` (`TEXT NOT NULL`) — `YYYY-MM`
    - `operator_id` (`TEXT NOT NULL FK -> operators.id`)
    - `bright_data_serp` (`INTEGER NOT NULL DEFAULT 0`)
    - `serper_serp` (`INTEGER NOT NULL DEFAULT 0`)
    - `open_pagerank_domains` (`INTEGER NOT NULL DEFAULT 0`)
    - `pagespeed_calls` (`INTEGER NOT NULL DEFAULT 0`)
    - `gemini_calls` (`INTEGER NOT NULL DEFAULT 0`)
    - `audits_run` (`INTEGER NOT NULL DEFAULT 0`)
    - `emails_sent` (`INTEGER NOT NULL DEFAULT 0`)
    - `gh_actions_minutes_est` (`INTEGER NOT NULL DEFAULT 0`)
    - `updated_at` (`TEXT NOT NULL`)
    - **Indexes:** `PRIMARY KEY (month, operator_id)`

15. **`jobs`** (Replaces in-memory `jobs` Map & `./data/queue-state.json` in `src/server/jobs.ts`)
    - `id` (`TEXT PK`)
    - `operator_id` (`TEXT NOT NULL FK -> operators.id`)
    - `lead_id` (`TEXT FK -> leads.id ON DELETE SET NULL`)
    - `audit_id` (`TEXT FK -> audits.id ON DELETE SET NULL`)
    - `job_type` (`TEXT NOT NULL CHECK (job_type IN ('prescreen_audit', 'full_deep_audit', 'competitor_swap', 'recompile_pdfs', 'batch_import'))`)
    - `runner` (`TEXT NOT NULL CHECK (runner IN ('worker_inline', 'github_actions', 'local_cli'))`)
    - `status` (`TEXT NOT NULL CHECK (status IN ('queued', 'dispatched', 'running', 'completed', 'failed', 'cancelled'))`)
    - `stage` (`TEXT NOT NULL DEFAULT 'queued'`)
    - `message` (`TEXT NOT NULL DEFAULT ''`)
    - `external_run_id` (`TEXT`) — GitHub Actions workflow run ID
    - `payload_json` (`TEXT NOT NULL`)
    - `events_json` (`TEXT NOT NULL DEFAULT '[]'`)
    - `error_message` (`TEXT`)
    - `created_at`, `started_at`, `completed_at`, `updated_at` (`TEXT NOT NULL`)
    - **Indexes:** `INDEX idx_jobs_status (status, created_at DESC)`

---

### 3.2 Lead Lifecycle State Machine

Every `leads.lifecycle_state` obeys strict server-side transition rules enforced in a single state-transition service before DB commit.

#### Canonical States
- **Intake & Audit:** `new` → `queued_for_audit` → `audited` → `ready_for_outreach`
- **Outreach Sequence:** `in_sequence`
- **Reply / Terminal Outreach Outcomes:** `replied_positive`, `replied_neutral`, `replied_negative`, `bounced`, `unsubscribed`
- **Deal / Client Progression:** `meeting_booked` → `proposal_sent` → `client_won` | `client_lost` | `nurture`

#### State Transition Table & Automatic Triggers

| From State | Allowed To States | Trigger / Guard Condition | Side Effects |
| :--- | :--- | :--- | :--- |
| `new` | `queued_for_audit`, `nurture` | Enqueue prescreen or full audit | Creates `jobs` + `audits` row |
| `queued_for_audit` | `audited`, `new` (on fail) | Runner callback `completed` / `failed` | Updates `icp_fit_score`, `latest_health_score`, `latest_audit_id` |
| `audited` | `ready_for_outreach`, `nurture`, `queued_for_audit` | Operator clears Review Gate **AND** `lead_contacts` has ≥1 deliverable email **AND** domain/email not in `suppression_list` | Sets `audits.reviewed_by_operator_at`; generates `/r/:slug` |
| `ready_for_outreach` | `in_sequence`, `nurture`, `meeting_booked` | Enrolled in active `campaign` (or manual call booked) | Materializes `outreach_emails` steps (`pending_approval` or `scheduled`) |
| `in_sequence` | `replied_positive`, `replied_neutral`, `replied_negative`, `ready_for_outreach` (bounce fallback with alternate verified contact), `bounced` (no deliverable contacts left), `unsubscribed`, `meeting_booked`, `nurture` | Gmail reply sync, DSN bounce, `/unsubscribe/:token`, or sequence exhausted with no reply | **CRITICAL GUARD:** Any reply/unsubscribe transition halts all remaining `pending_approval` / `scheduled` rows for `lead_id` (`status = 'skipped_halted'`). On DSN bounce for `contact_A`: mark `contact_A.verification_status = 'invalid'` and halt `contact_A`'s scheduled steps; if another deliverable `lead_contact` exists, transition to `ready_for_outreach` for operator fallback rather than burning the whole account; otherwise transition `leads` to `bounced`. |
| `replied_positive` | `meeting_booked`, `proposal_sent`, `nurture`, `client_lost` | Operator confirms call or logs outcome | Creates `deals` row on `meeting_booked` |
| `replied_neutral` | `replied_positive`, `replied_negative`, `meeting_booked`, `nurture` | Operator triages info request / "not now" | Optionally schedules manual follow-up task |
| `replied_negative` | `unsubscribed`, `nurture` | Explicit rejection | If hard opt-out language detected, inserts into `suppression_list` |
| `bounced` | `ready_for_outreach` (only if **new** verified contact added), `nurture` | DSN bounce with no remaining deliverable contacts | Marks `contact_A.verification_status = 'invalid'`, halts remaining steps |
| `unsubscribed` | *(Terminal — locked unless explicit inbound opt-in)* | `/unsubscribe/:token` or reply `"stop"`/`"unsubscribe"` | Inserts email + optional domain into `suppression_list`; blocks all future sends |
| `meeting_booked` | `proposal_sent`, `client_won`, `client_lost`, `nurture` | Deal progresses in Kanban | Updates `deals.stage` |
| `proposal_sent` | `client_won`, `client_lost`, `nurture` | Proposal accepted or declined | Sets `deals.closed_at` & MRR/one-time value |
| `nurture` | `queued_for_audit`, `ready_for_outreach` | Re-audit delta trigger (e.g., 60 days later) | Re-runs audit to detect score degradation |

---

### 3.3 Connected Single-Operator Workflow & UI Architecture

Extending Magnify's existing hash-routed zero-build SPA (`src/server/views/client-app.ts`, `layout.ts`, `styles.ts`) and adhering strictly to `docs/CRAFT_RULES.md` (12px–16px card radii, `#F7F8FA` canvas, `#FFFFFF` cards, `#03192A` deep ink, `#FE8C08` signal orange for active markers, zero emojis, `tabular-nums`):

1. **`#/dashboard` (Command Center Home & Action Queue)**
   - Top strip: 4 pure stat cards (`Audits Ready for Review`, `Pending Send Approvals`, `Active Replies to Triage`, `Booked Pipeline MRR`).
   - Toggleable view (`Action Queue | All Leads Table`), filtering by `lifecycle_state` and `icp_tier` (`Hot` / `Warm` / `Cold`).
2. **`#/intake` (Lead Intake, CSV Import & Prospecting)**
   - Preserves existing CSV parser (`POST /api/audits/parse-csv` in `src/server/app.ts`) while expanding recognized columns to capture `contact_name`, `contact_email`, `contact_title`, `source_url`, `industry_vertical`.
   - Adds **2-Mode Run Selector**: `Pre-Screen First (Fast, $0 SERP/Actions burn)` vs `Full Deep Audit + Dual PDFs`.
   - Duplicate domain warning against D1 `leads` table before enqueueing.
3. **`#/audits/:id` (Audit Review Gate + Outreach Prep)**
   - Keeps the 6-tab Command Center (`Overview & Telemetry`, `Visual UX & Crawl`, `Brand/Social/Activity`, `Competitors & Demand`, `Edit Client Copy`, `Dual-PDF Proof Studio` from `src/server/views/client-audit-tabs.ts`).
   - Adds a **7th tab / sticky footer drawer: `Lead Magnet & Outreach Prep`**:
     - Displays `icp_fit_score` breakdown, discovered/verified `lead_contacts`, live preview of `/r/:slug` microsite, and **Email 1–3 personalized draft previews** with missing-variable validation badges before clicking **"Approve & Schedule Sequence"**.
4. **`#/outreach` (Campaigns, Sequence Builder & Send Queue)**
   - Template editor with live variable picker, `CRAFT_RULES.md` / `cold-email` anti-slop linter (flags AI tells, exclamation marks, >150 word bodies, or broken `{{tokens}}`), and a daily send-quota progress bar (`22 / 30 sent today`).
5. **`#/inbox` (Unified Activity, Microsite Telemetry & Reply Triage)**
   - Combines Gmail-synced replies, DSN bounces, high-intent microsite events (`microsite_view`, `cta_booking_clicked`, `fix_snippet_copied`), and directional pixel opens into one triage feed.
   - 1-click reply classification (`Positive`, `Info Request`, `Not Now`, `Unsubscribe`) and quick-reply composer inside the same Gmail thread.
6. **`#/pipeline` (Deals Kanban & Solo-Agency KPI Dashboard)**
   - 4-column Kanban (`Meeting Booked`, `Proposal Sent`, `Client Won`, `Client Lost`) synced with `deals`, plus weekly cohort funnel metrics & API quota burn gauges (`usage_quotas`).
7. **`#/settings` (Agency Branding, Gmail OAuth2 & Suppression List)**
   - Existing Branding Studio (`PUT /api/branding`, `POST /api/branding/logo`) + **Gmail OAuth2 Connect/Reconnect card** + **Sending Caps & Quiet Hours** + **Suppression List Manager** + **Custom Blocklist**.

---

### 3.4 Dynamic Email Template Variable Schema & Strict Validation

Following `cold-email` (personalization must connect directly to the prospect's problem) and Magnify's anti-hallucination guarantees (`src/synthesis/text-guard.ts`), templates support mustache syntax with optional fallback defaults: `{{variable_name}}` or `{{variable_name | default:"fallback"}}`.

#### Supported Variables

| Variable | Source Column / Audit Path | Example Value | Default Fallback Allowed? |
| :--- | :--- | :--- | :--- |
| `{{first_name}}` | `lead_contacts.first_name` | `Thabo` | Yes (`"there"`) — never `"Hi ,"` |
| `{{company_name}}` | `leads.company_name` or `v3.clientDisplayName` | `MacRamos Plumbing` | Yes (`registrable_domain`) |
| `{{domain}}` | `leads.registrable_domain` | `macramos.co.za` | **No** (always present) |
| `{{health_score}}` | `audits.v3_health_score` | `48` | **No** (numeric 0–100) |
| `{{archetype_label}}` | `decisionEngine.archetype.label` | `Paying for Clicks on a Leaky Site` | **No** |
| `{{top_finding_1}}` | `dualNarrative.brief.topThreeFixes[0].title` | `Plug Paid Ad Spend Leak Above the Fold` | **No** |
| `{{top_finding_evidence}}` | `dualNarrative.brief.topThreeFixes[0].whatWeFound` | `Mobile load is 17.2s with no button above the fold` | **No** |
| `{{top_competitor}}` | `stage3.matrix[1].domain` | `drainmen.co.za` | **No** (omit sentence/block if null) |
| `{{mobile_lcp}}` | `verifiedFacts.speed.mobileLcpDisplay` | `17.2s` | **No** |
| `{{missing_pages_count}}` | `stage3.pageGapDiff.gaps.length` | `6` | **No** |
| `{{dmarc_status}}` | `verifiedFacts.securityAndEmail.dmarcStatus` | `missing` | **No** |
| `{{revenue_leak_summary}}` | Deterministic summary built from `paidAdSignals.adSpendLeakReason` + `decisionEngine.archetype.summary` (zero invented `$`!) | `Active Google Ads are landing on a 17.2s mobile page with no visible CTA` | **No** |
| `{{quick_win_fix}}` | Highest-impact `quadrant === 'quick_win'` fix title | `Add DMARC email protection (15 mins)` | **No** |
| `{{lead_magnet_url}}` | `https://<app-host>/r/<audits.public_slug>` | `https://audit.yourdomain.com/r/m9k2p8x1` | **No** |
| `{{booking_link}}` | `operators.booking_link` | `https://cal.com/agency/15min` | **No** |
| `{{unsubscribe_url}}` | Signed one-click opt-out `/unsubscribe/:token` | `https://audit.yourdomain.com/unsubscribe/...` | **No** (auto-appended if omitted) |

#### Pre-Send Validation Pipeline (Hard Gate — Never Sends Broken Tokens)
1. **Parse AST:** Extract all `{{...}}` expressions at template save AND immediately before queuing/sending `outreach_emails`.
2. **Allowlist Check:** Reject unknown variable names at template save time (`400 Bad Request`).
3. **Runtime Resolution & Null-Safety:**
   - If a variable resolves to `null`/`undefined`/empty and has no `| default:"..."`, **block sending** (`status = 'pending_approval'`, error `"Unresolved variable: {{top_competitor}}"`).
   - Conditional blocks `{{#if top_competitor}}...{{/if}}` allow graceful omission without broken prose.
4. **Post-Render Integrity & Anti-Slop Scan:**
   - Regex `/{{\s*[^}]+\s*}}|\[\[|\]\]|undefined|NaN|\bnull\b/i` must return **0 matches** on both rendered subject and body.
   - Run `lintAndCleanClientCopy()` (extending `src/synthesis/text-guard.ts`) to flag banned AI-slop words (`unlock`, `elevate`, `leverage`, etc.) and exclamation marks in operator warnings.

---

### 3.5 Actionable KPI Definitions & Solo-Agency Diagnostic Thresholds

All KPIs are computed directly from `audits`, `lead_contacts`, `outreach_emails`, `email_events`, `deals`, and `usage_quotas` for selectable windows (`7d`, `30d`, `90d`, `campaign_id`).

| KPI | Formula | Reliability / Proxy Caveat | Healthy Solo-Agency Target & Diagnostic Action |
| :--- | :--- | :--- | :--- |
| **Audits Run & Success Rate** | `completed_audits / total_audits_queued` | High (exact DB counts) | `>= 90%`. If `< 85%`, inspect `ModuleStatus === 'blocked'` WAF rate or GitHub Actions runner timeouts. |
| **Lead Qualification Rate** | `COUNT(icp_tier IN ('hot','warm')) / COUNT(audited)` | High | `30%–50%`. If `< 20%`, tighten upstream CSV/prospecting ICP filters before burning SERP/Playwright quota. |
| **Contact Verification Rate** | `COUNT(verified_deliverable OR syntax_mx_ok) / COUNT(leads_ready)` | Medium-High | `>= 75%` of Hot/Warm leads have a deliverable email before entering sequences. |
| **Delivery Rate & Bounce Rate** | `bounced / emails_sent` | High (Gmail DSN sync) | **Bounce `< 2.0%`** (per `cold-email` stop-loss). **Auto-pause campaign** if trailing 7-day bounce rate `>= 2.5%` (with minimum sample `emails_sent_7d >= 20`) **OR** immediately on `>= 3` consecutive hard bounces. |
| **Open Rate (Directional)** | `COUNT(human_likely_open_count > 0) / (emails_sent - bounced)` | **LOW — Proxy Caveat:** Apple MPP & Gmail `GoogleImageProxy` inflate/pre-fetch opens; Outlook blocks images. | Treat as directional sanity check only (`> 40%` suggests inbox placement; `< 20%` suggests spam folder/DNS issue). Never optimize copy solely for opens. |
| **Microsite View & Click Rate** | `COUNT(distinct lead with microsite_view OR cta_booking_clicked) / (emails_sent - bounced)` | **HIGH** (1st-party HTTP telemetry) | `>= 8%–15%` unique prospect views. High views + low replies = lead magnet resonated, CTA/offer needs tightening. |
| **Reply Rate** | `COUNT(reply_classification != 'bounce' AND != 'ooo') / (emails_sent - bounced)` | High | `4%–10%` on personalized audit outreach. `< 2%` = weak subject/first-line relevance or deliverability problem. |
| **Positive Reply Rate** | `COUNT(reply_classification IN ('positive','info_request')) / (emails_sent - bounced)` | High | `1.5%–4.0%` (approx. 1 positive reply per 25–65 prospects). |
| **Meeting Booked Rate** | `COUNT(deals created) / COUNT(positive + info_request replies)` | High | `>= 50%` of positive replies convert to booked calls (use fast <15 min triage + 2 proposed times + `booking_link`). |
| **Close Rate & Booked MRR** | `COUNT(client_won) / COUNT(deals resolved)`; `SUM(mrr_value_cents WHERE stage='client_won')` | High | `20%–35%` close rate on audit walkthrough calls. |
| **Free-Tier Quota Burn** | `bright_data_serp / 5000`, `gh_actions_minutes_est / 2000`, `emails_sent / (daily_cap * 30)` | High | Keep `< 80%` monthly ceiling; auto-suggest `prescreen` mode or `--lean-serp` if SERP burn approaches cap. |

---

## Part 4: Smarter Audits, Higher-Value Lead Magnets & Gmail Outreach with Read Tracking (R4)

### 4.1 Audit Intelligence Upgrades (Grounded in Existing Modules)

Building directly on Magnify's 18-module architecture (`src/orchestrator/stage1.ts`, `src/orchestrator/full-audit.ts`, `src/analysis/`, `src/modules/`):

1. **Deterministic Lead Qualification & ICP Fit Scoring (`[Proposed New]` `src/scoring/icp-fit.ts`)**
   - **Problem today:** Magnify audits any URL equally—spending 2+ minutes, 2–3 SERP credits, and Gemini calls on dead businesses, parked domains, or prospects too small/uninvested to buy agency retainers.
   - **Upgrade:** Compute a separate `icp_fit_score` (`0–100`) and `icp_tier` (`hot | warm | cold | skip`) distinct from `v3HealthScore` (because a *bad* website score on a business *spending money on ads* is a **Hot** lead, whereas a *bad* site on an abandoned domain with no reviews/ads is **Skip**):
     - **Ability-to-Pay Signals (+points):** Active ad pixels in `paid-ad-signals.ts` (`+25`), Google Ads live on SERP (`+15`), active eCommerce stack (`Shopify`/`WooCommerce` in `browser-recon.ts`, `+15`), GBP verified with `>= 10` reviews in `brand-reputation.ts` (`+15`), `wayback-history.ts` `capturesLast12Months >= 2` (`+10`), `multi-page-crawl.ts` `pagesAudited >= 5` (`+10`).
     - **Fixable Pain Signals (+points):** `adSpendLeakWarning === true` (`+20`), `v3HealthScore` between `30–72` (`+15`), missing DMARC (`+10`), `pageGapDiff.gaps.length >= 3` (`+10`).
     - **Disqualifiers (`skip`):** `browserRecon` unreachable/parked domain, `domainAgeYears < 0.25` with zero traffic/social/GBP, or `v3HealthScore >= 90` with rank #1–3 (little urgency to buy).

2. **Two-Tier Execution: `prescreen` (~5–10s) vs `full_deep` (~60–120s)**
   - **Tier A (`prescreen`):** Runs lightweight HTTP/API checks inside Cloudflare Workers (`10 ms` CPU cap-safe): `dns-hygiene.ts`, `mdn-observatory.ts`, `rdap.ts`, bounded `/robots.txt` + `/llms.txt` + `<256 KB` homepage `<head>`/footer scan (pixels/title/CTA/contact emails), and single mobile `pagespeed.ts` with **Google PSI v5 `fields=` query projection** (`lighthouseResult.categories`, core metric audits, and top culprit items only—shrinking `400 KB–1.5 MB` responses to `<15 KB`). Heavy `2 MB` XML sitemap parsing (`sitemap-ai-readiness.ts`), `1 MB` multi-page crawls, SERP, and Playwright are deferred to `full_deep`. Costs **0 SERP calls** and **0 GitHub Actions Playwright minutes**. *(Note: `open-pagerank.ts` enforces a single-IPv4 allowlist and fails with `403` on dynamic-IP Workers/Actions; run it only via an optional static-IP proxy/local worker or map IP-mismatch `403` to `status: "skipped"` per Section 5.2).*
   - **Gate:** Only leads scoring `icp_fit_score >= 50` (or manually promoted by the operator) advance to **Tier B (`full_deep`)** in GitHub Actions (full Playwright DOM + `@axe-core/playwright` + `visual-capture.ts` + full XML sitemap + SERP competitor discovery + `page-gap-diff.ts` + Dual PDFs). Cuts free-tier SERP & compute burn by **50–70%** on raw CSV lists.

3. **Contact & Decision-Maker Email Discovery + Safe Verification (`[Proposed New]` `src/modules/contact-discovery.ts`)**
   - **Discovery (Compliant, Public-Only per `prospecting` skill):**
     - During `multi-page-crawl.ts` (already visiting `/contact`, `/about`, `/team` in `COMMERCIAL_PRIORITY_RE`), extract `mailto:` links, visible business emails (regex-filtered against image filenames like `@2x.png`), phone numbers, WhatsApp numbers, and leadership names/titles from JSON-LD (`Person` / `Organization.founder` / `contactPoint`) and `/about` or `/team` headings.
     - Cross-reference `brand-reputation.ts` GBP phone/domain and `social-activity.ts` handles (without bulk-scraping LinkedIn).
     - Classify each discovered email as `named_personal` (highest priority, e.g., `sarah@acme.co.za`), `role_inbox` (`hello@`, `sales@`), or `generic_info` (`info@`, `admin@`).
   - **Verification (Safe for Serverless/Free Tier):**
     - **Never** run raw port-25 SMTP `RCPT TO` probing from Cloudflare Workers (port 25 blocked) or GitHub Actions (datacenter IPs trigger Spamhaus/blocklists).
     - **Built-in $0 Stage:** RFC syntax check + disposable-domain blocklist + **Cloudflare DoH MX/SPF lookup** (reusing `dns-hygiene.ts`) → sets `syntax_mx_ok`.
     - **Optional BYO Free-Tier API Hook:** Pluggable `EmailVerifierAdapter` supporting Truelist / Hunter / ZeroBounce free API keys (`EMAIL_VERIFIER_API_KEY`) for SMTP & catch-all resolution (`verified_deliverable | catch_all | invalid`). Enforce a hard rule: `invalid` contacts cannot be enrolled; `catch_all` requires operator toggle.

4. **Verified-Ratio "Money-Impact" Framing (Extending `decision-engine.ts` without Hallucinating)**
   - `src/synthesis/text-guard.ts` strictly forbids inventing dollar/rand revenue or traffic numbers—a critical trust advantage over spammy SEO tools.
   - **Upgrade:** Enhance `decision-engine.ts` and `evidence-packer.ts` with **observable leak chains** + **optional operator-supplied benchmark math**:
     - *Observable Leak Chains:* Connect signals across modules (`paid-ad-signals.ts` + `pagespeed.ts` + `ux-cro-brand.ts` + `page-gap-diff.ts`), e.g., `"Running Google Ads + Meta Pixel while mobile LCP is 17.2s (6.9x slower than Google's 2.5s bar) and missing above-the-fold CTA"`.
     - *Optional Transparent Calculator (Microsite):* On `/r/:slug`, let the *prospect* adjust 2 sliders (`Avg Customer Value` and `Est. Monthly Ad/Site Visitors`) to see potential upside using industry-standard latency bounce curves—explicitly labeled `"Prospect Estimate"` so Magnify's audit copy never fabricates client numbers.

5. **Vertical-Specific Playbooks & Re-Audit Delta Comparisons**
   - **Vertical Playbooks:** Expand `BusinessScope` (`local | national_ecommerce | auto`) in `src/serp/query-builder.ts` with vertical rubrics (`local_trades`, `ecommerce_dtc`, `b2b_services`, `clinic_hospitality`) that weight module findings appropriately (e.g., GBP reviews + Click-to-Call/WhatsApp weighted higher for `local_trades`; Product schema + Checkout/Cart speed + OG cards weighted higher for `ecommerce_dtc`; LinkedIn + Case Study/Pricing pages + DMARC weighted higher for `b2b_services`).
   - **Delta Comparison (`delta_vs_previous_json`):** When re-auditing a lead 30–90 days later, diff the new `FullAuditReport` against the prior `audits` row (`v3_health_score` delta, mobile LCP delta, newly broken social/404 links, newly lost SERP rank) to power high-converting `"Since we last checked..."` nurture angles.

---

### 4.2 Higher-Value Lead Magnets (`free-tools` & `lead-magnets` Frameworks)

Per `cold-email` and `lead-magnets` best practices, **never attach 2–5 MB PDFs to Email 1** (attachments hurt cold inbox placement, cannot be updated after send, and provide zero view telemetry). Instead, upgrade Magnify's output into a **3-part interactive Lead Magnet System**:

1. **Hosted Personalized Audit Microsite (`/r/:slug`)**
   - Rendered fast on Cloudflare Workers from D1 `evidence_summary_json` + R2 assets (`/r/:slug/assets/:filename` proxied from R2 with short cache headers).
   - Styled strictly with `docs/CRAFT_RULES.md` (editorial paper-and-ink `#F7F8FA` / `#03192A` / `#FE8C08`, zero AI slop, responsive mobile layout).
   - **Page Architecture (Partially Gated / Value-First per `lead-magnets`):**
     - **Above the Fold:** Personalized headline (`dualNarrative.brief.coverHeadline`), 6-pillar Score Donut (`src/pdf/diagrams.ts` SVG reused directly), and annotated desktop/mobile hero screenshots (`visual-capture.ts`) with interactive pin tooltips.
     - **Interactive Competitor Showdown:** Side-by-side table against their real SERP rival (`stage3.matrix`) + top missing commercial pages (`stage3.pageGapDiff.gaps`).
     - **2-Tier Gating & Conversion:**
       - **Ungated Immediate Value:** Top 3 Priority Fixes + **1-Click Copy-Paste Quick-Win Fix Pack** (see below).
       - **2nd-Tier Unlock / Sticky Action Bar:** `"Download 2-Page Executive Brief PDF"` + `"Request Full 8-Page Growth Dossier & 15-Min Walkthrough"` (links to `operators.booking_link` or submits a 1-field `"Send Full 8-Page Dossier to my inbox"` trigger that notifies the operator in `#/inbox`).
   - **First-Party Intent Telemetry:** Lightweight `navigator.sendBeacon` / `fetch` events (`microsite_view`, `microsite_scroll_75`, `fix_snippet_copied`, `pdf_downloaded`, `cta_booking_clicked`) stored in `email_events`.

2. **Quick-Win Fix Pack (Immediate "Engineering-as-Marketing" Utility)**
   - Directly solves a problem in <10 minutes (per `free-tools` & `lead-magnets` principles) using data Magnify already computes:
     - Ready-to-paste `_dmarc` DNS TXT record (`dns-hygiene.ts`).
     - Generated `LocalBusiness` / `Organization` JSON-LD `<script type="application/ld+json">` pre-filled with their verified `brandProfile`, `address`, `phone`, and `socialLinks`.
     - Ready-to-upload `/llms.txt` file generated from `multi-page-crawl.ts` commercial URLs (`decision-engine.ts` already stubs this—expand to include top 6–8 verified commercial paths).
     - Rewritten `<title>` and `<meta name="description">` tags for their homepage / broken pages.

3. **Two-Tier Cold Email Delivery Cadence**
   - **Email 1 (Value-First Teaser / Permission):** Ultra-short (60–95 words), plain-text-first, citing 1 sharp verified observation (e.g., ad spend hitting a slow mobile page or rival outranking them on a missing service page) + **either** a soft permission ask (`"Put together a 2-minute visual teardown showing how {{top_competitor}} is capturing those clicks. Mind if I send the link?"`) **or** direct clean link to `/r/:slug` (`{{lead_magnet_url}}`), zero PDF attachment.
   - **Email 2 (Day 3, Same Thread — Specific Finding + Quick-Win):** Shares the Quick-Win snippet (`dmarc` or `schema`) directly or highlights the #1 missing page gap.
   - **Email 3 (Day 7, Same Thread — Competitor Contrast / Social Proof):** Highlights side-by-side Competitor #1 speed/review contrast from `stage3.matrix`.
   - **Email 4 (Day 14, Same Thread — Clean Breakup):** Short, respectful close-out leaving the `/r/:slug` link open.

---

### 4.3 Gmail API (OAuth2) Outreach Engine

#### Google Cloud OAuth2 Setup & Critical Token-Expiry Mitigation
- **Scopes Required:**
  - `https://www.googleapis.com/auth/gmail.send` — Send RFC 2822 emails (`users.messages.send`).
  - `https://www.googleapis.com/auth/gmail.readonly` — Read reply threads (`users.history.list`, `users.threads.get`) to classify human replies AND parse DSN bounce bodies (`mailer-daemon`). *(Note: `gmail.metadata` strips message snippets/bodies, making accurate reply-body triage and bounce diagnosis weaker; `gmail.readonly` is preferable for an internal solo-operator tool).*
  - `https://www.googleapis.com/auth/userinfo.email` — Verify connected Gmail address matches `operators.email`.
- **CRITICAL: Google OAuth "Testing" vs "In Production" 7-Day Expiry Trap:**
  - In Google Cloud Console, any OAuth app left in **"Testing"** publishing status automatically **expires refresh tokens every 7 days**, breaking unattended sequences and reply polling.
  - **Required Mitigation (Zero Cost):**
    1. **If operator uses Google Workspace (custom domain):** Set OAuth Consent Screen User Type to **Internal**. Internal apps bypass Google's external verification audit completely, have no 7-day refresh token expiry, and require $0.
    2. **If operator uses personal `@gmail.com`:** Set User Type to **External** and click **"Publish App" ("In Production")** while keeping only the operator's own account authorizing it (do *not* submit for public app verification unless distributing publicly). During initial OAuth consent, click *"Advanced -> Go to Magnify (unsafe)"* once. Self-authorized "In Production" unverified apps (up to 100-user cap) issue **long-lived refresh tokens that do NOT expire after 7 days**.
    3. **Resilience Fallback:** Detect `invalid_grant` on token refresh, set `oauth_connections.status = 'expired_needs_reauth'`, pause active sends cleanly without dropping queued rows, and display an urgent reconnect banner in the Magnify UI.

#### Token Encryption & Persistence
- Store `access_token_enc` and `refresh_token_enc` in `oauth_connections` encrypted via **AES-256-GCM** using a 32-byte `TOKEN_ENCRYPTION_KEY` secret stored in Cloudflare Workers Secrets (never in DB or logs).
- Always pass `access_type=offline` and `prompt=consent` on initial OAuth connect so Google returns a `refresh_token`. On refresh (`POST https://oauth2.googleapis.com/token`), preserve existing `refresh_token` if Google omits it in the refresh response.

#### RFC 2822 / MIME Construction & Threading
- Build raw RFC 2822 message in TypeScript (zero heavy Node-only dependencies; pure UTF-8 + base64url encoding compatible with Cloudflare Workers):
  - **Plain-Text Mode (Default when `track_opens === 0`):** `Content-Type: text/plain; charset="UTF-8"` — highest cold deliverability, zero HTML bloat.
  - **Tracked Mode (When `track_opens === 1`):** `Content-Type: multipart/alternative` with `text/plain` part + minimal, clean `text/html` part (unstyled `<div dir="ltr">` paragraphs matching Gmail's native compose output + single `<img src="https://<host>/t/o/<token>.gif" width="1" height="1" alt="" style="display:none;width:1px;height:1px;" />` at the bottom).
  - **Headers:**
    - `From`: `"Operator Name" <sender@domain.com>`
    - `To`: `<recipient@prospect.com>`
    - `Subject`: `=?UTF-8?B?...?=` (Step 2+ when `reply_in_same_thread === 1`: `Re: <Step 1 rendered_subject>`)
    - `Message-ID`: `<mag-${outreachEmailId}@${senderDomain}>`
    - `In-Reply-To` & `References`: Set to Step 1's `rfc_message_id` (and prior step IDs) AND pass `threadId: step1.gmail_thread_id` in the `users.messages.send` JSON body so follow-ups land cleanly inside the **exact same Gmail thread**.
    - Opt-out compliance: Include a plain-text opt-out footer + operator physical postal address (`"If you'd prefer I not reach out again, just reply 'no thanks' or unsubscribe here: {{unsubscribe_url}}"`).

#### Reply & Bounce Detection (`users.history.list` Sync)
- **Schedule:** Cloudflare Workers Cron Trigger runs every **5–10 minutes** (or manual `"Sync Inbox"` button).
- **Incremental Sync & 50-Subrequest Budget Guard:**
  1. Call `GET /gmail/v1/users/me/profile` on first connect to seed `gmail_history_id`.
  2. Each cron tick calls `GET /gmail/v1/users/me/history?startHistoryId=<id>&historyTypes=messageAdded&maxResults=15`. Because **Cloudflare Workers Free enforces a 50-subrequest limit per invocation**, cap inbound message fetches (`users.messages.get`) at **15 messages per cron tick**, advancing `gmail_history_id` incrementally across ticks. (If HTTP `404` historyId too old, fall back to `users.messages.list?q=newer_than:2d&maxResults=15`).
  3. For each new inbound message (`!labelIds.includes('SENT')`):
     - **Bounce Detection:** Check `From` (`mailer-daemon@googlemail.com`, `postmaster@`) or headers/MIME (`multipart/report; report-type=delivery-status`, `X-Failed-Recipients`, or `Status: 5.x.x`). Match `threadId` or failed recipient email against `outreach_emails` → mark `status = 'bounced'`, `lead_contacts.verification_status = 'invalid'`, add hard bounces to `suppression_list`, and halt `contact_A`'s scheduled steps (falling back to `ready_for_outreach` if another deliverable contact exists on the lead, or transitioning `leads.lifecycle_state = 'bounced'` if none remain).
     - **Human Reply Detection:** Match `threadId` against `outreach_emails.gmail_thread_id` (or `From` email against active `lead_contacts`). Ignore auto-responders (`Auto-Submitted: auto-replied`, `X-Autoreply`, or OOO heuristics — log as `ooo` without necessarily burning the lead, or pause pending operator review). For real human replies:
       - Classify heuristically/via Gemini Flash (`positive | info_request | objection | not_now | negative | unsubscribe`) with operator override in `#/inbox`.
       - Immediately **halt all remaining `pending_approval`/`scheduled` steps** for that lead (and sibling contacts at that domain if `stop_on_domain_reply === 1`).
       - If unsubscribe intent detected, add to `suppression_list`.

#### Quotas, Warm-Up & Deliverability Guardrails
- **Google Hard Limits vs Safe Cold Ceilings:**
  - Personal `@gmail.com`: Google hard limit ~500 recipients/day; **safe cold outreach ceiling: 20–40/day** (higher risk of consumer spam lockouts).
  - Google Workspace (`@yourdomain.com`): Google hard limit 2,000/day; **safe cold outreach ceiling: ramp 10/day (Wk 1) → 25/day (Wk 2) → 40/day (Wk 3) → 60–80/day max per inbox**.
- **Enforcement in Scheduler & Crash-Safe `sending` Recovery:**
  - Reset `oauth_connections.daily_sent_count = 0` when `current_date(operators.timezone) > daily_sent_reset_date`. Check `daily_sent_count < MIN(operators.daily_send_cap, campaigns.daily_limit)` before every send.
  - **Atomic Send Claim:** Claim each due row via `UPDATE outreach_emails SET status = 'sending', sending_started_at = ? WHERE id = ? AND status = 'scheduled'` before calling Gmail `users.messages.send`, then commit `status = 'sent'`, `gmail_message_id`, `gmail_thread_id`, `sent_at`.
  - **Stuck-`sending` Sweep (`> 5m`):** If a Worker crashes after Gmail accepts the message but before D1 updates, a cron sweep finds `status = 'sending' AND sending_started_at < now - 5m` and **queries Gmail first (`GET /gmail/v1/users/me/messages?q=rfc822msgid:<rfc_message_id>`)**. If found, reconcile to `'sent'` without re-sending; only re-queue to `'scheduled'` if confirmed absent.
  - Enforce **send-window quiet hours** (`send_window_start_utc`..`send_window_end_utc`, weekdays only for B2B) and **jittered spacing** (max 2–3 emails per cron tick).
  - **Domain Hygiene Gate & Stop-Loss:** Run Magnify's `dns-hygiene.ts` against the **operator's own sending domain** to verify SPF, DKIM, and DMARC are `valid` / `enforced`. Recommend a **secondary sending domain** (per `cold-email`), and **auto-pause campaign if 7-day bounce rate `>= 2.5%` (with minimum sample `emails_sent_7d >= 20`) OR immediately on `>= 3` consecutive hard bounces**.

---

### 4.4 Hosted Tracking Pixel Read (Open) Detection

#### Endpoint & Token Contract
- **Route:** `GET /t/o/:trackingToken.gif` (unauthenticated public route on Cloudflare Workers).
- **Token:** 24-character cryptographically random URL-safe token (`outreach_emails.tracking_token`), non-guessable (never sequential IDs or raw email addresses in URL).
- **Response:**
  - Status `200 OK`
  - `Content-Type: image/gif`
  - `Content-Length: 43` (static pre-compiled 43-byte `1x1` transparent GIF `Uint8Array`)
  - Headers:
    - `Cache-Control: no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0`
    - `Pragma: no-cache`
    - `Expires: 0`
- **Recording Logic (Non-Blocking via `ctx.waitUntil()`):**
  - Look up `outreach_emails` by `tracking_token`. If unknown, still return the 43-byte GIF `200 OK` (do not leak valid tokens via 404 oracle).
  - Compute `ip_hash = sha256(clientIp + DAILY_SALT)` (privacy-preserving; no raw PII IP persisted).
  - Classify event before updating counters:
    - **Rule 1 (Pre-send / Operator Preview Guard):** Never include `/t/o/...` in Magnify UI draft previews; only inject the `<img>` tag inside the MIME builder at actual Gmail send time.
    - **Rule 2 (Security Scanner / Immediate Pre-fetch):** If `now - sent_at < 12 seconds` OR `User-Agent` matches known scanners (`Barracuda`, `Mimecast`, `Proofpoint`, `Outlook-iOS-Android` pre-fetch, `Slackbot`, `Discordbot`, `HeadlessChrome`), log `email_events.event_type = 'pixel_open_proxy_or_bot'`.
    - **Rule 3 (Image Proxies):** If `User-Agent` matches `GoogleImageProxy` or Apple MPP (`Mozilla/5.0` empty/generic proxy fetch from Apple iCloud Private Relay patterns), still increment `open_count` and update `last_opened_at`, and classify based on timing (`>= 12s` after send → `pixel_open_likely_human` *with proxy caveat flag* in metadata; `< 12s` → `pixel_open_proxy_or_bot`).
    - Increment `outreach_emails.open_count` (and `human_likely_open_count` when not bot-filtered); set `first_opened_at` if null.

#### Tracking Reliability Caveats (Explicitly Surfaced in UI)
1. **Apple Mail Privacy Protection (MPP):** Apple Mail pre-fetches all remote images via Apple's proxy shortly after delivery regardless of whether the recipient opened the email.
2. **Gmail `GoogleImageProxy`:** Gmail caches images on Google's proxy servers and strips the recipient's IP/client UA; subsequent opens by the same recipient may be served from Google's proxy cache and **never hit** `/t/o/:token.gif` a second time, while initial proxy fetch can happen asynchronously.
3. **Outlook & Corporate Clients:** Default image blocking suppresses pixels entirely (false negatives).
4. **Deliverability Trade-off:** Per the `cold-email` skill, open-tracking pixels require `multipart/alternative` HTML and an external image URL, which slightly increases spam-filter scrutiny compared to pure `text/plain`. Therefore:
   - Make open tracking **opt-in per campaign (`track_opens`, default `0` or selectable)** with a clear deliverability hint in `#/outreach`.
   - Treat **microsite visits (`/r/:slug`), Fix Pack copies, CTA booking clicks, and replies** as Magnify's **primary intent signals**, and display pixel opens strictly as a secondary, caveat-labeled indicator (`"Opened (proxy-filtered)"`).

---

## Part 5: Hosted Internal Tool Architecture on a $0/Free-Tier Stack (R5)

### 5.1 Architectural Diagnosis of Current Local Bottlenecks

Inspecting the current repository reveals four concrete reasons Magnify cannot be deployed as-is to a free serverless/PaaS host:

1. **Playwright Chromium Footprint (`src/utils/browser.ts`, `src/modules/browser-recon.ts`, `src/modules/ux-cro-brand.ts`, `src/modules/visual-capture.ts`, `src/pdf/renderer.ts`):**
   - `playwright` (`^1.50.0`) + `@axe-core/playwright` (`^4.14.1`) require a ~150–300 MB Chromium binary and **400–900 MB RAM** at runtime across 1440×900/390×844 screenshots and `page.pdf()`.
   - Cloudflare Workers (no OS/binary), Vercel Hobby (250 MB unzipped bundle limit / 50 MB function limit), and Render/Koyeb 512 MB free containers will either fail to bundle Chromium or OOM-crash.
2. **Long Audit Execution Time (`src/orchestrator/full-audit.ts`, `src/orchestrator/stage1.ts`):**
   - A full 18-module audit + 3-competitor benchmark + Dual PDFs takes **40–120+ seconds** (PSI has `45s` timeout, Bright Data Bing `35s`, Multi-page crawl `25s`, Visual capture + PDFs `10–20s`).
   - Vercel Hobby serverless functions time out at **10s** (up to 60s with Fluid Compute config, still insufficient for sequential batching); Cloudflare Workers free tier has a **10ms CPU** cap per HTTP request.
3. **Ephemeral & Local-Only Filesystem State (`src/utils/cache.ts`, `src/server/store.ts`, `src/server/jobs.ts`, `src/utils/usage-tracker.ts`, `src/config/branding.ts`):**
   - `./data/cache/`, `./data/queue-state.json`, `./data/usage-YYYY-MM.json`, `./data/branding.json`, `./data/custom-blocklist.json`, and `./output/<id>-*` assume a persistent local disk. Serverless containers discard disk on every deploy/scale-to-zero.
   - `src/server/jobs.ts` stores `jobs = new Map()` and `subscribers = new Map()` in memory—restarts or cold starts wipe active job tracking and SSE streams.
4. **In-Process `p-limit(1)` Queue & Sleeping Containers:**
   - Hosting on a sleeping free PaaS (e.g., Render Free sleeps after 15 mins of inactivity and takes 30–60s to cold-boot) will cause **lost or timed-out tracking pixel requests (`/t/o/:token.gif`)** and sluggish prospect clicks on `/r/:slug`.

---

### 5.2 Recommended $0/Free-Tier Topology

To achieve **zero cold-start sleep on outreach/tracking**, **full Playwright + Dual-PDF fidelity**, and **persistent relational state** at **$0/month**, split Magnify into **Control Plane (Edge)** + **Data/Blob Layer** + **Heavy Compute Runner (Ephemeral Container)**:

```text
  [Operator Browser]              [Prospect Email Client]            [Prospect Browser]
          |                                 |                                |
   Google OAuth2                     GET /t/o/:token.gif              GET /r/:slug
   (Allowlist Gate)                         |                        POST /r/:slug/event
          v                                 v                                v
+--------------------------------------------------------------------------------------+
|  CONTROL PLANE: Cloudflare Workers (Free) + Hono  [Proposed New: src/worker/index.ts]|
|  - Dashboard UI & REST API (/api/leads, /api/campaigns, /api/deals, /api/inbox)      |
|  - Fast Stage A Prescreen Audits (HTTP/DoH/PSI-fields/MDN/RDAP — zero Playwright)   |
|  - Tracking Pixel (/t/o/:token.gif) + Microsite (/r/:slug) + Unsubscribe             |
|  - Cron Trigger (every 5 min): Send due Gmail emails + Sync Gmail historyId          |
+-------+-----------------------------------+----------------------------------+-------+
        |                                   |                                  |
        v (SQL/HTTP)                        v (S3 API / Binding)               v (REST Dispatch: job_id only)
+-------------------+             +-----------------------+         +---------------------------+
| Cloudflare D1     |             | Cloudflare R2         |         | HEAVY AUDIT RUNNER:       |
| (Free SQLite DB)  |<--+         | (Free 10GB, $0 Egress)|<--------| GitHub Actions (Private   |
| - leads, contacts |   |         | - <id>-full.json      | lease + | Repo, ubuntu-latest)      |
| - campaigns, jobs |   |         | - brief/dossier PDFs  | upload  | - Playwright Chromium     |
| - outreach_emails |   |         | - annotated JPEGs     |         | - @axe-core/playwright    |
| - deals, quotas   |   |         +-----------------------+         | - SERP + Dual PDF render  |
+-------------------+   |                                           +-------------+-------------+
                        |        Signed Lease + HMAC Callback (/api/internal/...) |
                        +---------------------------------------------------------+
```

#### Service-by-Service Evaluation, Free-Tier Quotas & Caveats

| Layer | Primary Pick ($0) | Exact Free-Tier Limits & Quotas | Sleep / Cold-Start Behavior | Key Caveats & Verification Notes | Strong Alternative ($0) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Control Plane / UI / Tracking / Cron** | **Cloudflare Workers (Free)** | • **100,000 requests/day**<br>• **10 ms CPU time/req** (wall-clock `fetch()`/D1/R2 I/O wait does not count against 10ms CPU)<br>• **50 subrequests/invocation**<br>• **5 Cron Triggers/account** (free)<br>• **10 MB** worker script size | **~0 ms cold start**; **never sleeps** (critical for tracking pixels & `/r/:slug`). | • **No Playwright/Node native modules** (`node:fs` replaced by R2/D1 adapters).<br>• **10 ms CPU & 50-subrequest limits:** Use PSI `fields=` projection (`<15 KB`), `<256 KB` homepage `<head>`/footer scan, and `maxResults: 15` per Gmail sync tick; store `evidence_summary_json` (~15 KB) in D1 and serve large JSON/PDFs from R2.<br>• **No Cloudflare Queues / Durable Objects / Browser Rendering** on Free plan ($5/mo Workers Paid). Replaced cleanly by D1 + Cron Triggers + GitHub Actions. | **Vercel Hobby** (100 GB bandwidth, 10–60s timeout, cron limited to **once/day** on Hobby—insufficient for 5-min email sending/reply polling unless paired with external Upstash QStash). |
| **Relational Database** | **Cloudflare D1 (Free)** | • **5 GB** total storage<br>• **5M rows read/day**<br>• **100k rows written/day**<br>• 10 databases | Instant; co-located with Workers; **never auto-pauses**. | • SQLite dialect (single-writer lock per DB, zero issue for a solo operator).<br>• Keep large `FullAuditReport` blobs in R2, not D1, to stay far below 5 GB and 5M row-reads/day. | **Neon Free Postgres** (0.5 GB, 100 CU-hr/mo, auto-suspends after 5m idle with ~1s wake-up, no 7-day deletion) or **Turso Free** (5 GB, 500M reads/mo, 10M writes/mo). **Avoid Supabase Free** for solo tools unless pinged externally: Supabase **pauses projects after 7 days of inactivity**. |
| **Blob Storage (PDFs, JPEGs, JSON)** | **Cloudflare R2 (Free)** | • **10 GB/month** storage<br>• **1M Class A** (writes/lists)/mo<br>• **10M Class B** (reads)/mo<br>• **$0 egress** | Instant; accessed via Worker R2 binding or presigned URLs. | • **Credit Card Caveat:** Cloudflare requires a payment method on file to activate R2 even for $0 usage (zero charges under 10GB).<br>• *Cardless Fallback:* Backblaze B2 (10 GB free, 1 GB/day egress) or storing compact artifacts in Turso/Neon/GitHub Releases (slower, 1 GB limits). | **Backblaze B2 Free** (10 GB free, S3-compatible, no card required for initial 10 GB) or **Supabase Storage** (1 GB, shares 7-day pause risk). |
| **Heavy Playwright & PDF Runner** | **GitHub Actions (`ubuntu-latest`, Private Repo)** | • **2,000 mins/month** on private repos (Linux 1x multiplier; standard runners have 7–16 GB RAM, 14 GB SSD, 6h job timeout)<br>• Unlimited mins if public repo (NOT recommended due to prospect PII/secrets) | **5–20s runner spin-up**; cache `~/.cache/ms-playwright` via `actions/cache` to skip 30–45s browser download. | • **Math:** At 2.5–4 mins per full deep audit, 2,000 mins/mo = **500–800 full audits/month** (more than enough for 30–50 cold emails/day).<br>• **Datacenter IP Caveat:** GitHub Actions runs on Azure IPs, so strict WAFs (Cloudflare/Sucuri) may return `403` (`status: "blocked"`) more often than residential IPs. Mitigate with optional **Local Residential Worker CLI** (`npm run worker -- --poll`) for retrying `blocked` leads. | **Oracle Cloud Always Free (Ampere A1 ARM: up to 4 OCPUs / 24 GB RAM)** — zero minute limits and persistent worker process, *but* strict signup card verification and frequent regional capacity shortages. Can be added later as an optional drop-in runner. |
| **Queue / Scheduler** | **D1 Job Table + Workers Cron Trigger** | • Included in Workers Free + D1 Free (up to 3–5 cron schedules, e.g., `*/5 * * * *`). | Runs reliably every 5 mins even with 0 UI traffic. | • **GitHub API Rate Limit:** 5,000 req/hr authenticated PAT (`workflow_dispatch`). Sequential or max-2 concurrency prevents API 429s on PageSpeed/SERP. | **Upstash QStash Free** (500 msgs/day) + **Upstash Redis Free** (500k cmds/mo) if running Control Plane on Vercel Hobby. |
| **Existing External Audit APIs** | PageSpeed, CrUX, DoH, MDN, OPR, Bright Data, Serper, Gemini | • **Bright Data SERP:** 5,000/mo<br>• **Serper.dev:** 2,500 one-time<br>• **Open PageRank:** 30,000/mo (IPv4 allowlist)<br>• **Gemini Flash Lite:** Free tier RPM/RPD | N/A (HTTP APIs) | • **CRITICAL IPv4 Allowlist Note (`ADR-013`):** `OPEN_PAGERANK_API_KEY` enforces a **single IPv4 allowlist**. Both Cloudflare Workers Free and GitHub Actions use dynamic egress IPs, so `open-pagerank.ts` currently returns `403` (`status: "error"`) in cloud environments. Update `open-pagerank.ts` to map IP-mismatch `403` to `status: "skipped"` on cloud/dynamic-IP runners (preserving V3 weight re-normalization) or proxy via an optional static-IP / local residential worker. | Built-in deterministic fallbacks (`fallback-compiler.ts`, `competitor-verifier.ts` heuristic) ensure audits never crash on quota exhaustion. |

---

### 5.3 Security & Auth for a Single-Operator Internal Tool

Because moving from `127.0.0.1:3000` (`src/server/index.ts`) to a public Cloudflare Worker URL exposes the dashboard, lead data, and Gmail send controls to the internet, strict perimeter & route isolation is mandatory:

1. **Operator Authentication (Two $0 Options):**
   - **Option A (Cardless, Built-in — Recommended Default):** Google OAuth2 Login (`openid email profile`) restricted strictly to `email === env.OPERATOR_EMAIL` (case-insensitive exact match). Issues an `HttpOnly; Secure; SameSite=Lax` HMAC-SHA256 signed session cookie (7-day sliding TTL). Zero credit card required.
   - **Option B (Zero-Trust Perimeter):** **Cloudflare Access (Zero Trust Free)** up to 50 seats protecting `/*` while creating Bypass rules for public routes below. (Requires card on file for Zero Trust signup).
2. **Public vs Protected Route Boundary:**
   - **Protected (Requires Valid Operator Session):** `/`, `/api/leads/*`, `/api/audits/*`, `/api/campaigns/*`, `/api/outreach/*`, `/api/inbox/*`, `/api/deals/*`, `/api/branding/*`, `/api/oauth/gmail/*`, `/api/blocklist/*`.
   - **Public (Unauthenticated, Capability-Token Protected):**
     - `GET /t/o/:trackingToken.gif` — Always returns 43-byte GIF `200 OK` (no oracle leak).
     - `GET /r/:slug` & `GET /r/:slug/pdf` & `GET /r/:slug/assets/:filename` — Protected by 128-bit unpredictable `public_slug` (`microsite_enabled === 1`), strict `X-Robots-Tag: noindex, nofollow`, and CSP headers.
     - `POST /r/:slug/event` — Origin-checked, rate-limited (via Cloudflare WAF/Worker sliding window), validates strictly against allowed enum event types.
     - `GET /unsubscribe/:signedToken` & `POST /unsubscribe/:signedToken` (RFC 8058 One-Click List-Unsubscribe) — HMAC-SHA256 signed token containing `lead_id + contact_id + expiry`.
   - **Internal Runner Lease, Upload & Callback (`POST /api/internal/jobs/:jobId/lease`, `PUT /api/internal/jobs/:jobId/artifacts/:kind`, `POST /api/internal/jobs/:jobId/callback`):** Authenticated via `X-Magnify-Signature` (HMAC-SHA256 over timestamp + request body using shared `RUNNER_CALLBACK_SECRET` stored in GitHub Encrypted Secrets, rejecting clock skew >5 minutes) + `auditId` path validation (`assertSafeAuditId()`). `workflow_dispatch` receives only `job_id` (and non-sensitive mode), so no config secrets or presigned R2 upload URLs ever appear in GitHub workflow inputs/logs.
3. **Preserving Existing Security Hardening (`ADR-017`):**
   - Keep `assertSafePublicUrl()` (plus Stage 1 `P0` DNS IP check) SSRF validation in the GitHub Actions runner (`src/utils/url.ts`).
   - Keep `page.route("**/*", abort)` network sandboxing during PDF rendering (`src/pdf/renderer.ts`).
   - Keep `redactSecrets()` on all error responses (`src/utils/http.ts`).
   - Encrypt Gmail OAuth tokens at rest in D1 (`AES-256-GCM`) and store `GEMINI_API_KEY`, `BRIGHTDATA_API_KEY`, `GOOGLE_PAGESPEED_API_KEY`, `GH_DISPATCH_PAT`, and `TOKEN_ENCRYPTION_KEY` exclusively in Cloudflare Secrets & GitHub Encrypted Repository Secrets.

---

### 5.4 Concrete Migration Roadmap (Phased Execution Plan)

Each phase leaves Magnify runnable and testable without breaking existing CLI (`npm run audit`) or test suite (`npm test`) contracts:

#### Phase 0: Persistence, Pipeline Efficiency & Runner Seam Extraction
- Apply `P0` in-repo fixes from Part 2 (single Page Inspection Session in `stage1.ts`, Chromium crash reset in `browser.ts`, `ResilientSerpAdapter` in `provider-factory.ts`, `swapCompetitorAndRecompile` asset fix, stop double Gemini synthesis + triple PDF compilation in `full-audit.ts`/`jobs.ts`, and overflow auto-recovery in `renderer.ts`).
- Introduce thin adapter interfaces in `[Proposed New]` `src/core/ports/`:
  - `LeadRepository` (new unified lead + contact + deal persistence)
  - `AuditRepository` (replaces direct `fs` calls in `src/server/store.ts`)
  - `CacheRepository` (replaces direct `./data/cache/` in `src/utils/cache.ts`, backed by D1/KV or local `fs`)
  - `ArtifactStore` (replaces `./output/` paths, supporting local `fs` or R2 S3/binding)
  - `JobDispatcher` (replaces in-memory `Map` in `src/server/jobs.ts` with local `p-limit(1)` OR GitHub Actions `workflow_dispatch`)
- Keep `LocalFsAdapter` as default when running `npm run audit` or `npm run ui` locally so zero existing workflows break.

#### Phase 1: Split Control Plane (Cloudflare Workers + D1 + R2) & GitHub Actions Runner
- Provision Cloudflare Worker + D1 (`[Proposed New]` `migrations/0001_init.sql` covering all 15 tables in Section 3.1) + R2 bucket.
- Add `[Proposed New]` `src/worker/index.ts` (Hono app adapter for Cloudflare Workers runtime + `scheduled()` cron handler + Google OAuth operator gate).
- Add `[Proposed New]` `.github/workflows/run-audit.yml` in the private repo (`workflow_dispatch` inputs limited strictly to `job_id` and non-sensitive run mode, well within GitHub's 10-input cap):
  - Restores `~/.cache/ms-playwright` via `actions/cache`.
  - Runs `[Proposed New]` `tsx src/runner/execute-job.ts` for `full_deep` or `competitor_swap` jobs.
  - `execute-job.ts` calls signed `POST /api/internal/jobs/:jobId/lease` (using `RUNNER_CALLBACK_SECRET`) to obtain job config and short-lived presigned R2 PUT URLs (or streams artifacts via authenticated `PUT /api/internal/jobs/:jobId/artifacts/:kind` into `env.R2_BUCKET`).
  - Uploads compressed JPEGs, `full.json`, `executive-brief.pdf`, and `full-dossier.pdf` directly via the leased upload targets and posts signed HMAC callback to `/api/internal/jobs/:id/callback` with `evidence_summary_json`, scores, and artifact metadata.
- Implement Tier A `prescreen` inside Workers (DoH, RDAP, MDN, PSI v5 with `fields=` projection, bounded `/robots.txt` + `/llms.txt` + `<256 KB` homepage scan) + `[Proposed New]` `src/scoring/icp-fit.ts` and `[Proposed New]` `src/modules/contact-discovery.ts`.

#### Phase 2: Lead Magnet Microsite, Quick-Win Fix Pack & Gmail OAuth2 Engine
- Build `GET /r/:slug` server-rendered interactive microsite (`CRAFT_RULES.md`-compliant) + Quick-Win Fix Pack copy buttons (`_dmarc`, JSON-LD, `/llms.txt`) + `POST /r/:slug/event` beacon telemetry.
- Implement Gmail OAuth2 connect flow (`/api/oauth/gmail/start`, `/callback`) with AES-256-GCM token encryption and Google Cloud "In Production" / Workspace Internal configuration.
- Build pure-TypeScript RFC 2822 / MIME composer with `threadId` + `In-Reply-To` threading, variable validation gate (`Section 3.4`), and `GET /t/o/:trackingToken.gif` + `GET/POST /unsubscribe/:token`.

#### Phase 3: Sequences, Reply/Bounce Sync, Pipeline Kanban & KPI Dashboard
- Wire 5-minute Workers Cron Trigger:
  1. Poll `outreach_emails WHERE status = 'scheduled' AND scheduled_for <= now` respecting daily caps, quiet hours, and jittered batch limits.
  2. Poll Gmail `users.history.list` to detect bounces and replies, automatically halting active sequences (`Section 3.2`) and updating `suppression_list`.
- Upgrade UI views (`src/server/views/`) with `#/intake`, `#/outreach`, `#/inbox`, and `#/pipeline` Kanban + weekly solo-agency KPI dashboard (`Section 3.5`), plus re-audit delta tracking (`delta_vs_previous_json`).

---

## Part 6: Free-Tier Assumptions & Verification Checklist

Before executing Phase 1 provisioning, verify every assumption below against live provider terms and operator accounts:

- [ ] **Cloudflare Workers & D1 ($0 Free Plan):** Verify 100,000 req/day, 10 ms CPU/req, 50 subrequests/invocation, 5 Cron Triggers, and D1 5 GB / 5M reads/day / 100k writes/day remain sufficient and active; confirm Worker bundle stays under 10 MB (no Playwright/Node-only packages imported into `src/worker/index.ts`), PSI uses `fields=` projection, and Gmail cron caps sync at `maxResults: 15` per tick.
- [ ] **Cloudflare R2 Card Requirement:** Confirm whether operator has a payment method to activate R2's $0 free tier (10 GB/mo, $0 egress); if strictly cardless setup is required, swap `ArtifactStore` to **Backblaze B2 Free** (10 GB) or compact artifact storage in Turso/Neon.
- [ ] **GitHub Actions Private Minutes (2,000 mins/mo):** Confirm repository remains **private** (protecting prospect URLs/logs/secrets), `workflow_dispatch` passes only `job_id` (using `/lease` for config/upload URLs), and `actions/cache` successfully caches `~/.cache/ms-playwright` so per-audit runtime stays `<= 4` mins.
- [ ] **Open PageRank Single-IPv4 Allowlist (`ADR-013`):** Because both Cloudflare Workers Free and GitHub Actions use dynamic egress IPs, confirm `open-pagerank.ts` maps IP-mismatch `403` to `status: "skipped"` on dynamic runners (preserving V3 weight re-normalization) or routes via an optional static-IP / local residential worker.
- [ ] **Google Cloud OAuth2 Publishing Status:** Confirm OAuth Consent Screen is set to **Internal** (Google Workspace) or **In Production** (External self-authorized `@gmail.com`)—never left in **Testing**, which expires refresh tokens every 7 days.
- [ ] **Sending Domain Hygiene:** Confirm secondary sending domain (recommended per `cold-email`) passes `dns-hygiene.ts` (`spfStatus === "valid"`, `dmarcStatus === "enforced"` or `"monitoring_only"`) and DKIM is enabled before activating campaigns.
- [ ] **Legal / Cold-Email Compliance:** Confirm `operators.physical_postal_address` is populated and one-click `/unsubscribe/:token` + plain-text opt-out lines are present on all templates; apply country-specific B2B consent rules (e.g., EU/UK restrictions) before importing leads.
- [ ] **API Key Quotas (`usage_quotas`):** Confirm `GOOGLE_PAGESPEED_API_KEY`, `GEMINI_API_KEY`, `BRIGHTDATA_API_KEY` (5,000/mo), and `SERPER_API_KEY` (2,500 credits) are stored in Cloudflare/GitHub Secrets and `prescreen` gating is enabled for CSV batches `> 10` leads.
