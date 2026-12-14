# Magnify — Project Brief

## 1. Mission
**Magnify** is a `$0/month` recurring cost, local-first SEO, Speed, Infrastructure, AI-Search, and Competitor Visibility audit engine.

**Core Flow:**
1. User enters a business URL (plus optional Keyword, City, Country).
2. Engine runs deep multi-source research on the prospect.
3. Engine benchmarks the prospect against their **Top 3 real local/organic competitors** (with 3 backup candidates `#4–#6` if needed).
4. Engine synthesizes direct, concrete, DIY-ready actionable fixes via Gemini Flash (strictly grounded in verified telemetry).
5. Engine compiles everything into a clean, print-locked PDF report saved locally to `./output/`.

## 2. Strictly Out of Scope (V1)
- **NO email sending**, NO cold email copywriting, NO SMTP or CRM automation. Outreach is handled manually by the founder.
- **NO paid APIs**, NO SaaS login, NO billing, NO cloud hosting overhead for V1.
- **NO fancy UI polish early on.** Accuracy, data validity, and PDF quality are #1.
  - Build **CLI-first** (Phases 1–3).
  - Add a **minimal local web UI** (Phase 4) purely as an input form + **"30-second accuracy review gate"** before exporting the final PDF.

## 3. Non-Negotiable Accuracy Contract
1. **Tri-State Module Wrapper:** Every data module must return a typed wrapper with `status: "ok" | "blocked" | "insufficient_data" | "timeout" | "error"`, strict timeouts, and `Promise.allSettled()` isolation so one failing source never crashes an audit.
2. **No False "Missing" Claims:** Never report a metric or element as "missing" when the target site or upstream API returned `403`, a WAF challenge, or timed out. Surface the actual status (`blocked`, `timeout`, `insufficient_data`, `error`).
3. **Zero LLM Hallucination:** Gemini Flash is strictly forbidden from inventing search volumes, traffic numbers, backlink counts, or unverified metrics not present in the verified telemetry JSON. All outputs must use Structured JSON with hard character limits enforced in code for PDF layout safety.

## 4. Anti-Slop Craft Constitution
All UI surfaces, Dual-PDF templates, and AI-synthesized copy must adhere to [docs/CRAFT_RULES.md](./CRAFT_RULES.md).
