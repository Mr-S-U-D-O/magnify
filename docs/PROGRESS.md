# Magnify — Progress Tracker

## Phase 0: Environment, Architecture & Project Scaffolding
- [x] Inspect local environment (OS, Node.js, npm, Playwright/Chromium readiness)
- [x] Provide engineering feedback on stack, cache, web server, and data-source risks
- [x] Scaffold tracking docs (`BRIEF.md`, `ARCHITECTURE.md`, `DECISIONS.md`, `PROGRESS.md`), `.env.example`, and `.gitignore`
- [x] **Gate:** Lead Planner & Founder sign-off on Phase 0 report

## Phase 1: Core Recon Engine + CLI
- [x] Initialize `package.json` (ESM) & `tsconfig.json` (`NodeNext`, strict)
- [x] Implement `ModuleResult<T>`, timeout/abort helpers, and `./data/cache/` JSON TTL cache
- [x] Implement Playwright DOM/AI-bot/sitemap/nav inspector (`browser-recon.ts`)
- [x] Implement free API collectors (PSI v5, CrUX/History, Cloudflare DoH, MDN Observatory v2, Open PageRank, Tranco, RDAP, `crt.sh`, Sitemap/AI Readiness)
- [x] Implement Dynamic Deterministic Health Score (`health-score.ts`) with weight re-normalization
- [x] Wire CLI entrypoint (`src/cli.ts`) + Stage 1 orchestrator (`src/orchestrator/stage1.ts`)
- [x] Pass `npm run typecheck`, `npm test`, and Live Tests #1–#3
- [x] **Gate:** Lead Planner & Founder sign-off on Phase 1

## Phase 2: Competitor SERP Adapter & Page-Gap Diff
- [x] Calibrate `health-score.ts` (Authority & Freshness 60/40 sub-weight cap, DMARC -30/-15, AI schema -35 & llms.txt -15)
- [x] Implement modular directory blocklist (`global`, `za`, `us`, `uk`, `au`) & `tldts` eTLD+1 deduplication
- [x] Implement deterministic target query builder (`query-builder.ts`)
- [x] Implement modular SERP adapter (Bright Data primary + Serper.dev fallback + `provider-factory.ts`)
- [x] Implement rank locator & Top 3 + 3 backups competitor selector (`competitor-finder.ts`)
- [x] Implement Stage 3 parallel competitor benchmarking (`competitor-benchmark.ts`, Mobile-only PSI default + batched OPR)
- [x] Implement Sitemap/Nav Page-Gap Diff (`page-gap-diff.ts`) with `insufficient_data` accuracy guard
- [x] Update full pipeline orchestrator (`full-audit.ts`) & CLI (`cli.ts`)
- [x] Pass `npm run typecheck`, `npm test`, and Live Tests #1–#3
- [x] **Gate:** Lead Planner & Founder sign-off on Phase 2

## Phase 3: Grounded AI Synthesis & Print-Locked PDF
- [x] Pre-Phase-3 accuracy hardening (expanded ZA/global blocklist, SERP directory heuristic, post-recon marketplace safety net, tightened Page-Gap Diff clustering & blog filtering)
- [x] Implement Stage 4 evidence packer (`evidence-packer.ts`), text/anti-hallucination guard (`text-guard.ts`), deterministic fallback (`fallback-compiler.ts`), and Gemini compiler (`gemini-compiler.ts` with `gemini-3.5-flash-lite`)
- [x] Build self-contained 2-page A4 HTML/CSS/SVG template (`template.ts`, `svg-charts.ts`) & Playwright PDF renderer (`renderer.ts`) with overflow & 2-page binary checks
- [x] Integrate Stage 4 + `--no-pdf`, `--no-ai`, `--pdf-out`, `--from-json` into `full-audit.ts` and `cli.ts`
- [x] Pass `npm run typecheck`, `npm test`, and Live Tests #1–#3
- [x] **Gate:** Lead Planner & Founder sign-off on Phase 3

## Phase 4: Minimal Local Review-Gate Web UI & Batch Runner
- [x] Pre-Phase-4 polish fixes (human KB/MB & ms/s speed culprits + clean 3-segment asset paths, DNS vs. HTTP prompt separation & punchy headlines, medical directories + persistent `./data/custom-blocklist.json`)
- [x] Implement Hono `127.0.0.1:3000` server (`src/server/app.ts`, `store.ts`, `jobs.ts`, `index.ts`) with SSE progress, CSV batch queue, 1-click competitor block & swap, and ~1.5s inline narrative PDF recompile
- [x] Design & build anti-slop Review-Gate dashboard UI (`src/server/views/index.ts`)
- [x] Pass `npm run typecheck`, `npm test` (19/19 unit & API tests), and live HTTP server verification
- [x] Finalize `README.md`, `DECISIONS.md` (`ADR-001`–`ADR-012`), `ARCHITECTURE.md`, and `PROGRESS.md`

