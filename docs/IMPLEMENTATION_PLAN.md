> [!NOTE]
> **Superseded by V4 2-Step Architecture:** Historical implementation plan. Refer to [README.md](../README.md), [ARCHITECTURE.md](./ARCHITECTURE.md), and [PROGRESS.md](./PROGRESS.md) for the current 2-step outreach implementation.

# Magnify V4 Outreach Platform — Sequenced Implementation Plan & Tracker

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:executing-plans` or `superpowers:subagent-driven-development` to execute this plan **one sequence at a time**. Every sequence below uses checkbox (`- [ ]`) syntax and has an explicit status banner that MUST be flipped to `[x] Implemented & Verified (YYYY-MM-DD)` only after `npm run typecheck` and `npm test` pass and `docs/DECISIONS.md` + `docs/PROGRESS.md` are updated.

**Goal:** Evolve Magnify from a local-only dual-PDF audit script into a connected, persistent, `$0/month` hosted cold-email outreach platform (Lead Intake → 2-Tier Audit & Contact Discovery → Interactive `/r/:slug` Microsite & Fix Pack → Gmail OAuth2 Threaded Sequences & Proxy-Aware Read Tracking → Reply/Bounce Sync → Deals Kanban & Solo-Agency KPIs).

**Architecture:** Split topology keeping heavy Playwright Chromium & Dual-PDF compilation in **GitHub Actions (`ubuntu-latest`, 2,000 free mins/mo)** (plus optional local residential poller) while running an always-on, zero-cold-start **Cloudflare Workers + D1 (SQLite) + R2** control plane for CRM persistence, fast Tier-A `prescreen` audits, `/r/:slug` microsites, `/t/o/:token.gif` open tracking, and 5-minute Gmail OAuth2 send/sync crons. Shared hexagonal repository ports (`src/core/ports/`) allow the exact same application and 15-table SQLite schema (`migrations/0001_init.sql`) to run locally on Node.js (`node:sqlite` `DatabaseSync` + `./output/`) and on Cloudflare Edge (`D1` + `R2`).

**Tech Stack:** TypeScript (`ESM`, `NodeNext`, strict `noUncheckedIndexedAccess`), Node.js `v24.20.0` (`node:sqlite`), Hono (`hono` + `@hono/zod-validator`), Cloudflare Workers + D1 + R2 (`wrangler`), GitHub Actions (`ubuntu-latest`), Playwright + `@axe-core/playwright`, Web Crypto (`AES-256-GCM`, `HMAC-SHA256`), Gmail REST API v1 (OAuth2 + pure-TS RFC 2822 MIME), Vitest.

**Spec:** `docs/OUTREACH_ARCHITECTURE_SPEC.md` (canonical in-repo copy of `magnify_outreach_architecture_spec.md`; executors must read both this plan and the cited spec sections).

---

## Global Constraints

- **$0 / Generous Free-Tier Ceiling:** Zero paid SaaS dependencies; Workers Free (`100k req/day`, `10ms CPU/req`, `50 subrequests/invocation`, `5 Cron Triggers`, `<10 MB` bundle), D1 Free (`5 GB`, `5M reads/day`, `100k writes/day`), R2 Free (`10 GB/mo`, `$0` egress; Backblaze B2 S3-compatible fallback if cardless), GitHub Actions Private (`2,000 mins/mo`).
- **Worker Bundle Isolation:** `src/worker/index.ts` and every module it imports MUST NEVER import `playwright`, `@axe-core/playwright`, `node:fs`, or `@hono/node-server`.
- **Backward-Compatible Local CLI & Tests:** `npm run audit`, `npm run ui`, `npm run typecheck`, and all existing 11 Vitest test suites (`tests/*.test.ts`) must continue passing at the end of every single sequence.
- **Anti-Hallucination & Craft Constitution (`docs/CRAFT_RULES.md`):** Zero fabricated `$`/`R`/`£`/`€` revenue or traffic figures; zero exclamation marks in client-facing copy or cold emails; zero banned AI-slop words (`unlock`, `elevate`, `leverage`, etc.); `#F7F8FA` paper canvas, `#03192A` deep ink, `#FE8C08` signal orange, weights `400`/`500`/`600`, `tabular-nums`, zero emojis.
- **DRAFTS-ONLY / HUMAN-SENDS RULE (Operator Directive, non-negotiable):** Magnify **never sends an email itself**. It only creates **Gmail Drafts** (`users.drafts.create`, scope `gmail.compose`; `gmail.send` is never requested), notifies the operator (in-app `#/inbox` "Drafts Ready" queue + optional notification email *draft*/digest), and the operator reviews, edits, and clicks **Send** in Gmail. Tracking (pixel, reply/bounce sync, follow-up drafting, KPIs) starts **only after** Gmail sync confirms the draft's message now carries the `SENT` label (`outreach_emails.status: draft_created -> sent`, `sent_at` taken from Gmail `internalDate`). Follow-up steps are drafted (never sent) only after the prior step is confirmed sent and only if no reply/bounce arrived.
- **Deliverability & Safety Guardrails:** Never probe raw port-25 SMTP; never create a draft with an unresolved `{{token}}` or `undefined`/`null`; never inject tracking pixels into operator UI previews; pixel hits on an unsent draft (operator opening the draft in Gmail) are ignored (`sent_at IS NULL` → `pixel_preview_ignored`); auto-pause drafting on bounce stop-loss (`>= 2.5%` 7-day bounce rate with `N >= 20` or `>= 3` consecutive hard bounces).

## Review Focus (Top 5 Real-World Failure Modes Pinned to Tests)

1. **DNS Rebinding / IPv4-Mapped IPv6 SSRF (`::ffff:127.0.0.1`, `169.254.169.254` via public hostname A/AAAA record):** Pinned in **Sequence 01** (`tests/seq01_resilience_and_collectors.test.ts`).
2. **Duplicate Drafts or Accidental Auto-Send (crash after Gmail `drafts.create` `200 OK` but before D1 commit; any code path calling `messages.send`):** Pinned in **Sequence 11** (`tests/seq11_scheduler_and_gmail_sync.test.ts` via `rfc822msgid:` Gmail pre-check before re-drafting, plus a static test asserting no source file calls `messages/send` or requests `gmail.send`).
3. **Broken Merge Token / Empty Greeting Leaking to a Prospect (`"Hi ,"` or `"{{top_competitor}}"` when 0 SERP competitors survive):** Pinned in **Sequence 09** (`tests/seq09_template_engine_and_gates.test.ts`).
4. **Contact-A Hard Bounce Burning Contact-B at the Same Company, or OOO Auto-Reply Permanently Killing a Lead:** Pinned in **Sequences 05 & 11** (`tests/seq05_schema_ports_and_lifecycle.test.ts`, `tests/seq11_scheduler_and_gmail_sync.test.ts`).
5. **Operator Draft Preview or `<12s` Security Scanner Pre-Fetch Counting as a Human Email Read:** Pinned in **Sequence 10** (`tests/seq10_gmail_mime_pixel_and_unsub.test.ts`).

---

## Execution Protocol (How We Execute One-by-One)

For **each Sequence `01` through `14`**, we follow this strict 6-step loop before moving to the next sequence:
1. **Write Failing Tests:** Create `tests/seqNN_<slug>.test.ts` encoding the exact interfaces, edge cases, and failure modes for that sequence.
2. **Verify Red:** Run `npx vitest run tests/seqNN_<slug>.test.ts` and confirm the new tests fail for the expected reason.
3. **Implement Minimal Complete Code:** Build the modules/adapters/routes specified in the sequence without scope creep into later sequences.
4. **Verify Green (Zero Regressions):** Run `npm run typecheck` and `npm test` (all prior + new Vitest suites must pass 100%).
5. **Update Living Docs & Tracker:**
   - Check off all step boxes in **this file** (`docs/IMPLEMENTATION_PLAN.md`) and flip the sequence's banner to `[x] Implemented & Verified (YYYY-MM-DD)`.
   - Append the sequence's Architecture Decision Record (`ADR-027`..`ADR-040`) to `docs/DECISIONS.md`.
   - Check off the milestone in `docs/PROGRESS.md` and update `docs/ARCHITECTURE.md` / `docs/CRAFT_RULES.md` where noted.
6. **Checkpoint & Proceed:** Report test output and doc updates to the user, then advance to the next sequence.

---

## Master Sequence Roadmap & Live Status Tracker

| Seq | Phase | Title | ADR | Status |
| :--- | :--- | :--- | :--- | :--- |
| **01** | Phase A: Core Engine Fixes | Security (DNS SSRF), Browser Crash/Idle Resilience & Collector Accuracy Fixes | `ADR-027` | `[x] Implemented & Verified (2026-12-14)` |
| **02** | Phase A: Core Engine Fixes | Single-Pass Page Inspection Session, Resilient SERP Fallback & Swap Asset Fix | `ADR-028` | `[x] Implemented & Verified (2026-12-14)` |
| **03** | Phase A: Core Engine Fixes | Synthesis Deduplication, Strict Text Guard, Shared PDF Context & Linux Overflow Recovery | `ADR-029` | `[x] Implemented & Verified (2026-12-14)` |
| **04** | Phase B: Intelligence & CRM | Unified 6-Pillar Scoring, ICP Fit Qualification, Contact Discovery & Vertical Playbooks | `ADR-030` | `[x] Implemented & Verified (2026-12-14)` |
| **05** | Phase B: Intelligence & CRM | 15-Table Schema (`0001_init.sql`), Hexagonal Storage Ports (`node:sqlite` + D1/R2) & Lifecycle State Machine | `ADR-031` | `[x] Implemented & Verified (2026-12-14)` |
| **06** | Phase C: Cloud Control Plane | Tier-A `prescreen` Worker Engine, Cloudflare Worker Entrypoint & Single-Operator Auth Gate | `ADR-032` | `[x] Implemented & Verified (2026-12-14)` |
| **07** | Phase C: Cloud Control Plane | GitHub Actions Heavy Playwright Runner, HMAC Lease/Callback Protocol & Local Residential Poller | `ADR-033` | `[x] Implemented & Verified (2026-12-14)` |
| **08** | Phase D: Lead Magnets & Gmail | Interactive Audit Microsite (`/r/:slug`), Quick-Win Fix Pack & First-Party Intent Telemetry | `ADR-034` | `[x] Implemented & Verified (2026-12-14)` |
| **09** | Phase D: Lead Magnets & Gmail | 16-Variable Mustache Engine, 4-Stage Pre-Send Hard Gate & Plain-Text Cold Sequence Library | `ADR-035` | `[x] Implemented & Verified (2026-12-14)` |
| **10** | Phase D: Lead Magnets & Gmail | Gmail OAuth2 Vault (`AES-256-GCM`, `gmail.compose` + `gmail.readonly` only), Pure-TS MIME Draft Composer, Tracking Pixel & RFC 8058 Unsubscribe | `ADR-036` | `[ ] Pending` |
| **11** | Phase D: Lead Magnets & Gmail | Crash-Safe Draft Scheduler + Operator Notifications, Sent-Detection, Bounce Stop-Loss & Gmail `history.list` Reply/Bounce Sync | `ADR-037` | `[ ] Pending` |
| **12** | Phase E: Workspace & Launch | Connected Outreach REST API Surface & 11-Metric Solo-Agency KPI Engine | `ADR-038` | `[ ] Pending` |
| **13** | Phase E: Workspace & Launch | 7-View Outreach Command Center SPA, Inline Swap Modal, Self-Hosted Fonts & Playwright UI E2E | `ADR-039` | `[ ] Pending` |
| **14** | Phase E: Workspace & Launch | Cloud Deployment Kit (`wrangler.jsonc`), Free-Tier Preflight Verifier & Documentation Finalization | `ADR-040` | `[ ] Pending` |

