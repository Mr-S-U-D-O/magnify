# Magnify — Architecture (V4)

## 1. Current Directory Structure
```text
magnify/
├── migrations/                    # Additive D1/SQLite migrations (0001_init.sql .. 0004_two_step_outreach.sql)
├── docs/                          # BRIEF, ARCHITECTURE, DECISIONS, PROGRESS, CRAFT_RULES, SYSTEM_REPORT
├── scripts/
│   ├── preflight-check.ts         # Worker purity, 3 MB Free-tier bundle check, drafts-only & migration gate
│   └── install-local-poller.ps1   # Windows Scheduled Task installer for residential poller
├── src/
│   ├── adapters/
│   │   ├── cloudflare/            # D1 repositories, R2ArtifactStore (with getStream), GH workflow dispatcher
│   │   ├── local/                 # NodeSqliteDriver + LocalArtifactStore
│   │   └── sqlite/                # Shared Worker-pure SQL driver, mappers & split repos (repos/*)
│   ├── analysis/                  # Decision engine, page-gap diff, audit delta, solo-agency KPI engine
│   ├── config/                    # Agency branding config loader/saver
│   ├── constants/                 # Directory blocklist & shared ENTITY_SCHEMA_TYPES allowlist
│   ├── core/                      # Hexagonal ports (`repositories.ts`) & hardened `lead-state-machine.ts`
│   ├── lead-magnet/               # Interactive Fix Pack & dynamic `/r/:slug` microsite template
│   ├── modules/                   # Isolated data collectors (Playwright recon, PSI, CrUX, DNS/DMARC, MDN, OPR, RDAP, UX/CRO, Visual Capture, Multi-Page Crawl, Social, Ads, Wayback, Contact Discovery)
│   ├── orchestrator/              # Stage 1–4 pipeline & competitor benchmarking
│   ├── outreach/                  # Unified 2-step outreach (`two-step-outreach.ts`), MIME PDF composer, Gmail OAuth/sync, pre-send gate, crypto vault
│   ├── pdf/                       # Print-locked 2p Brief & 8p Dossier templates + Playwright renderer
│   ├── runner/                    # Remote GitHub Actions executor (`execute-job.ts`) & local residential poller (`poll-local.ts`)
│   ├── scoring/                   # V3 Health Score & local SA service-business ICP Fit scorer
│   ├── server/
│   │   ├── app.ts                 # Local Node Hono server
│   │   ├── middleware/            # Operator HMAC auth + CSRF origin checks
│   │   ├── routes/                # Split outreach routes (`routes/outreach/*`), OAuth, runner callbacks, microsite, unsub/pixel
│   │   └── views/                 # Anti-slop SPA shell + split sheet modules (`views/sheet/*`)
│   ├── shared/                    # Shared Worker-safe Zod API schemas (`api-schemas.ts`)
│   ├── synthesis/                 # Evidence packer, guard-patterns, text-guard, copy-linter, dual-narrative-core, fallback & Gemini compilers
│   ├── utils/                     # Pure-JS URL/SSRF validator, CSV parser, HMAC, secret redaction, Gemini client, edge-fetch
│   └── worker/                    # Cloudflare Workers Free entrypoint (`index.ts`, `cron.ts`, `helpers.ts`, `d1-report-fallback.ts`, `routes/*`)
├── tests/                         # Vitest unit, integration & Playwright E2E suite (isolated to :memory: / os.tmpdir())
└── wrangler.jsonc                 # Cloudflare Workers Free config (D1, R2, */5 cron, observability)
```

*(Note: Legacy collectors `tranco.ts` and `crt-subdomains.ts`, unused `svg-charts.ts`, 4-step `draft-scheduler.ts` and `default-sequences.ts`, and `papaparse` were removed during the V4 foundation rebuild.)*

## 2. Four-Stage Pipeline
1. **Stage 1 — Prospect & SERP Recon:**
   - Normalize target URL & registrable domain (eTLD+1).
   - Run SERP adapter (Bright Data primary, Serper.dev fallback) with directory blocklist to identify Top 3 real competitors + 3 backups (`#4–#6`).
   - Run Playwright DOM/AI-bot/sitemap/nav inspection + free APIs (PSI v5, CrUX/History, Cloudflare DoH, MDN HTTP Observatory v2, Open PageRank batched, Tranco, ICANN RDAP, `crt.sh`) in `Promise.allSettled()` pools with per-source timeouts and cache lookup.
2. **Stage 2 — Competitor Benchmarking & Diff:**
   - Fetch cached or fresh telemetry for Top 3 competitors (48–72h TTL).
   - Run local Sitemap/RSS freshness check (`<lastmod>`) and Prospect vs. Competitor #1 Nav/Sitemap Page-Gap Diff.
3. **Stage 3 — Grounded Synthesis (Gemini Flash):**
   - Pass only verified `status === "ok"` telemetry (and explicit `blocked`/`insufficient_data` flags) to Gemini Flash with a strict JSON schema.
   - Validate schema with Zod and enforce hard character limits in TypeScript.