## V1.1: Keywords Everywhere Open Page Rank v1 Upgrade
- [x] Upgrade `open-pagerank.ts` to `/v1/domains/bulk` (`Bearer opr_live_...`, `include_history: true`, 12m trend, `401`/`403`/`429` handling, per-domain 72h cache)
- [x] Surface `referringDomains` & `authorityTrend` across `audit.ts`, `competitor-benchmark.ts`, `evidence-packer.ts`, and `template.ts`
- [x] Update `.env.example`, `README.md`, and `DECISIONS.md` (`ADR-013`)
- [x] Pass `npm run typecheck`, comprehensive test suite, and live `macramos.co.za` verification

## V2.0: Magnify Rebrand, Competitor Accuracy Engine & Multi-Page UI
- [x] Full rebrand to **Magnify** across UI, CLI, 2-page A4 PDF headers/footers, exported filenames (`<domain>-magnify-audit.pdf`/`.json`), and docs (`ADR-014`–`ADR-016`)
- [x] Business Scope (`local` vs `national_ecommerce` vs `auto`) + Smart Query Sanitizer (`query-builder.ts`) + expanded SA directory/agency blocklist
- [x] AI Competitor Relevance Verifier (`competitor-verifier.ts`) with deterministic fallback, honesty gate, and `serpCandidatesLog[]`
- [x] Minimalistic 5-page hash-routed UI (`#/dashboard`, `#/new`, `#/batch`, `#/audits/:id`, `#/settings`) with collapsible sidebar, Verified Telemetry Inspector, SERP Audit Log, and full-screen/printable PDF Proof Studio
- [x] Pass `npm run typecheck`, `npm test` (27/27 tests), live `shopdivinitycosmetics.co.za` accuracy proof, live HTTP endpoints, and Playwright `1280×800` layout sanity check

## V2.1: Code Cleanup, Security Hardening, Humanization & System Report
- [x] Remove throwaway scripts/outputs and purge stale `AuditForge` branding across `src/`, `package.json`, `README.md`, and `.env.example`
- [x] Split monolithic `src/server/views/index.ts` into `styles.ts`, `layout.ts`, `client-app.ts`, and `index.ts`
- [x] Apply security hardening (`assertSafePublicUrl` SSRF defense, `redactSecrets`, Playwright PDF network isolation, `processEntities: false`, Hono security headers & body limits, Windows-resilient `writeFileAtomic`)
- [x] Write comprehensive `docs/SYSTEM_REPORT.md` & log `ADR-017`
- [x] Pass `npm run typecheck`, `tests/v2_1_security_hardening.test.ts`, full `npm test`, and live server smoke check

## V3.0 Sprint 1: Deep Digital Intelligence & Visual Capture Engine
- [x] Log `ADR-018`–`ADR-020` in `docs/DECISIONS.md` and install `@axe-core/playwright`
- [x] Upgrade SERP normalizers (`serper.ts`, `brightdata.ts`) for Knowledge Graph, PAA, Related Searches, Paid Ads, and Estimated Total Results
- [x] Implement Modules A–G (`ux-cro-brand.ts`, `visual-capture.ts`, `multi-page-crawl.ts`, `brand-reputation.ts`, `social-activity.ts`, `paid-ad-signals.ts`, `wayback-history.ts`)
- [x] Implement 6-Pillar `computeV3HealthScore()` + `src/analysis/decision-engine.ts` (Archetypes + 30-60-90 Day Matrix)
- [x] Wire into `stage1.ts`, `full-audit.ts`, `cli.ts` (`--skip-visuals`), and `store.ts` (`<id>-assets/` cleanup on delete)
- [x] Pass `npm run typecheck`, `tests/v3_sprint1_intelligence.test.ts`, and full `npm test` (8/8 files, 37/37 tests)
- [x] Complete live E2E verification on `shopdivinitycosmetics.co.za` & `macramos.co.za`

