/**
 * Magnify V4 Outreach & Sequences View (`#/outreach`).
 * Campaign & Sequence Builder, 16-variable picker, live anti-slop linter,
 * opt-in open-tracking toggle, and Gmail Draft approval queue.
 */
export const DASHBOARD_OUTREACH_JS = `
  const OUTREACH_VARS = [
    'first_name', 'company_name', 'domain', 'health_score',
    'archetype_label', 'top_finding_1', 'top_finding_evidence', 'top_competitor',
    'mobile_lcp', 'missing_pages_count', 'dmarc_status', 'revenue_leak_summary',
    'quick_win_fix', 'lead_magnet_url', 'booking_link', 'unsubscribe_url'
  ];
  const CLIENT_SLOP_RE = /\\b(elevate|unlock|supercharge|seamless|leverage|robust|comprehensive|bolster|transformative|game-changing|revolutionize|magic|digital presence|immediate attention|deep dive|holistic|actionable insights|AI-powered|cutting-edge|next-level|synergy|delve|tapestry|beacon)\\b/gi;

  async function renderOutreachView() {
    $('topbar-crumb').textContent = 'Magnify / Outreach & Sequences';
    $('app-view').innerHTML = '<div class="page-wrap"><div class="card">Loading outreach workspace...</div></div>';

    const [tplRes, campRes, qRes] = await Promise.all([
      fetch('/api/templates').catch(() => null),
      fetch('/api/campaigns').catch(() => null),
      fetch('/api/outreach/queue').catch(() => null),
    ]);
    const templates = tplRes && tplRes.ok ? ((await tplRes.json()).templates || []) : [];
    const campaigns = campRes && campRes.ok ? ((await campRes.json()).campaigns || []) : [];
    const queue = qRes && qRes.ok ? ((await qRes.json()).queue || []) : [];

    $('app-view').innerHTML =
      '<div class="page-wrap">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;flex-wrap:wrap;gap:12px">' +
          '<div>' +
            '<h1 class="page-title">Outreach &amp; Sequences</h1>' +
            '<p class="page-sub">Drafts-only Gmail workflow — Magnify prepares drafts and tracks opens/replies only after you click Send in Gmail.</p>' +
          '</div>' +
          '<button type="button" class="btn btn-primary btn-sm" id="btn-run-outreach-tick">Sync Inbox &amp; Create Due Drafts</button>' +
        '</div>' +

        '<div class="grid-2" style="margin-bottom:20px">' +
          '<div class="card">' +
            '<div style="font-size:15px;font-weight:600;margin-bottom:10px">Template Composer &amp; Live Linter</div>' +
            '<div style="display:grid;gap:10px">' +
              '<input class="input" id="outreach-tpl-name" placeholder="Template name (e.g. Dental Opener)" />' +
              '<input class="input" id="outreach-subj-input" placeholder="Subject: Quick note on {{domain}}" />' +
              '<div style="display:flex;flex-wrap:wrap;gap:6px" id="outreach-var-picker">' +
                OUTREACH_VARS.map((v) => '<button type="button" class="var-pill" data-insert-var="{{' + v + '}}">{{' + v + '}}</button>').join('') +
              '</div>' +
              '<textarea class="textarea" id="outreach-body-input" rows="6" placeholder="Hi {{first_name | default:&quot;there&quot;}}, noticed {{top_finding_1}} on {{domain}}..."></textarea>' +
              '<div id="outreach-lint-feedback" style="font-size:12.5px;color:var(--text-secondary);padding:8px 10px;background:var(--bg-subtle);border-radius:8px">Word count: 0 | Ready</div>' +
              '<label style="display:flex;align-items:center;gap:8px;font-size:13px">' +
                '<input type="checkbox" id="outreach-track-opens" />' +
                '<span>Include 1x1 tracking pixel (opt-in; Apple MPP &amp; Gmail proxies may pre-fetch)</span>' +
              '</label>' +
              '<button type="button" class="btn btn-primary btn-sm" id="btn-save-template">Save Template</button>' +
            '</div>' +
          '</div>' +

          '<div class="card">' +
            '<div style="font-size:15px;font-weight:600;margin-bottom:10px">Active Campaigns (' + campaigns.length + ') &amp; Draft Queue (' + queue.length + ')</div>' +
            '<div style="margin-bottom:14px">' +
              (campaigns.length === 0
                ? '<div style="font-size:13px;color:var(--text-muted)">No campaigns yet. Save a template and create a campaign via the API or lead enrollment.</div>'
                : campaigns.map((c) => '<div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border);font-size:13px"><strong>' + esc(c.name) + '</strong><span class="badge badge-neutral">' + esc(c.status) + ' · ' + c.dailyLimit + '/day</span></div>').join('')) +
            '</div>' +
            '<div style="font-size:13.5px;font-weight:600;margin:12px 0 8px">Saved Templates (' + templates.length + ')</div>' +
            '<div style="max-height:180px;overflow:auto">' +
              (templates.length === 0
                ? '<div style="font-size:13px;color:var(--text-muted)">No saved templates yet.</div>'
                : templates.map((t) => '<div style="padding:6px 0;border-bottom:1px solid var(--border);font-size:12.5px"><strong>' + esc(t.name) + '</strong> — <span style="color:var(--text-secondary)">' + esc(t.subjectTemplate) + '</span></div>').join('')) +
            '</div>' +
          '</div>' +
        '</div>' +

        '<div class="card">' +
          '<div style="font-size:15px;font-weight:600;margin-bottom:10px">Pending Approval &amp; Gmail Drafts Queue</div>' +
          (queue.length === 0
            ? '<div style="font-size:13px;color:var(--text-muted)">Queue is empty. Approve a reviewed audit to schedule drafts.</div>'
            : '<table class="table"><thead><tr><th>Step</th><th>Subject</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
              queue.map((q) => '<tr><td>Step ' + q.stepOrder + '</td><td>' + esc(q.renderedSubject) + '</td><td><span class="badge badge-neutral">' + esc(q.status) + '</span></td><td>' +
                (q.status === 'pending_approval' ? '<button type="button" class="btn btn-sm" data-approve-email="' + esc(q.id) + '">Approve Draft</button>' : '<span class="mono" style="font-size:12px">' + esc(q.gmailDraftId || '—') + '</span>') +
              '</td></tr>').join('') +
            '</tbody></table>') +
        '</div>' +
      '</div>';

    const bodyEl = $('outreach-body-input');
    const lintEl = $('outreach-lint-feedback');
    function updateLint() {
      const text = bodyEl.value || '';
      const words = text.trim() ? text.trim().split(/\\s+/).length : 0;
      const slopMatches = Array.from(new Set((text.match(CLIENT_SLOP_RE) || []).map((x) => x.toLowerCase())));
      const hasBang = text.includes('!');
      const flags = [];
      if (slopMatches.length > 0) flags.push('Slop words detected: ' + slopMatches.join(', '));
      if (hasBang) flags.push('Avoid exclamation marks');
      if (words > 150) flags.push('Over 150 words (' + words + ')');
      lintEl.textContent = 'Word count: ' + words + (flags.length ? ' | ' + flags.join(' · ') : ' | Clean peer tone');
      lintEl.style.color = flags.length ? 'var(--fail-fg)' : 'var(--pass-fg)';
    }
    bodyEl.addEventListener('input', updateLint);

    document.querySelectorAll('[data-insert-var]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const v = btn.getAttribute('data-insert-var');
        bodyEl.value = (bodyEl.value || '') + (bodyEl.value && !bodyEl.value.endsWith(' ') ? ' ' : '') + v;
        updateLint();
        bodyEl.focus();
      });
    });

    $('btn-save-template').addEventListener('click', async () => {
      const name = $('outreach-tpl-name').value.trim();
      const subjectTemplate = $('outreach-subj-input').value.trim();
      const bodyTextTemplate = bodyEl.value.trim();
      const includeTrackingPixel = $('outreach-track-opens').checked;
      if (!name || !subjectTemplate || !bodyTextTemplate) {
        showToast('Name, subject, and body are required');
        return;
      }
      const res = await fetch('/api/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, subjectTemplate, bodyTextTemplate, includeTrackingPixel }),
      });
      if (res.ok) {
        showToast('Template saved');
        renderOutreachView();
      } else {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'Failed to save template');
      }
    });

    $('btn-run-outreach-tick').addEventListener('click', async () => {
      showToast('Running Gmail sync & draft tick...');
      const res = await fetch('/api/outreach/tick', { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        showToast('Sync complete: ' + (data.draft ? data.draft.draftsCreated : 0) + ' draft(s) created');
        renderOutreachView();
      } else {
        showToast('Tick completed (configure Gmail OAuth in Settings to sync live)');
      }
    });

    document.querySelectorAll('[data-approve-email]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const eid = btn.getAttribute('data-approve-email');
        const res = await fetch('/api/outreach/' + encodeURIComponent(eid) + '/approve', { method: 'POST' });
        if (res.ok) {
          showToast('Approved for Gmail drafting');
          renderOutreachView();
        }
      });
    });
  }
`;
