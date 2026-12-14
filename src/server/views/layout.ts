/**
 * Magnify V2.0 static HTML shell (sidebar, topbar, modals, fullscreen proof overlay).
 */
export const DASHBOARD_LAYOUT_HTML = `
  <div class="layout">
    <aside class="sidebar" id="sidebar" aria-label="Primary navigation">
      <div class="sidebar-head">
        <span class="brand-mark" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><circle cx="11" cy="11" r="2.2" fill="#FF7A00" stroke="none"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        </span>
        <span class="brand-word">Magnify</span>
      </div>

      <nav class="nav-group">
        <a href="#/dashboard" class="nav-link" data-nav="dashboard">Dashboard</a>
        <a href="#/intake" class="nav-link" data-nav="intake">Intake &amp; Audits</a>
        <a href="#/outreach" class="nav-link" data-nav="outreach">Outreach &amp; Sequences</a>
        <a href="#/inbox" class="nav-link" data-nav="inbox">Inbox &amp; Triage</a>
        <a href="#/pipeline" class="nav-link" data-nav="pipeline">Pipeline &amp; KPIs</a>
        <a href="#/settings" class="nav-link" data-nav="settings">Branding &amp; Settings</a>
      </nav>

      <div class="sidebar-divider"></div>
      <div class="recent-label">Recent audits</div>
      <ul class="recent-list" id="sidebar-recent"></ul>
      <div class="sidebar-foot" id="sidebar-quota">SERP 0 / 5,000</div>
    </aside>

    <div class="main-col">
      <header class="topbar">
        <div class="topbar-left">
          <button type="button" class="icon-btn" id="btn-toggle-sidebar" aria-label="Toggle sidebar">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
          </button>
          <span class="topbar-crumb" id="topbar-crumb">Magnify / Dashboard</span>
        </div>
        <div style="display:flex;align-items:center;gap:10px">
          <span class="badge badge-neutral" id="topbar-api-pill">Checking APIs...</span>
          <a href="#/intake" class="btn btn-primary btn-sm">+ New Intake</a>
        </div>
      </header>

      <main id="app-view" style="flex:1"></main>
    </div>
  </div>

  <dialog id="dlg-delete" class="modal">
    <div style="font-size:16px;font-weight:600;margin-bottom:8px">Delete saved audit?</div>
    <p style="font-size:13.5px;color:var(--text-secondary);margin-bottom:20px">
      This permanently removes the JSON, HTML preview, and PDF files for <strong class="mono" id="del-domain-label"></strong>.
    </p>
    <div style="display:flex;justify-content:flex-end;gap:10px">
      <button type="button" class="btn" id="btn-del-cancel">Cancel</button>
      <button type="button" class="btn btn-primary" style="background:var(--fail-fg);border-color:var(--fail-fg)" id="btn-del-confirm">Delete Audit</button>
    </div>
  </dialog>

  <dialog id="dlg-swap-competitor" class="modal">
    <div style="font-size:16px;font-weight:600;margin-bottom:8px">Swap Competitor</div>
    <p style="font-size:13.5px;color:var(--text-secondary);margin-bottom:12px">
      Replace <strong class="mono" id="swap-replace-label"></strong> with a verified candidate or custom domain:
    </p>
    <div id="swap-candidates-list" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px"></div>
    <input class="input" id="swap-with-input" placeholder="e.g. rival.co.za" style="margin-bottom:12px" />
    <label style="display:flex;align-items:center;gap:8px;font-size:13px;margin-bottom:16px">
      <input type="checkbox" id="swap-block-chk" />
      <span>Add replaced domain to permanent directory blocklist</span>
    </label>
    <div style="display:flex;justify-content:flex-end;gap:10px">
      <button type="button" class="btn" id="btn-swap-cancel">Cancel</button>
      <button type="button" class="btn btn-primary" id="btn-swap-confirm">Swap &amp; Recompile</button>
    </div>
  </dialog>

  <div class="fullscreen-overlay" id="fullscreen-overlay" hidden>
    <div class="fullscreen-bar">
      <div style="display:flex;align-items:center;gap:12px">
        <span id="fs-title" style="font-weight:500">PDF Proof — Full Screen</span>
        <div class="seg-group" id="fs-seg-group" style="display:none">
          <button type="button" class="seg-btn" id="fs-btn-brief">2p Brief</button>
          <button type="button" class="seg-btn" id="fs-btn-dossier">8p Dossier</button>
        </div>
      </div>
      <button type="button" class="btn btn-sm" id="btn-fs-close">Close (Esc)</button>
    </div>
    <div class="fullscreen-body">
      <iframe id="fs-iframe" class="proof-iframe" title="Full-Screen PDF Proof"></iframe>
    </div>
  </div>

  <dialog id="dlg-lightbox" class="modal" style="max-width:92vw;width:auto;padding:14px">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:16px">
      <strong id="lb-title" style="font-size:14px">Screenshot Preview</strong>
      <button type="button" class="btn btn-sm" id="btn-lb-close">Close</button>
    </div>
    <img id="lb-img" src="" alt="Zoomed screenshot" style="max-width:86vw;max-height:78vh;border-radius:8px;border:1px solid var(--border);display:block" />
  </dialog>

  <div class="floating-job-pill" id="floating-job-pill" hidden>
    <span class="dot dot-warn" id="fjp-dot"></span>
    <span id="fjp-text">Running audit...</span>
    <a href="#/dashboard" id="fjp-link" hidden>Open audit</a>
  </div>

  <div class="toast" id="toast" role="status" aria-live="polite" hidden></div>
`;