---

## Detailed Step-by-Step Sequences

> **Completed Phases (Commented Out):** **Phase A (Sequences 01–03)**, **Phase B (Sequences 04–05)**, **Phase C (Sequences 06–07)**, and **Sequences 08–09 (Phase D)** are implemented and verified (`20/20` test files, `99/99` tests, `ADR-027`–`ADR-035`). **Next up: Sequence 10 (Gmail OAuth2 Vault, Draft MIME Composer, Tracking Pixel & Unsubscribe).**

<!-- COMPLETED: PHASE A (SEQUENCES 01-03) & PHASE B (SEQUENCES 04-05)
---

### Sequence 01: Security (DNS SSRF), Browser Crash/Idle Resilience & Collector Accuracy Fixes
**Status:** `[x] Implemented & Verified (2026-12-14)`  
**Spec Reference:** Part 2 Stage 1 (`P0`/`P1`), Part 5.2 (`ADR-013` IPv4 caveat), Part 5.3 (`ADR-017` SSRF)

#### What This Sequence Does
1. **DNS-Resolved SSRF Protection (`src/utils/url.ts`, `src/utils/http.ts`):** Adds `assertSafeResolvedUrl(url, lookupFn?)` that resolves A/AAAA records before outbound HTTP/Playwright navigation and blocks private, loopback, link-local (`169.254.0.0/16`), CGNAT (`100.64.0.0/10`), and IPv4-mapped IPv6 (`::ffff:127.0.0.1`) targets to defeat DNS rebinding.
2. **Playwright Crash Reset & Idle Auto-Close (`src/utils/browser.ts`):** Attaches `browser.on("disconnected", ...)` so a crashed Chromium instance resets `browserPromise = null` instead of bricking the process, and adds a `60_000ms` idle timer (paused while active contexts > 0) to release ~400 MB RAM after jobs finish.
3. **Collector Accuracy & Latency Fixes:**
   - `src/modules/mdn-observatory.ts`: Populates `failedHeaders: string[]` (via MDN v2 scan details or deterministic response-header fallback for `content-security-policy`, `strict-transport-security`, `x-content-type-options`, `x-frame-options`, `referrer-policy`) so `decision-engine.ts` never prints empty `()`.
   - `src/modules/social-activity.ts`: Changes cache key from array lengths (`domUrls.length::serpUrls.length`) to a SHA-256 digest of sorted normalized URLs.
   - `src/modules/wayback-history.ts`: Lowers CDX timeout from `25_000ms` to `8_000ms` so Archive.org slowness never stalls Stage 1.
   - `src/modules/open-pagerank.ts`: Adds `allowDynamicIpSkip` / cloud-runner detection (`CLOUDFLARE_WORKERS` / `GITHUB_ACTIONS` / `MAGNIFY_DYNAMIC_IP=1`) mapping OPR `403` IP-mismatch responses to `status: "skipped"` instead of `"error"`, preserving dynamic V3 score re-normalization.

#### Why We Are Doing It (and Why First)
Every later orchestration, cloud runner, and prescreen sequence depends on safe URL resolution, a self-healing Playwright singleton, and accurate `ModuleResult<T>` collector semantics. Fixing these foundational defects first prevents carrying hidden bugs into the refactored pipeline.

#### Files & Docs Touched
- **Modify:** `src/utils/url.ts`, `src/utils/http.ts`, `src/utils/browser.ts`, `src/modules/mdn-observatory.ts`, `src/modules/social-activity.ts`, `src/modules/wayback-history.ts`, `src/modules/open-pagerank.ts`
- **Test:** `tests/seq01_resilience_and_collectors.test.ts`
- **Docs:** `docs/IMPLEMENTATION_PLAN.md`, `docs/DECISIONS.md` (`ADR-027`), `docs/PROGRESS.md`

#### Interfaces
- **Produces:**
  - `assertSafeResolvedUrl(rawUrl: string, lookupFn?: LookupAllFn): Promise<URL>` in `src/utils/url.ts`
  - `getActiveBrowserContextCount(): number` & `resetBrowserForTests(): Promise<void>` in `src/utils/browser.ts`
  - `deriveMissingSecurityHeaders(headers: Record<string, string>): string[]` in `src/modules/mdn-observatory.ts`

#### Execution Checklist
- [x] **Step 1:** Write failing unit tests in `tests/seq01_resilience_and_collectors.test.ts` covering: DNS-rebinding to `127.0.0.1` / `169.254.169.254` / `::ffff:10.0.0.1`; `browser` disconnect recovery & idle close; non-empty `failedHeaders` on grade `D`/`F`; distinct `social-activity` cache keys for same-length different URLs; Wayback `8_000ms` timeout constant; OPR `403` → `"skipped"` when `GITHUB_ACTIONS="true"`.
- [x] **Step 2:** Run `npx vitest run tests/seq01_resilience_and_collectors.test.ts` and verify expected failures.
- [x] **Step 3:** Implement the fixes in `url.ts`, `http.ts`, `browser.ts`, `mdn-observatory.ts`, `social-activity.ts`, `wayback-history.ts`, and `open-pagerank.ts`.
- [x] **Step 4:** Run `npm run typecheck` and `npm test` — confirm 100% green across all 12 test files.
- [x] **Step 5:** Record `ADR-027` in `docs/DECISIONS.md`, update `docs/PROGRESS.md`, and mark Sequence 01 `[x] Implemented & Verified` in `docs/IMPLEMENTATION_PLAN.md`.

---

### Sequence 02: Single-Pass Page Inspection Session, Resilient SERP Fallback & Swap Asset Fix
**Status:** `[x] Implemented & Verified (2026-12-14)`  
**Spec Reference:** Part 2 Stage 1 (`P0`), Stage 2 (`P0`), Stage 3 (`P0`/`P1`)

#### What This Sequence Does
1. **Single-Pass Prospect Browser Session (`src/modules/visual-capture.ts`, `src/orchestrator/stage1.ts`):**
   - Extracts `captureVisualsOnPage(page, context, options)` in `src/modules/visual-capture.ts` so `runStage1Recon()` runs `analyzeUxCroBrandOnPage` **and** `captureVisualsOnPage` sequentially inside `runBrowserRecon`'s single `onPageReady` callback when uncached (falling back to standalone context only when `browserRecon` was served from cache and visuals are missing). Cuts Stage 1 prospect `page.goto()` calls from 2–3 down to **1**.
2. **Resilient SERP Adapter & Verifier Quota Tracking (`src/serp/provider-factory.ts`, `src/serp/competitor-verifier.ts`, `src/orchestrator/full-audit.ts`):**
   - Implements `ResilientSerpProvider` (`implements SerpProvider`) wrapping `primary` (`BrightDataSerpProvider`) + `fallback` (`SerperSerpProvider`) so *every* consumer—including `runBrandReputationRecon()` (`brand-reputation.ts`) and organic Stage 2 queries—automatically falls back on error/timeout/block.
   - Calls `await recordApiUsage("geminiCalls", 1)` inside `verifySerpCompetitors()` (`competitor-verifier.ts`) whenever Gemini executes.
3. **Competitor #1 Single-Pass Capture, OPR Reuse & Swap Fix (`src/orchestrator/competitor-benchmark.ts`, `src/orchestrator/full-audit.ts`):**
   - Captures Competitor #1 desktop/mobile screenshots inside `benchmarkCompetitors` via Competitor #1's `runBrowserRecon` `onPageReady` hook (eliminating a separate Playwright navigation) and accepts optional pre-fetched `prospectOprResult` from Stage 1 so `--no-cache` never double-queries the prospect domain.
   - Fixes `swapCompetitorAndRecompile()` (`full-audit.ts`) to forward `auditId` and `outputDir` to `runStage4SynthesisAndPdf()` and re-capture `competitor1-desktop.jpg`/`competitor1-mobile.jpg` whenever slot #1 changes.

#### Why We Are Doing It
Cuts full-audit Chromium navigations in half, reduces WAF `403` exposure, guarantees Brand SERP/GBP data survives Bright Data hiccups, fixes uncounted Gemini quota burn, and repairs missing screenshots after competitor swaps.

#### Files & Docs Touched
- **Modify:** `src/modules/visual-capture.ts`, `src/orchestrator/stage1.ts`, `src/serp/provider-factory.ts`, `src/serp/competitor-verifier.ts`, `src/orchestrator/competitor-benchmark.ts`, `src/orchestrator/full-audit.ts`
- **Test:** `tests/seq02_single_pass_and_serp_resilience.test.ts`
- **Docs:** `docs/IMPLEMENTATION_PLAN.md`, `docs/DECISIONS.md` (`ADR-028`), `docs/ARCHITECTURE.md`, `docs/PROGRESS.md`

#### Interfaces
- **Consumes:** `assertSafeResolvedUrl` & self-healing browser from Sequence 01.
- **Produces:**
  - `captureVisualsOnPage(page: Page, options: CaptureOnPageOptions): Promise<VisualCaptureData>` in `src/modules/visual-capture.ts`
  - `class ResilientSerpProvider implements SerpProvider` in `src/serp/provider-factory.ts`
  - Updated `BenchmarkCompetitorsOptions` (`prospectOprResult?: ModuleResult<OpenPageRankData>`, `captureCompetitor1Assets?: { auditId: string; outputDir: string }`)

#### Execution Checklist
- [x] **Step 1:** Write failing tests in `tests/seq02_single_pass_and_serp_resilience.test.ts` asserting: `ResilientSerpProvider` falls back to Serper when Bright Data returns `timeout`/`error` on Brand SERP; `verifySerpCompetitors` increments `geminiCalls`; Stage 1 `onPageReady` executes both UX/CRO and visual capture on one `Page`; `swapCompetitorAndRecompile` forwards `auditId`/`outputDir` and refreshes Competitor #1 screenshots when rank #1 is replaced.
- [x] **Step 2:** Run `npx vitest run tests/seq02_single_pass_and_serp_resilience.test.ts` and confirm initial failures.
- [x] **Step 3:** Implement `captureVisualsOnPage`, `ResilientSerpProvider`, verifier usage tracking, single-pass Competitor #1 capture, OPR reuse, and `swapCompetitorAndRecompile` fixes.
- [x] **Step 4:** Run `npm run typecheck` and `npm test` — confirm 100% green.
- [x] **Step 5:** Record `ADR-028` in `docs/DECISIONS.md`, update `docs/ARCHITECTURE.md` & `docs/PROGRESS.md`, and mark Sequence 02 `[x] Implemented & Verified` in `docs/IMPLEMENTATION_PLAN.md`.

---

### Sequence 03: Synthesis Deduplication, Strict Text Guard, Shared PDF Context & Linux Overflow Recovery
**Status:** `[x] Implemented & Verified (2026-12-14)`  
**Spec Reference:** Part 2 Stage 4 (`P0`/`P1`), Stage 5 (`P0`/`P1`)

#### What This Sequence Does
1. **Eliminate Double Gemini Synthesis & Triple PDF Render (`src/orchestrator/full-audit.ts`, `src/server/jobs.ts`):**
   - When `pdfMode` is `"both" | "brief" | "dossier"` and no explicit legacy `--pdf-out` is requested by CLI, skip `compileReportNarrative()` (populate legacy `narrative` deterministically from `buildDeterministicNarrative()` for JSON backward-compatibility at `0` LLM cost) and remove `pdfOut` from `jobs.ts` so UI audits compile **2 PDFs** (Brief + Dossier) instead of 3, and make **1 Gemini synthesis call** instead of 2.
