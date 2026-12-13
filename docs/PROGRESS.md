# AuditForge — Progress Tracker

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
- [x] Pass `npm run typecheck`, `npm test` (7/7 unit tests), and Live Tests #1–#3
- [ ] **Gate:** Lead Planner & Founder sign-off on Phase 1 before Phase 2

## Phase 2: Competitor SERP Adapter & Page-Gap Diff
- [x] Calibrate `health-score.ts` (Authority & Freshness 60/40 sub-weight cap, DMARC -30/-15, AI schema -35 & llms.txt -15)
- [x] Implement modular directory blocklist (`global`, `za`, `us`, `uk`, `au`) & `tldts` eTLD+1 deduplication
- [x] Implement deterministic target query builder (`query-builder.ts`)
- [x] Implement modular SERP adapter (Bright Data primary + Serper.dev fallback + `provider-factory.ts`)
- [x] Implement rank locator & Top 3 + 3 backups competitor selector (`competitor-finder.ts`)
- [x] Implement Stage 3 parallel competitor benchmarking (`competitor-benchmark.ts`, Mobile-only PSI default + batched OPR)
- [x] Implement Sitemap/Nav Page-Gap Diff (`page-gap-diff.ts`) with `insufficient_data` accuracy guard
- [x] Update full pipeline orchestrator (`full-audit.ts`) & CLI (`cli.ts`)
- [x] Pass `npm run typecheck`, `npm test` (11/11 unit tests), and Live Tests #1–#3
- [ ] **Gate:** Lead Planner & Founder sign-off on Phase 2 before Phase 3

## Phase 3: Grounded AI Synthesis & Print-Locked PDF
- [ ] Implement Gemini Flash structured JSON compiler + Zod schema + hard char-limit guards
- [ ] Build print-locked HTML/CSS/SVG report template & Playwright `page.pdf()` exporter
- [ ] End-to-end CLI verification on real local SMBs

## Phase 4: Minimal Local Review-Gate Web UI
- [ ] Add Hono `localhost:3000` server reusing the exact CLI core engine
- [ ] Build input form + 30-second accuracy review gate + one-click PDF export