## V3.0 Sprint 2: Native SVG Diagrams, Client-First Copy & Dual-PDF Engine
- [x] Pre-Sprint-2 polish: `cleanBrandDisplayName()` + GBP title preference + `decision-engine.ts` speed guard
- [x] Log `ADR-021`–`ADR-023` in `docs/DECISIONS.md` and create `src/config/branding.ts` + `.env.example`
- [x] Build 7 native vector SVG diagrams in `src/pdf/diagrams.ts`
- [x] Expand `src/synthesis/` for `ClientDualNarrative` (Zod + word-boundary guard + zero-jargon fallback & Gemini)
- [x] Build `src/pdf/asset-embedder.ts`, `src/pdf/shared-styles.ts`, `src/pdf/brief-template.ts` (2p), `src/pdf/dossier-template.ts` (8p)
- [x] Upgrade `renderer.ts`, `full-audit.ts`, `cli.ts` (`--pdf-mode`), and `store.ts`
- [x] Pass `npm run typecheck` and `npm test` (9/9 files, 42/42 tests)
- [x] Verify live Dual-PDF compilations on `shopdivinitycosmetics.co.za` & `macramos.co.za`

## V3.0 Sprint 3: Magnify Command Center UI, Agency Branding Studio & Dual-PDF Proof Viewer
- [x] Log `ADR-024` in `docs/DECISIONS.md` and sharpen `brief.coverHeadline` Gemini prompt
- [x] Add `updateDualNarrativeAndRecompilePdfs()` & `recompileAuditPdfsWithCurrentBranding()` in `full-audit.ts`
- [x] Add Dual-PDF, safe asset streaming, dual-narrative edit, recompile-pdfs, and Agency Branding Studio routes in `src/server/app.ts` & `store.ts`
- [x] Build V3.0 6-tab Command Center UI (`client-audit-tabs.ts`, `client-app.ts`, `layout.ts`, `styles.ts`, `index.ts`)
- [x] Pass `npm run typecheck` and `npm test` (10/10 files, 43/43 tests)
- [x] Complete live server, re-brand, and Playwright `1280×800` UI verification

## V3.1: Signature Curved Design System & Midnight Navy + Signal Orange Palette
- [x] Log `ADR-025` in `docs/DECISIONS.md` and align `DEFAULT_BRANDING` (`#062842` / `#FF7A00`) in `src/config/branding.ts` & `.env.example`
- [x] Load `Outfit` + `JetBrains Mono` in `src/server/views/index.ts` and add `#FF7A00` lens focal dot in `layout.ts`
- [x] Apply V3.1 tokens, `24px` curved cards, CSS notched-corner action bays, and full-pill controls in `styles.ts`
- [x] Add `#/dashboard` `Cards | Table` toggle, notched-corner cards, and 5-dot visual health meter in `client-app.ts`
- [x] Pass `npm run typecheck`, `npm test` (10/10 files, 43/43 tests), and Playwright `1280×800` V3.1 visual verification

## V3.1 Finish-Line: Anti-Slop Craft, Smart Persistence & Editorial Dual-PDFs
- [x] Create `docs/CRAFT_RULES.md` and reference from `docs/BRIEF.md` & `README.md` (`ADR-026`)
- [x] Bake anti-slop rules into `gemini-compiler.ts`, `fallback-compiler.ts`, and `lintAndCleanClientCopy()` in `text-guard.ts`
- [x] Add monthly uncached free-quota tracker (`src/utils/usage-tracker.ts`, `./data/usage-YYYY-MM.json`) + `--lean-serp` mode + Free Quota Meter in `#/settings`
- [x] Add `localStorage` form drafts (`#/new`, `#/batch`), duplicate URL guard, global floating background job pill (`GET /api/jobs/active`), crash-safe batch queue (`./data/queue-state.json`), and lead workflow status/notes (`PATCH /api/audits/:id/workflow`)
- [x] Unslop Dual PDFs (`shared-styles.ts`, `diagrams.ts`, `brief-template.ts`, `dossier-template.ts`) and local UI (`styles.ts`, `layout.ts`, `client-app.ts`, `client-audit-tabs.ts`)
- [x] Pass `npm run typecheck` and `npm test` (11/11 files, 48/48 tests)

