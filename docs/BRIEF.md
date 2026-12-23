# Magnify — Project Brief

## 1. Mission
**Magnify** is a `$0/month` recurring cost, local-first SEO, Speed, Infrastructure, AI-Search, and Competitor Visibility audit engine.

**Core Flow:**
1. User enters a business URL (plus optional Keyword, City, Country).
2. Engine runs deep multi-source research on the prospect.
3. Engine benchmarks the prospect against their **Top 3 real local/organic competitors** (with 3 backup candidates `#4–#6` if needed).
4. Engine synthesizes direct, concrete, DIY-ready actionable fixes via Gemini Flash (strictly grounded in verified telemetry).
5. Engine compiles everything into a clean, print-locked PDF report saved locally to `./output/`.

## 2. Scope (V4)
- **Local South African service businesses:** Trades, clinics, contractors, and local service providers.
- **Strictly Drafts-Only Gmail Outreach:** Magnify creates 2-step Gmail drafts (`Email 1` with 2-page PDF brief attached; `Email 2` same-thread reply with custom `/r/:slug` micropage) and tracks replies/opens/conversions, while NEVER auto-sending emails.
- **$0/month Free-Tier Stack:** Cloudflare Workers Free (D1 + R2), GitHub Actions (`ubuntu-latest`), local Node/Playwright fallback, and free-tier audit APIs.

## 3. Non-Negotiable Accuracy Contract
1. **Tri-State Module Wrapper:** Every data module must return a typed wrapper with `status: "ok" | "blocked" | "insufficient_data" | "timeout" | "error"`, strict timeouts, and `Promise.allSettled()` isolation so one failing source never crashes an audit.
2. **No False "Missing" Claims:** Never report a metric or element as "missing" when the target site or upstream API returned `403`, a WAF challenge, or timed out. Surface the actual status (`blocked`, `timeout`, `insufficient_data`, `error`).
3. **Zero LLM Hallucination:** Gemini Flash is strictly forbidden from inventing search volumes, traffic numbers, backlink counts, or unverified metrics not present in the verified telemetry JSON. All outputs must use Structured JSON with hard character limits enforced in code for PDF layout safety.

## 4. Anti-Slop Craft Constitution
All UI surfaces, Dual-PDF templates, and AI-synthesized copy must adhere to [docs/CRAFT_RULES.md](./CRAFT_RULES.md).
