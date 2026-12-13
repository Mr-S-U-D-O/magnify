# AuditForge — Architecture

## 1. Proposed Directory Structure
```text
auditforge/
├── docs/
│   ├── BRIEF.md
│   ├── ARCHITECTURE.md
│   ├── DECISIONS.md
│   └── PROGRESS.md
├── src/
│   ├── cli/                 # CLI entrypoints & argument parsing
│   ├── core/                # Orchestrator, pipeline runner, cache, accuracy guards
│   ├── modules/             # Isolated data collectors (Playwright, PSI, CrUX, DoH, etc.)
│   ├── serp/                # Modular SERP adapter (Bright Data + Serper fallback + blocklist)
│   ├── analysis/            # Sitemap/RSS freshness + Nav Page-Gap Diff
│   ├── ai/                  # Gemini Flash structured JSON compiler + char-limit validator
│   ├── pdf/                 # Print-locked HTML/CSS/SVG template + Playwright page.pdf()
│   └── server/              # Phase 4: Minimal Hono localhost:3000 review-gate UI
├── data/
│   └── cache/               # Local JSON cache (48–72h TTL), gitignored
├── output/                  # Generated PDF reports, gitignored
├── .env.example
├── .gitignore
├── package.json
└── tsconfig.json
```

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

