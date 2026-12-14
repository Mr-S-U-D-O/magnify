/**
 * Magnify V4 Unified Inbox (`#/inbox`) & Pipeline / 11-Metric KPIs (`#/pipeline`).
 */
export const DASHBOARD_INBOX_PIPELINE_JS = `
  async function renderInboxView() {
    $('topbar-crumb').textContent = 'Magnify / Inbox & Triage';
    $('app-view').innerHTML = '<div class="page-wrap"><div class="card">Loading inbox triage feed...</div></div>';

    const res = await fetch('/api/inbox').catch(() => null);
    const data = res && res.ok ? await res.json() : { draftsReady: [], replies: [], bounces: [], events: [] };
    const draftsReady = data.draftsReady || [];
    const replies = data.replies || [];
    const bounces = data.bounces || [];
    const events = data.events || [];

    $('app-view').innerHTML =
      '<div class="page-wrap">' +
        '<div style="margin-bottom:20px">' +
          '<h1 class="page-title">Inbox &amp; Triage</h1>' +
          '<p class="page-sub">Gmail drafts waiting for your Send click, prospect replies, DSN bounces, and 1st-party microsite intent signals.</p>' +
        '</div>' +

        '<div class="grid-2" style="margin-bottom:20px">' +
          '<div class="card">' +
            '<div style="font-size:15px;font-weight:600;margin-bottom:10px">Gmail Drafts Ready to Send (' + draftsReady.length + ')</div>' +
            (draftsReady.length === 0
              ? '<div style="font-size:13px;color:var(--text-muted)">No pending Gmail drafts.</div>'
              : draftsReady.map((d) => '<div style="padding:8px 0;border-bottom:1px solid var(--border);font-size:13px"><strong>' + esc(d.renderedSubject) + '</strong><div style="color:var(--text-secondary);font-size:12px">Open Gmail Drafts to review &amp; click Send</div></div>').join('')) +
          '</div>' +

          '<div class="card">' +
            '<div style="font-size:15px;font-weight:600;margin-bottom:10px">Bounces &amp; 1st-Party Intent Events (' + (bounces.length + events.length) + ')</div>' +
            (bounces.length + events.length === 0
              ? '<div style="font-size:13px;color:var(--text-muted)">No bounces or microsite events recorded yet.</div>'
              : bounces.map((b) => '<div style="padding:6px 0;border-bottom:1px solid var(--border);font-size:12.5px;color:var(--fail-fg)">Bounce: ' + esc(b.renderedSubject) + '</div>').join('') +
                events.slice(0, 12).map((ev) => '<div style="padding:6px 0;border-bottom:1px solid var(--border);font-size:12.5px"><span class="badge badge-neutral">' + esc(ev.eventType) + '</span> <span style="color:var(--text-secondary)">' + esc(ev.occurredAt || '') + '</span></div>').join('')) +
          '</div>' +
        '</div>' +

        '<div class="card" id="inbox-triage-feed">' +
          '<div style="font-size:15px;font-weight:600;margin-bottom:10px">Prospect Replies (' + replies.length + ')</div>' +
          (replies.length === 0
            ? '<div style="font-size:13px;color:var(--text-muted)">No replies synced yet. Replies halt follow-ups automatically.</div>'
            : replies.map((r) =>
                '<div style="padding:12px 0;border-bottom:1px solid var(--border)">' +
                  '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
                    '<strong>' + esc(r.renderedSubject) + '</strong>' +
                    '<div style="display:flex;gap:6px">' +
                      '<button type="button" class="btn btn-sm" data-classify="' + esc(r.id) + '" data-cls="positive">Positive</button>' +
                      '<button type="button" class="btn btn-sm" data-classify="' + esc(r.id) + '" data-cls="not_now">Not Now</button>' +
                      '<button type="button" class="btn btn-sm" data-classify="' + esc(r.id) + '" data-cls="negative">Negative</button>' +
                    '</div>' +
                  '</div>' +
                  '<p style="font-size:13px;color:var(--text-secondary);margin:6px 0">' + esc(r.replySnippet || '') + '</p>' +
                  '<div style="display:flex;gap:8px;margin-top:8px">' +
                    '<input class="input" id="reply-draft-' + esc(r.id) + '" placeholder="Write same-thread Gmail reply draft..." style="flex:1" />' +
                    '<button type="button" class="btn btn-primary btn-sm" data-reply-draft="' + esc(r.id) + '">Create Reply Draft</button>' +
                  '</div>' +
                '</div>'
              ).join('')) +
        '</div>' +
      '</div>';

    document.querySelectorAll('[data-classify]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const emailId = btn.getAttribute('data-classify');
        const classification = btn.getAttribute('data-cls');
        const res = await fetch('/api/inbox/' + encodeURIComponent(emailId) + '/classify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ classification }),
        });
        if (res.ok) {
          showToast('Classified as ' + classification);
          renderInboxView();
        }
      });
    });

    document.querySelectorAll('[data-reply-draft]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const emailId = btn.getAttribute('data-reply-draft');
        const inputEl = $('reply-draft-' + emailId);
        const bodyText = inputEl ? inputEl.value.trim() : '';
        if (!bodyText) return;
        const res = await fetch('/api/inbox/' + encodeURIComponent(emailId) + '/reply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ bodyText }),
        });
        if (res.ok) {
          showToast('Reply draft saved to Gmail');
          inputEl.value = '';
        } else {
          showToast('Could not create Gmail draft');
        }
      });
    });
  }

  async function renderPipelineView() {
    $('topbar-crumb').textContent = 'Magnify / Pipeline & KPIs';
    $('app-view').innerHTML = '<div class="page-wrap"><div class="card">Loading pipeline &amp; KPIs...</div></div>';

    const [dealsRes, kpiRes] = await Promise.all([
      fetch('/api/deals').catch(() => null),
      fetch('/api/kpis?window=30d').catch(() => null),
    ]);
    const deals = dealsRes && dealsRes.ok ? ((await dealsRes.json()).deals || []) : [];
    const kpiData = kpiRes && kpiRes.ok ? await kpiRes.json() : { metrics: [], summary: {} };
    const metrics = kpiData.metrics || [];

    const stages = [
      ['meeting_booked', 'Meeting Booked'],
      ['proposal_sent', 'Proposal Sent'],
      ['client_won', 'Client Won'],
      ['client_lost', 'Client Lost'],
    ];

    $('app-view').innerHTML =
      '<div class="page-wrap">' +
        '<div style="margin-bottom:20px">' +
          '<h1 class="page-title">Deals Pipeline &amp; 11-Metric Solo-Agency KPIs</h1>' +
          '<p class="page-sub">Track deals from discovery call to signed retainer alongside 1st-party conversion and free-tier burn metrics.</p>' +
        '</div>' +

        '<div class="kanban-board" style="margin-bottom:24px">' +
          stages.map(([stageKey, stageLabel]) => {
            const colDeals = deals.filter((d) => d.stage === stageKey);
            return '<div class="kanban-col">' +
              '<div class="kanban-col-head">' + esc(stageLabel) + ' <span class="badge badge-neutral">' + colDeals.length + '</span></div>' +
              (colDeals.length === 0
                ? '<div style="font-size:12.5px;color:var(--text-muted);padding:8px 0">No deals</div>'
                : colDeals.map((d) =>
                    '<div class="kanban-card">' +
                      '<div style="font-weight:600;font-size:13.5px">' + esc(d.title) + '</div>' +
                      '<div class="mono" style="font-size:12px;color:var(--text-secondary);margin:4px 0">$' + ((d.mrrValueCents || 0) / 100).toFixed(0) + '/mo</div>' +
                      '<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:6px">' +
                        stages.filter(([k]) => k !== stageKey).map(([k, l]) =>
                          '<button type="button" class="btn btn-sm" style="font-size:11px;padding:2px 6px" data-move-deal="' + esc(d.id) + '" data-stage="' + k + '">→ ' + esc(l.split(' ')[0]) + '</button>'
                        ).join('') +
                      '</div>' +
                    '</div>'
                  ).join('')) +
            '</div>';
          }).join('') +
        '</div>' +

        '<div style="font-size:15px;font-weight:600;margin-bottom:12px">11-Metric Solo-Agency KPIs (30d)</div>' +
        '<div class="kpi-grid-v4">' +
          metrics.map((m) =>
            '<div class="card kpi-card-v4">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:6px">' +
                '<span style="font-size:12.5px;font-weight:600;color:var(--text-secondary)">' + esc(m.label) + '</span>' +
                '<span class="badge ' + (m.status === 'critical' ? 'badge-fail' : m.status === 'warning' ? 'badge-warn' : 'badge-pass') + '">' + esc(m.target) + '</span>' +
              '</div>' +
              '<div class="mono" style="font-size:22px;font-weight:600;font-variant-numeric:tabular-nums">' + esc(m.formatted) + '</div>' +
              '<div style="font-size:12px;color:var(--text-muted);margin-top:6px">' + esc(m.action) + '</div>' +
            '</div>'
          ).join('') +
        '</div>' +
      '</div>';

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
          showToast('Deal moved to ' + stage);
          renderPipelineView();
        }
      });
    });
  }
`;