2. **Hardened Anti-Hallucination & Slop Guard (`src/synthesis/text-guard.ts`):**
   - Extends `containsHallucinatedMetric()` to reject `£`/`€` currency figures and unverified `%` conversion/traffic lift claims (`/\b\d+(?:\.\d+)?%\s+(?:more|increase|lift|boost|higher|conversion|traffic|leads|revenue)\b/i`).
   - Ensures all 24 `BANNED_SLOP_WORDS` are actively replaced or trigger deterministic fallback (zero silent pass-through), records `slopHits` inside `guardFix`, and cross-checks cited competitor domains against `VerifiedEvidenceBundle`.
3. **Shared PDF Context, Embedded Linux-Safe Fonts & Overflow Auto-Recovery (`src/pdf/renderer.ts`, `src/pdf/shared-styles.ts`, `src/pdf/asset-embedder.ts`):**
   - Adds `renderDualAuditPdfs()` rendering Brief (2p) and Dossier (8p) inside **one shared `BrowserContext`** with offline network abort (`page.route("**/*", abort)`).
   - Embeds subsetted WOFF2 `@font-face` declarations (or deterministic metric-locked font stack + embedded subset in `src/pdf/fonts.ts` / `shared-styles.ts`) so A4 line-wrapping matches across Windows and `ubuntu-latest` GitHub Actions runners; skips reading unused `competitor1-mobile.jpg` into memory in `embedAuditVisualAssets()`.
   - Adds **deterministic 2-pass overflow recovery**: if Pass 1 detects `.page` `scrollHeight > clientHeight + 2` or `pageCount !== expectedPages`, Pass 2 injects `<body class="pdf-compact-recovery">` (tightening card padding, hero image max-height, and body line-height by ~8–12%) and re-renders before returning, flagging `recoveredOverflow: true` or throwing/marking an explicit error if still out of bounds.

#### Why We Are Doing It
Halves Gemini synthesis quota usage, cuts PDF generation overhead by >40%, guarantees GitHub Actions Linux containers won't silently produce 3-page Briefs or 9-page Dossiers due to font metric drift, and closes remaining slop/hallucination loopholes.

#### Files & Docs Touched
- **Create:** `src/pdf/fonts.ts` (embedded WOFF2 / metric-locked `@font-face` CSS helper)
- **Modify:** `src/orchestrator/full-audit.ts`, `src/server/jobs.ts`, `src/synthesis/text-guard.ts`, `src/pdf/asset-embedder.ts`, `src/pdf/shared-styles.ts`, `src/pdf/renderer.ts`
- **Test:** `tests/seq03_synthesis_and_pdf_hardening.test.ts`
- **Docs:** `docs/IMPLEMENTATION_PLAN.md`, `docs/DECISIONS.md` (`ADR-029`), `docs/CRAFT_RULES.md`, `docs/PROGRESS.md`

#### Interfaces
- **Produces:**
  - `renderDualAuditPdfs(input: DualPdfRenderInput): Promise<{ brief?: PdfRenderResult; dossier?: PdfRenderResult }>` in `src/pdf/renderer.ts`
  - `PdfRenderResult.recoveredOverflow?: boolean`

#### Execution Checklist
- [x] **Step 1:** Write failing tests in `tests/seq03_synthesis_and_pdf_hardening.test.ts` testing: `£5,000`/`€2,000`/`"35% conversion increase"` hallucination rejection; strict replacement/fallback on all 24 `BANNED_SLOP_WORDS`; single Gemini call when `pdfMode="both"`; shared-context `renderDualAuditPdfs` producing exact 2p & 8p PDFs; Pass-2 `.pdf-compact-recovery` auto-fixing an artificially overstuffed page back to exact page count.
- [x] **Step 2:** Run `npx vitest run tests/seq03_synthesis_and_pdf_hardening.test.ts` and confirm initial failures.
- [x] **Step 3:** Implement synthesis deduplication, strict `text-guard.ts` rules, `fonts.ts` + `shared-styles.ts` compact recovery rules, `asset-embedder.ts` cleanup, and `renderDualAuditPdfs` in `renderer.ts`.
- [x] **Step 4:** Run `npm run typecheck` and `npm test` — confirm 100% green.
- [x] **Step 5:** Record `ADR-029` in `docs/DECISIONS.md`, update `docs/CRAFT_RULES.md` & `docs/PROGRESS.md`, and mark Sequence 03 `[x] Implemented & Verified` in `docs/IMPLEMENTATION_PLAN.md`.

---

### Sequence 04: Unified 6-Pillar Scoring, ICP Fit Qualification, Contact Discovery & Vertical Playbooks
**Status:** `[x] Implemented & Verified (2026-12-14)`  
**Spec Reference:** Part 2 Stage 3 (`P2`), Stage 3.5 (`P1`), Part 4.1 (Items 1, 3, 4, 5)

#### What This Sequence Does
1. **Unified V3 6-Pillar Scoring & Decision Engine Upgrades (`src/scoring/health-score.ts`, `src/analysis/decision-engine.ts`):**
   - Allows `computeV3HealthScore()` to run cleanly on Stage 1 / Prescreen partial inputs (when Stage 2/3 SERP/competitors are `skipped`), unifying CLI `--stage1-only` and Full Audit scoring.
   - Adds Decision Engine opportunity rules for `@axe-core/playwright` critical accessibility violations, `multiPageCrawl` duplicate titles/metas & missing OG cards, `rdap` domain expiry `< 60` days, **Observable Leak Chains** (combining `paidAdSignals` + `pagespeed` + `uxCroBrand` without inventing revenue `$`), and deterministic `primaryOutreachHook` selection (the single highest-contrast verified finding for Email 1).
2. **ICP Fit Qualification Engine (`src/scoring/icp-fit.ts`):**
   - Computes `icpFitScore` (`0–100`), `icpTier` (`"hot" | "warm" | "cold" | "skip"`), `abilityToPaySignals[]`, `fixablePainSignals[]`, and `disqualifierReason` strictly separating *ability to pay* from *website brokenness*.
3. **Compliant Contact Discovery & Safe Verification (`src/modules/contact-discovery.ts`, `src/modules/multi-page-crawl.ts`):**
   - Extracts public `mailto:` links, obfuscated/visible business emails (filtering `@2x.png`, Sentry/Wix system addresses), phone/WhatsApp numbers, and leadership names/titles from JSON-LD (`Person`, `Organization.founder`, `contactPoint`) and `/contact`, `/about`, `/team` pages.
   - Classifies `named_personal | role_inbox | generic_info` and verifies via `$0` RFC syntax + disposable-domain filter + Cloudflare DoH MX check (`syntax_mx_ok`, **zero port-25 SMTP probing**) plus pluggable `EmailVerifierAdapter` (`EMAIL_VERIFIER_API_KEY` for optional Truelist/Hunter/ZeroBounce).
4. **Vertical Playbooks, Country-Parameterized Page Gaps & Re-Audit Deltas (`src/serp/query-builder.ts`, `src/analysis/page-gap-diff.ts`, `src/analysis/audit-delta.ts`):**
   - Adds vertical rubrics (`local_trades`, `ecommerce_dtc`, `b2b_services`, `clinic_hospitality`) and country-aware location/service dictionaries (`za`, `us`, `uk`, `au`, `global`) in `page-gap-diff.ts`.
   - Adds `computeAuditDelta(current, previous)` computing score, mobile LCP, DMARC, newly broken links, and SERP rank deltas (`delta_vs_previous_json`) for 30–90 day nurture re-audits.

#### Why We Are Doing It
Turns raw technical telemetry into commercial outreach intelligence: identifying *whether* a prospect is worth emailing (`icp_tier`), *whom* to email (`contact-discovery.ts`), and *what exact verified hook* to lead with (`primaryOutreachHook`).

#### Files & Docs Touched
- **Create:** `src/scoring/icp-fit.ts`, `src/modules/contact-discovery.ts`, `src/analysis/audit-delta.ts`
- **Modify:** `src/scoring/health-score.ts`, `src/analysis/decision-engine.ts`, `src/modules/multi-page-crawl.ts`, `src/analysis/page-gap-diff.ts`, `src/serp/query-builder.ts`, `src/types/audit.ts`, `src/orchestrator/stage1.ts`, `src/orchestrator/full-audit.ts`
- **Test:** `tests/seq04_icp_contacts_and_playbooks.test.ts`
- **Docs:** `docs/IMPLEMENTATION_PLAN.md`, `docs/DECISIONS.md` (`ADR-030`), `docs/ARCHITECTURE.md`, `docs/PROGRESS.md`

#### Interfaces
- **Produces:**
  - `computeIcpFit(input: IcpFitInput): IcpFitResult` (`{ score: number; tier: 'hot' | 'warm' | 'cold' | 'skip'; reasons: string[]; disqualifier?: string }`)
  - `discoverAndVerifyContacts(input: ContactDiscoveryInput): Promise<DiscoveredContact[]>`
  - `computeAuditDelta(current: FullAuditReport, previous: FullAuditReport): AuditDeltaSummary`
  - `DecisionEngineOutput.primaryOutreachHook` & `DecisionEngineOutput.observableLeakChain`

#### Execution Checklist
- [x] **Step 1:** Write failing tests in `tests/seq04_icp_contacts_and_playbooks.test.ts` covering: ad-spending slow site → `hot` vs dead parked domain → `skip`; contact extraction ignoring `hero@2x.png` & ranking `sarah@` (`named_personal`) above `info@` (`generic_info`) with mocked DoH MX lookup; WCAG/dup-title rules + `primaryOutreachHook`; non-SA country hints in `page-gap-diff.ts`; `computeAuditDelta` score/LCP regression output.
- [x] **Step 2:** Run `npx vitest run tests/seq04_icp_contacts_and_playbooks.test.ts` and confirm initial failures.
- [x] **Step 3:** Implement `icp-fit.ts`, `contact-discovery.ts`, `audit-delta.ts`, and upgrades to `health-score.ts`, `decision-engine.ts`, `multi-page-crawl.ts`, `page-gap-diff.ts`, and orchestrators.
- [x] **Step 4:** Run `npm run typecheck` and `npm test` — confirm 100% green.
- [x] **Step 5:** Record `ADR-030` in `docs/DECISIONS.md`, update `docs/ARCHITECTURE.md` & `docs/PROGRESS.md`, and mark Sequence 04 `[x] Implemented & Verified` in `docs/IMPLEMENTATION_PLAN.md`.

---

### Sequence 05: 15-Table Relational Schema (`0001_init.sql`), Hexagonal Storage Ports & Lifecycle State Machine
**Status:** `[x] Implemented & Verified (2026-12-14)`  
**Spec Reference:** Part 2 Stage 0 (`P0`) & Stage 6 (`P0`), Part 3.1 (15 Tables), Part 3.2 (Lifecycle State Machine)

#### What This Sequence Does
1. **Canonical SQLite / D1 Migration (`migrations/0001_init.sql`):**
   - Defines all **15 tables** from Spec Section 3.1 (`operators`, `oauth_connections`, `leads`, `lead_contacts`, `audits`, `audit_artifacts`, `email_templates`, `campaigns`, `campaign_steps`, `outreach_emails`, `email_events`, `suppression_list`, `deals`, `usage_quotas`, `jobs`) plus a 16th `notifications` table, with exact `CHECK` enums, foreign keys (`leads.latest_audit_id` nullable un-constrained pointer avoiding circular creation), and indexes.
   - **Drafts-only deltas vs spec:** `outreach_emails.status IN ('pending_approval','drafting','draft_created','sent','skipped_halted','failed','bounced','draft_discarded')`; replace `sending_started_at` with `drafting_started_at`; add `gmail_draft_id TEXT`, `draft_created_at TEXT`; `email_events.event_type` adds `'draft_created'`, `'pixel_preview_ignored'`; `notifications(id, operator_id, kind CHECK IN ('drafts_ready','reply_received','bounce','campaign_paused','reauth_needed','high_intent'), lead_id, outreach_email_id, message, read_at, created_at)`.