4. **Stage 4 — Review Gate & Print-Locked PDF:**
   - (CLI): Compile directly to HTML/CSS/SVG and render via Playwright `page.pdf()` into `./output/`.
   - (Phase 4 Web UI): Present verified data + synthesized fixes on `localhost:3000` for a 30-second accuracy review gate before triggering PDF export.

## 3. Core TypeScript Contract (`ModuleResult<T>`)
```ts
export type ModuleStatus =
  | "ok"
  | "blocked"
  | "insufficient_data"
  | "timeout"
  | "error"
  | "skipped";

export interface ModuleResult<T> {
  source: string;
  status: ModuleStatus;
  data: T | null;
  fetchedAt: string;       // ISO-8601 timestamp
  durationMs: number;
  fromCache: boolean;
  httpStatus?: number;
  reason?: string;         // Human-readable explanation when status !== "ok"
}
```

## 4. Stage 2 & Stage 3 Contracts (Phase 2)
- **Directory Blocklist (`src/constants/directory-blocklist.ts`):** Modular presets (`global`, `za`, `us`, `uk`, `au`) + `.gov.*`/`.edu.*`/`.ac.*` TLD filters, exporting `isExcludedCompetitorDomain(domain, regions)`.
- **Target Query Builder (`src/serp/query-builder.ts`):** Deterministic resolution (`user` high confidence vs. `inferred_heuristic` medium/low confidence).
- **SERP Provider (`src/serp/types.ts`):** Swappable `SerpProvider` interface (`BrightDataSerpProvider` primary Google+Bing; `SerperSerpProvider` fallback Google-only) returning `ModuleResult<SerpSearchResponse>`.
- **Competitor Selector (`src/serp/competitor-finder.ts`):** Deduplicates by `tldts` registrable domain, locates prospect Google/Bing/LocalPack ranks, returns Top 3 `selectedCompetitors`, Top 3 `backupCandidates` (`#4–#6`), and `filteredOut` audit reasons (or `--competitors` manual override).
- **Competitor Benchmark (`src/orchestrator/competitor-benchmark.ts`):** Single batched `fetchOpenPageRank` call + `p-limit(2)` per-competitor recon (Mobile-only PSI by default per `ADR-006`) assembling `CompetitorMatrixRow[]`.
- **Page-Gap Diff (`src/analysis/page-gap-diff.ts`):** Boilerplate-filtered, tokenized, cross-competitor clustered diff returning Top 8 missing commercial pages (`service`, `location`, `trust_conversion`, `content`), guarded by `insufficient_data` if prospect DOM + sitemap are unavailable.

## 5. Stage 4 Synthesis & 2-Page A4 PDF Engine (Phase 3)
- **Evidence Packer (`src/synthesis/evidence-packer.ts`):** Packs only verified `status === "ok"` telemetry into `VerifiedEvidenceBundle`, segregating all unavailable modules into `unavailableSignals[]`.
- **Text Guard & Anti-Hallucination (`src/synthesis/text-guard.ts`):** Enforces hard character budgets at word boundaries and replaces any LLM fix containing unverified search volume, backlink, or revenue claims with the corresponding deterministic fix.
- **Gemini + Fallback Compilers (`src/synthesis/gemini-compiler.ts`, `src/synthesis/fallback-compiler.ts`):** Uses `GEMINI_MODEL` (default `gemini-3.5-flash-lite`) with Zod validation and automatic fallback to `buildDeterministicNarrative()`.
- **Locked 2-Page A4 PDF Renderer (`src/pdf/template.ts`, `src/pdf/svg-charts.ts`, `src/pdf/renderer.ts`):** Self-contained HTML/CSS/SVG rendered via Playwright (`page.pdf()`), verifying `scrollHeight <= clientHeight + 2` and exact 2-page PDF output (`./output/<domain>-audit.pdf` and `./output/<domain>-audit.html`).

- **Local Hono Review-Gate Server & Incremental Re-Compile (Phase 4)**
  - `src/server/app.ts`, `src/server/store.ts`, `src/server/jobs.ts`, `src/server/views/`

