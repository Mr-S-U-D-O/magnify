/**
 * Magnify Leads Sheet & Collapsible Top Intake (`#/sheet`).
 * - Collapsible single-screen intake drawer toggled from the topbar `+ New Lead` button
 * - Single URL front-and-center (`Run audit` in 1 click) + `<details>` optional fields + inline `Paste list / CSV` toggle
 * - Unified quiet filter/search bar with collapsible AI breakdown columns (no duplicate New Lead or Sync Gmail buttons)
 * - Direct Full Audit execution (zero Pre-Screen / Verdict stopgap, ZA default)
 */
export const DASHBOARD_SHEET_JS = `
  const SHEET_STAGES = [
    ['new', 'New'],
    ['queued_for_audit', 'Queued'],
    ['audited', 'Audited'],
    ['ready_for_outreach', 'Ready'],
    ['in_sequence', 'In Sequence'],
    ['replied_positive', 'Replied +'],
    ['replied_neutral', 'Replied ~'],
    ['replied_negative', 'Replied -'],
    ['tally_submitted', 'Tally Submitted'],
    ['meeting_booked', 'Meeting Booked'],
    ['proposal_sent', 'Proposal Sent'],
    ['client_won', 'Client Won'],
    ['client_lost', 'Client Lost'],
    ['bounced', 'Bounced'],
    ['unsubscribed', 'Unsubscribed'],
  ];

  const EMAIL_STATUS_OPTS = [
    ['not_drafted', 'Not Drafted'],
    ['email_1_ready', '1st Ready'],
    ['email_1_sent', '1st Sent'],
    ['replied', 'Replied'],
    ['followup_ready', 'Follow-Up Ready'],
    ['followup_sent', 'Follow-Up Sent'],
    ['bounced', 'Bounced'],
  ];

  let sheetRowsCache = [];
  let activeSheetPill = 'all';
  let selectedLeadIds = new Set();
  let operatorPostalCache = '';
  let intakeOpenState = null;
  let activeIntakeMode = 'single';
  let showAiCols = localStorage.getItem('magnify_show_ai_cols') === '1';

  function previewBatchTextClient(rawText) {
    const raw = (rawText || '').replace(/^\\uFEFF/, '').trim();
    if (!raw) return { validRows: 0, duplicateCount: 0, invalidCount: 0 };
    const lines = raw.split(/\\r?\\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) return { validRows: 0, duplicateCount: 0, invalidCount: 0 };

    const splitLine = (line) => {
      const cols = [];
      let cur = '';
      let inQ = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (inQ) {
          if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; }
          else if (ch === '"') inQ = false;
          else cur += ch;
        } else if (ch === '"') inQ = true;
        else if (ch === ',') { cols.push(cur.trim()); cur = ''; }
        else cur += ch;
      }
      cols.push(cur.trim());
      return cols;
    };

    const firstCols = splitLine(lines[0]).map((c) => c.toLowerCase().replace(/[\\s-]+/g, '_'));
    const urlAliases = ['url', 'website', 'site', 'domain', 'web', 'source_url'];
    const urlIdx = firstCols.findIndex((h) => urlAliases.includes(h));
    const hasHeader = urlIdx >= 0 || (firstCols.length >= 2 && urlAliases.some((a) => firstCols.includes(a)));
    const startIdx = hasHeader ? 1 : 0;
    const colIdx = urlIdx >= 0 ? urlIdx : 0;
    const existingDomains = new Set(sheetRowsCache.map((r) => (r.lead.registrableDomain || '').toLowerCase()));

    let validRows = 0;
    let duplicateCount = 0;
    let invalidCount = 0;

    for (let i = startIdx; i < lines.length; i++) {
      const cols = splitLine(lines[i]);
      const rawUrl = (cols[colIdx] || '').trim();
      if (!rawUrl || !rawUrl.includes('.')) {
        invalidCount += 1;
        continue;
      }
      const host = rawUrl.toLowerCase().replace(/^https?:\\/\\//, '').split('/')[0].split(':')[0].replace(/^www\\./, '');
      if (existingDomains.has(host)) duplicateCount += 1;
      validRows += 1;
    }

    return { validRows, duplicateCount, invalidCount };
  }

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

    const [res, readyRes, batchRes, opRes] = await Promise.all([
      fetch('/api/sheet').catch(() => null),
      fetch('/api/system/readiness').catch(() => null),
      fetch('/api/batch/state').catch(() => null),
      fetch('/api/operator').catch(() => null),
    ]);

    if (!res || !res.ok) {
      $('app-view').innerHTML = '<div class="sheet-page"><div class="card">Failed to load leads.</div></div>';
      return;
    }
    const data = await res.json();
    const readiness = readyRes && readyRes.ok ? await readyRes.json() : null;
    const batchData = batchRes && batchRes.ok ? await batchRes.json() : { state: null };
    const opData = opRes && opRes.ok ? await opRes.json() : { operator: null };
    operatorPostalCache = (opData.operator && opData.operator.physicalPostalAddress) ? opData.operator.physicalPostalAddress : '';

    const rows = data.rows || [];
    sheetRowsCache = rows;
    if (intakeOpenState === null) {
      intakeOpenState = rows.length === 0;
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
          ['templatesReady', 'Outreach templates', '#/outreach'],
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
              '<button type="button" class="seg-btn ' + (activeIntakeMode === 'single' ? 'active' : '') + '" data-intake-mode="single">Single website</button>' +
              '<button type="button" class="seg-btn ' + (activeIntakeMode === 'batch' ? 'active' : '') + '" data-intake-mode="batch">Paste list / CSV</button>' +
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
            '<textarea class="textarea mono" id="intake-batch-text" rows="4" placeholder="Paste one URL per line, or CSV rows (url, keyword, city, contact_email):&#10;https://acmeplumbing.co.za&#10;https://smileclinic.co.za, dentist, Johannesburg, info@smileclinic.co.za" style="font-size:12.5px"></textarea>' +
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
            '<span class="mono" id="sheet-count-badge" style="font-size:12px;color:var(--text-muted)">' + rows.length + ' leads</span>' +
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

        '<div class="gsheet-wrap" tabindex="0" role="region" aria-label="Leads table">' +
          '<table class="gsheet ' + (showAiCols ? '' : 'is-compact') + '" id="gsheet-table">' +
            '<thead>' +
              '<tr>' +
                '<th class="gsheet-rn" style="width:28px"><input type="checkbox" id="chk-select-all" aria-label="Select all visible leads" /></th>' +
                '<th class="gsheet-rn">#</th>' +
                '<th>Domain / Website</th>' +
                '<th>Company</th>' +
                '<th>Contact Name</th>' +
                '<th>Contact Email</th>' +
                '<th class="num">Score</th>' +
                '<th>ICP</th>' +
                '<th class="col-ai">Accuracy</th>' +
                '<th class="col-ai">Top Competitor &amp; Gap</th>' +
                '<th class="col-ai">Primary Outreach Goals</th>' +
                '<th class="col-ai">Online Visibility &amp; Issue</th>' +
                '<th class="col-ai">Angle</th>' +
                '<th class="col-ai">Top Findings</th>' +
                '<th>Email Status</th>' +
                '<th>AI Email</th>' +
                '<th>Dossier Page</th>' +
                '<th class="num">Views / Opens</th>' +
                '<th>Stage</th>' +
                '<th>Notes</th>' +
                '<th>Actions</th>' +
              '</tr>' +
            '</thead>' +
            '<tbody id="gsheet-tbody">' +
              (rows.length === 0
                ? '<tr><td colspan="21" style="text-align:center;padding:32px;color:var(--text-muted)">No leads yet. Paste a website URL above and click <strong>Run audit</strong>.</td></tr>'
                : rows.map((row, idx) => renderSheetRowHtml(row, idx)).join('')) +
            '</tbody>' +
          '</table>' +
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
            '<h1 style="font-size:16px;font-weight:600" id="dlg-em-title">AI Outreach Email</h1>' +
            '<div style="font-size:12.5px;color:var(--text-secondary)" id="dlg-em-subtitle"></div>' +
          '</div>' +
          '<button type="button" class="btn btn-sm" id="btn-dlg-em-close">Close</button>' +
        '</div>' +
        '<div class="seg-group" style="margin-bottom:12px">' +
          '<button type="button" class="seg-btn active" id="tab-em-1">1st Email (Summary Audit + 2p Brief)</button>' +
          '<button type="button" class="seg-btn" id="tab-em-2">Follow-Up (Dynamic Dossier Page)</button>' +
        '</div>' +
        '<div id="dlg-em-note" style="font-size:12.5px;color:var(--text-secondary);background:var(--bg-subtle);padding:8px 10px;border-radius:8px;margin-bottom:10px"></div>' +
        '<div id="dlg-em-warnings" class="notice-banner" style="margin-bottom:10px" hidden></div>' +
        '<div style="display:grid;gap:8px;margin-bottom:12px">' +
          '<label style="font-size:12px;font-weight:600" for="dlg-em-subject">Subject</label>' +
          '<div style="display:flex;gap:6px">' +
            '<input class="input" id="dlg-em-subject" style="flex:1" />' +
            '<button type="button" class="btn btn-sm" id="btn-em-copy-subj">Copy Subject</button>' +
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
            '<button type="button" class="btn btn-sm" id="btn-em-copy-body">Copy Message</button>' +
            '<a class="btn btn-sm" id="btn-em-brief-pdf" href="#" target="_blank">Download 2p Brief PDF</a>' +
          '</div>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
            '<button type="button" class="btn btn-sm" id="btn-em-gmail-draft">Save to Gmail Drafts</button>' +
            '<button type="button" class="btn btn-primary btn-sm" id="btn-em-mark-sent">Mark 1st Email Sent (Start Tracking)</button>' +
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
    const d = row.latestDeal;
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
      crm.followUp ? 'Open Follow-Up' : crm.email1 ? 'Open & Copy' : 'Generate Email';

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
          ? '<span>' + esc(c.fullName || c.firstName || '—') + '</span>'
          : '<input class="gsheet-cell-input" data-new-cname="' + esc(l.id) + '" placeholder="Name..." />') +
      '</td>' +
      '<td>' +
        (c
          ? '<span class="mono" style="font-size:12px">' + esc(c.email) + '</span>'
          : '<div style="display:flex;gap:4px"><input class="gsheet-cell-input mono" data-new-cemail="' + esc(l.id) + '" placeholder="email@domain..." /><button type="button" class="gsheet-btn" data-save-contact="' + esc(l.id) + '">Save</button></div>') +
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
        (hasAudit
          ? '<button type="button" class="gsheet-btn" data-open-email="' + esc(l.id) + '">' + esc(emailBtnLabel) + '</button>'
          : '<span class="gsheet-muted">—</span>') +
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
          ? '<a class="gsheet-btn" style="text-decoration:none" href="#/audits/' + domainEnc + '">Audit</a> '
          : '<button type="button" class="gsheet-btn" data-sheet-audit="' + esc(l.normalizedUrl) + '">Run audit</button> ') +
        (d
          ? '<span class="badge badge-pass">' + esc(d.stage) + '</span>'
          : '<button type="button" class="gsheet-btn" data-sheet-deal="' + esc(l.id) + '" data-domain="' + esc(l.registrableDomain) + '">+ Deal</button>') +
      '</td>' +
    '</tr>';
  }

  function bindSheetEvents() {
    let activeEmailLeadId = null;
    let activeEmailMode = 'email1_brief';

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
        const res = await fetch('/api/batch/resume', { method: 'POST' });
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
      });
    }

    const clearBatchBtn = $('btn-batch-clear');
    if (clearBatchBtn) {
      clearBatchBtn.addEventListener('click', async () => {
        await fetch('/api/batch/clear', { method: 'POST' });
        showToast('Batch queue cleared');
        renderSheetView();
      });
    }

    /* Collapsible Top Intake Wiring */
    const hideIntakeBtn = $('btn-intake-hide');
    if (hideIntakeBtn) {
      hideIntakeBtn.addEventListener('click', () => toggleIntakePanel(false));
    }

    document.querySelectorAll('[data-intake-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeIntakeMode = btn.getAttribute('data-intake-mode') || 'single';
        document.querySelectorAll('[data-intake-mode]').forEach((b) => b.classList.toggle('active', b === btn));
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
          const res = await fetch('/api/audits/run', {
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

    /* Inline Paste list / CSV Wiring */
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
        const res = await fetch('/api/leads/import-csv', {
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
      });
    }

    const runBatchBtn = $('btn-intake-run-batch');
    if (runBatchBtn) {
      runBatchBtn.addEventListener('click', async () => {
        const csvText = ($('intake-batch-text').value || '').trim();
        if (!csvText) { showToast('Paste URLs or choose a .csv file first'); return; }
        const pRes = await fetch('/api/audits/parse-csv', {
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
        const bRes = await fetch('/api/audits/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ leads }),
        });
        const bData = await bRes.json().catch(() => ({}));
        if (bRes.ok) {
          $('intake-batch-text').value = '';
          toggleIntakePanel(false);
          showToast('Queued ' + leads.length + ' audit(s)');
          if (Array.isArray(bData.jobs) && bData.jobs[0] && typeof watchBackgroundJob === 'function') {
            watchBackgroundJob(bData.jobs[0]);
          }
          renderSheetView();
        } else {
          showToast(bData.error || 'Could not queue batch');
        }
      });
    }

    /* Collapsible AI Columns Toggle */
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

    function updateEmailModalWarnings(serverErrorHtml) {
      const box = $('dlg-em-warnings');
      if (!box) return;
      const subj = $('dlg-em-subject').value || '';
      const body = $('dlg-em-body').value || '';
      const lint = lintOutreachCopyClient(subj, body);
      const msgs = [];
      if (!operatorPostalCache || operatorPostalCache.trim().length < 8) {
        msgs.push('Physical postal address is unset — required before Gmail Draft creation. <a href="#/settings" id="lnk-em-settings" style="color:inherit;text-decoration:underline">Configure in Settings</a>');
      }
      for (const e of lint.errors) msgs.push(esc(e));
      for (const w of lint.warnings) msgs.push(esc(w));
      if (serverErrorHtml) msgs.unshift(serverErrorHtml);

      if (msgs.length === 0) {
        box.hidden = true;
        box.innerHTML = '';
      } else {
        box.hidden = false;
        box.innerHTML = msgs.map((m) => '<div>' + m + '</div>').join('');
        const lnk = $('lnk-em-settings');
        if (lnk) lnk.addEventListener('click', () => $('dlg-sheet-email').close());
      }
    }

    function openEmailModal(leadId, preferredMode) {
      const row = sheetRowsCache.find((r) => r.lead.id === leadId);
      if (!row) return;
      activeEmailLeadId = leadId;
      const crm = row.crmOutreach || {};
      activeEmailMode = preferredMode || (crm.followUp ? 'followup_microsite' : 'email1_brief');

      $('dlg-em-title').textContent = (row.lead.companyName || row.lead.registrableDomain) + ' — AI Email';
      $('dlg-em-subtitle').textContent = row.primaryContact ? row.primaryContact.email : 'No contact email added yet (you can still copy)';
      const briefBtn = $('btn-em-brief-pdf');
      briefBtn.href = row.briefPdfUrl || '#';
      briefBtn.hidden = activeEmailMode !== 'email1_brief';
      $('dlg-em-instructions').value = '';

      function syncModalFields() {
        const curRow = sheetRowsCache.find((r) => r.lead.id === activeEmailLeadId) || row;
        const curCrm = curRow.crmOutreach || {};
        $('tab-em-1').classList.toggle('active', activeEmailMode === 'email1_brief');
        $('tab-em-2').classList.toggle('active', activeEmailMode === 'followup_microsite');
        briefBtn.hidden = activeEmailMode !== 'email1_brief';

        const draft = activeEmailMode === 'email1_brief' ? curCrm.email1 : curCrm.followUp;
        if (activeEmailMode === 'email1_brief') {
          $('dlg-em-note').textContent = '1st Email (No Pitch): Share the 2-Page Executive Brief PDF and ask if they want the full dossier. Save to Gmail Drafts or copy to send in Gmail, then mark Sent to start tracking.';
          $('btn-em-mark-sent').textContent = 'Mark 1st Email Sent (Start Tracking)';
        } else {
          $('dlg-em-note').textContent = 'Follow-Up Email: Triggered after reply, linking their dynamically generated dossier page (/r/' + ((curRow.latestAudit && curRow.latestAudit.publicSlug) || curRow.lead.registrableDomain) + ').';
          $('btn-em-mark-sent').textContent = 'Mark Follow-Up Sent';
        }
        $('dlg-em-subject').value = draft ? draft.subject : '';
        $('dlg-em-body').value = draft ? draft.bodyText : '';
        updateEmailModalWarnings();
      }

      syncModalFields();
      $('dlg-sheet-email').showModal();

      const curDraft = activeEmailMode === 'email1_brief' ? crm.email1 : crm.followUp;
      if (!curDraft) {
        generateForModal(activeEmailLeadId, activeEmailMode).then(syncModalFields);
      }

      $('tab-em-1').onclick = () => {
        activeEmailMode = 'email1_brief';
        syncModalFields();
        const r = sheetRowsCache.find((x) => x.lead.id === activeEmailLeadId);
        if (r && !(r.crmOutreach && r.crmOutreach.email1)) {
          generateForModal(activeEmailLeadId, 'email1_brief').then(syncModalFields);
        }
      };
      $('tab-em-2').onclick = () => {
        activeEmailMode = 'followup_microsite';
        syncModalFields();
        const r = sheetRowsCache.find((x) => x.lead.id === activeEmailLeadId);
        if (r && !(r.crmOutreach && r.crmOutreach.followUp)) {
          generateForModal(activeEmailLeadId, 'followup_microsite').then(syncModalFields);
        }
      };
    }

    async function generateForModal(leadId, mode, instructions) {
      showToast(instructions ? 'Redrafting email with your instructions...' : 'Generating AI email...');
      const res = await fetch('/api/sheet/' + encodeURIComponent(leadId) + '/generate-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          instructions: instructions || undefined,
          currentSubject: instructions ? $('dlg-em-subject').value : undefined,
          currentBody: instructions ? $('dlg-em-body').value : undefined,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        const row = sheetRowsCache.find((r) => r.lead.id === leadId);
        if (row) row.crmOutreach = data.crmOutreach;
        showToast('AI email ready');
      }
    }

    $('dlg-em-subject').addEventListener('input', () => updateEmailModalWarnings());
    $('dlg-em-body').addEventListener('input', () => updateEmailModalWarnings());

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
      const res = await fetch('/api/sheet/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leadIds, action, ...(extra || {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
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

    $('btn-dlg-em-close').addEventListener('click', () => {
      $('dlg-sheet-email').close();
      renderSheetView();
    });
    $('btn-em-copy-subj').addEventListener('click', async () => {
      await navigator.clipboard.writeText($('dlg-em-subject').value || '');
      showToast('Subject copied');
    });
    $('btn-em-copy-body').addEventListener('click', async () => {
      await navigator.clipboard.writeText($('dlg-em-body').value || '');
      showToast('Message copied');
    });
    $('btn-em-regen').addEventListener('click', async () => {
      if (!activeEmailLeadId) return;
      const instructions = ($('dlg-em-instructions').value || '').trim();
      await generateForModal(activeEmailLeadId, activeEmailMode, instructions);
      const r = sheetRowsCache.find((x) => x.lead.id === activeEmailLeadId);
      const d = r && r.crmOutreach ? (activeEmailMode === 'email1_brief' ? r.crmOutreach.email1 : r.crmOutreach.followUp) : null;
      if (d) {
        $('dlg-em-subject').value = d.subject;
        $('dlg-em-body').value = d.bodyText;
        updateEmailModalWarnings();
      }
    });
    $('btn-em-gmail-draft').addEventListener('click', async () => {
      if (!activeEmailLeadId) return;
      const res = await fetch('/api/sheet/' + encodeURIComponent(activeEmailLeadId) + '/gmail-draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: activeEmailMode,
          subject: $('dlg-em-subject').value,
          bodyText: $('dlg-em-body').value,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        updateEmailModalWarnings();
        showToast('Saved to Gmail Drafts');
      } else {
        const msg = data.error || 'Could not save Gmail draft';
        if (msg.toLowerCase().includes('postal') || msg.toLowerCase().includes('settings')) {
          updateEmailModalWarnings(esc(msg) + ' <a href="#/settings" id="lnk-em-settings-err" style="color:inherit;text-decoration:underline">Open Settings</a>');
          const errLnk = $('lnk-em-settings-err');
          if (errLnk) errLnk.addEventListener('click', () => $('dlg-sheet-email').close());
        } else {
          updateEmailModalWarnings(esc(msg));
        }
        showToast(msg);
      }
    });
    $('btn-em-mark-sent').addEventListener('click', async () => {
      if (!activeEmailLeadId) return;
      const targetStatus = activeEmailMode === 'email1_brief' ? 'email_1_sent' : 'followup_sent';
      const res = await fetch('/api/sheet/' + encodeURIComponent(activeEmailLeadId) + '/email-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          emailStatus: targetStatus,
          subject: $('dlg-em-subject').value,
          bodyText: $('dlg-em-body').value,
        }),
      });
      if (res.ok) {
        showToast(targetStatus === 'email_1_sent' ? '1st Email marked Sent — tracking started' : 'Follow-Up marked Sent');
        $('dlg-sheet-email').close();
        renderSheetView();
      } else {
        showToast('Failed to update email status');
      }
    });

    document.querySelectorAll('[data-open-email]').forEach((btn) => {
      btn.addEventListener('click', () => openEmailModal(btn.getAttribute('data-open-email')));
    });

    document.querySelectorAll('[data-email-status-lead]').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const leadId = sel.getAttribute('data-email-status-lead');
        const emailStatus = sel.value;
        const res = await fetch('/api/sheet/' + encodeURIComponent(leadId) + '/email-status', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ emailStatus }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          if (emailStatus === 'replied') {
            showToast('Reply logged — Dossier page published & Follow-Up drafted');
            await renderSheetView();
            openEmailModal(leadId, 'followup_microsite');
          } else {
            showToast(emailStatus === 'email_1_sent' ? '1st Email marked Sent — tracking started' : 'Email status updated');
            renderSheetView();
          }
        } else {
          showToast(data.error || 'Failed to update email status');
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
      $('sheet-count-badge').textContent = visible + ' leads';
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
        const res = await fetch('/api/leads/' + encodeURIComponent(leadId), {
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
        const res = await fetch('/api/leads/' + encodeURIComponent(leadId) + '/state', {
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
        const nameInp = document.querySelector('[data-new-cname="' + leadId + '"]');
        const emailInp = document.querySelector('[data-new-cemail="' + leadId + '"]');
        const email = emailInp ? emailInp.value.trim() : '';
        if (!email) { showToast('Enter a valid email'); return; }
        const res = await fetch('/api/leads/' + encodeURIComponent(leadId) + '/contacts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fullName: nameInp ? nameInp.value.trim() || undefined : undefined,
            email,
            isPrimary: true,
          }),
        });
        if (res.ok) {
          showToast('Contact saved');
          renderSheetView();
        } else {
          const err = await res.json().catch(() => ({}));
          showToast(err.error || 'Invalid email');
        }
      });
    });

    document.querySelectorAll('[data-sheet-publish]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const auditId = btn.getAttribute('data-sheet-publish');
        const res = await fetch('/api/audits/' + encodeURIComponent(auditId) + '/approve-review', { method: 'POST' });
        if (res.ok) {
          showToast('Dossier page published');
          renderSheetView();
        } else {
          showToast('Failed to publish dossier page');
        }
      });
    });

    document.querySelectorAll('[data-sheet-audit]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const url = btn.getAttribute('data-sheet-audit');
        const res = await fetch('/api/audits/run', {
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
      });
    });

    document.querySelectorAll('[data-sheet-deal]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const leadId = btn.getAttribute('data-sheet-deal');
        const domain = btn.getAttribute('data-domain');
        const res = await fetch('/api/deals', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            leadId,
            stage: 'meeting_booked',
            title: domain + ' Retainer',
            mrrValueCents: 500000,
            currency: 'ZAR',
          }),
        });
        if (res.ok) {
          showToast('Deal added to Pipeline');
          renderSheetView();
        } else {
          showToast('Failed to create deal');
        }
      });
    });
  }
`;
