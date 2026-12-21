/**
 * Magnify Outreach (`#/outreach`) — 3 plain-English tabs:
 * 1. `drafts`  — Gmail drafts waiting to be sent + approve/skip queue
 * 2. `replies` — Prospect replies (with simple 1-click reply draft) + collapsible microsite activity & bounces
 * 3. `copy`    — Simple Email 1 & Follow-up template editor + collapsible sequence toggle
 */
export const DASHBOARD_OUTREACH_JS = `
  let activeOutreachTab = 'drafts';

  async function renderOutreachView(initialTab) {
    if (initialTab && ['drafts', 'replies', 'copy'].includes(initialTab)) {
      activeOutreachTab = initialTab;
    }
    $('topbar-crumb').textContent = 'Magnify / Outreach';
    $('app-view').innerHTML = '<div class="page-wrap"><div class="card">Loading outreach...</div></div>';

    const [qRes, inRes, nRes, cRes, tRes, gRes, opRes, lRes] = await Promise.all([
      fetch('/api/outreach/queue').catch(() => null),
      fetch('/api/inbox').catch(() => null),
      fetch('/api/notifications').catch(() => null),
      fetch('/api/campaigns').catch(() => null),
      fetch('/api/templates').catch(() => null),
      fetch('/api/oauth/gmail/status').catch(() => null),
      fetch('/api/operator').catch(() => null),
      fetch('/api/leads?limit=500').catch(() => null),
    ]);

    const queue = qRes && qRes.ok ? ((await qRes.json()).queue || []) : [];
    const inbox = inRes && inRes.ok ? await inRes.json() : { draftsReady: [], replies: [], bounces: [], events: [] };
    const notifications = nRes && nRes.ok ? ((await nRes.json()).notifications || []) : [];
    const campaigns = cRes && cRes.ok ? ((await cRes.json()).campaigns || []) : [];
    const templates = tRes && tRes.ok ? ((await tRes.json()).templates || []) : [];
    const conns = gRes && gRes.ok ? ((await gRes.json()).connections || []) : [];
    const operator = opRes && opRes.ok ? ((await opRes.json()).operator || {}) : {};
    const leads = lRes && lRes.ok ? ((await lRes.json()).leads || []) : [];

    const leadById = new Map(leads.map((l) => [l.id, l]));
    const connectedConns = conns.filter((cn) => cn.status === 'connected');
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

    const draftCount = queue.length || draftsReady.length;
    const tabDefs = [
      ['drafts', 'Drafts', draftCount],
      ['replies', 'Replies', replies.length],
      ['copy', 'Email copy', templates.length],
    ];

    let editingTemplateId = templates[0] ? templates[0].id : null;

    function renderDraftsTab() {
      if (queue.length === 0 && draftsReady.length === 0) {
        return '<div class="card"><p style="color:var(--text-secondary);font-size:13.5px">No drafts waiting right now. Create a draft from the <a href="#/sheet" class="gsheet-link">Leads</a> table or click <strong>Sync Gmail</strong> above.</p></div>';
      }
      if (queue.length > 0) {
        return '<div class="card" style="padding:0;overflow:hidden"><div class="table-wrap"><table><thead><tr><th>Lead</th><th>Step</th><th>Status</th><th>Subject</th><th>Scheduled</th><th>Actions</th></tr></thead><tbody>' +
          queue.map((item) => {
            const l = leadById.get(item.leadId);
            const stCls = item.status === 'draft_created' ? 'badge-pass' : (item.status === 'drafting' ? 'badge-warn' : 'badge-neutral');
            const stLabel = item.status === 'draft_created' ? 'In Gmail Drafts' : (item.status === 'pending_approval' ? 'Needs approval' : item.status.replace(/_/g, ' '));
            return '<tr>' +
              '<td class="mono">' + (l ? '<a class="gsheet-link" href="#/audits/' + encodeURIComponent(l.registrableDomain) + '">' + esc(l.registrableDomain) + '</a>' : esc(item.leadId)) + '</td>' +
              '<td class="num">Step ' + esc(item.stepOrder) + '</td>' +
              '<td><span class="badge ' + stCls + '">' + esc(stLabel) + '</span></td>' +
              '<td style="max-width:340px">' + esc(item.renderedSubject) + '</td>' +
              '<td class="mono" style="font-size:12px">' + (item.scheduledFor ? esc(item.scheduledFor.slice(0, 16).replace('T', ' ')) : 'After prev') + '</td>' +
              '<td style="white-space:nowrap">' +
                (item.status === 'pending_approval'
                  ? '<button type="button" class="btn btn-sm btn-primary" data-q-approve="' + esc(item.id) + '">Approve</button> '
                  : '') +
                (item.status !== 'draft_created'
                  ? '<button type="button" class="btn btn-sm" data-q-skip="' + esc(item.id) + '">Skip</button>'
                  : '<span class="badge badge-pass">Ready in Gmail</span>') +
              '</td>' +
            '</tr>';
          }).join('') +
        '</tbody></table></div></div>';
      }
      return '<div class="card" style="padding:0;overflow:hidden"><div class="table-wrap"><table><thead><tr><th>Lead</th><th>Step</th><th>Subject</th><th>Drafted</th></tr></thead><tbody>' +
        draftsReady.map((d) => {
          const l = leadById.get(d.leadId);
          return '<tr>' +
            '<td class="mono">' + (l ? '<a class="gsheet-link" href="#/audits/' + encodeURIComponent(l.registrableDomain) + '">' + esc(l.registrableDomain) + '</a>' : esc(d.leadId)) + '</td>' +
            '<td class="num">Step ' + esc(d.stepOrder) + '</td>' +
            '<td>' + esc(d.renderedSubject) + '</td>' +
            '<td class="mono" style="font-size:12px">' + esc((d.draftCreatedAt || d.updatedAt || '').slice(0, 16).replace('T', ' ')) + '</td>' +
          '</tr>';
        }).join('') +
      '</tbody></table></div></div>';
    }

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
                (r.replySnippet ? '<p style="font-size:13px;color:var(--text-secondary);background:var(--bg-subtle);padding:8px 10px;border-radius:8px">' + esc(r.replySnippet) + '</p>' : '') +
                '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
                  '<span style="font-size:12px;color:var(--text-muted);margin-right:4px">Mark as:</span>' +
                  clsOptions.map(([val, lbl]) =>
                    '<button type="button" class="btn btn-sm ' + (r.replyClassification === val ? 'btn-primary' : '') + '" data-classify-id="' + esc(r.id) + '" data-classify-val="' + val + '">' + esc(lbl) + '</button>'
                  ).join('') +
                '</div>' +
                '<div class="reply-composer" style="border-top:1px solid var(--border-hairline);padding-top:10px">' +
                  '<div style="font-size:12px;font-weight:500;margin-bottom:6px">Write reply draft (saves to Gmail Drafts)</div>' +
                  '<textarea class="textarea" rows="3" id="reply-txt-' + esc(r.id) + '" placeholder="Write your reply..."></textarea>' +
                  '<div style="display:flex;justify-content:flex-end;margin-top:8px">' +
                    '<button type="button" class="btn btn-sm btn-primary" data-send-reply-draft="' + esc(r.id) + '">Save to Gmail Drafts</button>' +
                  '</div>' +
                '</div>' +
              '</article>';
            }).join('')) +

        '<details class="card ws-collapse">' +
          '<summary>Microsite activity (' + activityEvents.length + ') &amp; bounces (' + bounces.length + ')</summary>' +
          '<div class="ws-collapse-body">' +
            (activityEvents.length
              ? '<div class="table-wrap" style="margin-bottom:14px"><table><thead><tr><th>Lead</th><th>Activity</th><th>When</th><th>Audit</th></tr></thead><tbody>' +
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
              : '<p style="font-size:13px;color:var(--text-secondary);margin-bottom:10px">No microsite views or downloads recorded yet.</p>') +
            (bounces.length
              ? '<div class="table-wrap"><table><thead><tr><th>Bounced Lead</th><th>Subject</th><th>Reason</th></tr></thead><tbody>' +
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

    function renderCopyTab() {
      const firstTpl = templates.find((x) => x.id === editingTemplateId) || templates[0] || null;
      return '<div style="display:flex;flex-direction:column;gap:14px">' +
        '<div class="card">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px">' +
            '<div>' +
              '<h2 style="font-size:16px">Email 1 &amp; Follow-up Copy</h2>' +
              '<p style="font-size:13px;color:var(--text-secondary)">Edit the emails Magnify drafts for your leads.</p>' +
            '</div>' +
            '<button type="button" class="btn btn-sm" id="btn-tpl-reset-form">+ New email step</button>' +
          '</div>' +
          '<div class="grid-2" style="align-items:start">' +
            '<div class="table-wrap"><table><thead><tr><th>Step</th><th>Actions</th></tr></thead><tbody>' +
              (templates.length === 0
                ? '<tr><td colspan="2" style="color:var(--text-muted)">No email templates yet.</td></tr>'
                : templates.map((t) =>
                    '<tr>' +
                      '<td>' +
                        '<div style="font-weight:600;font-size:13px">' + esc(t.name) + '</div>' +
                        '<div style="font-size:12px;color:var(--text-secondary);margin-top:2px">' + esc(t.subjectTemplate) + '</div>' +
                      '</td>' +
                      '<td style="white-space:nowrap">' +
                        '<button type="button" class="btn btn-sm" data-tpl-edit="' + esc(t.id) + '">Edit</button> ' +
                        '<button type="button" class="btn btn-sm btn-danger" data-tpl-del="' + esc(t.id) + '">Delete</button>' +
                      '</td>' +
                    '</tr>'
                  ).join('')) +
            '</tbody></table></div>' +
            '<form id="frm-template" style="background:var(--bg-subtle);border:1px solid var(--border-hairline);border-radius:12px;padding:16px">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">' +
                '<strong id="tpl-form-heading" style="font-size:14px">' + (firstTpl ? 'Edit email step' : 'New email step') + '</strong>' +
                '<span class="mono" id="tpl-word-count" style="font-size:12px;color:var(--text-secondary)">0 words</span>' +
              '</div>' +
              '<div class="form-group"><label class="form-label" for="tpl-name">Label</label><input class="input" id="tpl-name" value="' + esc(firstTpl ? firstTpl.name : '') + '" placeholder="Email 1 — 2-Page Dossier" required /></div>' +
              '<div class="form-group"><label class="form-label" for="tpl-subject">Subject</label><input class="input" id="tpl-subject" value="' + esc(firstTpl ? firstTpl.subjectTemplate : '') + '" placeholder="{{domain}} — quick note on {{top_finding_1}}" required /></div>' +
              '<div class="form-group"><label class="form-label" for="tpl-body">Body</label><textarea class="textarea" id="tpl-body" rows="6" placeholder="Hi {{first_name | default:&quot;there&quot;}},..." required>' + esc(firstTpl ? firstTpl.bodyTextTemplate : '') + '</textarea></div>' +
              '<details style="margin-bottom:12px">' +
                '<summary style="font-size:12px;color:var(--text-secondary);cursor:pointer">Insert lead fields (optional)</summary>' +
                '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px" id="tpl-var-pills">' +
                  OUTREACH_VARS_CORE.map((v) => '<button type="button" class="var-pill" data-insert-var="' + v + '">{{' + v + '}}</button>').join('') +
                '</div>' +
              '</details>' +
              '<div id="tpl-linter-out" style="font-size:12.5px;margin-bottom:12px"></div>' +
              '<div style="display:flex;gap:8px;justify-content:flex-end">' +
                '<button type="submit" class="btn btn-primary btn-sm" id="btn-tpl-save">Save email copy</button>' +
              '</div>' +
            '</form>' +
          '</div>' +
        '</div>' +

        '<details class="card ws-collapse">' +
          '<summary>Follow-up schedule (' + campaigns.length + ')</summary>' +
          '<div class="ws-collapse-body">' +
            (campaigns.length === 0
              ? '<p style="font-size:13px;color:var(--text-secondary)">Connect Gmail in <a href="#/settings" class="gsheet-link">Settings</a> to auto-create your follow-up schedule.</p>'
              : '<div class="table-wrap"><table><thead><tr><th>Schedule</th><th>Status</th><th class="num">Daily limit</th><th>Action</th></tr></thead><tbody>' +
                  campaigns.map((c) => {
                    const nextStatus = c.status === 'active' ? 'paused' : 'active';
                    return '<tr>' +
                      '<td style="font-weight:600">' + esc(c.name) + '</td>' +
                      '<td><span class="badge ' + (c.status === 'active' ? 'badge-pass' : 'badge-neutral') + '">' + esc(c.status) + '</span></td>' +
                      '<td class="num">' + esc(c.dailyLimit) + '/day</td>' +
                      '<td><button type="button" class="btn btn-sm" data-camp-toggle="' + esc(c.id) + '" data-next-status="' + nextStatus + '">' + (c.status === 'active' ? 'Pause' : 'Activate') + '</button></td>' +
                    '</tr>';
                  }).join('') +
                '</tbody></table></div>') +
          '</div>' +
        '</details>' +
      '</div>';
    }

    function renderActiveTabBody() {
      if (activeOutreachTab === 'replies') return renderRepliesTab();
      if (activeOutreachTab === 'copy') return renderCopyTab();
      return renderDraftsTab();
    }

    $('app-view').innerHTML =
      '<div class="page-wrap">' +
        '<div class="page-head">' +
          '<div>' +
            '<h1 class="page-title">Outreach</h1>' +
            '<p class="page-sub">Drafts-only Gmail flow: review queued emails, handle replies, and tweak your Email 1 &amp; follow-up copy.</p>' +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
            '<span class="badge badge-neutral mono">' + dailyUsed + ' / ' + dailyCap + ' today</span>' +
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

        '<div class="seg-group" id="outreach-tabs" role="tablist" aria-label="Outreach views" style="margin-bottom:14px">' +
          tabDefs.map(([k, lbl, cnt]) =>
            '<button type="button" role="tab" aria-selected="' + (activeOutreachTab === k ? 'true' : 'false') + '" class="seg-btn ' + (activeOutreachTab === k ? 'active' : '') + '" data-outreach-tab="' + k + '">' +
              esc(lbl) + ' <span class="mono">(' + cnt + ')</span>' +
            '</button>'
          ).join('') +
        '</div>' +

        '<div id="outreach-tab-host">' + renderActiveTabBody() + '</div>' +
      '</div>' +

      '<dialog id="dlg-tpl-delete" class="modal" aria-labelledby="dlg-tpl-del-title">' +
        '<h1 id="dlg-tpl-del-title" style="font-size:16px;font-weight:600;margin-bottom:8px">Delete email step?</h1>' +
        '<p style="font-size:13.5px;color:var(--text-secondary);margin-bottom:18px" id="dlg-tpl-del-msg"></p>' +
        '<div style="display:flex;justify-content:flex-end;gap:10px">' +
          '<button type="button" class="btn btn-sm" id="btn-tpl-del-cancel" autofocus>Cancel</button>' +
          '<button type="button" class="btn btn-primary btn-sm" style="background:var(--fail-fg);border-color:var(--fail-fg)" id="btn-tpl-del-confirm">Delete</button>' +
        '</div>' +
      '</dialog>';

    document.querySelectorAll('[data-outreach-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeOutreachTab = btn.getAttribute('data-outreach-tab') || 'drafts';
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
        const res = await fetch('/api/notifications/' + encodeURIComponent(nid) + '/read', { method: 'POST' });
        if (res.ok) renderOutreachView();
      });
    });

    $('btn-outreach-tick').addEventListener('click', async () => {
      showToast('Syncing Gmail...');
      const res = await fetch('/api/outreach/tick', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        const created = data.draft && data.draft.draftsCreated != null ? data.draft.draftsCreated : 0;
        showToast('Synced · ' + created + ' draft(s) created in Gmail');
        renderOutreachView();
      } else {
        showToast(data.error || 'Gmail sync failed');
      }
    });

    let pendingDelTplId = null;
    $('btn-tpl-del-cancel').addEventListener('click', () => $('dlg-tpl-delete').close());
    $('btn-tpl-del-confirm').addEventListener('click', async () => {
      if (!pendingDelTplId) return;
      const res = await fetch('/api/templates/' + encodeURIComponent(pendingDelTplId), { method: 'DELETE' });
      $('dlg-tpl-delete').close();
      if (res.ok) {
        showToast('Email step deleted');
        renderOutreachView('copy');
      } else {
        showToast('Could not delete email step');
      }
    });

    function bindOutreachTabEvents() {
      document.querySelectorAll('[data-q-approve]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-q-approve');
          const res = await fetch('/api/outreach/' + encodeURIComponent(id) + '/approve', { method: 'POST' });
          if (res.ok) {
            showToast('Draft approved');
            renderOutreachView('drafts');
          } else {
            showToast('Could not approve draft');
          }
        });
      });

      document.querySelectorAll('[data-q-skip]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-q-skip');
          const res = await fetch('/api/outreach/' + encodeURIComponent(id) + '/skip', { method: 'POST' });
          if (res.ok) {
            showToast('Skipped');
            renderOutreachView('drafts');
          } else {
            showToast('Could not skip');
          }
        });
      });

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
            showToast('Saved');
            renderOutreachView('replies');
          } else {
            showToast('Could not update reply');
          }
        });
      });

      document.querySelectorAll('[data-send-reply-draft]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const emailId = btn.getAttribute('data-send-reply-draft');
          const txtEl = $('reply-txt-' + emailId);
          const bodyText = txtEl ? txtEl.value.trim() : '';
          if (!bodyText) { showToast('Write a reply first'); return; }
          const res = await fetch('/api/inbox/' + encodeURIComponent(emailId) + '/reply', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bodyText }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok) {
            showToast('Reply saved to Gmail Drafts');
            if (txtEl) txtEl.value = '';
          } else {
            showToast(data.error || 'Could not save reply draft');
          }
        });
      });

      const frmTpl = $('frm-template');
      if (frmTpl) {
        let lastFocusedField = $('tpl-body');
        $('tpl-subject').addEventListener('focus', () => { lastFocusedField = $('tpl-subject'); });
        $('tpl-body').addEventListener('focus', () => { lastFocusedField = $('tpl-body'); });

        const updateLinter = () => {
          const res = lintOutreachCopyClient($('tpl-subject').value || '', $('tpl-body').value || '');
          $('tpl-word-count').textContent = res.wordCount + ' words';
          const out = $('tpl-linter-out');
          if (res.errors.length === 0 && res.warnings.length === 0) {
            out.innerHTML = '<span class="badge badge-pass">Clean copy · ' + res.wordCount + ' words</span>';
          } else {
            out.innerHTML = res.errors.map((e) => '<div style="color:var(--fail-fg)">' + esc(e) + '</div>')
              .concat(res.warnings.map((w) => '<div style="color:var(--orange-deep)">' + esc(w) + '</div>')).join('');
          }
        };
        $('tpl-subject').addEventListener('input', updateLinter);
        $('tpl-body').addEventListener('input', updateLinter);
        updateLinter();

        document.querySelectorAll('[data-insert-var]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const token = '{{' + btn.getAttribute('data-insert-var') + '}}';
            const target = lastFocusedField || $('tpl-body');
            const start = target.selectionStart != null ? target.selectionStart : target.value.length;
            const end = target.selectionEnd != null ? target.selectionEnd : target.value.length;
            target.value = target.value.slice(0, start) + token + target.value.slice(end);
            target.focus();
            target.selectionStart = target.selectionEnd = start + token.length;
            updateLinter();
          });
        });

        $('btn-tpl-reset-form').addEventListener('click', () => {
          editingTemplateId = null;
          $('tpl-form-heading').textContent = 'New email step';
          $('tpl-name').value = '';
          $('tpl-subject').value = '';
          $('tpl-body').value = '';
          updateLinter();
        });

        document.querySelectorAll('[data-tpl-edit]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const tid = btn.getAttribute('data-tpl-edit');
            const tpl = templates.find((x) => x.id === tid);
            if (!tpl) return;
            editingTemplateId = tid;
            $('tpl-form-heading').textContent = 'Edit email step';
            $('tpl-name').value = tpl.name || '';
            $('tpl-subject').value = tpl.subjectTemplate || '';
            $('tpl-body').value = tpl.bodyTextTemplate || '';
            updateLinter();
          });
        });

        document.querySelectorAll('[data-tpl-del]').forEach((btn) => {
          btn.addEventListener('click', () => {
            pendingDelTplId = btn.getAttribute('data-tpl-del');
            const tpl = templates.find((x) => x.id === pendingDelTplId);
            $('dlg-tpl-del-msg').textContent = 'Delete "' + (tpl ? tpl.name : pendingDelTplId) + '"?';
            $('dlg-tpl-delete').showModal();
          });
        });

        frmTpl.addEventListener('submit', async (e) => {
          e.preventDefault();
          const payload = {
            name: $('tpl-name').value.trim(),
            subjectTemplate: $('tpl-subject').value.trim(),
            bodyTextTemplate: $('tpl-body').value.trim(),
          };
          const url = editingTemplateId ? '/api/templates/' + encodeURIComponent(editingTemplateId) : '/api/templates';
          const method = editingTemplateId ? 'PATCH' : 'POST';
          const res = await fetch(url, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok) {
            showToast('Email copy saved');
            renderOutreachView('copy');
          } else {
            showToast(data.error || 'Failed to save email copy');
          }
        });
      }

      document.querySelectorAll('[data-camp-toggle]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-camp-toggle');
          const nextStatus = btn.getAttribute('data-next-status');
          const res = await fetch('/api/campaigns/' + encodeURIComponent(id), {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: nextStatus }),
          });
          if (res.ok) {
            showToast('Schedule ' + nextStatus);
            renderOutreachView('copy');
          } else {
            showToast('Could not update schedule');
          }
        });
      });
    }

    bindOutreachTabEvents();
  }
`;