## 7. V3.0 Sprint 1 Deep Intelligence & Visual Capture Layer
- **Modules 11–17 (`src/modules/`):**
  - `ux-cro-brand.ts`: Brand identity, desktop/mobile above-the-fold CTA, WhatsApp/click-to-call, lead forms, trust signals, mobile horizontal overflow, tap targets, and `@axe-core/playwright` WCAG 2.1 AA audit (`ADR-019`).
  - `visual-capture.ts`: Compressed JPEG (`<= 350 KB`) desktop/mobile hero captures, deterministic numbered DOM callout pins (`desktop-annotated.jpg`, `mobile-annotated.jpg`), tight element crops, and Competitor #1 hero captures saved in `./output/<id>-assets/` (`ADR-018`).
  - `multi-page-crawl.ts`: `p-limit(3)` crawl of 6–8 commercial pages checking 404s, thin content (<250 words), duplicate titles/metas, missing H1s, missing image alts, and Open Graph share cards.
  - `brand-reputation.ts`: Reuses existing SERP providers (`serper.ts` / `brightdata.ts`) for Brand SERP Knowledge Graph/GBP reviews, competitor review comparisons, `site:domain` index coverage, People Also Ask, and Related Searches.
  - `social-activity.ts`: Discovers outbound DOM + Brand SERP social profiles, mapping WAF 403/999 (LinkedIn, etc.) to `linked_unverified` and 404/410 to `broken_link`.
  - `paid-ad-signals.ts`: Categorizes ad pixels, analytics, CRM/email, conversion tools, live SERP paid ads, and `adSpendLeakWarning`.
  - `wayback-history.ts`: Queries Internet Archive CDX API (`rows.slice(1)`) for archive span, 12-month capture cadence, and >35% byte-length redesign jumps.
- **6-Pillar Scoring & Decision Engine (`ADR-020`):**
  - `computeV3HealthScore()` in `src/scoring/health-score.ts` + `runDecisionEngine()` in `src/analysis/decision-engine.ts` (Strategic Archetype + 30-60-90 Day Impact/Effort Matrix).

## 8. V3.0 Sprint 2 Native SVG Diagrams & Dual Client-Facing PDF Engine
- **Agency Branding (`src/config/branding.ts`):** `./data/branding.json` > `AGENCY_*` env vars > `"Magnify"` defaults + safe local logo `data:` URI embedding (`ADR-021`).
- **Native SVG Diagrams (`src/pdf/diagrams.ts`):** 7 XSS-escaped inline SVG generators (`renderScoreDonutSvg`, `renderRadarChartSvg`, `renderSpeedWaterfallSvg`, `renderConversionFrictionFunnelSvg`, `renderActivityTimelineSvg`, `renderComparisonBarsSvg`, `renderSiteGapDiagramSvg`, `renderImpactEffortMatrixSvg`) (`ADR-022`).
- **Client-Facing Dual Narrative (`src/synthesis/`):** `ClientDualNarrative` schema + `compileDualReportNarrative()` + `buildDeterministicDualNarrative()` + `applyDualTextGuardAndAntiHallucination()` enforcing client-first business English with zero internal jargon.
- **Dual PDF Templates & Renderer (`src/pdf/`):** `asset-embedder.ts` (safe base64 JPEG embedding), `brief-template.ts` (Locked 2-Page Executive Brief), `dossier-template.ts` (Locked 8-Page Full Dossier), `renderBriefPdf()`, `renderDossierPdf()`, and `--pdf-mode="both|brief|dossier|none"` (`ADR-023`).

## 9. V3.0 Command Center UI & API Routes (`ADR-024`)
- **Modular Zero-Build Views (`src/server/views/`):** `styles.ts`, `layout.ts`, `client-audit-tabs.ts` (6 sub-tabs: Overview & Telemetry, Visual UX & Crawl, Brand/Social/Activity, Competitors & Demand, Edit Client Copy, Dual-PDF Proof Studio), `client-app.ts` (hash router, Dashboard, New Audit, Batch Queue, Agency Branding Studio `#/settings`), and `index.ts`.
- **V3.0 Hono Endpoints (`src/server/app.ts`):**
  - Dual-PDF previews/streams: `GET /api/audits/:id/{brief,dossier}/{preview,pdf}`
  - Safe local asset streaming: `GET /api/audits/:id/assets/:filename`
  - Instant dual recompile: `PATCH /api/audits/:id/dual-narrative`, `POST /api/audits/:id/recompile-pdfs`
  - Agency Branding Studio: `GET/PUT /api/branding`, `POST/DELETE /api/branding/logo`
- **Saved Audits Store (`src/server/store.ts`):** Reads/writes `./output/<id>-full.json`, `<id>-audit.html`, and `<id>-audit.pdf` with strict path-traversal guards (`assertSafeAuditId`).
- **Sequential Job Queue (`src/server/jobs.ts`):** `p-limit(1)` sequential runner for single and CSV batch audits (`<= 50` leads) with SSE live stage progress (`GET /api/jobs/:jobId/events`).
- **Hono API & Incremental Re-Compile (`src/server/app.ts`, `src/orchestrator/full-audit.ts`):**
  - `POST /api/audits/:id/swap-competitor`: Optionally saves `replaceDomain` to `./data/custom-blocklist.json`, benchmarks *only* `withDomain`, updates the matrix & Page-Gap Diff, and re-renders Stage 4 narrative + 2-page PDF (~8–15s).
  - `PATCH /api/audits/:id/narrative`: Applies `text-guard.ts` character budgets and recompiles the 2-page PDF directly from existing telemetry in ~1–2s.
- **Zero-Build Review-Gate UI (`src/server/views/index.ts`):** Self-contained HTML/CSS/JS served on `http://127.0.0.1:3000` (`npm run ui`).

