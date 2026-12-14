/**
 * Composes the self-contained Magnify V3.0 dashboard HTML from modular
 * `styles.ts`, `layout.ts`, `client-audit-tabs.ts`, and `client-app.ts` files.
 */
import { DASHBOARD_CLIENT_JS } from "./client-app.js";
import { DASHBOARD_AUDIT_TABS_JS } from "./client-audit-tabs.js";
import { DASHBOARD_INBOX_PIPELINE_JS } from "./client-inbox-pipeline.js";
import { DASHBOARD_OUTREACH_JS } from "./client-outreach.js";
import { DASHBOARD_LAYOUT_HTML } from "./layout.js";
import { DASHBOARD_CSS } from "./styles.js";

const CLIENT_CORE_JS = `
(() => {
  const $ = (id) => document.getElementById(id);
  let auditsCache = [];
  let systemStatus = null;
  let activeAudit = null;
  let activeWorkspaceTab = 'overview';
  let currentZoom = 1;
  let pendingDeleteId = null;

  function esc(s) {
    const d = document.createElement('div');
    d.textContent = s == null ? '' : String(s);
    return d.innerHTML;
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
        location.hash = '#/dashboard';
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
    const [aRes, sRes] = await Promise.all([
      fetch('/api/audits'),
      fetch('/api/system/status'),
    ]);
    const aJson = await aRes.json();
    auditsCache = aJson.audits || [];
    systemStatus = await sRes.json();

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
<script>${CLIENT_CORE_JS}\n${DASHBOARD_AUDIT_TABS_JS}\n${DASHBOARD_OUTREACH_JS}\n${DASHBOARD_INBOX_PIPELINE_JS}\n${DASHBOARD_CLIENT_JS}</script>
</body>
</html>`;
}