## V4 Outreach Platform — Phase A: Core Engine Fixes
- [x] **Sequence 01 (`ADR-027`):** DNS-resolved SSRF defense (`assertSafeResolvedUrl`), Playwright crash reset & 60s idle auto-close, MDN `failedHeaders` derivation, `social-activity` SHA-256 cache key, 8s Wayback timeout, and OPR dynamic-IP `403` skip mapping (`npm run typecheck` + `npm test`: 12/12 files, 60/60 tests)
- [x] **Sequence 02 (`ADR-028`):** Single-pass `onPageReady` UX/Visual capture in `stage1.ts` & Competitor #1 in `competitor-benchmark.ts`, `ResilientSerpProvider` fallback wrapper, verifier Gemini quota tracking, Stage 1 OPR reuse, and `swapCompetitorAndRecompile` asset/outputDir fix (`npm run typecheck` + `npm test`: 13/13 files, 65/65 tests)
- [x] **Sequence 03 (`ADR-029`):** Single-call Dual-PDF synthesis (`full-audit.ts` & `jobs.ts`), strict `£`/`€`/`%` + 24-word slop replacement (`text-guard.ts`), shared-context `renderDualAuditPdfs` + 2-pass `.pdf-compact-recovery` (`renderer.ts`, `fonts.ts`, `shared-styles.ts`) (`npm run typecheck` + `npm test`: 14/14 files, 70/70 tests)

## V4 Outreach Platform — Phase B: Intelligence & CRM
- [x] **Sequence 04 (`ADR-030`):** ICP Fit scoring (`src/scoring/icp-fit.ts`), compliant contact discovery + DoH MX check (`src/modules/contact-discovery.ts`), Decision Engine WCAG/expiry/outreach-hook upgrades (`decision-engine.ts`), country-aware `page-gap-diff.ts`, Stage 1 V3 scoring (`stage1.ts`), and `computeAuditDelta()` (`src/analysis/audit-delta.ts`) (`npm run typecheck` + `npm test`: 15/15 files, 76/76 tests)
- [x] **Sequence 05 (`ADR-031`):** 16-table `migrations/0001_init.sql` schema, `StoragePorts` + shared `SqlDriver` (`node:sqlite` + D1/R2 adapters), legacy JSON backfill, `transitionLeadState()` lifecycle & bounce-fallback guards, and `pending` batch queue init (`npm run typecheck` + `npm test`: 16/16 files, 81/81 tests)

## V4 Outreach Platform — Phase C: Cloud Control Plane
- [x] **Sequence 06 (`ADR-032`):** Edge-pure Tier-A `prescreen` (`src/orchestrator/prescreen.ts` + `pagespeed-url.ts` + `contact-parser.ts`), `createOperatorAuthMiddleware` (`operator-auth.ts`), and `src/worker/index.ts` with zero `playwright`/`node:fs` imports (`npm run typecheck` + `npm test`: 17/17 files, 86/86 tests)
- [x] **Sequence 07 (`ADR-033`):** HMAC lease/artifact/callback protocol (`src/utils/hmac.ts`, `src/server/routes/internal-runner.ts`), GitHub Actions runner (`.github/workflows/run-audit.yml`, `gh-dispatcher.ts`, `execute-job.ts`), and automatic WAF-blocked residential retry + `npm run worker:poll` / `scripts/install-local-poller.ps1` (`npm run typecheck` + `npm test`: 18/18 files, 90/90 tests)

## V4 Outreach Platform — Phase D: Lead Magnets & Gmail
- [x] **Sequence 08 (`ADR-034`):** Quick-Win Fix Pack (`src/lead-magnet/fix-pack.ts`), `/r/:slug` editorial microsite (`microsite-template.ts` with embedded Tally popup `https://tally.so/r/J12rNJ` + Calendly fallback), and `routes/microsite.ts` with salted `ip_hash` beacon telemetry (`npm run typecheck` + `npm test`: 19/19 files, 93/93 tests)
- [x] **Sequence 09 (`ADR-035`):** 16-variable mustache engine (`src/outreach/template-engine.ts`), 4-stage pre-draft hard gate (`pre-send-gate.ts`), 4-step plain-text cold sequence library (`default-sequences.ts`), and `outreachSnippets` in `evidence-packer.ts` (`npm run typecheck` + `npm test`: 20/20 files, 99/99 tests)
- [x] **Sequence 10 (`ADR-036`):** `AES-256-GCM` token vault (`crypto-vault.ts`), Gmail OAuth2 draft-only flow (`gmail-oauth.ts`, `routes/gmail-oauth.ts`), pure-TS MIME draft composer (`mime-composer.ts`), tracking pixel (`sent_at IS NULL` preview-ignored + `<12s`/scanner classification) & RFC 8058 one-click unsubscribe (`routes/tracking-and-unsub.ts`) (`npm run typecheck` + `npm test`: 21/21 files, 104/104 tests)
- [x] **Sequence 11 (`ADR-037`):** Crash-safe draft scheduler (`draft-scheduler.ts`), operator notifications (`notifications.ts`), sent-detection + `history.list` reply/bounce sync (`gmail-sync.ts`), `>=2.5%` bounce stop-loss, and Worker `scheduled()` cron wiring (`src/worker/index.ts`) (`npm run typecheck` + `npm test`: 22/22 files, 112/112 tests)
- [x] **Sequence 12 (`ADR-038`):** 11-metric Solo-Agency KPI engine (`src/analysis/kpi-engine.ts`), edge-pure Outreach REST API (`src/server/routes/outreach-api.ts`) mounted on `app.ts` & `worker/index.ts`, and `client-copy-linter.ts` extraction (`npm run typecheck` + `npm test`: 23/23 files, 114/114 tests)
- [x] **Sequence 13 (`ADR-039`):** 7-View Outreach Command Center SPA (`client-outreach.ts`, `client-inbox-pipeline.ts`, `#/intake`, 7th Audit Tab, `#dlg-swap-competitor` modal, offline typography) + Playwright E2E smoke test (`npm run typecheck` + `npm test`: 24/24 files, 115/115 tests)
- [x] **Sequence 14 (`ADR-040`):** `wrangler.jsonc`, automated `scripts/preflight-check.ts` (`npm run preflight`), `package.json` & `.env.example` cloud/outreach setup, and `README.md` sync (`npm run typecheck` + `npm test`: 25/25 files, 116/116 tests + `npm run preflight` PASS)