2. **Lead Lifecycle State Machine (`src/core/lifecycle/lead-state-machine.ts`):**
   - Enforces every allowed transition and side-effect in Spec Section 3.2 (`new` → `queued_for_audit` → `audited` → `ready_for_outreach` → `in_sequence` → reply/bounce/unsubscribe/deal states → `client_won` | `client_lost` | `nurture`).
   - Enforces **critical outreach guards**:
     - Transitioning `audited -> ready_for_outreach` requires `reviewed_by_operator_at != null`, `>= 1` deliverable contact (`syntax_mx_ok | verified_deliverable`), and zero `suppression_list` matches.
     - Any human reply or unsubscribe immediately sets all `pending_approval | drafting` `outreach_emails` for that lead to `'skipped_halted'` and flags any `draft_created` (unsent) Gmail drafts for operator deletion via a notification.
     - **Contact-Isolated Bounce Fallback:** When `contact_A` hard-bounces, marks `contact_A` `'invalid'` and halts `contact_A`'s steps; if `contact_B` on the same lead is deliverable, transitions lead back to `ready_for_outreach` instead of burning the company; only transitions lead to `bounced` when zero deliverable contacts remain.
3. **Hexagonal Storage Ports & Dual Runtime Adapters (`src/core/ports/`, `src/adapters/local/`, `src/adapters/cloudflare/`):**
   - Defines `StoragePorts` (`OperatorRepository`, `LeadRepository`, `AuditRepository`, `OutreachRepository`, `DealRepository`, `QuotaRepository`, `JobRepository`, `ArtifactStore`, `CacheRepository`).
   - **`LocalSqliteAdapter` (`src/adapters/local/`):** Uses Node 24's built-in `node:sqlite` (`DatabaseSync` on `./data/magnify.db` or `:memory:` in tests) + `./output/` `LocalArtifactStore` + automatic one-time import/backfill of any existing `./output/*-full.json` audits and `./data/branding.json`. Also fixes `src/server/jobs.ts` so batch items start as `"pending"` with serialized mutex writes.
   - **`CloudflareD1R2Adapter` (`src/adapters/cloudflare/`):** Implements the exact same `StoragePorts` over Cloudflare D1 (`D1Database`) and Cloudflare R2 (`R2Bucket`) + optional S3-compatible REST `BackblazeB2ArtifactStore` fallback.

#### Why We Are Doing It
Replaces destructive `<domain>-full.json` single-file overwrites and volatile in-memory Maps with ACID relational persistence that runs identically on local `node:sqlite` (zero native C++ build tools) and Cloudflare D1 + R2.

#### Files & Docs Touched
- **Create:** `migrations/0001_init.sql`, `src/utils/id.ts` (ULID/UUIDv7 generator), `src/core/ports/repositories.ts`, `src/core/lifecycle/lead-state-machine.ts`, `src/adapters/local/sqlite-db.ts`, `src/adapters/local/local-repositories.ts`, `src/adapters/local/local-artifact-store.ts`, `src/adapters/cloudflare/d1-repositories.ts`, `src/adapters/cloudflare/r2-artifact-store.ts`
- **Modify:** `src/server/store.ts`, `src/server/jobs.ts`, `src/server/app.ts` (accept optional injected `StoragePorts`, defaulting to `LocalSqliteAdapter`)
- **Test:** `tests/seq05_schema_ports_and_lifecycle.test.ts`
- **Docs:** `docs/IMPLEMENTATION_PLAN.md`, `docs/DECISIONS.md` (`ADR-031`), `docs/ARCHITECTURE.md`, `docs/PROGRESS.md`

#### Interfaces
- **Consumes:** `IcpFitResult`, `DiscoveredContact[]`, `AuditDeltaSummary` from Sequence 04.
- **Produces:**
  - `interface StoragePorts` in `src/core/ports/repositories.ts`
  - `transitionLeadState(ports: StoragePorts, input: StateTransitionInput): Promise<LeadRecord>` in `src/core/lifecycle/lead-state-machine.ts`
  - `createLocalStoragePorts(options?: { dbPath?: string; outputDir?: string }): StoragePorts`
  - `createCloudflareStoragePorts(env: WorkerEnv): StoragePorts`

#### Execution Checklist
- [x] **Step 1:** Write failing tests in `tests/seq05_schema_ports_and_lifecycle.test.ts` testing: clean execution of `migrations/0001_init.sql` in `:memory:` `node:sqlite`; multi-audit history for the same `registrable_domain` without overwriting; rejection of `audited -> ready_for_outreach` when unreviewed or suppressed; contact-A bounce falling back to `ready_for_outreach` when contact-B is valid vs `bounced` when none remain; reply halting scheduled `outreach_emails`; legacy `*-full.json` backfill; batch queue items initializing as `"pending"`.
- [x] **Step 2:** Run `npx vitest run tests/seq05_schema_ports_and_lifecycle.test.ts` and confirm initial failures.
- [x] **Step 3:** Implement `0001_init.sql`, ULID/UUIDv7 IDs, `repositories.ts`, `lead-state-machine.ts`, `LocalSqliteAdapter`, `CloudflareD1R2Adapter`, and wire `store.ts`/`jobs.ts`.
- [x] **Step 4:** Run `npm run typecheck` and `npm test` — confirm 100% green across all existing + new tests.
- [x] **Step 5:** Record `ADR-031` in `docs/DECISIONS.md`, update `docs/ARCHITECTURE.md` & `docs/PROGRESS.md`, and mark Sequence 05 `[x] Implemented & Verified` in `docs/IMPLEMENTATION_PLAN.md`.

---

### Sequence 06: Tier-A `prescreen` Worker Engine, Cloudflare Worker Entrypoint & Single-Operator Auth Gate
**Status:** `[x] Implemented & Verified (2026-12-14)`  
**Spec Reference:** Part 4.1 (Item 2), Part 5.2, Part 5.3

#### What This Sequence Does
1. **Edge-Safe Tier-A `prescreen` Engine (`src/orchestrator/prescreen.ts`):**
   - Zero Playwright / zero Node `fs` imports; safe inside Cloudflare Workers' `10ms` CPU budget and `50`-subrequest limit.
   - Runs in parallel (`~5–10s` wall-clock I/O): `runDnsHygiene`, `runMdnObservatory`, `runRdap`, bounded `/robots.txt` + `/llms.txt` + `<256 KB` streaming homepage `<head>`/footer scan (detecting CMS, ad pixels, `<title>`, meta description, CTA links, and public `mailto:`/contact emails), and single Mobile PageSpeed Insights v5 call with **`fields=` query projection** (`<15 KB` JSON response).
   - Computes preliminary V3 pillar scores, `computeIcpFit()`, and `discoverAndVerifyContacts()`, saving an `audits` (`tier = 'prescreen'`) row + `leads` update at **`0` SERP credits and `0` GitHub Actions minutes**.
2. **Single-Operator Auth Gate & Route Perimeter (`src/server/middleware/operator-auth.ts`):**
   - Implements Google OAuth2 operator login (`/auth/google/login`, `/auth/google/callback`, `/auth/logout`) verifying `email.toLowerCase() === env.OPERATOR_EMAIL.toLowerCase()`, issuing an `HttpOnly; Secure; SameSite=Lax` HMAC-SHA256 signed session cookie (7-day sliding TTL) + Origin/CSRF validation on state-changing requests.
   - Cleanly separates **Protected Operator Routes** (`/`, `/api/*`), **Public Capability-Token Routes** (`/r/:slug*`, `/t/o/:trackingToken.gif`, `/unsubscribe/:signedToken`), and **Internal Runner HMAC Routes** (`/api/internal/jobs/*`).
   - Supports automatic loopback bypass ONLY when explicitly bound to local `127.0.0.1` dev server without `REQUIRE_LOCAL_AUTH=1`, preserving zero-friction `npm run ui` locally.
3. **Cloudflare Worker Entrypoint (`src/worker/index.ts`, `src/worker/types.ts`):**
   - Exports ` { fetch, scheduled }` Hono Worker app wired to `createCloudflareStoragePorts(env)` without pulling Playwright or Node-only modules into the Worker bundle graph.

#### Why We Are Doing It
Unlocks always-on `$0` hosting (zero cold-start sleep for tracking pixels and microsites), locks down the control plane before public deployment, and saves 50–70% of SERP/Actions quota by pre-screening CSV lead lists on the edge.

#### Files & Docs Touched
- **Create:** `src/orchestrator/prescreen.ts`, `src/server/middleware/operator-auth.ts`, `src/worker/types.ts`, `src/worker/index.ts`
- **Modify:** `src/modules/pagespeed.ts` (add `leanFieldsProjection?: boolean` query param builder), `src/server/app.ts`
- **Test:** `tests/seq06_prescreen_and_worker_auth.test.ts`
- **Docs:** `docs/IMPLEMENTATION_PLAN.md`, `docs/DECISIONS.md` (`ADR-032`), `docs/ARCHITECTURE.md`, `docs/PROGRESS.md`

#### Interfaces
- **Consumes:** `StoragePorts` (`createCloudflareStoragePorts`), `computeIcpFit`, `discoverAndVerifyContacts`.
- **Produces:**
  - `runPrescreenAudit(url: string, options: PrescreenOptions): Promise<PrescreenAuditResult>`
  - `createOperatorAuthMiddleware(config: AuthConfig): MiddlewareHandler`
  - `export default { fetch, scheduled }` in `src/worker/index.ts`

#### Execution Checklist
- [x] **Step 1:** Write failing tests in `tests/seq06_prescreen_and_worker_auth.test.ts` testing: PSI `fields=` URL construction & `<256 KB` homepage stream truncation; `runPrescreenAudit` producing `icp_fit_score` + contacts with 0 Playwright/SERP calls; static import graph check confirming `src/worker/index.ts` transitively imports zero `playwright` / `node:fs` modules; `401` on unauthenticated `/api/leads`, `403` on wrong Google email, `200` with valid HMAC session cookie, `403` on cross-origin CSRF POST, and unauthenticated pass-through on `/t/o/*` and `/r/*`.
- [x] **Step 2:** Run `npx vitest run tests/seq06_prescreen_and_worker_auth.test.ts` and confirm initial failures.
- [x] **Step 3:** Implement `leanFieldsProjection` in `pagespeed.ts`, `prescreen.ts`, `operator-auth.ts`, and `src/worker/index.ts`.
- [x] **Step 4:** Run `npm run typecheck` and `npm test` — confirm 100% green.
- [x] **Step 5:** Record `ADR-032` in `docs/DECISIONS.md`, update `docs/ARCHITECTURE.md` & `docs/PROGRESS.md`, and mark Sequence 06 `[x] Implemented & Verified` in `docs/IMPLEMENTATION_PLAN.md`.

---

### Sequence 07: GitHub Actions Heavy Playwright Runner, HMAC Lease/Callback Protocol & Local Residential Poller
**Status:** `[x] Implemented & Verified (2026-12-14)`  
**Spec Reference:** Part 5.2, Part 5.3 (Item 2), Part 5.4 (Phase 1)

