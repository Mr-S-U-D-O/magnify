import { renderScoreDonutSvg } from "../pdf/diagrams.js";
import type { QuickWinFixPack } from "./fix-pack.js";

export const DEFAULT_TALLY_QUALIFY_URL = "https://tally.so/r/J12rNJ";
export const DEFAULT_CALENDLY_URL =
  "https://calendly.com/mosamoleleki-dev/30-minute-website-strategy-and-discovery-call";

export interface MicrositeFixItem {
  title: string;
  effort: string;
  whatWeFound: string;
  whyItMatters: string;
  steps?: string[];
}

export interface MicrositeRenderInput {
  slug: string;
  domain: string;
  companyName: string;
  healthScore: number;
  headline: string;
  archetypeLabel: string;
  topCompetitorDomain?: string | null;
  topThreeFixes: MicrositeFixItem[];
  fixPack: QuickWinFixPack;
  agencyName: string;
  accentColor?: string;
  primaryDark?: string;
  tallyFormUrl?: string | null;
  bookingLink?: string | null;
  hasPdfAvailable?: boolean;
}

function escHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderAuditMicrositeHtml(input: MicrositeRenderInput): string {
  const accent = /^#[0-9a-fA-F]{6}$/.test(input.accentColor ?? "")
    ? input.accentColor!
    : "#FE8C08";
  const ink = /^#[0-9a-fA-F]{6}$/.test(input.primaryDark ?? "")
    ? input.primaryDark!
    : "#03192A";

  const tallyBase = input.tallyFormUrl?.trim() || DEFAULT_TALLY_QUALIFY_URL;
  const calendlyFallback = input.bookingLink?.trim() || DEFAULT_CALENDLY_URL;
  const tallyParams = new URLSearchParams({
    domain: input.domain,
    company: input.companyName,
    score: String(input.healthScore),
    slug: input.slug,
  });
  const tallySrc = `${tallyBase}${tallyBase.includes("?") ? "&" : "?"}${tallyParams.toString()}`;
  const donutSvg = renderScoreDonutSvg(input.healthScore, accent);

  const fixesHtml = input.topThreeFixes
    .slice(0, 3)
    .map(
      (f, idx) => `
      <div class="card">
        <div class="row-between">
          <span class="badge">Priority ${idx + 1} · ${escHtml(f.effort)}</span>
        </div>
        <h3>${escHtml(f.title)}</h3>
        <p class="muted">${escHtml(f.whatWeFound)}</p>
        <p class="impact">${escHtml(f.whyItMatters)}</p>
      </div>`,
    )
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>${escHtml(input.companyName)} — Growth &amp; Speed Audit</title>
  <style>
    :root { --bg: #F7F8FA; --card: #FFFFFF; --ink: ${ink}; --accent: ${accent}; --muted: #52606D; --border: #E2E8F0; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--ink); line-height: 1.55; padding-bottom: 88px; font-variant-numeric: tabular-nums; }
    .wrap { max-width: 960px; margin: 0 auto; padding: 28px 20px; }
    .topbar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 24px; font-size: 13px; color: var(--muted); }
    .hero { background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 28px; display: grid; grid-template-columns: 1fr auto; gap: 24px; align-items: center; }
    .hero h1 { margin: 8px 0 10px; font-size: 26px; font-weight: 600; line-height: 1.25; }
    .pill { display: inline-block; padding: 4px 12px; border-radius: 999px; font-size: 12px; font-weight: 500; background: #FFF4E5; color: #9A4D00; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; margin-top: 20px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 20px; }
    .card h3 { margin: 10px 0 6px; font-size: 16px; font-weight: 600; }
    .muted { color: var(--muted); font-size: 14px; margin: 0 0 8px; }
    .impact { font-size: 14px; margin: 0; font-weight: 500; }
    .badge { font-size: 12px; color: var(--muted); font-weight: 500; }
    .section-title { margin: 32px 0 12px; font-size: 19px; font-weight: 600; }
    pre { background: #0B1B2B; color: #E2E8F0; padding: 14px; border-radius: 10px; overflow-x: auto; font-size: 12px; margin: 10px 0; }
    .btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; padding: 10px 18px; border-radius: 999px; font-size: 14px; font-weight: 500; cursor: pointer; border: 1px solid var(--border); background: var(--card); color: var(--ink); text-decoration: none; }
    .btn-primary { background: var(--accent); border-color: var(--accent); color: #FFFFFF; }
    .sticky-bar { position: fixed; bottom: 0; left: 0; right: 0; background: rgba(255,255,255,0.96); backdrop-filter: blur(8px); border-top: 1px solid var(--border); padding: 12px 20px; display: flex; justify-content: center; gap: 12px; z-index: 40; }
    .modal-backdrop { position: fixed; inset: 0; background: rgba(3, 25, 42, 0.65); display: none; align-items: center; justify-content: center; z-index: 100; padding: 16px; }
    .modal-backdrop.open { display: flex; }
    .modal-box { background: #FFFFFF; border-radius: 16px; width: 100%; max-width: 680px; height: min(86vh, 720px); display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 24px 60px rgba(0,0,0,0.28); }
    .modal-head { display: flex; justify-content: space-between; align-items: center; padding: 14px 18px; border-bottom: 1px solid var(--border); font-weight: 600; font-size: 15px; }
    .modal-box iframe { flex: 1; width: 100%; border: 0; }
    @media (max-width: 640px) { .hero { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="topbar">
      <span>Prepared for <strong>${escHtml(input.companyName)}</strong> (${escHtml(input.domain)})</span>
      <span>${escHtml(input.agencyName)}</span>
    </div>

    <section class="hero">
      <div>
        <span class="pill">${escHtml(input.archetypeLabel)}</span>
        <h1>${escHtml(input.headline)}</h1>
        <p class="muted">
          ${input.topCompetitorDomain ? `Benchmarked against ${escHtml(input.topCompetitorDomain)} and verified public telemetry.` : "Verified public speed, UX, SEO, and deliverability telemetry."}
        </p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:14px;">
          <button type="button" class="btn btn-primary" id="btn-open-tally-hero">Book 30-Min Strategy Call</button>
          <a class="btn" id="btn-download-pdf" href="/r/${escHtml(input.slug)}/pdf">Download 2-Page Executive Brief PDF</a>
        </div>
      </div>
      <div>${donutSvg}</div>
    </section>

    <h2 class="section-title">Top 3 Priority Fixes</h2>
    <div class="grid">${fixesHtml}</div>

    <h2 class="section-title">Quick-Win Fix Pack (Copy &amp; Paste)</h2>
    <div class="grid">
      <div class="card">
        <h3>1. DMARC Email Protection (${escHtml(input.fixPack.dmarcHost)})</h3>
        <pre id="snip-dmarc">${escHtml(input.fixPack.dmarcRecord)}</pre>
        <button type="button" class="btn copy-btn" data-copy-target="snip-dmarc" data-kind="dmarc">Copy DMARC Record</button>
      </div>
      <div class="card">
        <h3>2. Verified Business Schema (JSON-LD)</h3>
        <pre id="snip-jsonld">${escHtml(input.fixPack.jsonLdSnippet)}</pre>
        <button type="button" class="btn copy-btn" data-copy-target="snip-jsonld" data-kind="jsonld">Copy JSON-LD</button>
      </div>
      <div class="card">
        <h3>3. AI Search Index (/llms.txt)</h3>
        <pre id="snip-llms">${escHtml(input.fixPack.llmsTxt)}</pre>
        <button type="button" class="btn copy-btn" data-copy-target="snip-llms" data-kind="llms">Copy /llms.txt</button>
      </div>
      <div class="card">
        <h3>4. Clean Homepage Meta Tags</h3>
        <pre id="snip-meta">${escHtml(input.fixPack.metaTagsSnippet)}</pre>
        <button type="button" class="btn copy-btn" data-copy-target="snip-meta" data-kind="meta">Copy Meta Tags</button>
      </div>
    </div>

    <h2 class="section-title">Prospect Estimate Calculator (Your Own Numbers)</h2>
    <div class="card">
      <p class="muted">Adjust your own monthly visitor count and average client value to see a transparent Prospect Estimate—Magnify never invents your revenue.</p>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px;margin-top:12px;">
        <label>Monthly Visitors: <strong id="lbl-vis">1,500</strong>
          <input id="rng-vis" type="range" min="200" max="15000" step="100" value="1500" style="width:100%" />
        </label>
        <label>Avg Client Value (ZAR): <strong id="lbl-val">R5,000</strong>
          <input id="rng-val" type="range" min="1000" max="50000" step="500" value="5000" style="width:100%" />
        </label>
      </div>
      <p style="margin-top:12px;font-weight:600;">Estimated upside from +1% conversion lift: <span id="est-out">R75,000</span> / month (Prospect Estimate)</p>
    </div>
  </div>

  <div class="sticky-bar">
    <a class="btn" id="btn-download-pdf-sticky" href="/r/${escHtml(input.slug)}/pdf">Download 2-Page PDF</a>
    <button type="button" class="btn btn-primary" id="btn-open-tally-sticky">Book 30-Min Strategy Call</button>
  </div>

  <div class="modal-backdrop" id="tally-modal" role="dialog" aria-modal="true" aria-label="Strategy Call Qualification">
    <div class="modal-box">
      <div class="modal-head">
        <span>Audit Walkthrough &amp; 30-Min Call Qualification</span>
        <div style="display:flex;gap:10px;align-items:center;">
          <a href="${escHtml(calendlyFallback)}" target="_blank" rel="noopener" style="font-size:12px;color:var(--muted);">Direct Calendar</a>
          <button type="button" class="btn" id="btn-close-tally" style="padding:4px 12px;">Close</button>
        </div>
      </div>
      <iframe id="tally-iframe" data-src="${escHtml(tallySrc)}" title="Qualification Form"></iframe>
    </div>
  </div>

  <script>
    (function () {
      var slug = ${JSON.stringify(input.slug)};
      function sendEv(type, detail) {
        try {
          fetch("/r/" + encodeURIComponent(slug) + "/event", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ eventType: type, detail: detail || undefined }),
            keepalive: true
          }).catch(function () {});
        } catch (e) {}
      }
      sendEv("microsite_view");

      var scrolled75 = false;
      window.addEventListener("scroll", function () {
        if (scrolled75) return;
        var ratio = (window.scrollY + window.innerHeight) / Math.max(1, document.documentElement.scrollHeight);
        if (ratio >= 0.75) { scrolled75 = true; sendEv("microsite_scroll_75"); }
      }, { passive: true });

      document.querySelectorAll(".copy-btn").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var targetId = btn.getAttribute("data-copy-target");
          var kind = btn.getAttribute("data-kind");
          var el = document.getElementById(targetId);
          if (el && navigator.clipboard) {
            navigator.clipboard.writeText(el.textContent || "").catch(function () {});
          }
          sendEv("fix_snippet_copied", kind);
          btn.textContent = "Copied";
          setTimeout(function () { btn.textContent = "Copy"; }, 1800);
        });
      });

      var modal = document.getElementById("tally-modal");
      var iframe = document.getElementById("tally-iframe");
      function openTally() {
        if (iframe && !iframe.getAttribute("src")) {
          iframe.setAttribute("src", iframe.getAttribute("data-src") || "");
        }
        if (modal) modal.classList.add("open");
        sendEv("cta_booking_clicked", "tally_popup");
      }
      document.getElementById("btn-open-tally-hero").addEventListener("click", openTally);
      document.getElementById("btn-open-tally-sticky").addEventListener("click", openTally);
      document.getElementById("btn-close-tally").addEventListener("click", function () {
        if (modal) modal.classList.remove("open");
      });

      var rVis = document.getElementById("rng-vis");
      var rVal = document.getElementById("rng-val");
      function recalc() {
        var v = Number(rVis.value || 1500);
        var val = Number(rVal.value || 5000);
        document.getElementById("lbl-vis").textContent = v.toLocaleString();
        document.getElementById("lbl-val").textContent = "R" + val.toLocaleString();
        document.getElementById("est-out").textContent = "R" + Math.round(v * 0.01 * val).toLocaleString();
      }
      rVis.addEventListener("input", recalc);
      rVal.addEventListener("input", recalc);
    })();
  </script>
</body>
</html>`;
}
