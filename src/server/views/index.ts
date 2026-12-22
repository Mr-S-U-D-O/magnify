/**
 * Composes the self-contained Magnify SPA dashboard HTML from modular
 * `styles.ts`, `layout.ts`, `client-audit-tabs.ts`, `client-outreach.ts`,
 * `client-sheet.ts`, and `client-app.ts` files.
 */
import { DASHBOARD_CLIENT_JS } from "./client-app.js";
import { DASHBOARD_AUDIT_TABS_JS } from "./client-audit-tabs.js";
import { DASHBOARD_OUTREACH_JS } from "./client-outreach.js";
import { DASHBOARD_SHEET_JS } from "./client-sheet.js";
import { DASHBOARD_LAYOUT_HTML } from "./layout.js";
import { DASHBOARD_CSS } from "./styles.js";

const CLIENT_CORE_JS = `
(() => {
  const $ = (id) => document.getElementById(id);
  let auditsCache = [];
  let systemStatus = null;
  let activeAudit = null;
  let activeWorkspaceTab = 'brief';
  let currentZoom = 1;
  let pendingDeleteId = null;

  const OUTREACH_VARS_CORE = [
    'first_name', 'company_name', 'domain', 'top_finding_1', 'lead_magnet_url', 'booking_link',
  ];
  const ALLOWED_VAR_SET = new Set([
    'first_name', 'company_name', 'domain', 'health_score',
    'archetype_label', 'top_finding_1', 'top_finding_evidence', 'top_competitor',
    'mobile_lcp', 'missing_pages_count', 'dmarc_status', 'revenue_leak_summary',
    'quick_win_fix', 'lead_magnet_url', 'booking_link', 'unsubscribe_url',
  ]);
  const BANNED_SLOP_WORDS = [
    'elevate', 'unlock', 'supercharge', 'seamless', 'leverage', 'robust',
    'comprehensive', 'bolster', 'transformative', 'game-changing', 'revolutionize',
    'magic', 'digital presence', 'immediate attention', 'deep dive', 'holistic',
    'actionable insights', 'ai-powered', 'cutting-edge', 'next-level', 'synergy',
    'delve', 'tapestry', 'beacon',
  ];

  function lintOutreachCopyClient(subject, body) {
    const sub = String(subject || '');
    const txt = String(body || '');
    const combined = sub + '\\n' + txt;
    const errors = [];
    const warnings = [];
    const unknown = [];

    const re = /\\{\\{\\s*([a-zA-Z0-9_]+)(?:\\s*\\|\\s*default\\s*:\\s*"[^"]*")?\\s*\\}\\}|\\{\\{#if\\s+([a-zA-Z0-9_]+)\\s*\\}\\}/g;
    let m;
    while ((m = re.exec(combined)) !== null) {
      const name = m[1] || m[2];
      if (name && !ALLOWED_VAR_SET.has(name)) unknown.push(name);
    }
    if (unknown.length > 0) {
      errors.push('Unknown token(s): ' + Array.from(new Set(unknown)).join(', '));
    }
    if (combined.includes('!')) {
      warnings.push('Remove exclamation marks for calm editorial outreach');
    }
    const lower = combined.toLowerCase();
    const hits = BANNED_SLOP_WORDS.filter((w) => lower.includes(w));
    if (hits.length > 0) {
      warnings.push('Banned AI slop word(s): ' + hits.join(', '));
    }
    const wordCount = txt.trim() ? txt.trim().split(/\\s+/).length : 0;
    if (wordCount > 150) {
      warnings.push('Body is ' + wordCount + ' words (recommended <= 150)');
    }
    return { valid: errors.length === 0, errors, warnings, wordCount };
  }

  function esc(s) {
    if (s == null) return '';
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => { el.hidden = true; }, 3500);
  }

  function scoreClass(s) {
    if (s >= 80) return 'badge-pass';
    if (s >= 55) return 'badge-warn';
    return 'badge-fail';
  }
  function dotClass(s) {
    if (s >= 80) return 'dot-pass';
    if (s >= 55) return 'dot-warn';
    return 'dot-fail';
  }

  if (localStorage.getItem('magnify_sidebar_collapsed') === '1') {
    document.body.classList.add('sidebar-collapsed');
  }
  $('btn-toggle-sidebar').addEventListener('click', () => {
    document.body.classList.toggle('sidebar-collapsed');
    localStorage.setItem(
      'magnify_sidebar_collapsed',
      document.body.classList.contains('sidebar-collapsed') ? '1' : '0'
    );
  });

  function askDeleteAudit(id) {
    pendingDeleteId = id;
    $('del-domain-label').textContent = id;
    $('dlg-delete').showModal();
  }
  $('btn-del-cancel').addEventListener('click', () => $('dlg-delete').close());
  $('btn-del-confirm').addEventListener('click', async () => {
    if (!pendingDeleteId) return;
    const id = pendingDeleteId;
    $('dlg-delete').close();
    const res = await fetch('/api/audits/' + encodeURIComponent(id), { method: 'DELETE' });
    if (res.ok) {
      showToast('Deleted audit: ' + id);
      await refreshSidebarAndStatus();
      if (location.hash.startsWith('#/audits/' + encodeURIComponent(id)) || location.hash === '#/audits/' + id) {
        location.hash = '#/sheet';
      } else {
        route();
      }
    } else {
      showToast('Failed to delete audit');
    }
  });

  function closeFullscreen() { $('fullscreen-overlay').hidden = true; }
  $('btn-fs-close').addEventListener('click', closeFullscreen);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('fullscreen-overlay').hidden) closeFullscreen();
  });

  async function refreshSidebarAndStatus() {
    const [aRes, sRes, nRes] = await Promise.all([
      fetch('/api/audits'),
      fetch('/api/system/status'),
      fetch('/api/notifications').catch(() => null),
    ]);
    const aJson = await aRes.json();
    auditsCache = aJson.audits || [];
    systemStatus = await sRes.json();

    if (nRes && nRes.ok) {
      const nJson = await nRes.json();
      const unread = (nJson.notifications || []).length;
      const badge = $('nav-inbox-badge');
      if (badge) {
        badge.textContent = String(unread);
        badge.hidden = unread === 0;
      }
    }

    const apiList = Object.values(systemStatus.apis || {});
    const activeCount = apiList.filter((x) => x.configured).length;
    const pill = $('topbar-api-pill');
    pill.textContent = activeCount + '/' + apiList.length + ' integrations ready';
    pill.className = 'badge ' + (activeCount === apiList.length ? 'badge-pass' : 'badge-warn');

    const usage = systemStatus.usage || {};
    const caps = systemStatus.usageCaps || { brightDataSerp: 5000 };
    const sq = $('sidebar-quota');
    if (sq) {
      sq.textContent = 'SERP ' + (usage.brightDataSerp || 0) + ' / ' + (caps.brightDataSerp || 5000).toLocaleString();
    }

    const recentUl = $('sidebar-recent');
    const currentHash = location.hash;
    recentUl.innerHTML = auditsCache.slice(0, 8).map((a) => {
      const href = '#/audits/' + encodeURIComponent(a.id);
      const isAct = currentHash === href || currentHash === '#/audits/' + a.id;
      const sc = a.v3Score != null ? a.v3Score : a.healthScore;
      return '<li><a href="' + href + '" class="recent-item ' + (isAct ? 'active' : '') + '"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(a.clientDisplayName || a.domain) + '</span><span class="recent-score"><span class="dot ' + dotClass(sc) + '"></span>' + sc + '</span></a></li>';
    }).join('');
  }
`;

export function renderDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Magnify — Digital Intelligence &amp; Outreach Command Center</title>
<style>${DASHBOARD_CSS}</style>
</head>
<body>
${DASHBOARD_LAYOUT_HTML}
<script>${CLIENT_CORE_JS}\n${DASHBOARD_AUDIT_TABS_JS}\n${DASHBOARD_OUTREACH_JS}\n${DASHBOARD_SHEET_JS}\n${DASHBOARD_CLIENT_JS}</script>
</body>
</html>`;
}
