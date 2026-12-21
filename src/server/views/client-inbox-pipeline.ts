/**
 * Magnify Unified Inbox Triage (`#/inbox`) & Deals Pipeline + 11-Metric KPIs (`#/pipeline`).
 * U9: Notifications strip, 4 segmented feeds (Drafts Ready, Replies + classify + same-thread reply draft, High-Intent Microsite Activity, Bounces).
 * U10: 4-column Kanban + New Deal / Edit Deal dialogs + KPI window selector (7d/30d/90d/all) + 11 KPI cards + single #dlg-reset-kpis outside .kanban-board.
 */
export const DASHBOARD_INBOX_PIPELINE_JS = `
  let activeInboxTab = 'drafts';
  let activeKpiWindow = '30d';

  function formatMoneyCents(cents, currency) {
    const val = (Number(cents || 0) / 100).toFixed(0);
    const code = (currency || 'ZAR').toUpperCase();
    const sym = code === 'ZAR' ? 'R' : code === 'GBP' ? '£' : code === 'EUR' ? '€' : code === 'AUD' ? 'A$' : '$';
    return sym + Number(val).toLocaleString();
  }

  async function renderInboxView() {
    $('topbar-crumb').textContent = 'Magnify / Inbox Triage';
    $('app-view').innerHTML = '<div class="page-wrap"><div class="card">Loading inbox triage...</div></div>';

    const [inRes, nRes, lRes] = await Promise.all([
      fetch('/api/inbox').catch(() => null),
      fetch('/api/notifications').catch(() => null),
      fetch('/api/leads?limit=500').catch(() => null),
    ]);

    const inbox = inRes && inRes.ok ? await inRes.json() : { draftsReady: [], replies: [], bounces: [], events: [] };
    const notifications = nRes && nRes.ok ? ((await nRes.json()).notifications || []) : [];
    const leads = lRes && lRes.ok ? ((await lRes.json()).leads || []) : [];
    const leadById = new Map(leads.map((l) => [l.id, l]));

    const badge = $('nav-inbox-badge');
    if (badge) {
      badge.textContent = String(notifications.length);
      badge.hidden = notifications.length === 0;
    }

    const draftsReady = inbox.draftsReady || [];
    const replies = inbox.replies || [];
    const bounces = inbox.bounces || [];
    const highIntentEvents = (inbox.events || []).filter((ev) =>
      ['microsite_view', 'microsite_scroll_75', 'fix_snippet_copied', 'pdf_downloaded', 'cta_booking_clicked'].includes(ev.eventType)
    );

    const tabDefs = [
      ['drafts', 'Drafts Ready in Gmail', draftsReady.length],
      ['replies', 'Replies', replies.length],
      ['intent', 'High-Intent Microsite Activity', highIntentEvents.length],
      ['bounces', 'Bounces', bounces.length],
    ];

    function renderFeedBody() {
      if (activeInboxTab === 'drafts') {
        if (draftsReady.length === 0) {
          return '<div class="card"><p style="color:var(--text-muted);font-size:13.5px">No Gmail drafts waiting to be sent. Approve drafts in Campaigns &amp; Templates or Leads Sheet.</p></div>';
        }
        return '<div class="table-wrap"><table><thead><tr><th>Lead</th><th>Step</th><th>Subject</th><th>Drafted</th><th>Gmail Draft ID</th></tr></thead><tbody>' +
          draftsReady.map((d) => {
            const l = leadById.get(d.leadId);
            return '<tr>' +
              '<td class="mono">' + (l ? '<a class="gsheet-link" href="#/audits/' + encodeURIComponent(l.registrableDomain) + '">' + esc(l.registrableDomain) + '</a>' : esc(d.leadId)) + '</td>' +
              '<td class="num">Step ' + esc(d.stepOrder) + '</td>' +
              '<td>' + esc(d.renderedSubject) + '</td>' +
              '<td class="mono" style="font-size:12px">' + esc((d.draftCreatedAt || d.updatedAt || '').slice(0, 16).replace('T', ' ')) + '</td>' +
              '<td class="mono" style="font-size:12px">' + esc(d.gmailDraftId || 'Ready') + '</td>' +
            '</tr>';
          }).join('') +
        '</tbody></table></div>';
      }

      if (activeInboxTab === 'replies') {
        if (replies.length === 0) {
          return '<div class="card"><p style="color:var(--text-muted);font-size:13.5px">No replies detected yet. Run Sync Gmail in Campaigns &amp; Templates or Leads Sheet to poll Gmail threads.</p></div>';
        }
        const clsOptions = [
          ['positive', 'Positive'],
          ['info_request', 'Info Request'],
          ['objection', 'Objection'],
          ['not_now', 'Not Now'],
          ['negative', 'Negative'],
          ['unsubscribe', 'Unsubscribe'],
        ];
        return '<div style="display:flex;flex-direction:column;gap:12px">' +
          replies.map((r) => {
            const l = leadById.get(r.leadId);
            const domain = l ? l.registrableDomain : r.leadId;
            return '<article class="feed-card">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">' +
                '<div>' +
                  '<strong class="mono">' + esc(domain) + '</strong> ' +
                  '<span style="font-size:13px;color:var(--text-secondary)">— ' + esc(r.renderedSubject) + '</span>' +
                '</div>' +
                '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
                  '<span class="badge ' + (r.replyClassification === 'positive' || r.replyClassification === 'info_request' ? 'badge-pass' : 'badge-neutral') + '">' + esc(r.replyClassification || 'unclassified') + '</span>' +
                  '<span class="mono" style="font-size:12px;color:var(--text-muted)">' + esc((r.repliedAt || '').slice(0, 16).replace('T', ' ')) + '</span>' +
                '</div>' +
              '</div>' +
              (r.replySnippet ? '<p style="font-size:13px;color:var(--text-secondary);background:var(--bg-subtle);padding:8px 10px;border-radius:8px">' + esc(r.replySnippet) + '</p>' : '') +
              '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
                '<span style="font-size:12px;color:var(--text-muted);margin-right:4px">Classify:</span>' +
                clsOptions.map(([val, lbl]) =>
                  '<button type="button" class="btn btn-sm ' + (r.replyClassification === val ? 'btn-primary' : '') + '" data-classify-id="' + esc(r.id) + '" data-classify-val="' + val + '">' + esc(lbl) + '</button>'
                ).join('') +
              '</div>' +
              '<div class="reply-composer" style="border-top:1px solid var(--border-hairline);padding-top:10px">' +
                '<div style="font-size:12px;font-weight:500;margin-bottom:6px">Same-thread Gmail reply draft</div>' +
                '<textarea class="textarea" rows="3" id="reply-txt-' + esc(r.id) + '" placeholder="Write a direct reply draft in the existing Gmail thread..."></textarea>' +
                '<div style="display:flex;justify-content:flex-end;margin-top:8px">' +
                  '<button type="button" class="btn btn-sm btn-primary" data-send-reply-draft="' + esc(r.id) + '">Save Reply to Gmail Drafts</button>' +
                '</div>' +
              '</div>' +
            '</article>';
          }).join('') +
        '</div>';
      }

      if (activeInboxTab === 'intent') {
        if (highIntentEvents.length === 0) {
          return '<div class="card"><p style="color:var(--text-muted);font-size:13.5px">No first-party microsite activity recorded yet.</p></div>';
        }
        return '<div class="table-wrap"><table><thead><tr><th>Lead</th><th>Signal</th><th>Occurred</th><th>Microsite</th></tr></thead><tbody>' +
          highIntentEvents.map((ev) => {
            const l = leadById.get(ev.leadId);
            const sigCls = ev.eventType === 'cta_booking_clicked' || ev.eventType === 'fix_snippet_copied' ? 'badge-pass' : 'badge-warn';
            return '<tr>' +
              '<td class="mono">' + esc(l ? l.registrableDomain : ev.leadId) + '</td>' +
              '<td><span class="badge ' + sigCls + '">' + esc(ev.eventType.replace(/_/g, ' ')) + '</span></td>' +
              '<td class="mono" style="font-size:12px">' + esc((ev.occurredAt || '').slice(0, 16).replace('T', ' ')) + '</td>' +
              '<td>' + (l ? '<a class="gsheet-link" href="#/audits/' + encodeURIComponent(l.registrableDomain) + '">Open audit</a>' : '—') + '</td>' +
            '</tr>';
          }).join('') +
        '</tbody></table></div>';
      }

      if (bounces.length === 0) {
        return '<div class="card"><p style="color:var(--text-muted);font-size:13.5px">Zero bounces recorded. Deliverability is clean.</p></div>';
      }
      return '<div class="table-wrap"><table><thead><tr><th>Lead</th><th>Subject</th><th>Error / DSN</th><th>Updated</th></tr></thead><tbody>' +
        bounces.map((b) => {
          const l = leadById.get(b.leadId);
          return '<tr>' +
            '<td class="mono">' + esc(l ? l.registrableDomain : b.leadId) + '</td>' +
            '<td>' + esc(b.renderedSubject) + '</td>' +
            '<td style="font-size:12.5px;color:var(--fail-fg)">' + esc(b.errorMessage || 'Hard bounce detected') + '</td>' +
            '<td class="mono" style="font-size:12px">' + esc((b.updatedAt || '').slice(0, 16).replace('T', ' ')) + '</td>' +
          '</tr>';
        }).join('') +
      '</tbody></table></div>';
    }

    $('app-view').innerHTML =
      '<div class="page-wrap">' +
        '<div class="page-head">' +
          '<div>' +
            '<h1 class="page-title">Inbox Triage</h1>' +
            '<p class="page-sub">Review Gmail drafts ready to send, classify replies, compose same-thread responses, and watch high-intent microsite signals.</p>' +
          '</div>' +
          '<button type="button" class="btn btn-primary btn-sm" id="btn-inbox-sync">Sync Gmail Now</button>' +
        '</div>' +

        (notifications.length > 0
          ? '<section class="notif-strip" aria-label="Unread notifications">' +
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

        '<div class="seg-group" id="inbox-tabs" role="tablist" aria-label="Inbox feeds">' +
          tabDefs.map(([k, lbl, cnt]) =>
            '<button type="button" role="tab" aria-selected="' + (activeInboxTab === k ? 'true' : 'false') + '" class="seg-btn ' + (activeInboxTab === k ? 'active' : '') + '" data-inbox-tab="' + k + '">' +
              esc(lbl) + ' <span class="mono">(' + cnt + ')</span>' +
            '</button>'
          ).join('') +
        '</div>' +

        '<div id="inbox-feed-host">' + renderFeedBody() + '</div>' +
      '</div>';

    document.querySelectorAll('[data-inbox-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeInboxTab = btn.getAttribute('data-inbox-tab');
        document.querySelectorAll('[data-inbox-tab]').forEach((b) => {
          const isSel = b === btn;
          b.classList.toggle('active', isSel);
          b.setAttribute('aria-selected', isSel ? 'true' : 'false');
        });
        $('inbox-feed-host').innerHTML = renderFeedBody();
        bindInboxFeedActions();
      });
    });

    document.querySelectorAll('[data-mark-notif]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nid = btn.getAttribute('data-mark-notif');
        const res = await fetch('/api/notifications/' + encodeURIComponent(nid) + '/read', { method: 'POST' });
        if (res.ok) renderInboxView();
      });
    });

    $('btn-inbox-sync').addEventListener('click', async () => {
      showToast('Syncing Gmail inbox...');
      const res = await fetch('/api/outreach/tick', { method: 'POST' });
      if (res.ok) {
        showToast('Gmail inbox synced');
        renderInboxView();
      } else {
        showToast('Gmail sync failed');
      }
    });

    function bindInboxFeedActions() {
      document.querySelectorAll('[data-classify-id]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const emailId = btn.getAttribute('data-classify-id');
          const classification = btn.getAttribute('data-classify-val');
          const res = await fetch('/api/inbox/' + encodeURIComponent(emailId) + '/classify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ classification }),
          });
          if (res.ok) {
            showToast('Reply classified as ' + classification);
            renderInboxView();
          } else {
            showToast('Failed to classify reply');
          }
        });
      });

      document.querySelectorAll('[data-send-reply-draft]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const emailId = btn.getAttribute('data-send-reply-draft');
          const txtEl = $('reply-txt-' + emailId);
          const bodyText = txtEl ? txtEl.value.trim() : '';
          if (!bodyText) {
            showToast('Enter a reply message first');
            return;
          }
          const res = await fetch('/api/inbox/' + encodeURIComponent(emailId) + '/reply', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bodyText }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok) {
            showToast('Reply draft saved in Gmail');
            if (txtEl) txtEl.value = '';
          } else {
            showToast(data.error || 'Could not create reply draft');
          }
        });
      });
    }

    bindInboxFeedActions();
  }

  async function renderPipelineView() {
    $('topbar-crumb').textContent = 'Magnify / Pipeline & KPIs';
    $('app-view').innerHTML = '<div class="page-wrap"><div class="card">Loading pipeline &amp; KPIs...</div></div>';

    const [dealsRes, kpiRes, leadsRes] = await Promise.all([
      fetch('/api/deals').catch(() => null),
      fetch('/api/kpis?window=' + encodeURIComponent(activeKpiWindow)).catch(() => null),
      fetch('/api/leads?limit=500').catch(() => null),
    ]);
    const deals = dealsRes && dealsRes.ok ? ((await dealsRes.json()).deals || []) : [];
    const kpiData = kpiRes && kpiRes.ok ? await kpiRes.json() : { metrics: [], summary: {} };
    const metrics = kpiData.metrics || [];
    const leads = leadsRes && leadsRes.ok ? ((await leadsRes.json()).leads || []) : [];
    const leadById = new Map(leads.map((l) => [l.id, l]));

    const stages = [
      ['meeting_booked', 'Meeting Booked'],
      ['proposal_sent', 'Proposal Sent'],
      ['client_won', 'Client Won'],
      ['client_lost', 'Client Lost'],
    ];
    const windowOpts = [
      ['7d', '7 days'],
      ['30d', '30 days'],
      ['90d', '90 days'],
      ['all', 'All time'],
    ];

    $('app-view').innerHTML =
      '<div class="page-wrap">' +
        '<div class="page-head">' +
          '<div>' +
            '<h1 class="page-title">Deals Pipeline &amp; Solo-Agency KPIs</h1>' +
            '<p class="page-sub">Track deals from discovery call to signed retainer alongside first-party conversion and free-tier burn metrics.</p>' +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
            '<button type="button" class="btn btn-primary btn-sm" id="btn-new-deal-open">+ New Deal</button>' +
            '<button type="button" class="btn btn-sm btn-danger" id="btn-pipeline-reset">Reset All KPIs &amp; Metrics</button>' +
          '</div>' +
        '</div>' +

        '<div class="kanban-board">' +
          stages.map(([stageKey, stageLabel]) => {
            const colDeals = deals.filter((d) => d.stage === stageKey);
            return '<div class="kanban-col">' +
              '<div class="kanban-col-head"><span>' + esc(stageLabel) + '</span><span class="badge badge-neutral mono">' + colDeals.length + '</span></div>' +
              (colDeals.length === 0
                ? '<div style="font-size:12.5px;color:var(--text-muted);padding:8px 0">No deals</div>'
                : colDeals.map((d) => {
                    const l = leadById.get(d.leadId);
                    return '<div class="kanban-card">' +
                      '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px">' +
                        '<div style="font-weight:600;font-size:13.5px">' + esc(d.title) + '</div>' +
                        '<button type="button" class="gsheet-btn" data-edit-deal="' + esc(d.id) + '">Edit</button>' +
                      '</div>' +
                      (l ? '<div class="mono" style="font-size:11.5px;color:var(--text-muted)">' + esc(l.registrableDomain) + '</div>' : '') +
                      '<div class="mono" style="font-size:12px;color:var(--text-secondary);margin:4px 0">' +
                        formatMoneyCents(d.mrrValueCents, d.currency) + '/mo' +
                        (d.oneTimeValueCents ? ' · ' + formatMoneyCents(d.oneTimeValueCents, d.currency) + ' setup' : '') +
                      '</div>' +
                      '<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:6px">' +
                        stages.filter(([k]) => k !== stageKey).map(([k, lbl]) =>
                          '<button type="button" class="btn btn-sm" style="height:26px;font-size:11px;padding:0 7px" data-move-deal="' + esc(d.id) + '" data-stage="' + k + '">→ ' + esc(lbl.split(' ')[0]) + '</button>'
                        ).join('') +
                      '</div>' +
                    '</div>';
                  }).join('')) +
            '</div>';
          }).join('') +
        '</div>' +

        '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-top:6px">' +
          '<h2 style="font-size:16px;font-weight:600">11-Metric Solo-Agency KPIs</h2>' +
          '<div class="seg-group" id="kpi-window-group">' +
            windowOpts.map(([wk, wlbl]) =>
              '<button type="button" class="seg-btn ' + (activeKpiWindow === wk ? 'active' : '') + '" data-kpi-window="' + wk + '">' + esc(wlbl) + '</button>'
            ).join('') +
          '</div>' +
        '</div>' +

        '<div class="kpi-grid-v4">' +
          metrics.map((m) => {
            const relBadge = m.reliability === 'low_proxy_caveat'
              ? '<span class="badge badge-warn">Proxy caveat</span>'
              : m.reliability === 'high_first_party'
                ? '<span class="badge badge-pass">1st-party signal</span>'
                : '';
            return '<div class="card kpi-card-v4" style="padding:16px 18px">' +
              '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px;margin-bottom:6px">' +
                '<span style="font-size:12.5px;font-weight:600;color:var(--text-secondary)">' + esc(m.label) + '</span>' +
                '<span class="badge ' + (m.status === 'critical' ? 'badge-fail' : m.status === 'warning' ? 'badge-warn' : 'badge-pass') + '">' + esc(m.target) + '</span>' +
              '</div>' +
              '<div class="mono" style="font-size:22px;font-weight:600;font-variant-numeric:tabular-nums">' + esc(m.formatted) + '</div>' +
              (relBadge ? '<div style="margin-top:6px">' + relBadge + '</div>' : '') +
              '<div style="font-size:12px;color:var(--text-muted);margin-top:6px">' + esc(m.action) + '</div>' +
            '</div>';
          }).join('') +
        '</div>' +
      '</div>' +

      '<dialog id="dlg-new-deal" class="modal" aria-labelledby="dlg-new-deal-title">' +
        '<h1 id="dlg-new-deal-title" style="font-size:16px;font-weight:600;margin-bottom:12px">Create Pipeline Deal</h1>' +
        '<form id="frm-new-deal">' +
          '<div class="form-group"><label class="form-label" for="nd-lead">Lead</label>' +
            '<select class="select" id="nd-lead" required>' +
              (leads.length === 0
                ? '<option value="">No leads yet — add a lead first</option>'
                : leads.map((l) => '<option value="' + esc(l.id) + '">' + esc(l.companyName ? l.companyName + ' (' + l.registrableDomain + ')' : l.registrableDomain) + '</option>').join('')) +
            '</select>' +
          '</div>' +
          '<div class="form-group"><label class="form-label" for="nd-title">Deal title</label><input class="input" id="nd-title" placeholder="Monthly SEO &amp; CRO Retainer" required /></div>' +
          '<div class="form-row-3">' +
            '<div class="form-group"><label class="form-label" for="nd-mrr">MRR (major units)</label><input class="input num" type="number" min="0" id="nd-mrr" value="5000" /></div>' +
            '<div class="form-group"><label class="form-label" for="nd-onetime">One-time</label><input class="input num" type="number" min="0" id="nd-onetime" value="0" /></div>' +
            '<div class="form-group"><label class="form-label" for="nd-currency">Currency</label>' +
              '<select class="select" id="nd-currency"><option value="ZAR">ZAR</option><option value="USD">USD</option><option value="GBP">GBP</option><option value="EUR">EUR</option><option value="AUD">AUD</option></select>' +
            '</div>' +
          '</div>' +
          '<div class="form-group"><label class="form-label" for="nd-stage">Stage</label>' +
            '<select class="select" id="nd-stage">' +
              stages.map(([k, lbl]) => '<option value="' + k + '">' + esc(lbl) + '</option>').join('') +
            '</select>' +
          '</div>' +
          '<div style="display:flex;justify-content:flex-end;gap:10px">' +
            '<button type="button" class="btn btn-sm" id="btn-nd-cancel">Cancel</button>' +
            '<button type="submit" class="btn btn-primary btn-sm"' + (leads.length === 0 ? ' disabled' : '') + '>Create Deal</button>' +
          '</div>' +
        '</form>' +
      '</dialog>' +

      '<dialog id="dlg-edit-deal" class="modal" aria-labelledby="dlg-edit-deal-title">' +
        '<h1 id="dlg-edit-deal-title" style="font-size:16px;font-weight:600;margin-bottom:12px">Update Deal Value &amp; Stage</h1>' +
        '<form id="frm-edit-deal">' +
          '<div class="form-group"><label class="form-label" for="ed-deal-title">Title</label><input class="input" id="ed-deal-title" required /></div>' +
          '<div class="form-row-2">' +
            '<div class="form-group"><label class="form-label" for="ed-deal-mrr">MRR (major units)</label><input class="input num" type="number" min="0" id="ed-deal-mrr" /></div>' +
            '<div class="form-group"><label class="form-label" for="ed-deal-onetime">One-time (major units)</label><input class="input num" type="number" min="0" id="ed-deal-onetime" /></div>' +
          '</div>' +
          '<div class="form-group"><label class="form-label" for="ed-deal-stage">Stage</label>' +
            '<select class="select" id="ed-deal-stage">' +
              stages.map(([k, lbl]) => '<option value="' + k + '">' + esc(lbl) + '</option>').join('') +
            '</select>' +
          '</div>' +
          '<div style="display:flex;justify-content:flex-end;gap:10px">' +
            '<button type="button" class="btn btn-sm" id="btn-ed-deal-cancel">Cancel</button>' +
            '<button type="submit" class="btn btn-primary btn-sm">Save Deal</button>' +
          '</div>' +
        '</form>' +
      '</dialog>' +

      '<dialog id="dlg-reset-kpis" class="modal" aria-labelledby="dlg-reset-kpis-title">' +
        '<h1 id="dlg-reset-kpis-title" style="font-size:16px;font-weight:600;margin-bottom:8px">Reset all KPIs, metrics &amp; CRM data?</h1>' +
        '<p style="font-size:13.5px;color:var(--text-secondary);margin-bottom:18px">This permanently deletes all leads, contacts, deals, outreach events, saved audits, and resets the monthly SERP/API usage counter to 0. Your Agency Branding &amp; Gmail connection are kept.</p>' +
        '<div style="display:flex;justify-content:flex-end;gap:10px">' +
          '<button type="button" class="btn btn-sm" id="btn-reset-kpis-cancel" autofocus>Cancel</button>' +
          '<button type="button" class="btn btn-primary btn-sm" style="background:var(--fail-fg);border-color:var(--fail-fg)" id="btn-reset-kpis-confirm">Reset Everything</button>' +
        '</div>' +
      '</dialog>';

    $('btn-new-deal-open').addEventListener('click', () => $('dlg-new-deal').showModal());
    $('btn-nd-cancel').addEventListener('click', () => $('dlg-new-deal').close());
    $('frm-new-deal').addEventListener('submit', async (e) => {
      e.preventDefault();
      const leadId = $('nd-lead').value;
      if (!leadId) return;
      const res = await fetch('/api/deals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leadId,
          title: $('nd-title').value.trim(),
          mrrValueCents: Math.round((Number($('nd-mrr').value) || 0) * 100),
          oneTimeValueCents: Math.round((Number($('nd-onetime').value) || 0) * 100),
          currency: $('nd-currency').value || 'ZAR',
          stage: $('nd-stage').value || 'meeting_booked',
        }),
      });
      if (res.ok) {
        $('dlg-new-deal').close();
        showToast('Deal added to pipeline');
        renderPipelineView();
      } else {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'Could not create deal');
      }
    });

    let editingDealId = null;
    document.querySelectorAll('[data-edit-deal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const did = btn.getAttribute('data-edit-deal');
        const deal = deals.find((x) => x.id === did);
        if (!deal) return;
        editingDealId = did;
        $('ed-deal-title').value = deal.title || '';
        $('ed-deal-mrr').value = String(Math.round((deal.mrrValueCents || 0) / 100));
        $('ed-deal-onetime').value = String(Math.round((deal.oneTimeValueCents || 0) / 100));
        $('ed-deal-stage').value = deal.stage || 'meeting_booked';
        $('dlg-edit-deal').showModal();
      });
    });
    $('btn-ed-deal-cancel').addEventListener('click', () => $('dlg-edit-deal').close());
    $('frm-edit-deal').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!editingDealId) return;
      const res = await fetch('/api/deals/' + encodeURIComponent(editingDealId), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: $('ed-deal-title').value.trim(),
          mrrValueCents: Math.round((Number($('ed-deal-mrr').value) || 0) * 100),
          oneTimeValueCents: Math.round((Number($('ed-deal-onetime').value) || 0) * 100),
          stage: $('ed-deal-stage').value,
        }),
      });
      if (res.ok) {
        $('dlg-edit-deal').close();
        showToast('Deal updated');
        renderPipelineView();
      } else {
        showToast('Failed to update deal');
      }
    });

    document.querySelectorAll('[data-kpi-window]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeKpiWindow = btn.getAttribute('data-kpi-window');
        renderPipelineView();
      });
    });

    $('btn-pipeline-reset').addEventListener('click', () => $('dlg-reset-kpis').showModal());
    $('btn-reset-kpis-cancel').addEventListener('click', () => $('dlg-reset-kpis').close());
    $('btn-reset-kpis-confirm').addEventListener('click', async () => {
      const res = await fetch('/api/kpis/reset', { method: 'POST' });
      $('dlg-reset-kpis').close();
      if (res.ok) {
        showToast('All KPIs, metrics & CRM data reset to zero');
        if (typeof refreshSidebarAndStatus === 'function') await refreshSidebarAndStatus();
        renderPipelineView();
      } else {
        showToast('Reset failed');
      }
    });

    document.querySelectorAll('[data-move-deal]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const dealId = btn.getAttribute('data-move-deal');
        const stage = btn.getAttribute('data-stage');
        const res = await fetch('/api/deals/' + encodeURIComponent(dealId), {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ stage }),
        });
        if (res.ok) {
          showToast('Deal moved to ' + stage.replace(/_/g, ' '));
          renderPipelineView();
        }
      });
    });
  }
`;