## V4 Foundation Rebuild (Phases 1A–7B)
- [x] **Phase 1A:** Stored/reflected XSS escaping, GET->POST unsubscribe prefetch protection, `package.json` cleanup (`papaparse` removed, `engines.node >= 22.5.0`, `wrangler`/`esbuild`), zero test pollution in `./data/` & `./output/`.
- [x] **Phase 1B:** `0003_hardening.sql` (lease columns + composite indexes), atomic `SqlDriver.batch()`, split `src/adapters/sqlite/repos/*`, CAS claims, non-clobbering `patchEvidenceSummary`, hardened `lead-state-machine.ts`.
- [x] **Phase 2:** Crawler SSRF route guard & `fetchWithSafeRedirects`, browser-recon 4xx/5xx & pixel fixes, Competitor #1 WAF guard, social URL/login-wall fixes & `socialCount`, SERP/brand-reputation fixes, removed `tranco.ts` & `crt-subdomains.ts`.
- [x] **Phase 3:** End-to-end contact & phone discovery wiring, local SA service-business ICP recalibration, V3 Health Score MDN/OPR distortion fixes, shared `ENTITY_SCHEMA_TYPES` & unified DMARC truth.
- [x] **Phase 4:** Boundary-safe `text-guard.ts` & `guard-patterns.ts`, Worker `GEMINI_MODEL` forwarding, evidence-packer completeness, removed `svg-charts.ts`, parallel PDF rendering, unguessable micropage slugs, Tally conversion tracking.
- [x] **Phase 5A:** `mime-composer.ts` PDF attachments + RFC 2045 wrapping + CRLF sanitization, pre-send gate & 2-step AI email writer alignment, Gmail OAuth disconnect + AAD crypto vault, Apple MPP pixel classification, strengthened preflight drafts-only scan.
- [x] **Phase 5B:** `0004_two_step_outreach.sql`, unified `two-step-outreach.ts` (removed 4-step `draft-scheduler.ts` & `default-sequences.ts`), Free-tier budgeted `gmail-sync.ts`, split `src/server/routes/outreach/*`.
- [x] **Phase 6A:** Method+path runner HMAC, idempotent callback, job heartbeat + lease expiry + stale-job reaper, R2 branding/blocklist sync to runners, hardened GitHub workflow & local poller.
- [x] **Phase 6B:** Auth secret trim & `SESSION_HMAC_SECRET_PREVIOUS`, POST logout CSRF, shared `api-schemas.ts` & `redact.ts`, R2 `getStream`, honest D1 fallback, 3 MB Free-tier bundle check, split `src/worker/routes/*`.
- [x] **Phase 7A:** Global 401 handling, route race guards, non-destructive job toasts, split `src/server/views/sheet/*` with pagination & RFC 4180 CSV preview, 2-step `#/outreach` & `#/settings` (Disconnect Gmail + Agency Branding), `CRAFT_RULES` & accessibility pass.
- [x] **Phase 7B:** `.env.example` & dead-code sweep (`TALLY_API_KEY`, `leanFieldsProjection`, `listJobs`), `preflight:deploy` (`--strict-deploy`) gate, Worker `scheduled()` cron tests, and full docs sync.