#### What This Sequence Does
1. **HMAC-Signed Runner Lease, Artifact Stream & Callback Endpoints (`src/server/routes/internal-runner.ts`):**
   - `POST /api/internal/jobs/:jobId/lease`: Validates `X-Magnify-Timestamp` (<= 5 min skew) + `X-Magnify-Signature` (`HMAC-SHA256(timestamp + "." + rawBody, RUNNER_CALLBACK_SECRET)`), transitions job `queued|dispatched -> running`, and returns target URL/keyword/branding config (never passed in public GitHub workflow inputs!).
   - `PUT /api/internal/jobs/:jobId/artifacts/:kind`: Validates HMAC + `assertSafeAuditId()`, streams PDF/HTML/JPEG/full-JSON into `ArtifactStore` (R2 or Local FS), and records `audit_artifacts` metadata.
   - `POST /api/internal/jobs/:jobId/callback`: Validates HMAC, persists `audits` (`evidence_summary_json`, V3 scores, `archetype_id`, `public_slug`, `delta_vs_previous_json`), upserts discovered `lead_contacts`, updates `usage_quotas`, and transitions `leads.lifecycle_state` (`queued_for_audit -> audited`).
2. **GitHub Actions Dispatcher & Ephemeral Runner (`src/adapters/cloudflare/gh-dispatcher.ts`, `src/runner/execute-job.ts`, `.github/workflows/run-audit.yml`):**
   - `GitHubActionsJobDispatcher` triggers `POST /repos/:owner/:repo/actions/workflows/run-audit.yml/dispatches` passing **only** `{ job_id, job_type }` (2 non-sensitive inputs).
   - `.github/workflows/run-audit.yml` runs on `ubuntu-latest` (`timeout-minutes: 10`), caches `~/.cache/ms-playwright` via `actions/cache@v4`, and executes `npx tsx src/runner/execute-job.ts --job-id "${{ inputs.job_id }}"`.
3. **Optional Local Residential Poller (`src/runner/poll-local.ts`, `npm run worker:poll`):**
   - Allows the operator's local laptop (residential IP) to lease and execute queued or WAF-`blocked` `full_deep_audit` jobs against the hosted Cloudflare Worker control plane using the exact same HMAC lease/upload/callback protocol!

#### Why We Are Doing It
Bridges the serverless compute gap at `$0/month`: Cloudflare Workers stays instant and lightweight while GitHub Actions (2,000 free mins/mo = 500–800 deep audits/mo) handles heavy Chromium DOM, Axe WCAG, visual pins, and Dual-PDF rendering—with a zero-friction residential IP fallback whenever a strict WAF blocks Azure runner IPs.

#### Files & Docs Touched
- **Create:** `src/utils/hmac.ts`, `src/server/routes/internal-runner.ts`, `src/adapters/cloudflare/gh-dispatcher.ts`, `src/runner/execute-job.ts`, `src/runner/poll-local.ts`, `.github/workflows/run-audit.yml`
- **Modify:** `src/server/app.ts`, `src/worker/index.ts`, `package.json`
- **Test:** `tests/seq07_runner_lease_and_callback.test.ts`
- **Docs:** `docs/IMPLEMENTATION_PLAN.md`, `docs/DECISIONS.md` (`ADR-033`), `docs/ARCHITECTURE.md`, `docs/PROGRESS.md`

#### Interfaces
- **Consumes:** `StoragePorts`, `transitionLeadState`, `runFullAudit`, `swapCompetitorAndRecompile`.
- **Produces:**
  - `signRunnerPayload(secret: string, timestampSec: number, body: Uint8Array | string): Promise<string>` & `verifyRunnerSignature(...)` in `src/utils/hmac.ts`
  - `dispatchGitHubAuditWorkflow(env: GitHubDispatchConfig, jobId: string, jobType: JobType): Promise<void>`

#### Execution Checklist
- [x] **Step 1:** Write failing tests in `tests/seq07_runner_lease_and_callback.test.ts` testing: valid HMAC signature acceptance vs `401` on tampered body or `>300s` replay timestamp; `workflow_dispatch` request sending only `job_id` & `job_type`; end-to-end mocked runner lifecycle (`lease` → `PUT artifacts/brief_pdf` → `callback completed`) updating `audits`, `audit_artifacts`, `lead_contacts`, and transitioning lead `queued_for_audit -> audited`.
- [x] **Step 2:** Run `npx vitest run tests/seq07_runner_lease_and_callback.test.ts` and confirm initial failures.
- [x] **Step 3:** Implement `hmac.ts`, `internal-runner.ts`, `gh-dispatcher.ts`, `execute-job.ts`, `poll-local.ts`, and `.github/workflows/run-audit.yml`.
- [x] **Step 4:** Run `npm run typecheck` and `npm test` — confirm 100% green.
- [x] **Step 5:** Record `ADR-033` in `docs/DECISIONS.md`, update `docs/ARCHITECTURE.md` & `docs/PROGRESS.md`, and mark Sequence 07 `[x] Implemented & Verified` in `docs/IMPLEMENTATION_PLAN.md`.

---

### Sequence 08: Interactive Audit Microsite (`/r/:slug`), Quick-Win Fix Pack & First-Party Intent Telemetry
**Status:** `[x] Implemented & Verified (2026-12-14)`  
**Spec Reference:** Part 4.1 (Item 4), Part 4.2 (Items 1 & 2), Part 5.3 (Public Routes)

#### What This Sequence Does
1. **Engineering-as-Marketing Quick-Win Fix Pack (`src/lead-magnet/fix-pack.ts`):**
   - Deterministically generates 1-click copyable technical fixes from `evidence_summary_json` / `FullAuditReport`:
     - Ready-to-paste `_dmarc.<domain>` DNS TXT record.
     - Validated `LocalBusiness` or `Organization` JSON-LD `<script type="application/ld+json">` populated with verified brand name, URL, phone, and social profile URLs.
     - Ready-to-upload `/llms.txt` markdown index populated with verified commercial URLs and brand summary.
     - Clean length-checked `<title>` and `<meta name="description">` replacements for missing/duplicate/truncated homepage tags.
2. **Hosted Personalized Audit Microsite & First-Party Telemetry (`src/lead-magnet/microsite-template.ts`, `src/server/routes/microsite.ts`):**
   - `GET /r/:slug`: Edge-rendered HTML (`<10ms` CPU) from D1 `evidence_summary_json` + agency branding, styled strictly per `docs/CRAFT_RULES.md` (`#F7F8FA` / `#03192A` / `#FE8C08`), with `X-Robots-Tag: noindex, nofollow` and strict CSP.
   - Includes: personalized cover headline, 6-pillar SVG Score Donut (`diagrams.ts`), annotated desktop/mobile screenshots (`/r/:slug/assets/:filename` streamed from `ArtifactStore`), side-by-side Competitor Showdown + Missing Commercial Pages, **Transparent 2-Slider Prospect Upside Estimator** (explicitly labeled `"Prospect Estimate — adjust your own visitor & deal numbers"`), **Ungated Top 3 Fixes + 1-Click Copy-Paste Fix Pack**, and **2nd-Tier Sticky Conversion Bar** (`Download 2-Page Executive Brief PDF` `/r/:slug/pdf` + `Book 15-Min Walkthrough` / `Request Full 8-Page Dossier`).
   - `POST /r/:slug/event`: Rate-limited, enum-validated first-party beacon handler logging `microsite_view`, `microsite_scroll_75`, `fix_snippet_copied`, `pdf_downloaded`, and `cta_booking_clicked` into `email_events` (with privacy-preserving daily-salted `ip_hash`) and incrementing `audits.microsite_views_count`.

#### Why We Are Doing It
Cold emails with 4 MB PDF attachments trigger spam filters and give zero feedback when a prospect reads them. A fast `/r/:slug` microsite with copy-paste fixes delivers immediate undeniable value in <10 seconds while capturing rock-solid 1st-party buying intent (`fix_snippet_copied`, `cta_booking_clicked`) immune to Apple MPP and Gmail image proxies.

#### Files & Docs Touched
- **Create:** `src/lead-magnet/fix-pack.ts`, `src/lead-magnet/microsite-template.ts`, `src/server/routes/microsite.ts`
- **Modify:** `src/server/app.ts`
- **Test:** `tests/seq08_microsite_and_fix_pack.test.ts`
- **Docs:** `docs/IMPLEMENTATION_PLAN.md`, `docs/DECISIONS.md` (`ADR-034`), `docs/CRAFT_RULES.md`, `docs/PROGRESS.md`

#### Interfaces
- **Consumes:** `StoragePorts`, `renderScoreDonutSvg` (`src/pdf/diagrams.ts`).
- **Produces:**
  - `buildQuickWinFixPack(summary: AuditEvidenceSummary): QuickWinFixPack`
  - `renderAuditMicrositeHtml(input: MicrositeRenderInput): string`

#### Execution Checklist
- [x] **Step 1:** Write failing tests in `tests/seq08_microsite_and_fix_pack.test.ts` testing: valid JSON.parse on generated JSON-LD snippet, valid `_dmarc` TXT, `/llms.txt` URL list; `GET /r/:slug` XSS escaping, `X-Robots-Tag: noindex, nofollow`, `404` when `microsite_enabled === 0` or unknown slug; `POST /r/:slug/event` recording `fix_snippet_copied` & `cta_booking_clicked` with salted `ip_hash` (never raw IP) and rejecting unknown event types with `400`.
- [x] **Step 2:** Run `npx vitest run tests/seq08_microsite_and_fix_pack.test.ts` and confirm initial failures.
- [x] **Step 3:** Implement `fix-pack.ts`, `microsite-template.ts`, and `routes/microsite.ts`, and mount on `app.ts`.
- [x] **Step 4:** Run `npm run typecheck` and `npm test` — confirm 100% green.
- [x] **Step 5:** Record `ADR-034` in `docs/DECISIONS.md`, update `docs/CRAFT_RULES.md` & `docs/PROGRESS.md`, and mark Sequence 08 `[x] Implemented & Verified` in `docs/IMPLEMENTATION_PLAN.md`.

---

### Sequence 09: 16-Variable Mustache Engine, 4-Stage Pre-Send Hard Gate & Plain-Text Cold Sequence Library
**Status:** `[x] Implemented & Verified (2026-12-14)`  
**Spec Reference:** Part 2 Stage 4 (`P2`), Part 3.4, Part 4.2 (Item 3)

#### What This Sequence Does
1. **Strict Variable Mustache Engine (`src/outreach/template-engine.ts`):**
   - Parses and renders all **16 canonical variables** from Spec Section 3.4 (`first_name`, `company_name`, `domain`, `health_score`, `archetype_label`, `top_finding_1`, `top_finding_evidence`, `top_competitor`, `mobile_lcp`, `missing_pages_count`, `dmarc_status`, `revenue_leak_summary`, `quick_win_fix`, `lead_magnet_url`, `booking_link`, `unsubscribe_url`), supporting fallback defaults ONLY where permitted (`{{first_name | default:"there"}}`, `{{company_name | default:"your team"}}`) and conditional blocks (`{{#if top_competitor}}...{{/if}}`).
