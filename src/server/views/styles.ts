/**
 * Magnify V3.1 Signature Curved Design System & Midnight Navy + Signal Orange Palette.
 * Preserves all V3.0 layouts, 1280x800 zero-overflow rules, and left-aligned checkboxes.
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
    --navy-tint: #EFF6FC;

    --orange-main: #FE8C08;
    --orange-bright: #FE8C08;
    --orange-hover: #DF7600;
    --orange-tint: #FFF4E6;
    --orange-deep: #B45309;

    --text-primary: #03192A;
    --text-secondary: #4A5D70;
    --text-muted: #7B8C9D;
    --status-pass: #16A34A;
    --status-warn: #FF7A00;
    --status-fail: #DC2626;

    /* Semantic aliases for existing markup */
    --bg: var(--bg-canvas);
    --surface: var(--bg-surface);
    --surface-subtle: var(--bg-subtle);
    --border: var(--border-hairline);
    --text: var(--text-primary);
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
    --font-sans: "Outfit", "Plus Jakarta Sans", "Segoe UI", system-ui, -apple-system, sans-serif;
    --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Consolas, monospace;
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

  .layout { display: flex; min-height: 100dvh; width: 100%; }

  /* Collapsible Sidebar */
  .sidebar {
    width: 248px;
    flex: 0 0 248px;
    background: var(--bg-surface);
    border-right: 1px solid var(--border-hairline);
    display: flex;
    flex-direction: column;
    transition: width 180ms ease, flex-basis 180ms ease, opacity 160ms ease;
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
    gap: 11px;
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
    letter-spacing: -0.02em;
    color: var(--navy-deep);
  }

  .nav-group { padding: 16px 14px 10px; display: flex; flex-direction: column; gap: 4px; }
  .nav-link {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 16px;
    border-radius: 999px;
    color: var(--text-secondary);
    text-decoration: none;
    font-size: 13.5px;
    font-weight: 500;
    transition: background-color 140ms ease, color 140ms ease;
    white-space: nowrap;
  }
  .nav-link:hover { background: var(--bg-subtle); color: var(--navy-deep); }
  .nav-link.active {
    background: var(--navy-main);
    color: #FFFFFF;
  }
  .nav-link.active::after {
    content: "";
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: var(--orange-main);
    flex: none;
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
    border-radius: 999px;
    color: var(--text-secondary);
    text-decoration: none;
    font-size: 13px;
    transition: background-color 120ms ease, color 120ms ease;
  }
  .recent-item:hover { background: var(--bg-subtle); color: var(--navy-deep); }
  .recent-item.active { background: var(--navy-tint); color: var(--navy-main); font-weight: 600; }
  .recent-score { display: inline-flex; align-items: center; gap: 5px; font-family: var(--font-mono); font-size: 12px; }
  .dot { width: 7px; height: 7px; border-radius: 999px; display: inline-block; flex: none; }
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
    border-radius: 999px;
    border: 1px solid var(--border-hairline);
    background: var(--bg-surface);
    color: var(--text-secondary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex: none;
    transition: background-color 120ms ease, color 120ms ease;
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
    padding: 5px 13px;
    font-size: 12px;
    font-weight: 500;
  }
  #topbar-api-pill::before {
    content: "";
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: var(--orange-main);
    display: inline-block;
  }

  /* Page Wrappers & Editorial Typography */
  .page-wrap {
    width: 100%;
    max-width: 1200px;
    margin: 0 auto;
    padding: 28px 28px 48px;
    display: flex;
    flex-direction: column;
    gap: 22px;
  }
  .page-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
  .page-title {
    font-size: 30px;
    font-weight: 500;
    letter-spacing: -0.015em;
    color: var(--navy-deep);
    line-height: 1.15;
    text-wrap: balance;
  }
  .page-sub { font-size: 14px; color: var(--text-secondary); margin-top: 4px; }

  /* Generous 24px Curved Studio Cards */
  .card {
    background: var(--bg-surface);
    border: 1px solid var(--border-hairline);
    border-radius: var(--radius-card);
    padding: 24px 28px;
    box-shadow: 0 2px 12px rgba(6, 40, 66, 0.04);
  }
  .card h3 { font-size: 17px; font-weight: 500; color: var(--navy-deep); }

  /* Airy Editorial KPI Strip */
  .kpi-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 18px; }
  .kpi-card {
    background: var(--bg-surface);
    border: 1px solid var(--border-hairline);
    border-radius: var(--radius-card);
    padding: 20px 24px;
    text-decoration: none;
    color: inherit;
    display: flex;
    flex-direction: column;
    gap: 6px;
    box-shadow: 0 2px 12px rgba(6, 40, 66, 0.04);
    transition: border-color 140ms ease, transform 140ms ease;
  }
  a.kpi-card:hover { border-color: var(--orange-main); transform: translateY(-1px); }
  .kpi-label { font-size: 12.5px; font-weight: 500; color: var(--text-secondary); letter-spacing: 0.01em; }
  .kpi-value {
    font-size: 32px;
    font-weight: 500;
    line-height: 1.1;
    color: var(--navy-deep);
    font-variant-numeric: tabular-nums;
  }
  .kpi-sub { font-size: 12px; color: var(--text-secondary); }

  /* Signature Scooped / Notched-Corner Audit Cards */
  .audit-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(310px, 1fr));
    gap: 18px;
  }
  .notched-card {
    position: relative;
    background: var(--bg-surface);
    border: 1px solid var(--border-hairline);
    border-radius: 24px;
    padding: 22px 24px;
    box-shadow: 0 2px 12px rgba(6, 40, 66, 0.04);
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 14px;
    transition: border-color 160ms ease, box-shadow 160ms ease, transform 160ms ease;
  }
  .notched-card:hover {
    border-color: var(--border-strong);
    box-shadow: 0 8px 24px rgba(6, 40, 66, 0.07);
    transform: translateY(-1px);
  }
  .notch-bay {
    position: absolute;
    top: -1px;
    right: -1px;
    background: var(--bg-canvas);
    border-bottom-left-radius: 22px;
    padding: 0 0 8px 8px;
    z-index: 2;
  }
  .notch-bay::before,
  .notch-bay::after {
    content: "";
    position: absolute;
    width: 18px;
    height: 18px;
    pointer-events: none;
  }
  .notch-bay::before {
    left: -18px;
    top: 0;
    background: radial-gradient(circle at 0 100%, transparent 17px, var(--bg-canvas) 18px);
  }
  .notch-bay::after {
    right: 0;
    bottom: -18px;
    background: radial-gradient(circle at 0 100%, transparent 17px, var(--bg-canvas) 18px);
  }
  .notch-open-btn {
    width: 40px;
    height: 40px;
    border-radius: 999px;
    border: 1px solid var(--border-hairline);
    background: var(--bg-surface);
    color: var(--navy-deep);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    text-decoration: none;
    font-size: 16px;
    font-weight: 600;
    transition: background-color 150ms ease, color 150ms ease, border-color 150ms ease;
  }
  .notched-card:hover .notch-open-btn {
    background: var(--navy-main);
    border-color: var(--navy-main);
    color: #FFFFFF;
  }
  .notched-card.featured:hover .notch-open-btn {
    background: var(--orange-main);
    border-color: var(--orange-main);
    color: #FFFFFF;
  }
  .brand-avatar {
    width: 38px;
    height: 38px;
    border-radius: 999px;
    background: var(--navy-tint);
    color: var(--navy-main);
    font-weight: 600;
    font-size: 15px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
  }

  /* 5-Dot Visual Health Meter */
  .dot-meter-5 {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .dot-5 {
    width: 8px;
    height: 8px;
    border-radius: 999px;
    background: var(--border-hairline);
    display: inline-block;
  }
  .dot-5.filled-high { background: var(--status-pass); }
  .dot-5.filled-mid { background: var(--orange-main); }
  .dot-5.filled-low { background: var(--status-fail); }

  /* Full-Pill Buttons */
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
    transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, transform 140ms ease;
  }
  .btn:hover:not(:disabled) { background: var(--bg-subtle); border-color: var(--border-strong); }
  .btn:active:not(:disabled) { transform: scale(0.96); }
  .btn:disabled { opacity: 0.55; cursor: not-allowed; }
  .btn-primary { background: var(--navy-main); border-color: var(--navy-main); color: #FFFFFF; }
  .btn-primary:hover:not(:disabled) { background: var(--navy-hover); border-color: var(--navy-hover); }
  .btn-accent { background: var(--orange-main); border-color: var(--orange-main); color: #FFFFFF; font-weight: 600; }
  .btn-accent:hover:not(:disabled) { background: var(--orange-hover); border-color: var(--orange-hover); }
  .btn-sm { height: 31px; padding: 0 13px; font-size: 12.5px; }

  /* Pill-Soft Form Inputs & Left-Aligned Checkboxes */
  .form-group { display: flex; flex-direction: column; gap: 6px; margin-bottom: 14px; }
  .form-row-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  .form-label { font-size: 13px; font-weight: 500; color: var(--navy-deep); }
  .input, .select, .textarea {
    width: 100%;
    border: 1px solid var(--border-strong);
    border-radius: 8px;
    padding: 10px 14px;
    background: var(--bg-surface);
    color: var(--navy-deep);
    font-size: 14px;
    transition: border-color 120ms ease, box-shadow 120ms ease;
  }
  .input:focus, .select:focus, .textarea:focus {
    outline: none;
    border-color: var(--navy-main);
    box-shadow: 0 0 0 3px rgba(6, 40, 66, 0.10);
  }
  .textarea { resize: vertical; line-height: 1.5; }

  .checkbox-stack { display: flex; flex-direction: column; gap: 10px; }
  .checkbox-row {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    justify-content: flex-start;
    font-size: 13.5px;
    color: var(--text-secondary);
    cursor: pointer;
    width: fit-content;
  }
  .checkbox-row input[type="checkbox"] {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--orange-main);
    flex: none;
  }

  /* Pill Segmented Controls & Tabs */
  .seg-group {
    display: inline-flex;
    background: var(--bg-subtle);
    border: 1px solid var(--border-hairline);
    border-radius: 999px;
    padding: 3px;
    gap: 3px;
  }
  .seg-btn {
    border: none;
    background: transparent;
    color: var(--text-secondary);
    font-family: var(--font-sans);
    font-size: 12.5px;
    font-weight: 500;
    padding: 6px 14px;
    border-radius: 999px;
    cursor: pointer;
    white-space: nowrap;
    transition: background-color 130ms ease, color 130ms ease;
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
    padding: 4px 10px;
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
  .badge-orange { background: var(--orange-main); color: #FFFFFF; }

  /* Tables */
  .table-wrap { width: 100%; overflow-x: auto; border: 1px solid var(--border-hairline); border-radius: 18px; background: var(--bg-surface); }
  table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
  th {
    text-align: left;
    padding: 12px 16px;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
    background: var(--bg-subtle);
    border-bottom: 1px solid var(--border-hairline);
    white-space: nowrap;
  }
  td { padding: 12px 16px; border-bottom: 1px solid var(--border-hairline); vertical-align: middle; }
  tr:last-child td { border-bottom: none; }
  tbody tr:hover td { background: #FAFBFD; }

  /* Audit Workspace Header & Pill Sub-Tabs */
  .ws-header {
    background: var(--bg-surface);
    border-bottom: 1px solid var(--border-hairline);
    padding: 16px 28px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
  }
  .ws-tabs {
    background: var(--bg-surface);
    border-bottom: 1px solid var(--border-hairline);
    padding: 10px 28px;
    display: flex;
    gap: 8px;
    overflow-x: auto;
  }
  .ws-tab {
    background: var(--bg-surface);
    border: 1px solid var(--border-hairline);
    border-radius: 999px;
    padding: 7px 15px;
    font-size: 13px;
    font-weight: 500;
    color: var(--text-secondary);
    cursor: pointer;
    white-space: nowrap;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    transition: background-color 130ms ease, color 130ms ease, border-color 130ms ease;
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
    border: 1px solid #FFD8B0;
    color: var(--orange-deep);
    padding: 12px 16px;
    border-radius: 16px;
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
    border-radius: 18px;
    padding: 28px 16px;
    display: flex;
    justify-content: center;
    overflow-x: auto;
  }
  .proof-iframe {
    width: 210mm;
    height: 605mm;
    border: none;
    background: #FFFFFF;
    box-shadow: 0 8px 28px rgba(6, 40, 66, 0.14);
    transform-origin: top center;
  }

  .fullscreen-overlay { position: fixed; inset: 0; background: rgba(3, 25, 43, 0.92); z-index: 100; display: flex; flex-direction: column; }
  .fullscreen-overlay[hidden] { display: none; }
  .fullscreen-bar { height: 56px; padding: 0 24px; background: var(--navy-deep); color: #FFFFFF; display: flex; justify-content: space-between; align-items: center; }
  .fullscreen-body { flex: 1; overflow: auto; padding: 24px; display: flex; justify-content: center; }

  dialog.modal {
    margin: auto;
    border: 1px solid var(--border-hairline);
    border-radius: 26px;
    padding: 24px;
    max-width: 460px;
    width: calc(100% - 32px);
    box-shadow: 0 24px 48px rgba(3, 25, 43, 0.20);
  }
  dialog.modal::backdrop {
    background: rgba(3, 25, 43, 0.45);
    backdrop-filter: blur(6px);
  }

  .toast {
    position: fixed;
    bottom: 20px;
    right: 20px;
    background: var(--navy-deep);
    color: #FFFFFF;
    padding: 11px 18px;
    border-radius: 999px;
    font-size: 13px;
    z-index: 120;
    box-shadow: 0 8px 24px rgba(3, 25, 43, 0.22);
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
    width: 11px;
    height: 11px;
    border-radius: 999px;
    border: 1px solid var(--border-strong);
    display: inline-block;
  }
  .screenshot-frame {
    border: 1px solid var(--border-hairline);
    border-radius: 18px;
    overflow: hidden;
    background: var(--bg-surface);
    cursor: zoom-in;
    transition: box-shadow 140ms ease;
  }
  .screenshot-frame:hover {
    box-shadow: 0 6px 18px rgba(6, 40, 66, 0.08);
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
    width: 40px;
    height: 38px;
    padding: 2px;
    border: 1px solid var(--border-strong);
    border-radius: 12px;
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
  .floating-job-pill {
    position: fixed;
    bottom: 20px;
    left: 20px;
    background: var(--navy-deep);
    color: #FFFFFF;
    padding: 9px 14px;
    border-radius: 10px;
    font-size: 12.5px;
    z-index: 115;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    box-shadow: 0 8px 24px rgba(3, 25, 42, 0.22);
  }
  .floating-job-pill[hidden] { display: none; }
  .floating-job-pill a { color: var(--orange-main); font-weight: 500; text-decoration: none; }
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

  @media (max-width: 960px) {
    .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .form-row-2 { grid-template-columns: 1fr; }
    .grid-2 { grid-template-columns: 1fr; }
    .kanban-board { grid-template-columns: 1fr; }
  }
  .grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
  .var-pill {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11.5px;
    padding: 4px 8px;
    border-radius: 999px;
    border: 1px solid var(--border-strong);
    background: var(--bg-subtle);
    color: var(--navy-deep);
    cursor: pointer;
  }
  .var-pill:hover { background: var(--orange-tint); border-color: var(--orange-main); }
  .kanban-board { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
  .kanban-col {
    background: var(--bg-subtle);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 12px;
    min-height: 180px;
  }
  .kanban-col-head { font-size: 13px; font-weight: 600; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center; }
  .kanban-card {
    background: var(--bg-surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 10px;
    margin-bottom: 8px;
  }
  .kpi-grid-v4 { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px; }
`;
