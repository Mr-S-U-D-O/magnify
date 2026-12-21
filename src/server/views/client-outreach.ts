/**
 * Magnify Campaigns, Templates Studio & Sequence Draft Queue (`#/outreach`).
 * U8:
 *  - Sequence Draft Queue & Daily Cap Meter (Approve, Skip, Run Sync & Draft Tick)
 *  - Campaigns (Create, Toggle active/paused, Daily Limit, Open-Tracking Caveat)
 *  - Templates Studio (CRUD, 16-Variable {{pill}} Inserter, Live Word-Count & Anti-Slop Linter)
 */
export const DASHBOARD_OUTREACH_JS = `
  async function renderOutreachView() {
    $('topbar-crumb').textContent = 'Magnify / Campaigns & Templates';
    $('app-view').innerHTML = '<div class="page-wrap"><div class="card">Loading outreach studio...</div></div>';

    const [qRes, cRes, tRes, gRes, opRes, lRes] = await Promise.all([
      fetch('/api/outreach/queue').catch(() => null),
      fetch('/api/campaigns').catch(() => null),
      fetch('/api/templates').catch(() => null),
      fetch('/api/oauth/gmail/status').catch(() => null),
      fetch('/api/operator').catch(() => null),
      fetch('/api/leads?limit=500').catch(() => null),
    ]);

    const queue = qRes && qRes.ok ? ((await qRes.json()).queue || []) : [];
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
    const capPct = Math.min(100, Math.round((dailyUsed / Math.max(1, dailyCap)) * 100));

    let editingTemplateId = null;

    $('app-view').innerHTML =
      '<div class="page-wrap">' +
        '<div class="page-head">' +
          '<div>' +
            '<h1 class="page-title">Campaigns &amp; Outreach Studio</h1>' +
            '<p class="page-sub">Drafts-only Gmail sequences: review queued steps, activate campaigns, and maintain 16-variable templates.</p>' +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
            '<button type="button" class="btn btn-primary btn-sm" id="btn-outreach-tick">Run Sync &amp; Draft Tick</button>' +
          '</div>' +
        '</div>' +

        /* Section 1: Sequence Draft Queue & Daily Cap Meter */
        '<section class="card" aria-labelledby="sec-queue-h">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px">' +
            '<div>' +
              '<h2 id="sec-queue-h">Sequence Draft Queue</h2>' +
              '<p style="font-size:13px;color:var(--text-secondary)">Queued sequence steps remain in Gmail Drafts until you send them from Gmail.</p>' +
            '</div>' +
            '<div style="min-width:220px">' +
              '<div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px">' +
                '<span style="color:var(--text-secondary)">Daily Gmail Cap</span>' +
                '<span class="mono">' + dailyUsed + ' / ' + dailyCap + '</span>' +
              '</div>' +
              '<div class="bar-track"><div class="bar-fill" style="width:' + capPct + '%;background:' + (capPct >= 90 ? 'var(--fail-fg)' : 'var(--navy-main)') + '"></div></div>' +
            '</div>' +
          '</div>' +
          (queue.length === 0
            ? '<p style="font-size:13px;color:var(--text-muted)">No sequence drafts in queue. Enroll an approved lead from an Audit Workspace (Tab 7).</p>'
            : '<div class="table-wrap"><table><thead><tr><th>Lead</th><th>Step</th><th>Status</th><th>Subject</th><th>Scheduled</th><th>Actions</th></tr></thead><tbody>' +
                queue.map((item) => {
                  const l = leadById.get(item.leadId);
                  const stCls = item.status === 'draft_created' ? 'badge-pass' : (item.status === 'drafting' ? 'badge-warn' : 'badge-neutral');
                  return '<tr>' +
                    '<td class="mono">' + esc(l ? l.registrableDomain : item.leadId) + '</td>' +
                    '<td class="num">Step ' + esc(item.stepOrder) + '</td>' +
                    '<td><span class="badge ' + stCls + '">' + esc(item.status.replace(/_/g, ' ')) + '</span></td>' +
                    '<td style="max-width:340px">' + esc(item.renderedSubject) + '</td>' +
                    '<td class="mono" style="font-size:12px">' + (item.scheduledFor ? esc(item.scheduledFor.slice(0, 16).replace('T', ' ')) : 'Wait prev') + '</td>' +
                    '<td style="white-space:nowrap">' +
                      (item.status === 'pending_approval'
                        ? '<button type="button" class="btn btn-sm btn-primary" data-q-approve="' + esc(item.id) + '">Approve</button> '
                        : '') +
                      (item.status !== 'draft_created'
                        ? '<button type="button" class="btn btn-sm" data-q-skip="' + esc(item.id) + '">Skip</button>'
                        : '<span class="badge badge-pass">In Gmail Drafts</span>') +
                    '</td>' +
                  '</tr>';
                }).join('') +
              '</tbody></table></div>') +
        '</section>' +

        /* Section 2: Campaigns */
        '<section class="card" aria-labelledby="sec-camp-h">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px">' +
            '<div>' +
              '<h2 id="sec-camp-h">Campaigns</h2>' +
              '<p style="font-size:13px;color:var(--text-secondary)">Link a Gmail connection, cap daily draft creation, and toggle active/paused status.</p>' +
            '</div>' +
            '<button type="button" class="btn btn-sm" id="btn-camp-new-open">+ New Campaign</button>' +
          '</div>' +
          (campaigns.length === 0
            ? '<p style="font-size:13px;color:var(--text-muted)">No campaigns yet. Connect Gmail in Branding &amp; Settings to auto-seed or create a campaign.</p>'
            : '<div class="table-wrap"><table><thead><tr><th>Campaign</th><th>Status</th><th class="num">Daily Limit</th><th>Open Tracking</th><th>Reply Stop</th><th>Actions</th></tr></thead><tbody>' +
                campaigns.map((c) => {
                  const stCls = c.status === 'active' ? 'badge-pass' : (c.status === 'paused' ? 'badge-warn' : 'badge-neutral');
                  const nextStatus = c.status === 'active' ? 'paused' : 'active';
                  const toggleLabel = c.status === 'active' ? 'Pause' : 'Activate';
                  return '<tr>' +
                    '<td style="font-weight:600">' + esc(c.name) + '</td>' +
                    '<td><span class="badge ' + stCls + '">' + esc(c.status) + '</span></td>' +
                    '<td class="num">' + esc(c.dailyLimit) + '/day</td>' +
                    '<td>' + (c.trackOpens ? '<span class="badge badge-warn">Pixel On</span>' : '<span class="badge badge-neutral">Plain Text</span>') + '</td>' +
                    '<td>' + (c.stopOnReply ? 'Stop on reply' : 'Manual') + '</td>' +
                    '<td style="white-space:nowrap">' +
                      '<button type="button" class="btn btn-sm" data-camp-toggle="' + esc(c.id) + '" data-next-status="' + nextStatus + '">' + toggleLabel + '</button>' +
                    '</td>' +
                  '</tr>';
                }).join('') +
              '</tbody></table></div>') +
        '</section>' +

        /* Section 3: Templates Studio */
        '<section class="card" aria-labelledby="sec-tpl-h">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px">' +
            '<div>' +
              '<h2 id="sec-tpl-h">Templates Studio</h2>' +
              '<p style="font-size:13px;color:var(--text-secondary)">Author reusable sequence steps using the 16 allowed audit tokens with live anti-slop linting.</p>' +
            '</div>' +
            '<button type="button" class="btn btn-sm" id="btn-tpl-reset-form">New Template</button>' +
          '</div>' +
          '<div class="grid-2" style="align-items:start">' +
            '<div>' +
              '<div class="table-wrap"><table><thead><tr><th>Template</th><th>Actions</th></tr></thead><tbody>' +
                (templates.length === 0
                  ? '<tr><td colspan="2" style="color:var(--text-muted)">No templates found.</td></tr>'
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
            '</div>' +
            '<form id="frm-template" style="background:var(--bg-subtle);border:1px solid var(--border-hairline);border-radius:12px;padding:16px">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">' +
                '<strong id="tpl-form-heading" style="font-size:14px">Create Template</strong>' +
                '<span class="mono" id="tpl-word-count" style="font-size:12px;color:var(--text-secondary)">0 words</span>' +
              '</div>' +
              '<div class="form-group"><label class="form-label" for="tpl-name">Template name</label><input class="input" id="tpl-name" placeholder="Step 1 — Verified Finding" required /></div>' +
              '<div class="form-group"><label class="form-label" for="tpl-subject">Subject line</label><input class="input" id="tpl-subject" placeholder="{{domain}} — quick note on {{top_finding_1}}" required /></div>' +
              '<div class="form-group">' +
                '<label class="form-label" for="tpl-body">Body text</label>' +
                '<textarea class="textarea" id="tpl-body" rows="7" placeholder="Hi {{first_name | default:&quot;there&quot;}},..." required></textarea>' +
              '</div>' +
              '<div style="margin-bottom:12px">' +
                '<div style="font-size:12px;font-weight:500;color:var(--text-secondary);margin-bottom:6px">Insert verified token (click to insert at cursor):</div>' +
                '<div style="display:flex;flex-wrap:wrap;gap:6px" id="tpl-var-pills">' +
                  OUTREACH_VARS_16.map((v) => '<button type="button" class="var-pill" data-insert-var="' + v + '">{{' + v + '}}</button>').join('') +
                '</div>' +
              '</div>' +
              '<div id="tpl-linter-out" style="font-size:12.5px;margin-bottom:12px"></div>' +
              '<div style="display:flex;gap:8px;justify-content:flex-end">' +
                '<button type="submit" class="btn btn-primary btn-sm" id="btn-tpl-save">Save Template</button>' +
              '</div>' +
            '</form>' +
          '</div>' +
        '</section>' +
      '</div>' +

      '<dialog id="dlg-new-campaign" class="modal" aria-labelledby="dlg-camp-title">' +
        '<h1 id="dlg-camp-title" style="font-size:16px;font-weight:600;margin-bottom:12px">New Outreach Campaign</h1>' +
        '<form id="frm-new-campaign">' +
          '<div class="form-group"><label class="form-label" for="camp-name">Campaign name</label><input class="input" id="camp-name" value="Q1 Local Audit Sequence" required /></div>' +
          '<div class="form-group"><label class="form-label" for="camp-conn">Gmail sender account</label>' +
            '<select class="select" id="camp-conn" required>' +
              (conns.length === 0
                ? '<option value="">No Gmail connected — connect in Settings first</option>'
                : conns.map((cn) => '<option value="' + esc(cn.id) + '">' + esc(cn.senderEmail) + ' (' + esc(cn.status) + ')</option>').join('')) +
            '</select>' +
          '</div>' +
          '<div class="form-row-2">' +
            '<div class="form-group"><label class="form-label" for="camp-limit">Daily draft limit</label><input class="input num" type="number" min="1" max="100" id="camp-limit" value="25" /></div>' +
            '<div class="form-group" style="justify-content:flex-end">' +
              '<label class="checkbox-row"><input type="checkbox" id="camp-track-opens" /><span>Enable open pixel tracking</span></label>' +
            '</div>' +
          '</div>' +
          '<p style="font-size:12px;color:var(--text-secondary);margin-bottom:14px">Open tracking embeds a 1x1 pixel; plain text (off) maximizes primary inbox placement. Links existing templates as sequential steps if available.</p>' +
          '<div style="display:flex;justify-content:flex-end;gap:10px">' +
            '<button type="button" class="btn btn-sm" id="btn-camp-cancel">Cancel</button>' +
            '<button type="submit" class="btn btn-primary btn-sm"' + (conns.length === 0 ? ' disabled' : '') + '>Create Campaign</button>' +
          '</div>' +
        '</form>' +
      '</dialog>' +

      '<dialog id="dlg-tpl-delete" class="modal" aria-labelledby="dlg-tpl-del-title">' +
        '<h1 id="dlg-tpl-del-title" style="font-size:16px;font-weight:600;margin-bottom:8px">Delete template?</h1>' +
        '<p style="font-size:13.5px;color:var(--text-secondary);margin-bottom:18px" id="dlg-tpl-del-msg">This removes the template from future campaigns.</p>' +
        '<div style="display:flex;justify-content:flex-end;gap:10px">' +
          '<button type="button" class="btn btn-sm" id="btn-tpl-del-cancel" autofocus>Cancel</button>' +
          '<button type="button" class="btn btn-primary btn-sm" style="background:var(--fail-fg);border-color:var(--fail-fg)" id="btn-tpl-del-confirm">Delete Template</button>' +
        '</div>' +
      '</dialog>';

    /* Track last focused field in Template Studio for {{pill}} insertion */
    let lastFocusedField = $('tpl-body');
    $('tpl-subject').addEventListener('focus', () => { lastFocusedField = $('tpl-subject'); });
    $('tpl-body').addEventListener('focus', () => { lastFocusedField = $('tpl-body'); });

    function updateTemplateLinter() {
      const subj = $('tpl-subject').value || '';
      const body = $('tpl-body').value || '';
      const res = lintOutreachCopyClient(subj, body);
      $('tpl-word-count').textContent = res.wordCount + ' words';
      const out = $('tpl-linter-out');
      if (res.errors.length === 0 && res.warnings.length === 0) {
        out.innerHTML = '<span class="badge badge-pass">Clean copy · ' + res.wordCount + ' words</span>';
      } else {
        const items = res.errors.map((e) => '<div style="color:var(--fail-fg)">' + esc(e) + '</div>')
          .concat(res.warnings.map((w) => '<div style="color:var(--orange-deep)">' + esc(w) + '</div>'));
        out.innerHTML = items.join('');
      }
    }

    $('tpl-subject').addEventListener('input', updateTemplateLinter);
    $('tpl-body').addEventListener('input', updateTemplateLinter);
    updateTemplateLinter();

    document.querySelectorAll('[data-insert-var]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const varName = btn.getAttribute('data-insert-var');
        const target = lastFocusedField || $('tpl-body');
        const token = '{{' + varName + '}}';
        const start = target.selectionStart != null ? target.selectionStart : target.value.length;
        const end = target.selectionEnd != null ? target.selectionEnd : target.value.length;
        target.value = target.value.slice(0, start) + token + target.value.slice(end);
        target.focus();
        target.selectionStart = target.selectionEnd = start + token.length;
        updateTemplateLinter();
      });
    });

    $('btn-tpl-reset-form').addEventListener('click', () => {
      editingTemplateId = null;
      $('tpl-form-heading').textContent = 'Create Template';
      $('tpl-name').value = '';
      $('tpl-subject').value = '';
      $('tpl-body').value = '';
      updateTemplateLinter();
    });

    document.querySelectorAll('[data-tpl-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tid = btn.getAttribute('data-tpl-edit');
        const tpl = templates.find((x) => x.id === tid);
        if (!tpl) return;
        editingTemplateId = tid;
        $('tpl-form-heading').textContent = 'Edit Template';
        $('tpl-name').value = tpl.name || '';
        $('tpl-subject').value = tpl.subjectTemplate || '';
        $('tpl-body').value = tpl.bodyTextTemplate || '';
        updateTemplateLinter();
      });
    });

    let pendingDelTplId = null;
    document.querySelectorAll('[data-tpl-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        pendingDelTplId = btn.getAttribute('data-tpl-del');
        const tpl = templates.find((x) => x.id === pendingDelTplId);
        $('dlg-tpl-del-msg').textContent = 'Delete template "' + (tpl ? tpl.name : pendingDelTplId) + '"?';
        $('dlg-tpl-delete').showModal();
      });
    });
    $('btn-tpl-del-cancel').addEventListener('click', () => $('dlg-tpl-delete').close());
    $('btn-tpl-del-confirm').addEventListener('click', async () => {
      if (!pendingDelTplId) return;
      const res = await fetch('/api/templates/' + encodeURIComponent(pendingDelTplId), { method: 'DELETE' });
      $('dlg-tpl-delete').close();
      if (res.ok) {
        showToast('Template deleted');
        renderOutreachView();
      } else {
        showToast('Could not delete template');
      }
    });

    $('frm-template').addEventListener('submit', async (e) => {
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
        showToast(editingTemplateId ? 'Template updated' : 'Template created');
        renderOutreachView();
      } else {
        showToast(data.error || 'Failed to save template');
      }
    });

    /* Queue actions */
    document.querySelectorAll('[data-q-approve]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-q-approve');
        const res = await fetch('/api/outreach/' + encodeURIComponent(id) + '/approve', { method: 'POST' });
        if (res.ok) {
          showToast('Draft step approved for next tick');
          renderOutreachView();
        } else {
          showToast('Could not approve step');
        }
      });
    });

    document.querySelectorAll('[data-q-skip]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-q-skip');
        const res = await fetch('/api/outreach/' + encodeURIComponent(id) + '/skip', { method: 'POST' });
        if (res.ok) {
          showToast('Step skipped');
          renderOutreachView();
        } else {
          showToast('Could not skip step');
        }
      });
    });

    $('btn-outreach-tick').addEventListener('click', async () => {
      showToast('Running Gmail sync & draft tick...');
      const res = await fetch('/api/outreach/tick', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        const created = data.draft && data.draft.draftsCreated != null ? data.draft.draftsCreated : 0;
        showToast('Tick complete · ' + created + ' draft(s) created in Gmail');
        renderOutreachView();
      } else {
        showToast(data.error || 'Outreach tick failed');
      }
    });

    /* Campaign actions */
    $('btn-camp-new-open').addEventListener('click', () => $('dlg-new-campaign').showModal());
    $('btn-camp-cancel').addEventListener('click', () => $('dlg-new-campaign').close());
    $('frm-new-campaign').addEventListener('submit', async (e) => {
      e.preventDefault();
      const connId = $('camp-conn').value;
      if (!connId) return;
      const steps = templates.slice(0, 4).map((t, idx) => ({
        stepOrder: idx + 1,
        delayDays: idx === 0 ? 0 : idx === 1 ? 3 : idx === 2 ? 7 : 14,
        templateId: t.id,
        replyInSameThread: idx > 0,
      }));
      const res = await fetch('/api/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: $('camp-name').value.trim(),
          oauthConnectionId: connId,
          dailyLimit: Number($('camp-limit').value) || 25,
          trackOpens: $('camp-track-opens').checked,
          ...(steps.length > 0 ? { steps } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        $('dlg-new-campaign').close();
        showToast('Campaign created');
        renderOutreachView();
      } else {
        showToast(data.error || 'Could not create campaign');
      }
    });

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
          showToast('Campaign set to ' + nextStatus);
          renderOutreachView();
        } else {
          showToast('Could not update campaign');
        }
      });
    });
  }
`;
