/**
 * Magnify 2-Step Outreach Hub (`#/outreach`):
 * 1. `replies` — Replies & inbox (classification pills + same-thread Email 2 / reply draft)
 * 2. `drafts`  — Gmail drafts & microsite activity + bounces
 * 3. `kpis`    — Performance & KPIs (`GET /api/kpis`)
 */
export const DASHBOARD_OUTREACH_JS = `
  let activeOutreachTab = 'replies';

  async function renderOutreachView(initialTab) {
    if (initialTab && ['replies', 'drafts', 'kpis'].includes(initialTab)) {
      activeOutreachTab = initialTab;
    }
    $('topbar-crumb').textContent = 'Magnify / Outreach';
    $('app-view').innerHTML = '<div class="page-wrap"><div class="card">Loading outreach...</div></div>';

    const [inRes, nRes, gRes, opRes, lRes, kpiRes] = await Promise.all([
      apiFetch('/api/inbox').catch(() => null),
      apiFetch('/api/notifications').catch(() => null),
      apiFetch('/api/oauth/gmail/status').catch(() => null),
      apiFetch('/api/operator').catch(() => null),
      apiFetch('/api/leads?limit=200').catch(() => null),
      apiFetch('/api/kpis?window=30d').catch(() => null),
    ]);

    if ((inRes && inRes.status === 401) || (opRes && opRes.status === 401)) return;

    const inbox = inRes && inRes.ok ? await inRes.json() : { draftsReady: [], replies: [], bounces: [], events: [] };
    const notifications = nRes && nRes.ok ? ((await nRes.json()).notifications || []) : [];
    const conns = gRes && gRes.ok ? ((await gRes.json()).connections || []) : [];
    const operator = opRes && opRes.ok ? ((await opRes.json()).operator || {}) : {};
    const leads = lRes && lRes.ok ? ((await lRes.json()).leads || []) : [];
    const kpiReport = kpiRes && kpiRes.ok ? await kpiRes.json() : null;

    const leadById = new Map(leads.map((l) => [l.id, l]));
    const connectedConns = conns.filter((cn) => cn.status === 'connected' || cn.status === 'active');
    const primaryConn = connectedConns[0] || conns[0] || null;
    const dailyCap = Number(operator.dailySendCap || 25);
    const dailyUsed = primaryConn ? Number(primaryConn.dailySentCount || 0) : 0;

    const badge = $('nav-inbox-badge');
    if (badge) {
      badge.textContent = String(notifications.length);
      badge.hidden = notifications.length === 0;
    }

    const draftsReady = inbox.draftsReady || [];
    const replies = inbox.replies || [];
    const bounces = inbox.bounces || [];
    const activityEvents = (inbox.events || []).filter((ev) =>
      ['microsite_view', 'microsite_scroll_75', 'fix_snippet_copied', 'pdf_downloaded', 'cta_booking_clicked'].includes(ev.eventType)
    );

    const tabDefs = [
      ['replies', 'Replies & inbox', replies.length],
      ['drafts', 'Drafts & activity', draftsReady.length],
      ['kpis', 'Performance & KPIs', kpiReport && kpiReport.summary ? kpiReport.summary.sentCount : 0],
    ];

    function renderRepliesTab() {
      const clsOptions = [
        ['positive', 'Interested'],
        ['info_request', 'Needs info'],
        ['not_now', 'Not now'],
        ['negative', 'No'],
        ['unsubscribe', 'Unsubscribe'],
      ];
      return '<div style="display:flex;flex-direction:column;gap:14px">' +
        (replies.length === 0
          ? '<div class="card"><p style="color:var(--text-secondary);font-size:13.5px">No replies yet. Click <strong>Sync Gmail</strong> to check your inbox for new responses.</p></div>'
          : replies.map((r) => {
              const l = leadById.get(r.leadId);
              const domain = l ? l.registrableDomain : r.leadId;
              return '<article class="feed-card">' +
                '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">' +
                  '<div>' +
                    '<strong class="mono">' + esc(domain) + '</strong> ' +
                    '<span style="font-size:13px;color:var(--text-secondary)">— ' + esc(r.renderedSubject) + '</span>' +
                  '</div>' +
                  '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
                    '<span class="badge ' + (r.replyClassification === 'positive' || r.replyClassification === 'info_request' ? 'badge-pass' : 'badge-neutral') + '">' + esc(r.replyClassification || 'New reply') + '</span>' +
                    '<span class="mono" style="font-size:12px;color:var(--text-muted)">' + esc((r.repliedAt || '').slice(0, 16).replace('T', ' ')) + '</span>' +
                  '</div>' +
                '</div>' +
                (r.replySnippet ? '<p style="font-size:13px;color:var(--text-secondary);background:var(--bg-subtle);padding:8px 12px;border-radius:8px">' + esc(r.replySnippet) + '</p>' : '') +
                '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
                  '<span style="font-size:12px;color:var(--text-muted);margin-right:4px">Mark as:</span>' +
                  clsOptions.map(([val, lbl]) =>
                    '<button type="button" class="btn btn-sm ' + (r.replyClassification === val ? 'btn-primary' : '') + '" data-classify-id="' + esc(r.id) + '" data-classify-val="' + val + '">' + esc(lbl) + '</button>'
                  ).join('') +
                '</div>' +
                '<div class="reply-composer" style="border-top:1px solid var(--border-hairline);padding-top:12px">' +
                  '<div style="font-size:12px;font-weight:500;margin-bottom:6px">Write same-thread reply draft (saves to Gmail drafts)</div>' +
                  '<textarea class="textarea" rows="3" id="reply-txt-' + esc(r.id) + '" placeholder="Write your reply..."></textarea>' +
                  '<div style="display:flex;justify-content:flex-end;margin-top:8px">' +
                    '<button type="button" class="btn btn-sm btn-primary" data-send-reply-draft="' + esc(r.id) + '">Save to Gmail drafts</button>' +
                  '</div>' +
                '</div>' +
              '</article>';
            }).join('')) +
      '</div>';
    }

    function renderDraftsTab() {
      return '<div style="display:flex;flex-direction:column;gap:16px">' +
        (draftsReady.length === 0
          ? '<div class="card"><p style="color:var(--text-secondary);font-size:13.5px">No Gmail drafts waiting right now. Create Email 1 or Email 2 drafts from the <a href="#/sheet" class="gsheet-link">Leads</a> table.</p></div>'
          : '<div class="card" style="padding:0;overflow:hidden"><div class="table-wrap"><table><thead><tr><th>Lead</th><th>Step</th><th>Subject</th><th>Drafted</th></tr></thead><tbody>' +
              draftsReady.map((d) => {
                const l = leadById.get(d.leadId);
                const stepLbl = d.stepOrder === 2 ? 'Email 2 (Micropage)' : 'Email 1 (PDF brief)';
                return '<tr>' +
                  '<td class="mono">' + (l ? '<a class="gsheet-link" href="#/audits/' + encodeURIComponent(l.registrableDomain) + '">' + esc(l.registrableDomain) + '</a>' : esc(d.leadId)) + '</td>' +
                  '<td><span class="badge badge-neutral">' + esc(stepLbl) + '</span></td>' +
                  '<td>' + esc(d.renderedSubject) + '</td>' +
                  '<td class="mono" style="font-size:12px">' + esc((d.draftCreatedAt || d.updatedAt || '').slice(0, 16).replace('T', ' ')) + '</td>' +
                '</tr>';
              }).join('') +
            '</tbody></table></div></div>') +

        '<details class="card ws-collapse" open>' +
          '<summary>Micropage activity (' + activityEvents.length + ') &amp; bounces (' + bounces.length + ')</summary>' +
          '<div class="ws-collapse-body">' +
            (activityEvents.length
              ? '<div class="table-wrap" style="margin-bottom:16px"><table><thead><tr><th>Lead</th><th>Activity</th><th>When</th><th>Audit</th></tr></thead><tbody>' +
                  activityEvents.map((ev) => {
                    const l = leadById.get(ev.leadId);
                    return '<tr>' +
                      '<td class="mono">' + esc(l ? l.registrableDomain : ev.leadId) + '</td>' +
                      '<td><span class="badge badge-pass">' + esc(ev.eventType.replace(/_/g, ' ')) + '</span></td>' +
                      '<td class="mono" style="font-size:12px">' + esc((ev.occurredAt || '').slice(0, 16).replace('T', ' ')) + '</td>' +
                      '<td>' + (l ? '<a class="gsheet-link" href="#/audits/' + encodeURIComponent(l.registrableDomain) + '">Open</a>' : '—') + '</td>' +
                    '</tr>';
                  }).join('') +
                '</tbody></table></div>'
              : '<p style="font-size:13px;color:var(--text-secondary);margin-bottom:12px">No micropage views or downloads recorded yet.</p>') +
            (bounces.length
              ? '<div class="table-wrap"><table><thead><tr><th>Bounced lead</th><th>Subject</th><th>Reason</th></tr></thead><tbody>' +
                  bounces.map((b) => {
                    const l = leadById.get(b.leadId);
                    return '<tr><td class="mono">' + esc(l ? l.registrableDomain : b.leadId) + '</td><td>' + esc(b.renderedSubject) + '</td><td style="color:var(--fail-fg);font-size:12.5px">' + esc(b.errorMessage || 'Hard bounce') + '</td></tr>';
                  }).join('') +
                '</tbody></table></div>'
              : '<p style="font-size:13px;color:var(--text-secondary)">Zero bounced emails.</p>') +
          '</div>' +
        '</details>' +
      '</div>';
    }

    function renderKpisTab() {
      if (!kpiReport || !kpiReport.summary) {
        return '<div class="card"><p style="color:var(--text-secondary);font-size:13.5px">KPI telemetry is unavailable right now.</p></div>';
      }
      const sum = kpiReport.summary;
      const metrics = Array.isArray(kpiReport.metrics) ? kpiReport.metrics : [];
      const summaryCards = [
        ['Audits completed', String(sum.auditedCount ?? 0)],
        ['Emails sent', String(sum.sentCount ?? 0)],
        ['Replies', String(sum.replyCount ?? 0) + ' (' + String(sum.positiveReplyCount ?? 0) + ' positive)'],
        ['Meetings / Tally', String((sum.meetingsBooked ?? 0) + (sum.clientsWon ?? 0))],
      ];
      return '<div style="display:flex;flex-direction:column;gap:16px">' +
        '<div class="grid-2">' +
          summaryCards.map(([lbl, val]) =>
            '<div class="card" style="padding:16px">' +
              '<div style="font-size:12.5px;color:var(--text-secondary);margin-bottom:4px">' + esc(lbl) + '</div>' +
              '<div class="mono" style="font-size:22px;font-weight:600;color:var(--navy-deep)">' + esc(val) + '</div>' +
            '</div>'
          ).join('') +
        '</div>' +
        (metrics.length
          ? '<div class="card"><div class="table-wrap"><table><thead><tr><th>Metric</th><th>Value</th><th>Target</th><th>Status</th><th>Next action</th></tr></thead><tbody>' +
              metrics.map((m) => {
                const badgeCls = m.status === 'healthy' ? 'badge-pass' : (m.status === 'critical' ? 'badge-fail' : 'badge-warn');
                return '<tr>' +
                  '<td style="font-weight:600">' + esc(m.label) + '</td>' +
                  '<td class="mono">' + esc(m.formatted) + '</td>' +
                  '<td class="mono" style="font-size:12px;color:var(--text-secondary)">' + esc(m.target) + '</td>' +
                  '<td><span class="badge ' + badgeCls + '">' + esc(m.status) + '</span></td>' +
                  '<td style="font-size:12.5px;color:var(--text-secondary)">' + esc(m.action) + '</td>' +
                '</tr>';
              }).join('') +
            '</tbody></table></div></div>'
          : '') +
      '</div>';
    }

    function renderActiveTabBody() {
      if (activeOutreachTab === 'drafts') return renderDraftsTab();
      if (activeOutreachTab === 'kpis') return renderKpisTab();
      return renderRepliesTab();
    }

    $('app-view').innerHTML =
      '<div class="page-wrap">' +
        '<div class="page-head">' +
          '<div>' +
            '<h1 class="page-title">Outreach</h1>' +
            '<p class="page-sub">2-step drafts-only Gmail flow: Email 1 (2-page PDF) and Email 2 (same-thread micropage reply)</p>' +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
            '<span class="badge badge-neutral mono">' + dailyUsed + ' / ' + dailyCap + ' sent today</span>' +
            '<button type="button" class="btn btn-primary btn-sm" id="btn-outreach-tick">Sync Gmail</button>' +
          '</div>' +
        '</div>' +

        (notifications.length > 0
          ? '<section class="notif-strip" aria-label="New alerts">' +
              notifications.map((n) =>
                '<div class="notif-item">' +
                  '<div>' +
                    '<span class="badge badge-warn" style="margin-right:8px">' + esc(n.kind.replace(/_/g, ' ')) + '</span>' +
                    '<span style="font-size:13px">' + esc(n.message) + '</span>' +
                  '</div>' +
                  '<button type="button" class="btn btn-sm" data-mark-notif="' + esc(n.id) + '">Dismiss</button>' +
                '</div>'
              ).join('') +
            '</section>'
          : '') +

        '<div class="seg-group" id="outreach-tabs" role="tablist" aria-label="Outreach views" style="margin-bottom:16px">' +
          tabDefs.map(([k, lbl, cnt]) =>
            '<button type="button" role="tab" aria-selected="' + (activeOutreachTab === k ? 'true' : 'false') + '" class="seg-btn ' + (activeOutreachTab === k ? 'active' : '') + '" data-outreach-tab="' + k + '">' +
              esc(lbl) + ' <span class="mono">(' + cnt + ')</span>' +
            '</button>'
          ).join('') +
        '</div>' +

        '<div id="outreach-tab-host">' + renderActiveTabBody() + '</div>' +
      '</div>';

    document.querySelectorAll('[data-outreach-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeOutreachTab = btn.getAttribute('data-outreach-tab') || 'replies';
        document.querySelectorAll('[data-outreach-tab]').forEach((b) => {
          const isSel = b === btn;
          b.classList.toggle('active', isSel);
          b.setAttribute('aria-selected', isSel ? 'true' : 'false');
        });
        $('outreach-tab-host').innerHTML = renderActiveTabBody();
        bindOutreachTabEvents();
      });
    });

    document.querySelectorAll('[data-mark-notif]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nid = btn.getAttribute('data-mark-notif');
        const res = await apiFetch('/api/notifications/' + encodeURIComponent(nid) + '/read', { method: 'POST' });
        if (res.ok) renderOutreachView();
      });
    });

    $('btn-outreach-tick').addEventListener('click', async () => {
      const btn = $('btn-outreach-tick');
      if (btn) btn.disabled = true;
      showToast('Syncing Gmail...');
      try {
        const res = await apiFetch('/api/outreach/tick', { method: 'POST' });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          const repliesFound = data.sync && data.sync.repliesFound != null ? data.sync.repliesFound : 0;
          const sentConfirmed = data.sync && data.sync.sentConfirmed != null ? data.sync.sentConfirmed : 0;
          showToast('Synced · ' + sentConfirmed + ' sent, ' + repliesFound + ' new repl' + (repliesFound === 1 ? 'y' : 'ies'));
          renderOutreachView();
        } else {
          showToast(data.error || 'Gmail sync failed');
        }
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    function bindOutreachTabEvents() {
      document.querySelectorAll('[data-classify-id]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const emailId = btn.getAttribute('data-classify-id');
          const classification = btn.getAttribute('data-classify-val');
          btn.disabled = true;
          try {
            const res = await apiFetch('/api/inbox/' + encodeURIComponent(emailId) + '/classify', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ classification }),
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok) {
              showToast('Reply classification saved');
              renderOutreachView('replies');
            } else {
              showToast(data.error || 'Could not update reply');
            }
          } finally {
            btn.disabled = false;
          }
        });
      });

      document.querySelectorAll('[data-send-reply-draft]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const emailId = btn.getAttribute('data-send-reply-draft');
          const txtEl = $('reply-txt-' + emailId);
          const bodyText = txtEl ? txtEl.value.trim() : '';
          if (!bodyText) { showToast('Write a reply first'); return; }
          btn.disabled = true;
          try {
            const res = await apiFetch('/api/inbox/' + encodeURIComponent(emailId) + '/reply', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ bodyText }),
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok) {
              showToast('Reply saved to Gmail drafts');
              if (txtEl) txtEl.value = '';
            } else {
              showToast(data.error || 'Could not save reply draft');
            }
          } finally {
            btn.disabled = false;
          }
        });
      });
    }

    bindOutreachTabEvents();
  }
`;