2. **4-Stage Pre-Send Validation Hard Gate (`src/outreach/pre-send-gate.ts`):**
   - **Stage 1 (AST Allowlist):** Rejects unknown `{{variable}}` names at template creation/save (`400 Bad Request`).
   - **Stage 2 (Runtime Null-Safety Blocker):** If any referenced variable outside a false `{{#if}}` block resolves to `null`/`undefined`/`""` and lacks an allowed default, blocks scheduling/sending (`ok: false`, keeps status `'pending_approval'`, returns exact `unresolvedVariables[]`).
   - **Stage 3 (Rendered Token & Artifact Integrity):** Scans final subject + text + HTML against `/{{\s*[^}]+\s*}}|\[\[|\]\]|\bundefined\b|\bNaN\b|\bnull\b/i` — any match is a hard send block.
   - **Stage 4 (Cold-Email & Anti-Slop Linter):** Runs `lintAndCleanClientCopy()` rules flagging banned slop words, exclamation marks, >150-word Email 1 length warnings, and auto-appends compliant plain-text opt-out + `operators.physical_postal_address` footer if omitted.
3. **Default 4-Step Cold Sequence Library & Verified Outreach Snippets (`src/outreach/default-sequences.ts`, `src/synthesis/evidence-packer.ts`):**
   - Adds deterministic `outreachSnippets` (`revenueLeakSummary`, `quickWinFixTitle`) to `evidence_summary_json` and seeds high-converting 4-step sequences (Day 0 Value/Teaser 65–90 words → Day 3 Quick-Win Fix Pack snippet → Day 7 Competitor Showdown contrast → Day 14 Clean Breakup) tailored to Magnify's 5 Strategic Archetypes.

#### Why We Are Doing It
Guarantees every email sent from Magnify reads like a sharp, 75-word peer note backed by verified audit telemetry—and makes broken merge tags (`"Hi ,"` or `"{{top_competitor}}"`) mathematically impossible.

#### Files & Docs Touched
- **Create:** `src/outreach/template-engine.ts`, `src/outreach/pre-send-gate.ts`, `src/outreach/default-sequences.ts`
- **Modify:** `src/synthesis/evidence-packer.ts`
- **Test:** `tests/seq09_template_engine_and_gates.test.ts`
- **Docs:** `docs/IMPLEMENTATION_PLAN.md`, `docs/DECISIONS.md` (`ADR-035`), `docs/CRAFT_RULES.md`, `docs/PROGRESS.md`

#### Interfaces
- **Produces:**
  - `validateTemplateSyntax(subject: string, bodyText: string): TemplateSyntaxValidation`
  - `renderAndValidateOutreachEmail(input: RenderOutreachInput): PreSendGateResult`
  - `SEED_OUTREACH_TEMPLATES` & `SEED_DEFAULT_CAMPAIGN_STEPS`

#### Execution Checklist
- [x] **Step 1:** Write failing tests in `tests/seq09_template_engine_and_gates.test.ts` testing: all 16 variables resolving from audit + lead + operator context; `{{first_name | default:"there"}}` preventing `"Hi ,"`; `{{unknown_var}}` rejected at save time; missing `top_competitor` blocking send when bare `{{top_competitor}}` is used vs rendering cleanly when wrapped in `{{#if top_competitor}}`; residual `undefined`/`NaN`/`[[placeholder]]` caught by Stage 3; exclamation marks & slop words flagged by Stage 4; default 4-step templates passing all 4 gates.
- [x] **Step 2:** Run `npx vitest run tests/seq09_template_engine_and_gates.test.ts` and confirm initial failures.
- [x] **Step 3:** Implement `template-engine.ts`, `pre-send-gate.ts`, `default-sequences.ts`, and `evidence-packer.ts` snippet helpers.
- [x] **Step 4:** Run `npm run typecheck` and `npm test` — confirm 100% green.
- [x] **Step 5:** Record `ADR-035` in `docs/DECISIONS.md`, update `docs/CRAFT_RULES.md` & `docs/PROGRESS.md`, and mark Sequence 09 `[x] Implemented & Verified` in `docs/IMPLEMENTATION_PLAN.md`.

---

### Sequence 10: Gmail OAuth2 Vault (`AES-256-GCM`), Pure-TS MIME Draft Composer, Tracking Pixel & RFC 8058 Unsubscribe
**Status:** `[x] Implemented & Verified (2026-12-14)`  
**Spec Reference:** Part 4.3 (OAuth, Token Encryption, MIME & Threading), Part 4.4 (Hosted Tracking Pixel), Part 5.3 (Unsubscribe)

