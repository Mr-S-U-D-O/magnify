/**
 * Magnify Anti-Slop Design System & Midnight Navy + Signal Orange Palette.
 * Enforces CRAFT_RULES.md: neutral paper canvas (#F7F8FA), crisp #FFFFFF surfaces,
 * hairline borders, weights 400/500/600 max, sentence case, tabular-nums,
 * zero gradients/glows, zero violet, and named 140ms ease transitions.
 */
export const DASHBOARD_CSS = `
  :root {
    --bg-canvas: #F7F8FA;
    --bg-surface: #FFFFFF;
    --bg-subtle: #F1F4F8;
    --border-hairline: rgba(3, 25, 42, 0.08);
    --border-strong: rgba(3, 25, 42, 0.16);

    --navy-deep: #03192A;
    --navy-main: #03192A;
    --navy-hover: #0B2D48;
    --navy-tint: #EFF5FB;

    --orange-main: #FE8C08;
    --orange-bright: #FE8C08;
    --orange-hover: #DF7600;
    --orange-tint: #FFF4E6;
    --orange-deep: #9A4A00;

    --text-primary: #03192A;
    --text-secondary: #4A5D70;
    --text-muted: #64748B;
    --status-pass: #15803D;
    --status-warn: #9A4A00;
    --status-fail: #DC2626;

    --bg: var(--bg-canvas);
    --surface: var(--bg-surface);
    --surface-subtle: var(--bg-subtle);
    --border: var(--border-hairline);
    --text: var(--text-primary);
    --ink: var(--navy-deep);
    --accent: var(--navy-main);
    --accent-hover: var(--navy-hover);
    --accent-soft: var(--navy-tint);
    --pass-fg: #15803D;
    --pass-bg: #DCFCE7;
    --warn-fg: var(--orange-deep);
    --warn-bg: var(--orange-tint);
    --fail-fg: var(--status-fail);
    --fail-bg: #FEE2E2;

    --radius-card: 14px;
    --radius-lg: 14px;
    --radius-md: 8px;
    --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
    --font-sans: "Outfit", "Plus Jakarta Sans", "Segoe UI", system-ui, -apple-system, sans-serif;
    --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Consolas, monospace;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    font-family: var(--font-sans);
    background: var(--bg-canvas);
    color: var(--text-primary);
    font-size: 14px;
    line-height: 1.55;
    min-height: 100dvh;
    overflow-x: hidden;
    -webkit-font-smoothing: antialiased;
  }
  .mono, .num {
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
  }
  .icon-svg {
    width: 16px;
    height: 16px;
    flex: none;
    stroke: currentColor;
    fill: none;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .layout { display: flex; min-height: 100dvh; width: 100%; }

  /* Collapsible Sidebar */
  .sidebar {
    width: 248px;
    flex: 0 0 248px;
    background: var(--bg-surface);
    border-right: 1px solid var(--border-hairline);
    display: flex;
    flex-direction: column;
    transition: width 140ms ease, flex-basis 140ms ease, opacity 140ms ease;
    overflow: hidden;
  }
  body.sidebar-collapsed .sidebar {
    width: 0;
    flex-basis: 0;
    border-right: none;
    opacity: 0;
    pointer-events: none;
  }

  .sidebar-head {
    height: 60px;
    padding: 0 20px;
    display: flex;
    align-items: center;
    gap: 12px;
    border-bottom: 1px solid var(--border-hairline);
  }
  .brand-mark {
    width: 32px;
    height: 32px;
    border-radius: 999px;
    background: var(--navy-main);
    color: #FFFFFF;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
  }
  .brand-word {
    font-size: 17px;
    font-weight: 600;
    letter-spacing: 0;
    color: var(--navy-deep);
  }

  .nav-group { padding: 16px 12px 10px; display: flex; flex-direction: column; gap: 4px; }
  .nav-link {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 12px;
    border-radius: 10px;
    color: var(--text-secondary);
    text-decoration: none;
    font-size: 13.5px;
    font-weight: 500;
    transition: background-color 140ms ease, color 140ms ease;
    white-space: nowrap;
  }
  .nav-item-main {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .nav-link:hover { background: var(--bg-subtle); color: var(--navy-deep); }
  .nav-link.active {
    background: var(--navy-main);
    color: #FFFFFF;
  }
  .nav-link.active .nav-active-dot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: var(--orange-main);
    flex: none;
  }
  .nav-link:not(.active) .nav-active-dot { display: none; }
  .nav-link.active #nav-inbox-badge {
    background: rgba(255, 255, 255, 0.16);
    color: #FFFFFF;
  }

  .sidebar-divider { height: 1px; background: var(--border-hairline); margin: 8px 16px; }
  .recent-label { padding: 10px 20px 6px; font-size: 12px; font-weight: 500; color: var(--text-muted); }
  .recent-list { list-style: none; padding: 0 12px 16px; display: flex; flex-direction: column; gap: 3px; overflow-y: auto; }
  .recent-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 12px;
    border-radius: 8px;
    color: var(--text-secondary);
    text-decoration: none;
    font-size: 13px;
    transition: background-color 140ms ease, color 140ms ease;
  }
  .recent-item:hover { background: var(--bg-subtle); color: var(--navy-deep); }
  .recent-item.active { background: var(--navy-tint); color: var(--navy-main); font-weight: 600; }
  .recent-score { display: inline-flex; align-items: center; gap: 5px; font-family: var(--font-mono); font-size: 12px; font-variant-numeric: tabular-nums; }
  .dot { width: 6px; height: 6px; border-radius: 999px; display: inline-block; flex: none; }
  .dot-pass { background: var(--status-pass); }
  .dot-warn { background: var(--orange-main); }
  .dot-fail { background: var(--status-fail); }

  .main-col { flex: 1; min-width: 0; display: flex; flex-direction: column; }

  /* Topbar & Live Status Pill */
  .topbar {
    height: 60px;
    background: var(--bg-surface);
    border-bottom: 1px solid var(--border-hairline);
    padding: 0 24px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    position: sticky;
    top: 0;
    z-index: 20;
  }
  .topbar-left { display: flex; align-items: center; gap: 12px; min-width: 0; }
  .icon-btn {
    width: 36px;
    height: 36px;
    border-radius: 8px;
    border: 1px solid var(--border-hairline);
    background: var(--bg-surface);
    color: var(--text-secondary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex: none;
    transition: background-color 140ms ease, color 140ms ease;
  }
  .icon-btn:hover { background: var(--bg-subtle); color: var(--navy-deep); }
  .topbar-crumb {
    font-size: 13.5px;
    font-weight: 500;
    color: var(--text-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  #topbar-api-pill {
    background: var(--navy-main);
    color: #FFFFFF;
    border-radius: 999px;
    padding: 4px 12px;
    font-size: 12px;
    font-weight: 500;
  }
  #topbar-api-pill::before {
    content: "";
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: var(--orange-main);
    display: inline-block;
  }

  /* Page Wrappers & Typography */
  .page-wrap {
    width: 100%;
    max-width: 1220px;
    margin: 0 auto;
    padding: 24px 24px 48px;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  .page-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
  .page-title {
    font-size: 26px;
    font-weight: 500;
    letter-spacing: 0;
    color: var(--navy-deep);
    line-height: 1.2;
    text-wrap: balance;
  }
  .page-sub { font-size: 13.5px; color: var(--text-secondary); margin-top: 4px; }

  /* Cards */
  .card {
    background: var(--bg-surface);
    border: 1px solid var(--border-hairline);
    border-radius: var(--radius-card);
    padding: 20px 24px;
  }
  .card h2, .card h3 { font-size: 16px; font-weight: 600; color: var(--navy-deep); }

  /* Collapsible Setup Checklist & Batch Banner */
  details.readiness-details {
    background: var(--bg-surface);
    border: 1px solid var(--border-hairline);
    border-left: 3px solid var(--orange-main);
    border-radius: 12px;
    margin-bottom: 12px;
  }
  details.readiness-details > summary {
    list-style: none;
    cursor: pointer;
    padding: 10px 16px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 13px;
    font-weight: 500;
    color: var(--navy-deep);
    user-select: none;
  }
  details.readiness-details > summary::-webkit-details-marker { display: none; }
  .readiness-body {
    padding: 0 16px 12px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .readiness-items {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .readiness-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-radius: 8px;
    font-size: 12px;
    font-weight: 500;
    text-decoration: none;
    border: 1px solid var(--border-hairline);
    background: var(--bg-subtle);
    color: var(--text-primary);
    transition: border-color 140ms var(--ease-out), background-color 140ms var(--ease-out);
  }
  .readiness-chip.is-missing {
    background: var(--orange-tint);
    border-color: rgba(254, 140, 8, 0.35);
    color: var(--orange-deep);
  }
  .readiness-chip.is-ok {
    background: var(--pass-bg);
    border-color: rgba(21, 128, 61, 0.25);
    color: var(--pass-fg);
  }
  .batch-banner {
    background: var(--navy-tint);
    border: 1px solid var(--border-strong);
    border-radius: 12px;
    padding: 10px 14px;
    margin-bottom: 12px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    font-size: 13px;
  }

  /* Buttons */
  button, input, select, textarea { font-family: inherit; font-size: 14px; }
  button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible, a:focus-visible {
    outline: 2px solid var(--orange-main);
    outline-offset: 2px;
  }
  .btn {
    height: 36px;
    padding: 0 14px;
    border-radius: 8px;
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    color: var(--navy-deep);
    font-size: 13.5px;
    font-weight: 500;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    text-decoration: none;
    white-space: nowrap;
    transition: background-color 140ms var(--ease-out), border-color 140ms var(--ease-out), color 140ms var(--ease-out), transform 140ms var(--ease-out);
  }
  .btn:hover:not(:disabled) { background: var(--bg-subtle); border-color: var(--border-strong); }
  .btn:active:not(:disabled) { transform: scale(0.97); }
  .btn:disabled { opacity: 0.55; cursor: not-allowed; }
  .btn-primary { background: var(--navy-main); border-color: var(--navy-main); color: #FFFFFF; }
  .btn-primary:hover:not(:disabled) { background: var(--navy-hover); border-color: var(--navy-hover); }
  .btn-accent { background: var(--orange-main); border-color: var(--orange-main); color: var(--navy-deep); font-weight: 600; }
  .btn-accent:hover:not(:disabled) { background: var(--orange-hover); border-color: var(--orange-hover); color: #FFFFFF; }
  .btn-danger { color: var(--fail-fg); border-color: rgba(220, 38, 38, 0.4); }
  .btn-danger:hover:not(:disabled) { background: var(--fail-bg); border-color: var(--fail-fg); }
  .btn-sm { height: 32px; padding: 0 12px; font-size: 12.5px; }

  /* Form Controls */
  .form-group { display: flex; flex-direction: column; gap: 6px; margin-bottom: 14px; }
  .form-row-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  .form-row-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
  .form-label { font-size: 13px; font-weight: 500; color: var(--navy-deep); }
  .input, .select, .textarea {
    width: 100%;
    border: 1px solid var(--border-strong);
    border-radius: 8px;
    padding: 9px 12px;
    background: var(--bg-surface);
    color: var(--navy-deep);
    font-size: 13.5px;
    transition: border-color 140ms ease;
  }
  .input:focus, .select:focus, .textarea:focus {
    outline: 2px solid rgba(3, 25, 42, 0.14);
    border-color: var(--navy-main);
  }
  .textarea { resize: vertical; line-height: 1.5; }

  .checkbox-row {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 13.5px;
    color: var(--text-secondary);
    cursor: pointer;
    width: fit-content;
  }
  .checkbox-row input[type="checkbox"] {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--navy-main);
    flex: none;
  }

  /* Segmented Controls */
  .seg-group {
    display: inline-flex;
    background: var(--bg-subtle);
    border: 1px solid var(--border-hairline);
    border-radius: 8px;
    padding: 3px;
    gap: 3px;
    flex-wrap: wrap;
  }
  .seg-btn {
    border: none;
    background: transparent;
    color: var(--text-secondary);
    font-family: var(--font-sans);
    font-size: 12.5px;
    font-weight: 500;
    padding: 5px 12px;
    border-radius: 6px;
    cursor: pointer;
    white-space: nowrap;
    transition: background-color 140ms ease, color 140ms ease;
  }
  .seg-btn.active {
    background: var(--navy-main);
    color: #FFFFFF;
  }

  /* Badges */
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .badge-pass { background: var(--pass-bg); color: var(--pass-fg); }
  .badge-warn { background: var(--orange-tint); color: var(--orange-deep); }
  .badge-fail { background: var(--fail-bg); color: var(--fail-fg); }
  .badge-neutral { background: var(--bg-subtle); color: var(--text-secondary); }
  .badge-ink { background: var(--navy-tint); color: var(--navy-main); }

  /* Tables */
  .table-wrap { width: 100%; overflow-x: auto; border: 1px solid var(--border-hairline); border-radius: 12px; background: var(--bg-surface); }
  table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
  th {
    text-align: left;
    padding: 10px 14px;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border-hairline);
    white-space: nowrap;
  }
  td { padding: 10px 14px; border-bottom: 1px solid var(--border-hairline); vertical-align: middle; }
  tr:last-child td { border-bottom: none; }
  tbody tr:hover td { background: #FAFBFD; }

  /* Audit Workspace Header & Sub-Tabs */
  .ws-header {
    background: var(--bg-surface);
    border-bottom: 1px solid var(--border-hairline);
    padding: 16px 24px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
  }
  .ws-tabs {
    background: var(--bg-surface);
    border-bottom: 1px solid var(--border-hairline);
    padding: 10px 24px;
    display: flex;
    gap: 8px;
    overflow-x: auto;
  }
  .ws-tab {
    background: var(--bg-surface);
    border: 1px solid var(--border-hairline);
    border-radius: 8px;
    padding: 6px 14px;
    font-size: 13px;
    font-weight: 500;
    color: var(--text-secondary);
    cursor: pointer;
    white-space: nowrap;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    transition: background-color 140ms ease, color 140ms ease, border-color 140ms ease;
  }
  .ws-tab:hover { background: var(--bg-subtle); color: var(--navy-deep); }
  .ws-tab.active {
    background: var(--navy-main);
    border-color: var(--navy-main);
    color: #FFFFFF;
  }
  .ws-tab.active::before {
    content: "";
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: var(--orange-main);
    display: inline-block;
  }

  .notice-banner {
    background: var(--orange-tint);
    border: 1px solid rgba(254, 140, 8, 0.35);
    color: var(--orange-deep);
    padding: 10px 14px;
    border-radius: 10px;
    font-size: 13px;
  }

  .bar-track { height: 8px; background: var(--bg-subtle); border-radius: 999px; overflow: hidden; }
  .bar-fill { height: 100%; border-radius: 999px; }

  .proof-toolbar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
  }
  .proof-desk {
    background: var(--bg-subtle);
    border: 1px solid var(--border-strong);
    border-radius: 12px;
    padding: 24px 16px;
    display: flex;
    justify-content: flex-start;
    overflow-x: auto;
  }
  .proof-iframe {
    width: 210mm;
    min-height: 605mm;
    height: 2400mm;
    margin: 0 auto;
    border: none;
    background: #FFFFFF;
    box-shadow: 0 4px 16px rgba(3, 25, 42, 0.10);
    transform-origin: top center;
    flex: none;
  }
  .microsite-frame-wrap {
    background: var(--bg-subtle);
    border: 1px solid var(--border-strong);
    border-radius: 12px;
    overflow: hidden;
  }
  .microsite-iframe {
    width: 100%;
    height: 760px;
    border: none;
    background: #FFFFFF;
    display: block;
  }
  details.ws-collapse {
    padding: 0;
    overflow: hidden;
  }
  details.ws-collapse > summary {
    list-style: none;
    cursor: pointer;
    padding: 14px 20px;
    font-size: 14px;
    font-weight: 600;
    color: var(--navy-deep);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    user-select: none;
    transition: background-color 140ms var(--ease-out);
  }
  details.ws-collapse > summary::-webkit-details-marker { display: none; }
  details.ws-collapse > summary:hover { background: var(--bg-subtle); }
  details.ws-collapse > summary::after {
    content: "+";
    font-family: var(--font-mono);
    font-size: 15px;
    color: var(--text-muted);
  }
  details.ws-collapse[open] > summary {
    border-bottom: 1px solid var(--border-hairline);
  }
  details.ws-collapse[open] > summary::after {
    content: "−";
  }
  .ws-collapse-body {
    padding: 16px 20px;
  }
  .copy-status-tip {
    font-size: 12px;
    font-weight: 500;
    color: var(--pass-fg);
    opacity: 0;
    transition: opacity 140ms var(--ease-out);
  }
  .copy-status-tip.is-visible {
    opacity: 1;
  }

  .fullscreen-overlay { position: fixed; inset: 0; background: rgba(3, 25, 42, 0.92); z-index: 100; display: flex; flex-direction: column; }
  .fullscreen-overlay[hidden] { display: none; }
  .fullscreen-bar { height: 56px; padding: 0 24px; background: var(--navy-deep); color: #FFFFFF; display: flex; justify-content: space-between; align-items: center; }
  .fullscreen-body { flex: 1; overflow: auto; padding: 24px; display: flex; justify-content: center; }

  /* Native Modal Dialogs */
  dialog.modal {
    margin: auto;
    border: 1px solid var(--border-strong);
    border-radius: 16px;
    padding: 24px;
    max-width: 480px;
    width: calc(100% - 32px);
    background: var(--bg-surface);
    color: var(--text-primary);
    box-shadow: 0 16px 36px rgba(3, 25, 42, 0.16);
  }
  dialog.modal:modal {
    overscroll-behavior: contain;
  }
  dialog.modal::backdrop {
    background: rgba(3, 25, 42, 0.45);
    overflow: hidden;
    overscroll-behavior: contain;
  }

  .toast {
    position: fixed;
    bottom: 92px;
    right: 20px;
    background: var(--navy-deep);
    color: #FFFFFF;
    padding: 10px 16px;
    border-radius: 10px;
    font-size: 13px;
    z-index: 120;
    box-shadow: 0 8px 20px rgba(3, 25, 42, 0.18);
  }
  .toast[hidden] { display: none; }

  .swatch-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-radius: 999px;
    border: 1px solid var(--border-hairline);
    background: var(--bg-surface);
    font-size: 12px;
    font-family: var(--font-mono);
  }
  .swatch-dot {
    width: 10px;
    height: 10px;
    border-radius: 999px;
    border: 1px solid var(--border-strong);
    display: inline-block;
  }
  .screenshot-frame {
    border: 1px solid var(--border-hairline);
    border-radius: 12px;
    overflow: hidden;
    background: var(--bg-surface);
    cursor: zoom-in;
    transition: border-color 140ms ease;
  }
  .screenshot-frame:hover {
    border-color: var(--border-strong);
  }
  .screenshot-frame img {
    width: 100%;
    height: auto;
    max-height: 360px;
    object-fit: cover;
    object-position: top;
    display: block;
  }
  .color-pair {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .color-pair input[type="color"] {
    width: 38px;
    height: 36px;
    padding: 2px;
    border: 1px solid var(--border-strong);
    border-radius: 8px;
    background: var(--bg-surface);
    cursor: pointer;
  }

  .sidebar-foot {
    margin-top: auto;
    padding: 10px 18px;
    border-top: 1px solid var(--border-hairline);
    font-family: var(--font-mono);
    font-size: 11.5px;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }
  @keyframes fjpPulse {
    0%, 100% { transform: scale(1); opacity: 1; }
    50% { transform: scale(1.35); opacity: 0.6; }
  }
  @keyframes fjpShimmer {
    0% { background-position: -120px 0; }
    100% { background-position: 240px 0; }
  }
  .floating-job-pill {
    position: fixed;
    bottom: 20px;
    right: 20px;
    left: auto;
    width: 280px;
    background: var(--navy-deep);
    color: #FFFFFF;
    padding: 12px 14px;
    border-radius: 12px;
    font-size: 12.5px;
    z-index: 115;
    display: flex;
    flex-direction: column;
    gap: 6px;
    box-shadow: 0 10px 24px rgba(3, 25, 42, 0.24);
  }
  .floating-job-pill[hidden] { display: none; }
  .fjp-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .fjp-title { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .fjp-timer { font-size: 11.5px; color: rgba(255, 255, 255, 0.72); flex: none; }
  .fjp-stage { font-size: 11.5px; color: rgba(255, 255, 255, 0.85); }
  .fjp-bar {
    height: 4px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.16);
    overflow: hidden;
  }
  .fjp-bar-fill {
    height: 100%;
    border-radius: 999px;
    background: linear-gradient(90deg, #FE8C08 0%, #FFB55C 50%, #FE8C08 100%);
    background-size: 200% 100%;
    animation: fjpShimmer 1.6s linear infinite;
    transition: width 320ms ease;
  }
  .floating-job-pill .dot-warn { animation: fjpPulse 1.4s ease-in-out infinite; }
  .floating-job-pill a, .fjp-link { color: var(--orange-main); font-weight: 600; text-decoration: none; font-size: 12px; }
  .wf-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    margin-top: 8px;
  }

  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { transition: none !important; animation: none !important; }
  }

  .grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
  .grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
  .var-pill {
    font-family: var(--font-mono);
    font-size: 11.5px;
    padding: 4px 9px;
    border-radius: 6px;
    border: 1px solid var(--border-strong);
    background: var(--bg-subtle);
    color: var(--navy-deep);
    cursor: pointer;
    transition: background-color 140ms ease, border-color 140ms ease;
  }
  .var-pill:hover { background: var(--orange-tint); border-color: var(--orange-main); }

  .kanban-board { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
  .kanban-col {
    background: var(--bg-subtle);
    border: 1px solid var(--border-hairline);
    border-radius: 12px;
    padding: 12px;
    min-height: 180px;
  }
  .kanban-col-head { font-size: 13px; font-weight: 600; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center; }
  .kanban-card {
    background: var(--bg-surface);
    border: 1px solid var(--border-hairline);
    border-radius: 8px;
    padding: 10px 12px;
    margin-bottom: 8px;
  }
  .kpi-grid-v4 { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px; }
  .matrix-table { width: 100%; border-collapse: collapse; }
  .matrix-table th, .matrix-table td { padding: 8px 9px; font-size: 12.5px; white-space: nowrap; }
  .matrix-table td:first-child { white-space: normal; word-break: break-word; min-width: 130px; max-width: 210px; }

  .code-block {
    font-family: var(--font-mono);
    font-size: 12px;
    background: var(--bg-subtle);
    border: 1px solid var(--border-hairline);
    border-radius: 8px;
    padding: 10px 12px;
    overflow-x: auto;
    white-space: pre-wrap;
    word-break: break-word;
    color: var(--navy-deep);
  }

  /* Inbox & Outreach Layout */
  .notif-strip {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .notif-item {
    background: var(--bg-surface);
    border: 1px solid var(--border-hairline);
    border-left: 3px solid var(--orange-main);
    border-radius: 10px;
    padding: 10px 14px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .feed-card {
    background: var(--bg-surface);
    border: 1px solid var(--border-hairline);
    border-radius: 12px;
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  /* Leads Sheet & Collapsible Top Intake */
  .sheet-page { padding: 16px 20px; max-width: 100%; }

  .intake-panel {
    background: var(--bg-surface);
    border: 1px solid var(--border-strong);
    border-radius: 14px;
    padding: 16px;
    margin-bottom: 12px;
  }
  .intake-panel[hidden] { display: none !important; }
  .intake-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 12px;
    flex-wrap: wrap;
  }
  .intake-row-primary {
    display: flex;
    align-items: stretch;
    gap: 8px;
  }
  .intake-row-primary .input {
    min-height: 40px;
    font-size: 14px;
  }
  .intake-row-primary .btn {
    height: 40px;
    padding: 0 18px;
  }
  details.intake-details {
    margin-top: 10px;
  }
  details.intake-details > summary {
    list-style: none;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--text-secondary);
    padding: 4px 0;
    user-select: none;
    transition: color 140ms var(--ease-out);
  }
  details.intake-details > summary::-webkit-details-marker { display: none; }
  details.intake-details > summary:hover { color: var(--navy-deep); }
  details.intake-details > summary::before {
    content: "+";
    font-family: var(--font-mono);
    font-weight: 600;
    color: var(--orange-deep);
  }
  details.intake-details[open] > summary::before {
    content: "−";
  }
  .intake-opt-grid {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 8px;
    margin-top: 8px;
  }
  .intake-batch-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-top: 10px;
    flex-wrap: wrap;
  }

  .sheet-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    background: var(--bg-surface);
    border: 1px solid var(--border-strong);
    border-bottom: none;
    border-radius: 12px 12px 0 0;
    padding: 10px 14px;
  }
  .sheet-bar-left { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .sheet-bar-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .sheet-search { width: 210px; height: 32px; font-size: 12.5px; padding: 4px 10px; }
  .sheet-filter { width: 148px; height: 32px; font-size: 12.5px; padding: 4px 8px; }
  .sheet-drawer {
    background: var(--bg-subtle); border: 1px solid var(--border-strong); border-bottom: none; padding: 10px 14px;
  }
  .sheet-drawer[hidden] { display: none !important; }
  .gsheet-wrap {
    border: 1px solid var(--border-strong); border-radius: 0 0 12px 12px; background: var(--bg-surface);
    overflow: auto; max-height: calc(100dvh - 196px);
  }
  .gsheet { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  .gsheet.is-compact .col-ai { display: none; }
  .gsheet thead th {
    position: sticky; top: 0; z-index: 2;
    background: var(--bg-subtle); color: var(--text-secondary); font-weight: 600; font-size: 12px;
    text-align: left; padding: 8px 10px;
    border-bottom: 1px solid var(--border-strong); border-right: 1px solid var(--border-hairline);
    white-space: nowrap;
  }
  .gsheet tbody td {
    padding: 6px 8px; border-bottom: 1px solid var(--border-hairline); border-right: 1px solid var(--border-hairline);
    vertical-align: middle; color: var(--text-primary); height: 36px;
  }
  .gsheet tbody tr:hover td { background: #FAFBFD; }
  .gsheet-rn {
    width: 38px; min-width: 38px; text-align: center !important;
    background: var(--bg-subtle); color: var(--text-muted); font-size: 11.5px; font-variant-numeric: tabular-nums;
  }
  .gsheet th.col-cemail, .gsheet td.col-cemail { min-width: 240px; }
  .gsheet-cemail-input { min-width: 175px; flex: 1; }
  .gsheet-btn.is-saved {
    background: var(--pass-bg);
    color: var(--pass-fg);
    border-color: var(--pass-border);
    font-weight: 600;
  }
  .gsheet-cell-input {
    width: 100%; min-width: 110px; border: 1px solid transparent; background: transparent;
    padding: 4px 6px; font-size: 12.5px; border-radius: 4px; color: inherit;
  }
  .gsheet-cell-input:hover { border-color: var(--border-strong); background: var(--bg-surface); }
  .gsheet-cell-input:focus { outline: 2px solid #FE8C08; outline-offset: -2px; border-color: var(--navy-main); background: var(--bg-surface); }
  .gsheet-select {
    border: 1px solid var(--border-strong); background: var(--bg-surface); border-radius: 6px;
    padding: 3px 6px; font-size: 12px; color: var(--text-primary); cursor: pointer;
  }
  .gsheet-link { color: var(--navy-hover); text-decoration: none; font-weight: 500; white-space: nowrap; }
  .gsheet-link:hover { text-decoration: underline; }
  .gsheet-btn {
    border: 1px solid var(--border-strong); background: var(--bg-surface); border-radius: 6px;
    padding: 4px 8px; font-size: 11.5px; font-weight: 500; cursor: pointer; color: var(--text-primary);
    transition: background-color 140ms var(--ease-out), border-color 140ms var(--ease-out), transform 140ms var(--ease-out);
  }
  .gsheet-btn:hover { background: var(--bg-subtle); }
  .gsheet-btn:active { transform: scale(0.97); }
  .gsheet-muted { color: var(--text-muted); font-size: 12px; }
  .gsheet-row.is-selected {
    background: var(--orange-tint) !important;
    outline: 1.5px solid var(--orange-main);
    outline-offset: -1.5px;
  }
  .gsheet-ai-cell {
    min-width: 170px;
    max-width: 240px;
    font-size: 12px;
    line-height: 1.35;
    color: var(--text-secondary);
    white-space: normal;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .sheet-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 10px;
    border-radius: 8px;
    border: 1px solid var(--border-hairline);
    background: var(--bg-subtle);
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: background-color 140ms var(--ease-out), border-color 140ms var(--ease-out), color 140ms var(--ease-out), transform 140ms var(--ease-out);
  }
  .sheet-pill:hover { border-color: var(--border-strong); color: var(--navy-deep); }
  .sheet-pill:active { transform: scale(0.97); }
  .sheet-pill.active {
    background: var(--navy-deep);
    color: #FFFFFF;
    border-color: var(--navy-deep);
  }
  .sheet-pill-count {
    font-family: var(--font-mono);
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    opacity: 0.85;
  }

  .session-banner {
    background: var(--fail-bg);
    color: var(--fail-fg);
    border-bottom: 1px solid var(--fail-border);
    padding: 8px 24px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 13px;
    font-weight: 500;
  }
  .session-banner[hidden] { display: none !important; }
  .toast-action {
    margin-left: 12px;
    color: var(--orange-main);
    font-weight: 600;
    text-decoration: underline;
    cursor: pointer;
  }
  .pagination-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 16px;
    border: 1px solid var(--border-strong);
    border-top: none;
    border-radius: 0 0 12px 12px;
    background: var(--bg-subtle);
    font-size: 12.5px;
    flex-wrap: wrap;
  }

  @media (max-width: 960px) {
    .sidebar { display: none; position: fixed; inset: 0 auto 0 0; z-index: 90; box-shadow: var(--shadow-lg); }
    body.sidebar-open .sidebar { display: flex; }
    .form-row-2, .form-row-3 { grid-template-columns: 1fr; }
    .grid-2, .grid-3, .audit-grid-2col { grid-template-columns: 1fr !important; }
    .kanban-board { grid-template-columns: 1fr; }
    .intake-opt-grid { grid-template-columns: 1fr 1fr; }
    .intake-row-primary { flex-direction: column; }
  }
  @media (max-width: 560px) {
    .intake-opt-grid { grid-template-columns: 1fr; }
  }
`;
