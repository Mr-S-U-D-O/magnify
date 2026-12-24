/**
 * Magnify static HTML shell (3-link primary sidebar, topbar, modals, fullscreen proof overlay).
 */
export const DASHBOARD_LAYOUT_HTML = `
  <div class="layout">
    <aside class="sidebar" id="sidebar" aria-label="Primary navigation">
      <div class="sidebar-head">
        <span class="brand-mark" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><circle cx="11" cy="11" r="2.2" fill="#FE8C08" stroke="none"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
        </span>
        <span class="brand-word">Magnify</span>
      </div>

      <nav class="nav-group" aria-label="Workspace sections">
        <a href="#/sheet" class="nav-link" data-nav="sheet">
          <span class="nav-item-main">
            <svg class="icon-svg" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="9" y1="4" x2="9" y2="20"/></svg>
            <span>Leads</span>
          </span>
          <span class="nav-active-dot" aria-hidden="true"></span>
        </a>
        <a href="#/outreach" class="nav-link" data-nav="outreach">
          <span class="nav-item-main">
            <svg class="icon-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v12H4z"/><polyline points="4 6 12 13 20 6"/><line x1="8" y1="20" x2="16" y2="20"/></svg>
            <span>Outreach</span>
          </span>
          <span class="badge badge-neutral mono" id="nav-inbox-badge" hidden>0</span>
        </a>
        <a href="#/settings" class="nav-link" data-nav="settings">
          <span class="nav-item-main">
            <svg class="icon-svg" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
            <span>Settings</span>
          </span>
          <span class="nav-active-dot" aria-hidden="true"></span>
        </a>
      </nav>

      <div class="sidebar-divider"></div>
      <div class="recent-label">Recent audits</div>
      <ul class="recent-list" id="sidebar-recent"></ul>
      <div class="sidebar-foot">
        <div id="sidebar-quota">SERP 0 / 5,000</div>
        <form method="POST" action="/auth/google/logout" id="frm-sidebar-logout" hidden style="margin-top:8px">
          <button type="submit" class="btn btn-sm" style="width:100%" id="btn-sidebar-logout">Sign out</button>
        </form>
      </div>
    </aside>

    <div class="main-col">
      <div class="session-banner" id="session-expired-banner" role="alert" hidden>
        <span>Your session expired — sign in again to continue.</span>
        <a href="/auth/google/login" class="btn btn-primary btn-sm">Sign in</a>
      </div>
      <header class="topbar">
        <div class="topbar-left">
          <button type="button" class="icon-btn" id="btn-toggle-sidebar" aria-label="Toggle sidebar" aria-expanded="true" aria-controls="sidebar">
            <svg class="icon-svg" viewBox="0 0 24 24" aria-hidden="true"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
          </button>
          <span class="topbar-crumb" id="topbar-crumb">Magnify / Leads</span>
        </div>
        <div style="display:flex;align-items:center;gap:10px">
          <span class="badge badge-neutral" id="topbar-api-pill">Checking APIs...</span>
          <button type="button" class="btn btn-primary btn-sm" id="btn-topbar-new-lead" aria-expanded="false" aria-controls="intake-panel">+ New lead</button>
        </div>
      </header>

      <main id="app-view" style="flex:1"></main>
    </div>
  </div>

  <dialog id="dlg-delete" class="modal" aria-labelledby="dlg-delete-title">
    <h1 id="dlg-delete-title" style="font-size:16px;font-weight:600;margin-bottom:8px">Delete saved audit?</h1>
    <p style="font-size:13.5px;color:var(--text-secondary);margin-bottom:20px">
      This permanently removes the JSON, HTML preview, and PDF files for <strong class="mono" id="del-domain-label"></strong>.
    </p>
    <div style="display:flex;justify-content:flex-end;gap:10px">
      <button type="button" class="btn" id="btn-del-cancel" autofocus>Cancel</button>
      <button type="button" class="btn btn-primary" style="background:var(--fail-fg);border-color:var(--fail-fg)" id="btn-del-confirm">Delete audit</button>
    </div>
  </dialog>

  <dialog id="dlg-swap-competitor" class="modal" aria-labelledby="dlg-swap-title">
    <h1 id="dlg-swap-title" style="font-size:16px;font-weight:600;margin-bottom:8px">Swap competitor</h1>
    <p style="font-size:13.5px;color:var(--text-secondary);margin-bottom:12px">
      Replace <strong class="mono" id="swap-replace-label"></strong> with a verified candidate or custom domain:
    </p>
    <div id="swap-candidates-list" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px"></div>
    <input class="input" id="swap-with-input" placeholder="e.g. rival.co.za" style="margin-bottom:12px" autofocus />
    <label class="checkbox-row" style="margin-bottom:16px">
      <input type="checkbox" id="swap-block-chk" />
      <span>Add replaced domain to permanent directory blocklist</span>
    </label>
    <div style="display:flex;justify-content:flex-end;gap:10px">
      <button type="button" class="btn" id="btn-swap-cancel">Cancel</button>
      <button type="button" class="btn btn-primary" id="btn-swap-confirm">Swap &amp; recompile</button>
    </div>
  </dialog>

  <div class="fullscreen-overlay" id="fullscreen-overlay" role="dialog" aria-modal="true" aria-label="Full-screen PDF proof" hidden>
    <div class="fullscreen-bar">
      <div style="display:flex;align-items:center;gap:12px">
        <span id="fs-title" style="font-weight:500">PDF proof — full screen</span>
        <div class="seg-group" id="fs-seg-group" style="display:none">
          <button type="button" class="seg-btn" id="fs-btn-brief">2p Brief</button>
          <button type="button" class="seg-btn" id="fs-btn-dossier">8p Dossier</button>
        </div>
      </div>
      <button type="button" class="btn btn-sm" id="btn-fs-close">Close (Esc)</button>
    </div>
    <div class="fullscreen-body">
      <iframe id="fs-iframe" class="proof-iframe" title="Full-screen PDF proof"></iframe>
    </div>
  </div>

  <dialog id="dlg-lightbox" class="modal" style="max-width:92vw;width:auto;padding:16px" aria-labelledby="lb-title">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;gap:16px">
      <h1 id="lb-title" style="font-size:14px;font-weight:600">Screenshot preview</h1>
      <button type="button" class="btn btn-sm" id="btn-lb-close" autofocus>Close</button>
    </div>
    <img id="lb-img" src="" alt="Zoomed screenshot" style="max-width:86vw;max-height:78vh;border-radius:8px;border:1px solid var(--border-hairline);display:block" />
  </dialog>

  <div class="floating-job-pill" id="floating-job-pill" hidden>
    <div class="fjp-top">
      <div style="display:flex;align-items:center;gap:8px;min-width:0">
        <span class="dot dot-warn" id="fjp-dot"></span>
        <span class="fjp-title" id="fjp-title">Running audit</span>
      </div>
      <span class="mono fjp-timer" id="fjp-timer">0:00</span>
    </div>
    <div class="fjp-stage" id="fjp-stage">Waiting for runner</div>
    <div class="fjp-bar" id="fjp-bar"><div class="fjp-bar-fill" id="fjp-bar-fill" style="width:12%"></div></div>
    <a href="#/sheet" id="fjp-link" class="fjp-link" hidden>Open audit</a>
  </div>

  <div class="toast" id="toast" role="status" aria-live="polite" hidden></div>
`;