#### What This Sequence Does
1. **AES-256-GCM Credential Vault & Gmail OAuth2 Flow (`src/outreach/crypto-vault.ts`, `src/outreach/gmail-oauth.ts`, `src/server/routes/gmail-oauth.ts`):**
   - Encrypts/decrypts `access_token_enc` and `refresh_token_enc` (`v1:<iv_b64>:<ciphertext_tag_b64>`) via Web Crypto `AES-256-GCM` using 32-byte `TOKEN_ENCRYPTION_KEY`.
   - Implements `/api/oauth/gmail/start` (`access_type=offline`, `prompt=consent`, scopes `gmail.compose` (create drafts only), `gmail.readonly`, `userinfo.email` — **`gmail.send` is never requested**, PKCE + state cookie) and `/api/oauth/gmail/callback` (seeds `gmail_history_id` from `users/me/profile`, runs `runDnsHygiene` on sender domain to surface SPF/DMARC readiness, and warns about Google's 7-day `"Testing"` vs `"In Production"`/`"Internal"` setting).
   - Implements `getValidGmailAccessToken()` preserving `refresh_token` when omitted on refresh and catching `invalid_grant` → setting `oauth_connections.status = 'expired_needs_reauth'` without losing queued emails.
2. **Workers-Native RFC 2822 MIME & Same-Thread Follow-Up Draft Builder (`src/outreach/mime-composer.ts`):**
   - Zero Node-only dependencies; pure UTF-8 + base64url encoding for Gmail `users.drafts.create` (`{ message: { raw, threadId } }`). The composer output is only ever passed to `drafts.create`.
   - Emits pure `text/plain` when `track_opens === 0`; emits clean `multipart/alternative` (`text/plain` + minimal `<div dir="ltr">` HTML + `<img src="https://<host>/t/o/<trackingToken>.gif" width="1" height="1" alt="" style="display:none;width:1px;height:1px;" />`) when `track_opens === 1` (**never** injected into Magnify UI previews; pixel hits while the Gmail draft is still unsent are ignored).
   - Sets RFC 2047 UTF-8 `Subject` (`Re: <Step 1 Subject>` on Step 2+ threaded steps), deterministic `<mag-${outreachEmailId}@${senderDomain}>` `Message-ID`, `In-Reply-To`, `References`, and RFC 8058 `List-Unsubscribe` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click` headers.
3. **Tracking Pixel & Signed One-Click Unsubscribe (`src/server/routes/tracking-and-unsub.ts`):**
   - `GET /t/o/:trackingToken.gif`: Always returns pre-compiled 43-byte transparent GIF `200 OK` with strict `Cache-Control: no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0` (no 404 token oracle). If the row has `sent_at IS NULL` (operator viewing/editing the draft), the hit is logged as `pixel_preview_ignored` and never counted. Otherwise records events non-blockingly (`waitUntil`), hashing IP with daily salt and classifying `<12s` post-send opens & scanner UAs (`Barracuda`, `Mimecast`, `Proofpoint`, `HeadlessChrome`, etc.) as `pixel_open_proxy_or_bot`, while tagging `GoogleImageProxy` / Apple MPP opens `>=12s` as `pixel_open_likely_human` with `{ viaImageProxy: true }` metadata.
   - `GET /unsubscribe/:signedToken` & `POST /unsubscribe/:signedToken`: Verifies HMAC-signed opt-out token, inserts contact email into `suppression_list`, transitions lead to `unsubscribed`, and halts all pending/scheduled sequence steps immediately.

#### Why We Are Doing It
Delivers authentic 1-to-1 Gmail drafts the operator sends personally (thread continuity preserved), strong token encryption at rest, compliant 1-click opt-out headers required by Google/Yahoo sender guidelines, and honest open tracking that doesn't fool the operator on security-scanner pre-fetches.

#### Files & Docs Touched
- **Create:** `src/outreach/crypto-vault.ts`, `src/outreach/gmail-oauth.ts`, `src/outreach/mime-composer.ts`, `src/server/routes/gmail-oauth.ts`, `src/server/routes/tracking-and-unsub.ts`
- **Modify:** `src/server/app.ts`
- **Test:** `tests/seq10_gmail_mime_pixel_and_unsub.test.ts`
- **Docs:** `docs/IMPLEMENTATION_PLAN.md`, `docs/DECISIONS.md` (`ADR-036`), `docs/ARCHITECTURE.md`, `docs/PROGRESS.md`

#### Interfaces
- **Consumes:** `StoragePorts`, `transitionLeadState`, `renderAndValidateOutreachEmail`.
- **Produces:**
  - `encryptSecret(plaintext: string, keyHexOrB64: string): Promise<string>` & `decryptSecret(...)`
  - `composeGmailMimeMessage(input: MimeComposeInput): { rawBase64Url: string; rfcMessageId: string; threadId?: string }`
  - `createSignedUnsubscribeToken(...)` & `verifySignedUnsubscribeToken(...)`

#### Execution Checklist
- [x] **Step 1:** Write failing tests in `tests/seq10_gmail_mime_pixel_and_unsub.test.ts` testing: AES-256-GCM encrypt/decrypt + tamper rejection; `invalid_grant` flipping connection to `expired_needs_reauth`; requested OAuth scopes contain `gmail.compose` and never `gmail.send`; `text/plain` (no pixel) vs `multipart/alternative` (pixel present) + Step 2 `In-Reply-To`/`References`/`threadId` & RFC 8058 headers; 43-byte GIF response for both valid and unknown tokens; pixel hit on unsent draft (`sent_at IS NULL`) logged as `pixel_preview_ignored` with `open_count` unchanged; `<12s` post-send open & `Proofpoint` UA classified as `pixel_open_proxy_or_bot` vs `>=12s` `GoogleImageProxy` open classified with `viaImageProxy: true`; `POST /unsubscribe/:token` halting scheduled steps and adding to `suppression_list`.
- [x] **Step 2:** Run `npx vitest run tests/seq10_gmail_mime_pixel_and_unsub.test.ts` and confirm initial failures.
- [x] **Step 3:** Implement `crypto-vault.ts`, `gmail-oauth.ts`, `mime-composer.ts`, `routes/gmail-oauth.ts`, and `routes/tracking-and-unsub.ts`.
- [x] **Step 4:** Run `npm run typecheck` and `npm test` — confirm 100% green.
- [x] **Step 5:** Record `ADR-036` in `docs/DECISIONS.md`, update `docs/ARCHITECTURE.md` & `docs/PROGRESS.md`, and mark Sequence 10 `[x] Implemented & Verified` in `docs/IMPLEMENTATION_PLAN.md`.

---

### Sequence 11: Crash-Safe Draft Scheduler + Operator Notifications, Sent-Detection, Bounce Stop-Loss & Gmail `history.list` Reply/Bounce Sync
**Status:** `[x] Implemented & Verified (2026-12-14)`  
**Spec Reference:** Part 3.5 (Bounce Stop-Loss), Part 4.3 (Scheduler, Crash Recovery, `users.history.list` Sync)

#### What This Sequence Does
1. **Crash-Safe Draft Scheduler & Operator Notifications (`src/outreach/draft-scheduler.ts`):**
   - **Status flow (replaces send states):** `pending_approval -> drafting -> draft_created -> sent` (plus `skipped_halted`, `failed`, `bounced`, `draft_discarded`). Magnify never calls `users.messages.send`.
   - Daily **draft** cap resets in `operators.timezone` (`Intl.DateTimeFormat('en-CA', { timeZone })`, never UTC midnight) using `MIN(operators.daily_send_cap, campaigns.daily_limit)` so the operator is never handed more drafts than is safe to send in a day; checks `suppression_list`; max 3 drafts per 5-min tick.
   - **Stuck-`drafting` Sweep (`> 5m`):** Before drafting, queries Gmail `messages?q=rfc822msgid:<rfc_message_id>` (drafts included) — reconciling to `'draft_created'` if Gmail already holds it, re-queuing only if absent (zero duplicate drafts).
   - **Atomic Draft Claim:** Claims `pending_approval(approved) -> drafting`, re-runs `renderAndValidateOutreachEmail` + `composeGmailMimeMessage`, calls `users.drafts.create`, records `gmail_draft_id` + `gmail_message_id` + `gmail_thread_id`.
   - **Operator Notification:** Each new draft creates an in-app notification row (`#/inbox` "Drafts ready to send" badge + count on `#/dashboard`); optional daily digest is itself created as a Gmail draft to the operator (never sent).
   - **Follow-ups:** Step N+1 is drafted only when step N is confirmed `sent`, its `delay_days` has elapsed, and no reply/bounce/unsubscribe exists for the lead.
   - **Deliverability Bounce Stop-Loss:** Trailing 7-day bounce rate (`bounced_7d / sent_7d` when `sent_7d >= 20`) or `>= 3` consecutive hard bounces pauses the campaign (no new drafts) and notifies the operator.
2. **Incremental Gmail `history.list` Reply & DSN Bounce Sync (`src/outreach/gmail-sync.ts`):**
   - **Sent-Detection (Tracking Start):** For each `draft_created` row, detects when the operator sent it (history `labelAdded`/`messageAdded` with `SENT` label on the tracked `gmail_message_id`/`threadId`, or `rfc822msgid:` lookup returning a `SENT`-labelled message). Sets `status = 'sent'`, `sent_at = internalDate`, writes `email_events.sent`, transitions lead `ready_for_outreach -> in_sequence`. Drafts deleted in Gmail become `draft_discarded`. Opens, replies, follow-up drafting and KPIs only begin after this point.
   - Fetches `users.history.list?startHistoryId=<id>&historyTypes=messageAdded&historyTypes=labelAdded&maxResults=15` (strictly capped at `15` message gets per tick so subrequests stay well under Cloudflare Workers Free's `50`-subrequest limit; falls back to `messages.list?q=newer_than:2d&maxResults=15` on `404` expired historyId).
   - **DSN Bounce Parser:** Detects `mailer-daemon`/`postmaster@` / `multipart/report; report-type=delivery-status` / `X-Failed-Recipients` / `5.x.x` codes → marks `outreach_emails.status = 'bounced'`, marks contact `'invalid'`, adds hard bounce to `suppression_list`, halts contact's scheduled steps, triggers contact-isolated fallback (`ready_for_outreach` if alternate verified contact exists, else `bounced`), and re-evaluates Bounce Stop-Loss.
   - **OOO vs Human Reply Classifier:** Separates `Auto-Submitted` / `X-Autoreply` / OOO messages (`reply_classification = 'ooo'`, logs event without burning the lead) from genuine human replies (`positive | info_request | objection | not_now | negative | unsubscribe`), immediately halting remaining scheduled steps for that lead (and sibling contacts at the same domain when `stop_on_domain_reply === 1`) and auto-suppressing `"unsubscribe"` / `"stop"` replies.
3. **Cron Wiring (`src/worker/index.ts` `scheduled()`, `src/server/index.ts` optional local scheduler):**
   - Wires the 5-minute Cron Trigger (`*/5 * * * *`) to run stuck-draft recovery → Gmail sync (sent-detection + replies/bounces, so replies halt follow-ups *before* new drafts are made) → due draft batch + operator notifications.

#### Why We Are Doing It
The operator keeps full control: nothing leaves the mailbox without a human clicking Send. Running sync *before* drafting ensures a prospect who replied never gets a follow-up drafted, sent-detection makes tracking accurate (clock starts at real send time), and crash dedup + the `2.5%` bounce breaker protect domain reputation.

#### Files & Docs Touched
- **Create:** `src/outreach/draft-scheduler.ts`, `src/outreach/gmail-sync.ts`, `src/outreach/notifications.ts`
- **Modify:** `src/worker/index.ts`, `src/server/index.ts`
- **Test:** `tests/seq11_scheduler_and_gmail_sync.test.ts`
- **Docs:** `docs/IMPLEMENTATION_PLAN.md`, `docs/DECISIONS.md` (`ADR-037`), `docs/ARCHITECTURE.md`, `docs/PROGRESS.md`

#### Interfaces
- **Consumes:** `StoragePorts`, `transitionLeadState`, `getValidGmailAccessToken`, `composeGmailMimeMessage`, `renderAndValidateOutreachEmail`.
- **Produces:**
  - `runOutreachDraftTick(ports: StoragePorts, config: SchedulerTickConfig): Promise<DraftTickSummary>`
  - `runGmailInboxSyncTick(ports: StoragePorts, config: SyncTickConfig): Promise<SyncTickSummary>`

#### Execution Checklist
- [x] **Step 1:** Write failing tests in `tests/seq11_scheduler_and_gmail_sync.test.ts` testing: static scan proving no `src/` file calls `messages/send` or requests `gmail.send`; drafts created via `drafts.create` with operator notification row; `Africa/Johannesburg` local-midnight draft-cap reset; stuck-`drafting` reconciliation when Gmail `rfc822msgid` returns an existing draft (zero duplicates) vs re-queue when absent; sent-detection flipping `draft_created -> sent` with `sent_at` from `internalDate` and lead `-> in_sequence`; follow-up drafted only after prior step `sent` + delay elapsed; deleted draft -> `draft_discarded`; campaign auto-pause at `>=2.5%` bounce rate (`N=20`, `1` bounce = `5%` → paused; `N=10`, `1` bounce → not paused until `N>=20` unless `3` consecutive); `maxResults: 15` subrequest cap; DSN `5.1.1` bounce triggering contact fallback; OOO header ignored vs human reply halting Step 2 & Step 3 (`skipped_halted`); cron execution order (sync before send).
- [x] **Step 2:** Run `npx vitest run tests/seq11_scheduler_and_gmail_sync.test.ts` and confirm initial failures.
- [x] **Step 3:** Implement `draft-scheduler.ts`, `notifications.ts`, `gmail-sync.ts`, and wire into `src/worker/index.ts` `scheduled()`.
- [x] **Step 4:** Run `npm run typecheck` and `npm test` — confirm 100% green.
- [x] **Step 5:** Record `ADR-037` in `docs/DECISIONS.md`, update `docs/ARCHITECTURE.md` & `docs/PROGRESS.md`, and mark Sequence 11 `[x] Implemented & Verified` in `docs/IMPLEMENTATION_PLAN.md`.

---

### Sequence 12: Connected Outreach REST API Surface & 11-Metric Solo-Agency KPI Engine
**Status:** `[x] Implemented & Verified (2026-12-14)`  
**Spec Reference:** Part 3.3, Part 3.5 (KPI Table)

#### What This Sequence Does
1. **11-Metric Solo-Agency KPI & Diagnostic Engine (`src/analysis/kpi-engine.ts`):**
   - Computes all 11 KPIs from Spec Section 3.5 across selectable windows (`7d`, `30d`, `90d`, `all`, optional `campaignId`) with built-in diagnostic status (`healthy | warning | critical`) and plain-English recommended operator action:
     1. Audits Run & Success Rate (`>= 90%`)
     2. Lead Qualification Rate (`Hot + Warm / Audited`, `30–50%`)
     3. Contact Verification Rate (`>= 75%`)
     4. Delivery & Bounce Rate (`< 2.0%`, Stop-Loss indicator)
     5. Directional Open Rate (`human_likely_open_count > 0`, tagged `reliability: "low_proxy_caveat"`)
     6. 1st-Party Microsite View & Click Rate (`>= 8–15%`, tagged `reliability: "high_first_party"`)
     7. Reply Rate (`4–10%`)
     8. Positive Reply Rate (`1.5–4.0%`)
     9. Meeting Booked Rate (`>= 50%` of positive replies)
     10. Close Rate & Booked MRR (`SUM(mrr_value_cents)` & `one_time_value_cents`)
     11. Free-Tier Quota Burn (`bright_data_serp / 5000`, `serper_serp / 2500`, `gh_actions_minutes_est / 2000`, `emails_sent / monthly_cap`).
2. **Connected CRM, Outreach, Inbox & Deals API Routes (`src/server/routes/outreach-api.ts`):**
   - **Leads & Intake:** `GET /api/leads`, `POST /api/leads` (with duplicate `registrable_domain` detection + contact intake), `POST /api/leads/import-csv` (expanded CSV columns: `url`, `keyword`, `city`, `country`, `contact_name`, `contact_email`, `contact_title`, `company_name`, `industry_vertical`, `source_url`, `tier: 'prescreen' | 'full_deep'`), `GET /api/leads/:id`, `PATCH /api/leads/:id`, `POST /api/leads/:id/state`, `POST /api/leads/:id/contacts`, `POST /api/leads/:id/verify-contacts`.
   - **Review Gate & Campaign Enrollment:** `POST /api/audits/:id/approve-review` (signs off 30s Review Gate, enables `/r/:slug`), `POST /api/leads/:id/enroll` (validates template tokens via Sequence 09 hard gate and materializes `outreach_emails` steps).
   - **Templates, Campaigns & Queue:** `GET/POST/PATCH/DELETE /api/templates`, `GET/POST/PATCH /api/campaigns`, `GET /api/outreach/queue`, `POST /api/outreach/:emailId/approve` (approves for Gmail drafting, never sending), `POST /api/outreach/:emailId/skip`, `POST /api/outreach/tick` (manual sync + draft trigger), `GET /api/notifications`, `POST /api/notifications/:id/read`.
   - **Inbox, Deals, Suppression & KPIs:** `GET /api/inbox` (unified replies + microsite high-intent events + bounces), `POST /api/inbox/:emailId/classify`, `POST /api/inbox/:emailId/reply` (creates a reply **draft** in the same Gmail thread for the operator to send), `GET/POST/PATCH /api/deals`, `GET/POST/DELETE /api/suppression`, `GET /api/kpis`.

#### Why We Are Doing It
Exposes the entire lead-to-booked-client state machine, outreach engine, and solo-agency funnel analytics through one clean, Zod-validated Hono API layer shared between local dev and Cloudflare Workers.

#### Files & Docs Touched
- **Create:** `src/analysis/kpi-engine.ts`, `src/server/routes/outreach-api.ts`
- **Modify:** `src/server/app.ts`
- **Test:** `tests/seq12_outreach_api_and_kpis.test.ts`
- **Docs:** `docs/IMPLEMENTATION_PLAN.md`, `docs/DECISIONS.md` (`ADR-038`), `docs/ARCHITECTURE.md`, `docs/PROGRESS.md`

#### Interfaces
- **Consumes:** `StoragePorts`, `transitionLeadState`, `renderAndValidateOutreachEmail`, `runOutreachDraftTick`, `runGmailInboxSyncTick`, `runPrescreenAudit`.
- **Produces:**
  - `computeSoloAgencyKpis(ports: StoragePorts, query: KpiQuery): Promise<SoloAgencyKpiReport>`
  - Mounted `/api/leads*`, `/api/templates*`, `/api/campaigns*`, `/api/outreach*`, `/api/inbox*`, `/api/deals*`, `/api/suppression*`, `/api/kpis` routes.

#### Execution Checklist
- [x] **Step 1:** Write failing integration tests in `tests/seq12_outreach_api_and_kpis.test.ts` exercising the full lifecycle via `app.request()`: CSV import with contact columns → audit completion → `approve-review` → `enroll` in 4-step campaign → microsite beacon + positive reply classification → deal creation & `client_won` (`mrr_value_cents = 850000`) → `GET /api/kpis` returning exact funnel rates, booked MRR, and proxy-caveat labels.
- [x] **Step 2:** Run `npx vitest run tests/seq12_outreach_api_and_kpis.test.ts` and confirm initial failures.
- [x] **Step 3:** Implement `kpi-engine.ts` and `routes/outreach-api.ts` and mount in `app.ts`.
- [x] **Step 4:** Run `npm run typecheck` and `npm test` — confirm 100% green.
- [x] **Step 5:** Record `ADR-038` in `docs/DECISIONS.md`, update `docs/ARCHITECTURE.md` & `docs/PROGRESS.md`, and mark Sequence 12 `[x] Implemented & Verified` in `docs/IMPLEMENTATION_PLAN.md`.

---

### Sequence 13: 7-View Outreach Command Center SPA, Inline Swap Modal, Self-Hosted Fonts & Playwright UI E2E
**Status:** `[x] Implemented & Verified (2026-12-14)`  
**Spec Reference:** Part 2 Stage 0 (`P1`/`P2`) & Stage 7 (`P2`), Part 3.3 (7-View SPA)

#### What This Sequence Does
1. **Self-Hosted Typography & Modular View Architecture (`src/server/views/`):**
   - Self-hosts subsetted `Outfit` + `JetBrains Mono` WOFF2 fonts (`/assets/fonts/...` or inline CSS cacheable route) removing `fonts.googleapis.com` CDN dependency.
   - Splits new UI responsibilities cleanly into modular view files (`client-outreach.ts`, `client-inbox-pipeline.ts`) rather than bloating `client-app.ts`, strictly honoring `docs/CRAFT_RULES.md` (`#F7F8FA` canvas, `#FFFFFF` cards, `#03192A` deep ink, `#FE8C08` signal orange, 12px–16px/notched radii, weights 400–600, `tabular-nums`, zero emojis).
2. **All 7 Connected Views (`Part 3.3`):**
   - **`#/dashboard`:** 4 top action stat cards (`Audits Ready for Review`, `Pending Send Approvals`, `Active Replies to Triage`, `Booked Pipeline MRR`) + `Action Queue | All Leads Table` filtered by `lifecycle_state` & `icp_tier` (`Hot` / `Warm` / `Cold`).
   - **`#/intake` (replaces/aliases `#/new` & `#/batch`):** Single + CSV import capturing contact name/email/title/vertical, duplicate-domain D1 warning, and **2-Mode Run Selector** (`Pre-Screen First — $0 SERP/Actions` vs `Full Deep Audit + Dual PDFs`).
   - **`#/audits/:id`:** Replaces native `prompt()`/`confirm()` competitor swap with an inline modal listing `backupCandidates[]` + one-click block & swap; adds **7th Tab: `Lead Magnet & Outreach Prep`** showing `icp_fit_score` breakdown, discovered/verified contacts, live `/r/:slug` preview & Quick-Win Fix Pack, Email 1–4 rendered previews with missing-variable validation badges, and **"Approve & Schedule Sequence"**.
   - **`#/outreach`:** Campaign & Sequence Builder, clickable `{{variable}}` picker, live anti-slop & word-count linter, opt-in open-tracking toggle with deliverability caveat, pending approval queue, and daily send-quota bar (`sent / daily_cap`).
   - **`#/inbox`:** Unified triage feed merging Gmail replies, DSN bounces, high-intent microsite events (`microsite_view`, `fix_snippet_copied`, `cta_booking_clicked`), and proxy-labeled pixel opens, with 1-click reply classification and inline same-thread Gmail reply composer.
   - **`#/pipeline`:** 4-column Deals Kanban (`Meeting Booked`, `Proposal Sent`, `Client Won`, `Client Lost`) + 11-metric Solo-Agency KPI dashboard & Free-Tier Quota Burn gauges.
   - **`#/settings`:** Agency Branding Studio + **Gmail OAuth2 Connect/Reconnect card** (with 7-day Testing mode check & sender SPF/DMARC badge) + Quiet Hours / Daily Send Caps / Postal Address + Suppression List Manager + Custom Blocklist.
3. **Headless Playwright Browser UI E2E Smoke Suite (`tests/seq13_ui_e2e_smoke.test.ts`):**
   - Boots the Hono app on an ephemeral loopback port backed by `:memory:` `LocalSqliteAdapter`, opens Chromium at `1280×800`, visits all 7 routes (`#/dashboard`, `#/intake`, `#/audits/:id`, `#/outreach`, `#/inbox`, `#/pipeline`, `#/settings`), exercises tab switching, modal competitor swap UI, template variable linting, and Kanban deal stage updates, and asserts **zero `pageerror` or `console.error` events**.

#### Why We Are Doing It
Unifies the entire solo-agency workflow into one fast, cohesive interface—eliminating spreadsheet juggling, external mail-merge tools, and CRM context switching—while proving the client JS runs error-free in a real Chromium browser.

#### Files & Docs Touched
- **Create:** `src/server/views/client-outreach.ts`, `src/server/views/client-inbox-pipeline.ts`
- **Modify:** `src/server/views/index.ts`, `src/server/views/layout.ts`, `src/server/views/styles.ts`, `src/server/views/client-app.ts`, `src/server/views/client-audit-tabs.ts`
- **Test:** `tests/seq13_ui_e2e_smoke.test.ts`
- **Docs:** `docs/IMPLEMENTATION_PLAN.md`, `docs/DECISIONS.md` (`ADR-039`), `docs/CRAFT_RULES.md`, `docs/PROGRESS.md`

#### Execution Checklist
- [x] **Step 1:** Write failing Playwright UI E2E test in `tests/seq13_ui_e2e_smoke.test.ts` checking all 7 routes, 7th audit tab (`Lead Magnet & Outreach Prep`), inline competitor swap modal (no `window.prompt`), `#/outreach` anti-slop linter, `#/inbox` triage, `#/pipeline` Kanban + KPI cards, `#/settings` Gmail OAuth & Suppression panels, offline self-hosted font loading, and zero console/page errors.
- [x] **Step 2:** Run `npx vitest run tests/seq13_ui_e2e_smoke.test.ts` and confirm initial failures.
- [x] **Step 3:** Implement self-hosted fonts, updated `layout.ts`/`styles.ts`, 7th tab + swap modal in `client-audit-tabs.ts`/`client-app.ts`, `client-outreach.ts`, and `client-inbox-pipeline.ts`.
- [x] **Step 4:** Run `npm run typecheck` and `npm test` — confirm 100% green.
- [x] **Step 5:** Record `ADR-039` in `docs/DECISIONS.md`, update `docs/CRAFT_RULES.md` & `docs/PROGRESS.md`, and mark Sequence 13 `[x] Implemented & Verified` in `docs/IMPLEMENTATION_PLAN.md`.

---

### Sequence 14: Cloud Deployment Kit (`wrangler.jsonc`), Free-Tier Preflight Verifier & Documentation Finalization
**Status:** `[x] Implemented & Verified (2026-12-14)`  
**Spec Reference:** Part 5.2, Part 5.4, Part 6 (Free-Tier Assumptions & Verification Checklist)

#### What This Sequence Does
1. **Cloudflare Wrangler Config & NPM Scripts (`wrangler.jsonc`, `package.json`, `.env.example`):**
   - Authors `wrangler.jsonc` configured for `src/worker/index.ts` with current `compatibility_date`, `observability: { enabled: true, traces: { enabled: true } }`, D1 binding (`DB`), R2 binding (`ARTIFACTS_BUCKET`), and 5-minute Cron Trigger (`crons: ["*/5 * * * *"]`).
   - Adds npm scripts: `db:migrate:local`, `db:migrate:remote`, `worker:types`, `worker:dev`, `worker:deploy`, `worker:poll`, and `preflight`.
   - Documents all Cloudflare Secrets, GitHub Repository Secrets, and `.env.example` variables (`OPERATOR_EMAIL`, `SESSION_HMAC_SECRET`, `TOKEN_ENCRYPTION_KEY`, `RUNNER_CALLBACK_SECRET`, `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GH_DISPATCH_PAT`, `GH_REPO_OWNER`, `GH_REPO_NAME`, optional `B2_*` cardless blob variables).
2. **Automated Free-Tier & Compliance Preflight Verifier (`scripts/preflight-check.ts`):**
   - Automated CLI check (`npm run preflight`) verifying every item in Spec Part 6:
     - Verifies Worker entry bundle compiles cleanly via esbuild/wrangler dry-run at `< 10 MB` with **zero** `playwright` / `@axe-core` / `node:fs` imports.
     - Verifies `migrations/0001_init.sql` applies cleanly and defines all 15 tables.
     - Checks configured environment/secrets, sending-domain SPF/DMARC hygiene (when `OPERATOR_EMAIL` domain is set), `physical_postal_address` compliance reminder, OPR dynamic-IP skip readiness, and Google OAuth `"In Production"` / `"Internal"` checklist status.
3. **Canonical Documentation Synchronization (`README.md`, `docs/BRIEF.md`, `docs/ARCHITECTURE.md`, `docs/SYSTEM_REPORT.md`, `docs/DECISIONS.md`, `docs/PROGRESS.md`):**
   - Updates project documentation to reflect Magnify V4's dual local/cloud outreach architecture, deployment runbook, Gmail OAuth2 setup guide (including the 7-day Testing expiry mitigation), and complete ADR ledger (`ADR-001`–`ADR-040`).

#### Why We Are Doing It
Ensures deploying Magnify to Cloudflare Workers + D1 + R2 + GitHub Actions is a deterministic, single-command preflighted process with complete operator runbooks and zero free-tier surprises.

#### Files & Docs Touched
- **Create:** `wrangler.jsonc`, `scripts/preflight-check.ts`
- **Modify:** `package.json`, `.env.example`, `README.md`, `docs/BRIEF.md`, `docs/ARCHITECTURE.md`, `docs/SYSTEM_REPORT.md`, `docs/DECISIONS.md` (`ADR-040`), `docs/PROGRESS.md`, `docs/IMPLEMENTATION_PLAN.md`
- **Test:** `tests/seq14_preflight_and_bundle.test.ts`

#### Execution Checklist
- [x] **Step 1:** Write failing tests in `tests/seq14_preflight_and_bundle.test.ts` testing: `runPreflightChecks()` validating Worker bundle build `< 10 MB` (and `< 1 MB` expected), zero forbidden Node/Playwright imports, valid `wrangler.jsonc` observability + cron + D1/R2 config, and clear pass/warn reporting for missing optional deployment secrets.
- [x] **Step 2:** Run `npx vitest run tests/seq14_preflight_and_bundle.test.ts` and confirm initial failures.
- [x] **Step 3:** Create `wrangler.jsonc`, `scripts/preflight-check.ts`, update `package.json` & `.env.example`, and synchronize `README.md`, `docs/BRIEF.md`, `docs/ARCHITECTURE.md`, and `docs/SYSTEM_REPORT.md`.
- [x] **Step 4:** Run `npm run typecheck`, `npm test`, and `npm run preflight` — confirm 100% green across the entire repository.
- [x] **Step 5:** Record `ADR-040` in `docs/DECISIONS.md`, finalize `docs/PROGRESS.md`, and mark Sequence 14 `[x] Implemented & Verified` in `docs/IMPLEMENTATION_PLAN.md`.

END COMPLETED: ALL PHASES A-G (SEQUENCES 01-14) -->
