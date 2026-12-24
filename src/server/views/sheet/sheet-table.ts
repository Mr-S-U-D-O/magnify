/**
 * Magnify Leads Sheet table, pagination, collapsible top intake, and inline actions (`#/sheet`).
 */
export const DASHBOARD_SHEET_TABLE_JS = `
  const SHEET_STAGES = [
    ['new', 'New'],
    ['queued_for_audit', 'Queued'],
    ['audited', 'Audited'],
    ['ready_for_outreach', 'Ready'],
    ['in_sequence', 'In sequence'],
    ['replied_positive', 'Replied +'],
    ['replied_neutral', 'Replied ~'],
    ['replied_negative', 'Replied -'],
    ['tally_submitted', 'Tally submitted'],
    ['meeting_booked', 'Meeting booked'],
    ['proposal_sent', 'Proposal sent'],
    ['client_won', 'Client won'],
    ['client_lost', 'Client lost'],
    ['bounced', 'Bounced'],
    ['unsubscribed', 'Unsubscribed'],
  ];

  const EMAIL_STATUS_OPTS = [
    ['not_drafted', 'Not drafted'],
    ['email_1_ready', 'Email 1 ready'],
    ['email_1_sent', 'Email 1 sent'],
    ['replied', 'Replied'],
    ['followup_ready', 'Email 2 ready'],
    ['followup_sent', 'Email 2 sent'],
    ['bounced', 'Bounced'],
  ];

  const SHEET_PAGE_SIZE = 50;
  let sheetRowsCache = [];
  let sheetTotalRows = 0;
  let sheetOffset = 0;
  let activeSheetPill = 'all';
  let selectedLeadIds = new Set();
  let operatorPostalCache = '';
  let intakeOpenState = null;
  let activeIntakeMode = 'single';
  let showAiCols = localStorage.getItem('magnify_show_ai_cols') === '1';

  function syncIntakeVisibility() {
    const panel = $('intake-panel');
    const topBtn = $('btn-topbar-new-lead');
    if (!panel) return;
    const isOpen = Boolean(intakeOpenState);
    panel.hidden = !isOpen;
    if (topBtn) {
      topBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    }
    if (isOpen) {
      const focusTarget = activeIntakeMode === 'batch' ? $('intake-batch-text') : $('intake-url');
      if (focusTarget) setTimeout(() => focusTarget.focus(), 15);
    }
  }

  function toggleIntakePanel(forceOpen) {
    if (typeof forceOpen === 'boolean') {
      intakeOpenState = forceOpen;
    } else {
      intakeOpenState = !intakeOpenState;
    }
    syncIntakeVisibility();
  }

  async function renderSheetView() {
    $('topbar-crumb').textContent = 'Magnify / Leads';
    $('app-view').innerHTML = '<div class="sheet-page"><div class="card">Loading leads...</div></div>';

    const sheetUrl = '/api/sheet?limit=' + SHEET_PAGE_SIZE + '&offset=' + sheetOffset;
    const [res, readyRes, batchRes, opRes] = await Promise.all([
      apiFetch(sheetUrl).catch(() => null),
      apiFetch('/api/system/readiness').catch(() => null),
      apiFetch('/api/batch/state').catch(() => null),
      apiFetch('/api/operator').catch(() => null),
    ]);

    if (!res || !res.ok) {
      if (res && res.status === 401) return;
      $('app-view').innerHTML = '<div class="sheet-page"><div class="card">Failed to load leads.</div></div>';
      return;
    }
    const data = await res.json();
    const readiness = readyRes && readyRes.ok ? await readyRes.json() : null;
    const batchData = batchRes && batchRes.ok ? await batchRes.json() : { state: null };
    const opData = opRes && opRes.ok ? await opRes.json() : { operator: null };
    operatorPostalCache = (opData.operator && opData.operator.physicalPostalAddress) ? opData.operator.physicalPostalAddress : '';

    const rows = data.items || data.rows || [];
    sheetRowsCache = rows;
    sheetTotalRows = typeof data.total === 'number' ? data.total : rows.length;
    if (sheetOffset > 0 && rows.length === 0 && sheetTotalRows > 0) {
      sheetOffset = Math.max(0, Math.floor((sheetTotalRows - 1) / SHEET_PAGE_SIZE) * SHEET_PAGE_SIZE);
      return renderSheetView();
    }
    if (intakeOpenState === null) {
      intakeOpenState = sheetTotalRows === 0;
    }

    const batchState = batchData.state;
    const pendingBatchCount = batchState && Array.isArray(batchState.items)
      ? batchState.items.filter((it) => it.status === 'pending' || it.status === 'running').length
      : 0;

    const readinessDismissed = sessionStorage.getItem('magnify_readiness_dismissed') === '1';
    const readinessItems = readiness
      ? [
          ['postalAddressSet', 'Postal address', '#/settings'],
          ['gmailConnected', 'Gmail OAuth', '#/settings'],
          ['bookingLinkSet', 'Booking link', '#/settings'],
          ['brandingConfigured', 'Branding', '#/settings'],
          ['templatesReady', 'Outreach ready', '#/outreach'],
          ['auditsApiReady', 'Audit APIs', '#/settings'],
        ]
      : [];
    const readyDoneCount = readiness
      ? readinessItems.filter(([key]) => Boolean(readiness[key])).length
      : 0;
    const showReadiness = Boolean(readiness && !readiness.ready && !readinessDismissed);

    const counts = {
      all: rows.length,
      audited: rows.filter((r) => Boolean(r.latestAudit)).length,
      in_outreach: rows.filter((r) => {
        const es = r.crmOutreach && r.crmOutreach.emailStatus;
        return es === 'email_1_sent' || es === 'followup_sent';
      }).length,
      replied: rows.filter((r) => {
        const es = r.crmOutreach && r.crmOutreach.emailStatus;
        return es === 'replied' || es === 'followup_ready';
      }).length,
      booked: rows.filter((r) => ['tally_submitted', 'meeting_booked', 'proposal_sent', 'client_won'].includes(r.lead.lifecycleState)).length,
    };

    const pillDefs = [
      ['all', 'All', counts.all],
      ['audited', 'Audited', counts.audited],
      ['in_outreach', 'Sent', counts.in_outreach],
      ['replied', 'Replied', counts.replied],
      ['booked', 'Booked', counts.booked],
    ];
    if (!pillDefs.some(([k]) => k === activeSheetPill)) {
      activeSheetPill = 'all';
    }

    const startItem = sheetTotalRows === 0 ? 0 : sheetOffset + 1;
    const endItem = Math.min(sheetTotalRows, sheetOffset + rows.length);
    const hasPrev = sheetOffset > 0;
    const hasNext = sheetOffset + rows.length < sheetTotalRows;

    $('app-view').innerHTML =
      '<div class="sheet-page">' +
        (showReadiness
          ? '<details class="readiness-details" id="readiness-strip">' +
              '<summary>' +
                '<span>Setup checklist · <span class="mono">' + readyDoneCount + '/' + readinessItems.length + '</span> ready</span>' +
                '<span style="font-size:12px;color:var(--text-muted)">Show details</span>' +
              '</summary>' +
              '<div class="readiness-body">' +
                '<div class="readiness-items">' +
                  readinessItems.map(([key, label, href]) => {
                    const ok = Boolean(readiness[key]);
                    return '<a href="' + href + '" class="readiness-chip ' + (ok ? 'is-ok' : 'is-missing') + '">' +
                      '<span class="dot ' + (ok ? 'dot-pass' : 'dot-warn') + '"></span>' +
                      '<span>' + esc(label) + (ok ? '' : ' (setup)') + '</span>' +
                    '</a>';
                  }).join('') +
                '</div>' +
                '<button type="button" class="btn btn-sm" id="btn-dismiss-readiness">Dismiss</button>' +
              '</div>' +
            '</details>'
          : '') +

        (pendingBatchCount > 0
          ? '<div class="batch-banner" id="batch-resume-banner">' +
              '<div><strong>Interrupted batch:</strong> <span class="mono">' + pendingBatchCount + '</span> lead(s) remaining in queue</div>' +
              '<div style="display:flex;gap:8px">' +
                '<button type="button" class="btn btn-primary btn-sm" id="btn-batch-resume">Resume batch</button>' +
                '<button type="button" class="btn btn-sm" id="btn-batch-clear">Clear queue</button>' +
              '</div>' +
            '</div>'
          : '') +

        '<section class="intake-panel" id="intake-panel"' + (intakeOpenState ? '' : ' hidden') + ' aria-label="New lead audit intake">' +
          '<div class="intake-head">' +
            '<div class="seg-group" role="tablist" aria-label="Intake mode">' +
              '<button type="button" role="tab" aria-selected="' + (activeIntakeMode === 'single' ? 'true' : 'false') + '" class="seg-btn ' + (activeIntakeMode === 'single' ? 'active' : '') + '" data-intake-mode="single">Single website</button>' +
              '<button type="button" role="tab" aria-selected="' + (activeIntakeMode === 'batch' ? 'true' : 'false') + '" class="seg-btn ' + (activeIntakeMode === 'batch' ? 'active' : '') + '" data-intake-mode="batch">Paste list / CSV</button>' +
            '</div>' +
            '<button type="button" class="btn btn-sm" id="btn-intake-hide">Hide</button>' +
          '</div>' +

          '<form id="frm-intake-single"' + (activeIntakeMode === 'single' ? '' : ' hidden') + '>' +
            '<div class="intake-row-primary">' +
              '<label class="sr-only" for="intake-url">Website URL</label>' +
              '<input class="input mono" id="intake-url" type="text" inputmode="url" autocomplete="url" placeholder="https://business.co.za" required />' +
              '<button type="submit" class="btn btn-primary" id="btn-intake-run">Run audit</button>' +
            '</div>' +
            '<details class="intake-details" id="intake-optional">' +
              '<summary>Optional benchmark &amp; contact details (South Africa default)</summary>' +
              '<div class="intake-opt-grid">' +
                '<div><label class="sr-only" for="intake-keyword">Primary keyword</label><input class="input" id="intake-keyword" placeholder="Keyword (e.g. plumber)" /></div>' +
                '<div><label class="sr-only" for="intake-city">City</label><input class="input" id="intake-city" placeholder="City (e.g. Johannesburg)" /></div>' +
                '<div><label class="sr-only" for="intake-company">Company name</label><input class="input" id="intake-company" placeholder="Company name" /></div>' +
                '<div><label class="sr-only" for="intake-cname">Contact name</label><input class="input" id="intake-cname" placeholder="Contact name" /></div>' +
                '<div><label class="sr-only" for="intake-cemail">Contact email</label><input class="input mono" id="intake-cemail" type="email" placeholder="name@business.co.za" /></div>' +
              '</div>' +
            '</details>' +
          '</form>' +

          '<div id="box-intake-batch"' + (activeIntakeMode === 'batch' ? '' : ' hidden') + '>' +
            '<label class="sr-only" for="intake-batch-text">Paste websites or CSV rows</label>' +
            '<textarea class="textarea mono" id="intake-batch-text" rows="4" placeholder="Paste one URL per line, or CSV rows (url, keyword, city, email):&#10;https://acmeplumbing.co.za&#10;https://smileclinic.co.za, dentist, Johannesburg, info@smileclinic.co.za" style="font-size:12.5px"></textarea>' +
            '<div class="intake-batch-foot">' +
              '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
                '<label for="intake-csv-file" class="btn btn-sm" style="cursor:pointer">Upload .csv</label>' +
                '<input type="file" id="intake-csv-file" accept=".csv,text/csv" hidden />' +
                '<span class="mono" id="intake-batch-preview" style="font-size:12px;color:var(--text-secondary)">Paste URLs or choose a .csv file</span>' +
              '</div>' +
              '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
                '<button type="button" class="btn btn-sm" id="btn-intake-import-only">Import only</button>' +
                '<button type="button" class="btn btn-primary btn-sm" id="btn-intake-run-batch">Run batch audit</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</section>' +

        '<div class="sheet-bar">' +
          '<div class="sheet-bar-left" id="sheet-pills">' +
            pillDefs.map(([k, lbl, cnt]) =>
              '<button type="button" class="sheet-pill ' + (activeSheetPill === k ? 'active' : '') + '" data-sheet-pill="' + k + '">' +
                '<span>' + esc(lbl) + '</span>' +
                '<span class="sheet-pill-count">' + cnt + '</span>' +
              '</button>'
            ).join('') +
          '</div>' +
          '<div class="sheet-bar-right">' +
            '<span class="mono" id="sheet-count-badge" style="font-size:12px;color:var(--text-muted)">' + sheetTotalRows + ' leads</span>' +
            '<label class="sr-only" for="sheet-search">Filter leads</label>' +
            '<input class="input sheet-search" id="sheet-search" placeholder="Filter domain or contact..." />' +
            '<label class="sr-only" for="sheet-email-filter">Filter by email status</label>' +
            '<select class="select sheet-filter" id="sheet-email-filter">' +
              '<option value="">All email states</option>' +
              EMAIL_STATUS_OPTS.map(([k, lbl]) => '<option value="' + k + '">' + esc(lbl) + '</option>').join('') +
            '</select>' +
            '<button type="button" class="btn btn-sm" id="btn-toggle-ai-cols" aria-pressed="' + (showAiCols ? 'true' : 'false') + '">' +
              (showAiCols ? 'Hide AI columns' : 'AI columns') +
            '</button>' +
          '</div>' +
        '</div>' +

        '<div class="sheet-drawer" id="sheet-bulk-bar" hidden style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;background:var(--orange-tint);border-color:rgba(254,140,8,0.35)">' +
          '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
            '<strong id="bulk-count-label" style="font-size:13px;color:var(--navy-deep)">0 selected</strong>' +
            '<button type="button" class="btn btn-sm" id="btn-bulk-clear">Clear</button>' +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
            '<button type="button" class="btn btn-sm btn-primary" id="btn-bulk-audit">Run audit</button>' +
            '<select class="select" id="sel-bulk-stage" aria-label="Move selected leads to stage" style="height:30px;font-size:12px;width:auto">' +
              '<option value="">Move stage...</option>' +
              SHEET_STAGES.map(([k, lbl]) => '<option value="' + k + '">' + esc(lbl) + '</option>').join('') +
            '</select>' +
            '<button type="button" class="btn btn-sm btn-danger" id="btn-bulk-delete">Delete selected</button>' +
          '</div>' +
        '</div>' +

        '<div class="gsheet-wrap" tabindex="0" role="region" aria-label="Leads table" style="border-radius:0">' +
          '<table class="gsheet ' + (showAiCols ? '' : 'is-compact') + '" id="gsheet-table">' +
            '<thead>' +
              '<tr>' +
                '<th class="gsheet-rn" style="width:28px"><input type="checkbox" id="chk-select-all" aria-label="Select all visible leads" /></th>' +
                '<th class="gsheet-rn">#</th>' +
                '<th>Domain / website</th>' +
                '<th>Company</th>' +
                '<th>Contact name</th>' +
                '<th class="col-cemail">Contact email</th>' +
                '<th class="num">Score</th>' +
                '<th>ICP</th>' +
                '<th class="col-ai">Accuracy</th>' +
                '<th class="col-ai">Top competitor &amp; gap</th>' +
                '<th class="col-ai">Primary outreach goals</th>' +
                '<th class="col-ai">Online visibility &amp; issue</th>' +
                '<th class="col-ai">Angle</th>' +
                '<th class="col-ai">Top findings</th>' +
                '<th>Email status</th>' +
                '<th>2-step email</th>' +
                '<th>Micropage</th>' +
                '<th class="num">Views / opens</th>' +
                '<th>Stage</th>' +
                '<th>Notes</th>' +
                '<th>Actions</th>' +
              '</tr>' +
            '</thead>' +
            '<tbody id="gsheet-tbody">' +
              (rows.length === 0
                ? '<tr><td colspan="21" style="text-align:center;padding:32px;color:var(--text-muted)">No leads yet. Paste a website URL above and click <strong>Run audit</strong>.</td></tr>'
                : rows.map((row, idx) => renderSheetRowHtml(row, sheetOffset + idx)).join('')) +
            '</tbody>' +
          '</table>' +
        '</div>' +

        '<div class="pagination-bar" id="sheet-pagination">' +
          '<span class="mono" style="color:var(--text-secondary)">Showing ' + startItem + '–' + endItem + ' of ' + sheetTotalRows + '</span>' +
          '<div style="display:flex;gap:8px">' +
            '<button type="button" class="btn btn-sm" id="btn-page-prev"' + (hasPrev ? '' : ' disabled') + '>Previous</button>' +
            '<button type="button" class="btn btn-sm" id="btn-page-next"' + (hasNext ? '' : ' disabled') + '>Next</button>' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<dialog id="dlg-bulk-delete" class="modal" style="max-width:440px;width:92vw" aria-labelledby="dlg-bulk-del-title">' +
        '<h1 id="dlg-bulk-del-title" style="font-size:16px;font-weight:600;margin-bottom:8px">Delete selected leads?</h1>' +
        '<p style="font-size:13.5px;color:var(--text-secondary);margin-bottom:18px" id="dlg-bulk-del-msg">This permanently deletes the selected leads, contacts, and audit records.</p>' +
        '<div style="display:flex;justify-content:flex-end;gap:10px">' +
          '<button type="button" class="btn btn-sm" id="btn-bulk-del-cancel" autofocus>Cancel</button>' +
          '<button type="button" class="btn btn-primary btn-sm" style="background:var(--fail-fg);border-color:var(--fail-fg)" id="btn-bulk-del-confirm">Delete permanently</button>' +
        '</div>' +
      '</dialog>' +

      '<dialog id="dlg-sheet-email" class="modal" style="max-width:740px;width:94vw" aria-labelledby="dlg-em-title">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;gap:12px">' +
          '<div>' +
            '<h1 style="font-size:16px;font-weight:600" id="dlg-em-title">2-step outreach email</h1>' +
            '<div style="font-size:12.5px;color:var(--text-secondary)" id="dlg-em-subtitle"></div>' +
          '</div>' +
          '<button type="button" class="btn btn-sm" id="btn-dlg-em-close">Close</button>' +
        '</div>' +
        '<div class="seg-group" role="tablist" aria-label="2-step email selector" style="margin-bottom:12px">' +
          '<button type="button" role="tab" aria-selected="true" class="seg-btn active" id="tab-em-1">Email 1 — Intro + 2-page PDF attached</button>' +
          '<button type="button" role="tab" aria-selected="false" class="seg-btn" id="tab-em-2">Email 2 — Reply with micropage link</button>' +
        '</div>' +
        '<div id="dlg-em-note" style="font-size:12.5px;color:var(--text-secondary);background:var(--bg-subtle);padding:8px 12px;border-radius:8px;margin-bottom:12px"></div>' +
        '<div id="dlg-em-warnings" class="notice-banner" style="margin-bottom:12px" hidden></div>' +
        '<div style="display:grid;gap:8px;margin-bottom:12px">' +
          '<label style="font-size:12px;font-weight:600" for="dlg-em-subject">Subject</label>' +
          '<div style="display:flex;gap:6px">' +
            '<input class="input" id="dlg-em-subject" style="flex:1" />' +
            '<button type="button" class="btn btn-sm" id="btn-em-copy-subj">Copy subject</button>' +
          '</div>' +
          '<label style="font-size:12px;font-weight:600" for="dlg-em-body">Message</label>' +
          '<textarea class="textarea" id="dlg-em-body" rows="8"></textarea>' +
          '<label style="font-size:12px;font-weight:600;margin-top:4px" for="dlg-em-instructions">Redraft with specific instructions (optional)</label>' +
          '<div style="display:flex;gap:6px">' +
            '<input class="input" id="dlg-em-instructions" style="flex:1" placeholder="e.g. Make it shorter, mention their 5.2s mobile LCP, softer tone..." />' +
            '<button type="button" class="btn btn-sm" id="btn-em-regen">Redraft with AI</button>' +
          '</div>' +
        '</div>' +
        '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
            '<button type="button" class="btn btn-sm" id="btn-em-copy-body">Copy message</button>' +
            '<button type="button" class="btn btn-sm" id="btn-em-copy-wa" hidden>Copy WA text</button>' +
            '<a class="btn btn-sm" id="btn-em-brief-pdf" href="#" target="_blank">Download 2-page PDF</a>' +
          '</div>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
            '<button type="button" class="btn btn-sm" id="btn-em-gmail-draft">Save to Gmail drafts</button>' +
            '<button type="button" class="btn btn-primary btn-sm" id="btn-em-mark-sent">Mark Email 1 sent</button>' +
          '</div>' +
        '</div>' +
      '</dialog>';

    syncIntakeVisibility();
    bindSheetEvents();
  }

  function renderSheetRowHtml(row, idx) {
    const l = row.lead;
    const c = row.primaryContact;
    const a = row.latestAudit;
    const o = row.outreachSummary || {};
    const crm = row.crmOutreach || { emailStatus: 'not_drafted' };
    const emailStatus = crm.emailStatus || 'not_drafted';
    const ai = row.aiCrmFields || {};
    const hasAudit = Boolean(a);
    const domainEnc = encodeURIComponent(l.registrableDomain);

    const searchBlob = [
      l.registrableDomain,
      l.companyName || '',
      c ? (c.fullName || '') + ' ' + c.email : '',
      ai.topCompetitorAndGap || '',
      ai.primaryOutreachGoals || '',
      ai.onlineVisibilityAndIssue || '',
      ai.angle || '',
      ai.topFindings || '',
      l.ownerNotes || '',
    ].join(' ').toLowerCase();

    const pillCats = ['all'];
    if (hasAudit) pillCats.push('audited');
    if (emailStatus === 'email_1_sent' || emailStatus === 'followup_sent') pillCats.push('in_outreach');
    if (emailStatus === 'replied' || emailStatus === 'followup_ready') pillCats.push('replied');
    if (['tally_submitted', 'meeting_booked', 'proposal_sent', 'client_won'].includes(l.lifecycleState)) pillCats.push('booked');

    const scoreVal = l.latestHealthScore != null ? l.latestHealthScore : null;
    const icpTier = l.icpTier ? l.icpTier.toUpperCase() : '—';

    const micrositeCell = hasAudit
      ? (a.micrositeEnabled && a.publicSlug
          ? '<a class="gsheet-link" href="/r/' + encodeURIComponent(a.publicSlug) + '" target="_blank">/r/' + esc(a.publicSlug) + '</a>'
          : '<button type="button" class="gsheet-btn" data-sheet-publish="' + esc(a.id) + '">Publish</button>')
      : '<span class="gsheet-muted">—</span>';

    const emailBtnLabel =
      crm.followUp ? 'Email 2 — Micropage' : crm.email1 ? 'Email 1 — Intro + PDF' : 'Draft Email 1';

    return '<tr class="gsheet-row ' + (selectedLeadIds.has(l.id) ? 'is-selected' : '') + '" data-lead-id="' + esc(l.id) + '" data-email-status="' + esc(emailStatus) + '" data-pills="' + esc(pillCats.join(' ')) + '" data-search="' + esc(searchBlob) + '">' +
      '<td class="gsheet-rn"><input type="checkbox" class="row-select-chk" data-select-lead="' + esc(l.id) + '"' + (selectedLeadIds.has(l.id) ? ' checked' : '') + ' aria-label="Select row" /></td>' +
      '<td class="gsheet-rn">' + (idx + 1) + '</td>' +
      '<td>' +
        (hasAudit
          ? '<a class="gsheet-link mono" href="#/audits/' + domainEnc + '">' + esc(l.registrableDomain) + '</a>'
          : '<span class="mono">' + esc(l.registrableDomain) + '</span>') +
      '</td>' +
      '<td><input class="gsheet-cell-input" data-edit-lead="' + esc(l.id) + '" data-field="companyName" value="' + esc(l.companyName || '') + '" placeholder="Add company..." /></td>' +
      '<td>' +
        (c
          ? '<input class="gsheet-cell-input" data-edit-cname="' + esc(l.id) + '" data-contact-id="' + esc(c.id) + '" value="' + esc(c.fullName || c.firstName || '') + '" placeholder="Contact name..." />'
          : '<input class="gsheet-cell-input" data-new-cname="' + esc(l.id) + '" placeholder="Name..." />') +
      '</td>' +
      '<td class="col-cemail">' +
        (c
          ? '<div style="display:flex;gap:4px;align-items:center"><input class="gsheet-cell-input gsheet-cemail-input mono" data-edit-cemail="' + esc(l.id) + '" data-contact-id="' + esc(c.id) + '" value="' + esc(c.email) + '" /><button type="button" class="gsheet-btn" data-update-contact="' + esc(l.id) + '" data-contact-id="' + esc(c.id) + '">Save</button></div>'
          : '<div style="display:flex;gap:4px;align-items:center"><input class="gsheet-cell-input gsheet-cemail-input mono" data-new-cemail="' + esc(l.id) + '" placeholder="email@domain..." /><button type="button" class="gsheet-btn" data-save-contact="' + esc(l.id) + '">Save</button></div>') +
        (row.decisionMaker
          ? '<div style="font-size:11px;color:#475569;margin-top:2px;display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
              '<span class="badge badge-neutral" title="Source: ' + esc(row.decisionMaker.source || 'site') + '">' +
                esc(row.decisionMaker.fullName) +
                (row.decisionMaker.roleTitle ? ' · ' + esc(row.decisionMaker.roleTitle) : '') +
              '</span>' +
              (row.decisionMaker.linkedinUrl
                ? '<a class="gsheet-link" href="' + esc(row.decisionMaker.linkedinUrl) + '" target="_blank" rel="noopener noreferrer">in</a>'
                : '') +
            '</div>'
          : '') +
      '</td>' +
      '<td class="num mono">' + (scoreVal != null ? '<span class="badge ' + scoreClass(scoreVal) + '">' + scoreVal + '</span>' : '—') + '</td>' +
      '<td><span class="badge badge-neutral">' + esc(icpTier) + '</span></td>' +
      '<td class="col-ai mono" style="white-space:nowrap">' + esc(ai.auditAccuracyPct || '—') + '</td>' +
      '<td class="col-ai"><div class="gsheet-ai-cell" title="' + esc(ai.topCompetitorAndGap || '') + '">' + esc(ai.topCompetitorAndGap || '—') + '</div></td>' +
      '<td class="col-ai"><div class="gsheet-ai-cell" title="' + esc(ai.primaryOutreachGoals || '') + '">' + esc(ai.primaryOutreachGoals || '—') + '</div></td>' +
      '<td class="col-ai"><div class="gsheet-ai-cell" title="' + esc(ai.onlineVisibilityAndIssue || '') + '">' + esc(ai.onlineVisibilityAndIssue || '—') + '</div></td>' +
      '<td class="col-ai"><div class="gsheet-ai-cell" title="' + esc(ai.angle || '') + '">' + esc(ai.angle || '—') + '</div></td>' +
      '<td class="col-ai"><div class="gsheet-ai-cell" title="' + esc(ai.topFindings || '') + '">' + esc(ai.topFindings || '—') + '</div></td>' +
      '<td>' +
        '<select class="gsheet-select" data-email-status-lead="' + esc(l.id) + '"' + (!hasAudit ? ' disabled' : '') + '>' +
          EMAIL_STATUS_OPTS.map(([k, lbl]) => '<option value="' + k + '"' + (emailStatus === k ? ' selected' : '') + '>' + esc(lbl) + '</option>').join('') +
        '</select>' +
      '</td>' +
      '<td>' +
        '<div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap">' +
          (hasAudit
            ? '<button type="button" class="gsheet-btn" data-open-email="' + esc(l.id) + '">' + esc(emailBtnLabel) + '</button>'
            : '<span class="gsheet-muted">—</span>') +
          (row.whatsappOutreachUrl
            ? '<a class="gsheet-btn" style="text-decoration:none;color:#15803D;border-color:#86EFAC;background:#F0FDF4" href="' + esc(row.whatsappOutreachUrl) + '" target="_blank" rel="noopener noreferrer" title="Open manual WhatsApp intro (' + esc(row.whatsappNumber || '') + ')">WhatsApp</a>'
            : '') +
        '</div>' +
      '</td>' +
      '<td>' + micrositeCell + '</td>' +
      '<td class="num mono">' + (a ? a.micrositeViewsCount : 0) + ' / ' + (o.openCount || 0) + '</td>' +
      '<td>' +
        '<select class="gsheet-select" data-stage-lead="' + esc(l.id) + '">' +
          SHEET_STAGES.map(([k, lbl]) => '<option value="' + k + '"' + (l.lifecycleState === k ? ' selected' : '') + '>' + esc(lbl) + '</option>').join('') +
        '</select>' +
      '</td>' +
      '<td><input class="gsheet-cell-input" data-edit-lead="' + esc(l.id) + '" data-field="ownerNotes" value="' + esc(l.ownerNotes || '') + '" placeholder="Add note..." /></td>' +
      '<td style="white-space:nowrap">' +
        (hasAudit
          ? '<a class="gsheet-btn" style="text-decoration:none" href="#/audits/' + domainEnc + '">Open</a>'
          : '<button type="button" class="gsheet-btn" data-sheet-audit="' + esc(l.normalizedUrl) + '">Run audit</button>') +
      '</td>' +
    '</tr>';
  }

  function bindSheetEvents() {
    const modalCtrl = typeof bindSheetEmailModalEvents === 'function' ? bindSheetEmailModalEvents() : null;

    const prevBtn = $('btn-page-prev');
    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        sheetOffset = Math.max(0, sheetOffset - SHEET_PAGE_SIZE);
        renderSheetView();
      });
    }
    const nextBtn = $('btn-page-next');
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        if (sheetOffset + sheetRowsCache.length < sheetTotalRows) {
          sheetOffset += SHEET_PAGE_SIZE;
          renderSheetView();
        }
      });
    }

    const dismissReadyBtn = $('btn-dismiss-readiness');
    if (dismissReadyBtn) {
      dismissReadyBtn.addEventListener('click', () => {
        sessionStorage.setItem('magnify_readiness_dismissed', '1');
        const strip = $('readiness-strip');
        if (strip) strip.remove();
      });
    }

    const resumeBtn = $('btn-batch-resume');
    if (resumeBtn) {
      resumeBtn.addEventListener('click', async () => {
        resumeBtn.disabled = true;
        try {
          const res = await apiFetch('/api/batch/resume', { method: 'POST' });
          const d = await res.json().catch(() => ({}));
          if (res.ok) {
            showToast('Resumed batch queue');
            if (Array.isArray(d.jobs) && d.jobs[0] && typeof watchBackgroundJob === 'function') {
              watchBackgroundJob(d.jobs[0]);
            }
            renderSheetView();
          } else {
            showToast(d.error || 'Could not resume batch');
          }
        } finally {
          resumeBtn.disabled = false;
        }
      });
    }

    const clearBatchBtn = $('btn-batch-clear');
    if (clearBatchBtn) {
      clearBatchBtn.addEventListener('click', async () => {
        clearBatchBtn.disabled = true;
        try {
          const res = await apiFetch('/api/batch/clear', { method: 'POST' });
          const d = await res.json().catch(() => ({}));
          if (res.ok) {
            showToast('Batch queue cleared');
            renderSheetView();
          } else {
            showToast(d.error || 'Could not clear batch queue');
          }
        } finally {
          clearBatchBtn.disabled = false;
        }
      });
    }

    const hideIntakeBtn = $('btn-intake-hide');
    if (hideIntakeBtn) {
      hideIntakeBtn.addEventListener('click', () => toggleIntakePanel(false));
    }

    document.querySelectorAll('[data-intake-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeIntakeMode = btn.getAttribute('data-intake-mode') || 'single';
        document.querySelectorAll('[data-intake-mode]').forEach((b) => {
          const isAct = b === btn;
          b.classList.toggle('active', isAct);
          b.setAttribute('aria-selected', isAct ? 'true' : 'false');
        });
        const singleFrm = $('frm-intake-single');
        const batchBox = $('box-intake-batch');
        if (singleFrm) singleFrm.hidden = activeIntakeMode !== 'single';
        if (batchBox) batchBox.hidden = activeIntakeMode !== 'batch';
        syncIntakeVisibility();
      });
    });

    const singleFrm = $('frm-intake-single');
    if (singleFrm) {
      singleFrm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const url = ($('intake-url').value || '').trim();
        if (!url) {
          showToast('Enter a website URL to audit');
          return;
        }
        const keyword = ($('intake-keyword').value || '').trim();
        const city = ($('intake-city').value || '').trim();
        const companyName = ($('intake-company').value || '').trim();
        const contactName = ($('intake-cname').value || '').trim();
        const contactEmail = ($('intake-cemail').value || '').trim();
        const runBtn = $('btn-intake-run');
        if (runBtn) runBtn.disabled = true;

        try {
          const res = await apiFetch('/api/audits/run', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              url,
              country: 'za',
              ...(keyword ? { keyword } : {}),
              ...(city ? { city } : {}),
              ...(companyName ? { companyName } : {}),
              ...(contactName ? { contactName } : {}),
              ...(contactEmail ? { contactEmail } : {}),
            }),
          });
          const payload = await res.json().catch(() => ({}));
          if (!res.ok) {
            showToast(payload.error || 'Could not start audit');
            return;
          }
          $('intake-url').value = '';
          $('intake-keyword').value = '';
          $('intake-city').value = '';
          $('intake-company').value = '';
          $('intake-cname').value = '';
          $('intake-cemail').value = '';
          if (sheetRowsCache.length > 0) toggleIntakePanel(false);
          showToast('Full audit started');
          if (payload.job && typeof watchBackgroundJob === 'function') {
            watchBackgroundJob(payload.job);
          }
        } finally {
          if (runBtn) runBtn.disabled = false;
        }
      });
    }

    function updateBatchPreview() {
      const txt = ($('intake-batch-text').value || '').trim();
      const out = $('intake-batch-preview');
      if (!out) return;
      if (!txt) {
        out.textContent = 'Paste URLs or choose a .csv file';
        return;
      }
      const p = previewBatchTextClient(txt);
      const parts = [p.validRows + ' valid'];
      if (p.duplicateCount > 0) parts.push(p.duplicateCount + ' existing');
      if (p.invalidCount > 0) parts.push(p.invalidCount + ' skipped');
      if (p.invalidEmailCount > 0) parts.push(p.invalidEmailCount + ' bad email');
      if (p.exceedsCap) parts.push('exceeds ' + p.batchCap + '-row batch limit');
      out.textContent = parts.join(' · ');
    }

    const batchTextarea = $('intake-batch-text');
    if (batchTextarea) {
      batchTextarea.addEventListener('input', updateBatchPreview);
      batchTextarea.addEventListener('keydown', (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
          if (e.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          $('btn-intake-run-batch').click();
        }
      });
    }

    const csvFileInp = $('intake-csv-file');
    if (csvFileInp) {
      csvFileInp.addEventListener('change', (e) => {
        const f = e.target.files && e.target.files[0];
        if (!f) return;
        const reader = new FileReader();
        reader.onload = () => {
          $('intake-batch-text').value = String(reader.result || '');
          updateBatchPreview();
        };
        reader.readAsText(f);
      });
    }

    const importOnlyBtn = $('btn-intake-import-only');
    if (importOnlyBtn) {
      importOnlyBtn.addEventListener('click', async () => {
        const csvText = ($('intake-batch-text').value || '').trim();
        if (!csvText) { showToast('Paste URLs or choose a .csv file first'); return; }
        importOnlyBtn.disabled = true;
        try {
          const res = await apiFetch('/api/leads/import-csv', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ csvText, defaultCountry: 'za' }),
          });
          const d = await res.json().catch(() => ({}));
          if (res.ok) {
            $('intake-batch-text').value = '';
            toggleIntakePanel(false);
            showToast('Imported ' + d.importedCount + ' lead(s)');
            renderSheetView();
          } else {
            showToast(d.error || 'Import failed');
          }
        } finally {
          importOnlyBtn.disabled = false;
        }
      });
    }

    const runBatchBtn = $('btn-intake-run-batch');
    if (runBatchBtn) {
      runBatchBtn.addEventListener('click', async () => {
        const csvText = ($('intake-batch-text').value || '').trim();
        if (!csvText) { showToast('Paste URLs or choose a .csv file first'); return; }
        runBatchBtn.disabled = true;
        try {
          const pRes = await apiFetch('/api/audits/parse-csv', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ csvText, defaultCountry: 'za' }),
          });
          const pData = await pRes.json().catch(() => ({}));
          const leads = pData.leads || [];
          if (!pRes.ok || leads.length === 0) {
            showToast(pData.error || 'No valid URLs found');
            return;
          }
          const bRes = await apiFetch('/api/audits/batch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ leads }),
          });
          const bData = await bRes.json().catch(() => ({}));
          if (bRes.ok) {
            $('intake-batch-text').value = '';
            toggleIntakePanel(false);
            showToast('Queued ' + (bData.jobs ? bData.jobs.length : leads.length) + ' audit(s)');
            if (Array.isArray(bData.jobs) && bData.jobs[0] && typeof watchBackgroundJob === 'function') {
              watchBackgroundJob(bData.jobs[0]);
            }
            renderSheetView();
          } else {
            showToast(bData.error || 'Could not queue batch');
          }
        } finally {
          runBatchBtn.disabled = false;
        }
      });
    }

    const toggleAiColsBtn = $('btn-toggle-ai-cols');
    if (toggleAiColsBtn) {
      toggleAiColsBtn.addEventListener('click', () => {
        showAiCols = !showAiCols;
        localStorage.setItem('magnify_show_ai_cols', showAiCols ? '1' : '0');
        const tbl = $('gsheet-table');
        if (tbl) tbl.classList.toggle('is-compact', !showAiCols);
        toggleAiColsBtn.setAttribute('aria-pressed', showAiCols ? 'true' : 'false');
        toggleAiColsBtn.textContent = showAiCols ? 'Hide AI columns' : 'AI columns';
      });
    }

    function syncSelectionToolbar() {
      const bulkBar = $('sheet-bulk-bar');
      const countLbl = $('bulk-count-label');
      const selAll = $('chk-select-all');

      const validIds = new Set(sheetRowsCache.map((r) => r.lead.id));
      for (const id of Array.from(selectedLeadIds)) {
        if (!validIds.has(id)) selectedLeadIds.delete(id);
      }

      const cnt = selectedLeadIds.size;
      if (bulkBar) bulkBar.hidden = cnt === 0;
      if (countLbl) countLbl.textContent = cnt + ' selected';

      if (selAll) {
        const visibleRows = Array.from(document.querySelectorAll('#gsheet-tbody tr.gsheet-row')).filter((tr) => !tr.hidden);
        const allChecked = visibleRows.length > 0 && visibleRows.every((tr) => selectedLeadIds.has(tr.getAttribute('data-lead-id')));
        const someChecked = visibleRows.some((tr) => selectedLeadIds.has(tr.getAttribute('data-lead-id')));
        selAll.checked = allChecked;
        selAll.indeterminate = !allChecked && someChecked;
      }
    }
    syncSelectionToolbar();

    $('chk-select-all').addEventListener('change', () => {
      const checked = $('chk-select-all').checked;
      document.querySelectorAll('#gsheet-tbody tr.gsheet-row').forEach((tr) => {
        if (tr.hidden) return;
        const id = tr.getAttribute('data-lead-id');
        if (!id) return;
        if (checked) selectedLeadIds.add(id);
        else selectedLeadIds.delete(id);
        tr.classList.toggle('is-selected', checked);
        const chk = tr.querySelector('[data-select-lead]');
        if (chk) chk.checked = checked;
      });
      syncSelectionToolbar();
    });

    $('btn-bulk-clear').addEventListener('click', () => {
      selectedLeadIds.clear();
      document.querySelectorAll('#gsheet-tbody tr.gsheet-row').forEach((tr) => {
        tr.classList.remove('is-selected');
        const chk = tr.querySelector('[data-select-lead]');
        if (chk) chk.checked = false;
      });
      syncSelectionToolbar();
    });

    async function runBulkAction(action, extra) {
      const leadIds = Array.from(selectedLeadIds);
      if (leadIds.length === 0) return;
      const bulkBtn = $('btn-bulk-audit');
      if (bulkBtn) bulkBtn.disabled = true;
      try {
        const res = await apiFetch('/api/sheet/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ leadIds, action, ...(extra || {}) }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if ($('sel-bulk-stage')) $('sel-bulk-stage').value = '';
          showToast(data.error || 'Bulk action failed');
          return;
        }
        if (action === 'run_full_audit' && Array.isArray(data.startedJobs) && data.startedJobs[0] && data.startedJobs[0].job && typeof watchBackgroundJob === 'function') {
          watchBackgroundJob(data.startedJobs[0].job);
        }
        selectedLeadIds.clear();
        if (action === 'delete' && typeof refreshSidebarAndStatus === 'function') {
          await refreshSidebarAndStatus();
        }
        showToast(action === 'delete' ? 'Deleted ' + data.affected + ' lead(s)' : 'Updated ' + data.affected + ' lead(s)');
        renderSheetView();
      } finally {
        if (bulkBtn) bulkBtn.disabled = false;
      }
    }

    $('btn-bulk-audit').addEventListener('click', () => runBulkAction('run_full_audit'));
    $('sel-bulk-stage').addEventListener('change', () => {
      const st = $('sel-bulk-stage').value;
      if (!st) return;
      runBulkAction('set_stage', { stage: st });
    });
    $('btn-bulk-delete').addEventListener('click', () => {
      $('dlg-bulk-del-msg').textContent = 'Permanently delete ' + selectedLeadIds.size + ' selected lead(s), contacts, and audit records?';
      $('dlg-bulk-delete').showModal();
    });
    $('btn-bulk-del-cancel').addEventListener('click', () => $('dlg-bulk-delete').close());
    $('btn-bulk-del-confirm').addEventListener('click', () => {
      $('dlg-bulk-delete').close();
      runBulkAction('delete');
    });

    document.querySelectorAll('[data-select-lead]').forEach((chk) => {
      chk.addEventListener('change', () => {
        const id = chk.getAttribute('data-select-lead');
        if (chk.checked) selectedLeadIds.add(id);
        else selectedLeadIds.delete(id);
        const tr = chk.closest('tr.gsheet-row');
        if (tr) tr.classList.toggle('is-selected', chk.checked);
        syncSelectionToolbar();
      });
    });

    document.querySelectorAll('[data-open-email]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (modalCtrl) modalCtrl.openEmailModal(btn.getAttribute('data-open-email'));
      });
    });

    document.querySelectorAll('[data-email-status-lead]').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const leadId = sel.getAttribute('data-email-status-lead');
        const emailStatus = sel.value;
        const res = await apiFetch('/api/sheet/' + encodeURIComponent(leadId) + '/email-status', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ emailStatus }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          if (emailStatus === 'replied') {
            showToast('Reply logged — micropage published & Email 2 drafted');
            await renderSheetView();
            if (modalCtrl) modalCtrl.openEmailModal(leadId, 'followup_microsite');
          } else {
            showToast(emailStatus === 'email_1_sent' ? 'Email 1 marked sent — tracking started' : 'Email status updated');
            renderSheetView();
          }
        } else {
          showToast(data.error || 'Failed to update email status');
          renderSheetView();
        }
      });
    });

    function applyFilter() {
      const q = ($('sheet-search').value || '').trim().toLowerCase();
      const es = $('sheet-email-filter').value;
      let visible = 0;
      document.querySelectorAll('#gsheet-tbody tr.gsheet-row').forEach((tr) => {
        const matchQ = !q || (tr.getAttribute('data-search') || '').includes(q);
        const matchE = !es || tr.getAttribute('data-email-status') === es;
        const pills = (tr.getAttribute('data-pills') || '').split(' ');
        const matchP = activeSheetPill === 'all' || pills.includes(activeSheetPill);
        const show = matchQ && matchE && matchP;
        tr.hidden = !show;
        if (show) visible += 1;
      });
      $('sheet-count-badge').textContent = visible + ' of ' + sheetTotalRows + ' leads';
      syncSelectionToolbar();
    }
    $('sheet-search').addEventListener('input', applyFilter);
    $('sheet-email-filter').addEventListener('change', applyFilter);
    document.querySelectorAll('[data-sheet-pill]').forEach((pillBtn) => {
      pillBtn.addEventListener('click', () => {
        activeSheetPill = pillBtn.getAttribute('data-sheet-pill');
        document.querySelectorAll('[data-sheet-pill]').forEach((b) => b.classList.toggle('active', b === pillBtn));
        applyFilter();
      });
    });
    applyFilter();

    document.querySelectorAll('[data-edit-lead]').forEach((inp) => {
      inp.addEventListener('change', async () => {
        const leadId = inp.getAttribute('data-edit-lead');
        const field = inp.getAttribute('data-field');
        const payload = {};
        payload[field] = inp.value;
        const res = await apiFetch('/api/leads/' + encodeURIComponent(leadId), {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (res.ok) showToast('Saved');
        else showToast('Save failed');
      });
    });

    document.querySelectorAll('[data-stage-lead]').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const leadId = sel.getAttribute('data-stage-lead');
        const toState = sel.value;
        const res = await apiFetch('/api/leads/' + encodeURIComponent(leadId) + '/state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ toState }),
        });
        if (res.ok) {
          showToast('Stage updated to ' + toState);
          renderSheetView();
        } else {
          const err = await res.json().catch(() => ({}));
          showToast(err.error || 'Stage transition blocked by safety rule');
          renderSheetView();
        }
      });
    });

    document.querySelectorAll('[data-save-contact]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const leadId = btn.getAttribute('data-save-contact');
        const tr = btn.closest('tr');
        const nameInp = tr ? tr.querySelector('[data-new-cname]') : null;
        const emailInp = tr ? tr.querySelector('[data-new-cemail]') : null;
        const email = emailInp ? emailInp.value.trim() : '';
        if (!email) { showToast('Enter a valid email'); return; }
        btn.disabled = true;
        btn.textContent = 'Saving...';
        let savedOk = false;
        try {
          const res = await apiFetch('/api/leads/' + encodeURIComponent(leadId) + '/contacts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              fullName: nameInp ? nameInp.value.trim() || undefined : undefined,
              email,
              isPrimary: true,
            }),
          });
          if (res.ok) {
            savedOk = true;
            btn.classList.add('is-saved');
            btn.textContent = 'Saved';
            showToast('Contact saved');
            setTimeout(() => renderSheetView(), 900);
          } else {
            const err = await res.json().catch(() => ({}));
            showToast(err.error || 'Invalid email');
          }
        } catch {
          showToast('Network error saving contact');
        } finally {
          if (!savedOk) {
            btn.disabled = false;
            btn.textContent = 'Save';
          }
        }
      });
    });

    document.querySelectorAll('[data-update-contact]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const leadId = btn.getAttribute('data-update-contact');
        const contactId = btn.getAttribute('data-contact-id');
        const tr = btn.closest('tr');
        const nameInp = tr ? tr.querySelector('[data-edit-cname]') : null;
        const emailInp = tr ? tr.querySelector('[data-edit-cemail]') : null;
        const email = emailInp ? emailInp.value.trim() : '';
        if (!email) { showToast('Enter a valid email'); return; }
        btn.disabled = true;
        btn.textContent = 'Saving...';
        try {
          const res = await apiFetch('/api/leads/' + encodeURIComponent(leadId) + '/contacts/' + encodeURIComponent(contactId), {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              fullName: nameInp ? nameInp.value.trim() : '',
              email,
            }),
          });
          if (res.ok) {
            btn.classList.add('is-saved');
            btn.textContent = 'Saved';
            showToast('Contact saved');
            setTimeout(() => {
              btn.classList.remove('is-saved');
              btn.textContent = 'Save';
              btn.disabled = false;
            }, 1500);
          } else {
            const err = await res.json().catch(() => ({}));
            showToast(err.error || 'Could not update contact');
            btn.disabled = false;
            btn.textContent = 'Save';
          }
        } catch {
          showToast('Network error updating contact');
          btn.disabled = false;
          btn.textContent = 'Save';
        }
      });
    });

    document.querySelectorAll('[data-sheet-publish]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const auditId = btn.getAttribute('data-sheet-publish');
        btn.disabled = true;
        try {
          const res = await apiFetch('/api/audits/' + encodeURIComponent(auditId) + '/toggle-microsite', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled: true }),
          });
          if (res.ok) {
            showToast('Microsite published');
            renderSheetView();
          } else {
            showToast('Failed to publish microsite');
          }
        } finally {
          btn.disabled = false;
        }
      });
    });

    document.querySelectorAll('[data-sheet-audit]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const url = btn.getAttribute('data-sheet-audit');
        btn.disabled = true;
        try {
          const res = await apiFetch('/api/audits/run', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url, country: 'za' }),
          });
          if (res.ok) {
            const j = await res.json();
            showToast('Full audit started for ' + url);
            if (typeof watchBackgroundJob === 'function') watchBackgroundJob(j.job);
          } else {
            showToast('Could not start audit');
          }
        } finally {
          btn.disabled = false;
        }
      });
    });
  }
`;
