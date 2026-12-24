/**
 * Magnify Audit Workspace — 3 Deliverable-Focused Tabs:
 * 1. `brief`     — 2-Page Dossier (Email 1 PDF preview + download + collapsible inline copy editor)
 * 2. `microsite` — Microsite / 8-Page Breakdown (live `/r/:slug` preview + 8-page PDF + copy link + unpublish toggle + collapsible competitor swap & copy editor)
 * 3. `signals`   — Raw Signals (all 18 modules, crawl, CRO/accessibility, social/ads, and SERP log in collapsible `<details>` sections)
 */
export const DASHBOARD_AUDIT_TABS_JS = `
  let activeProofDoc = 'brief';
  let activeVisualMode = 'annotated';
  let activeMicrositeView = 'web';

  function safeCssToken(val) {
    return String(val || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
  }

  function isValidHexColor(val) {
    return /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(String(val || '').trim());
  }

  function openLightbox(src, title) {
    $('lb-img').src = src;
    $('lb-title').textContent = title || 'Screenshot Preview';
    $('dlg-lightbox').showModal();
  }

  function renderCopyField(idAttr, label, val, maxLen, isTextarea) {
    return '<div class="form-group">' +
      '<div style="display:flex;justify-content:space-between;align-items:center"><label class="form-label" for="' + idAttr + '">' + esc(label) + '</label><span class="num" style="font-size:11.5px;color:var(--text-muted)" data-meter-for="' + idAttr + '">' + (val || '').length + '/' + maxLen + '</span></div>' +
      (isTextarea
        ? '<textarea class="textarea" id="' + idAttr + '" maxlength="' + maxLen + '" data-max="' + maxLen + '">' + esc(val || '') + '</textarea>'
        : '<input class="input" id="' + idAttr + '" value="' + esc(val || '') + '" maxlength="' + maxLen + '" data-max="' + maxLen + '" />') +
    '</div>';
  }

  function renderAuditTabContent(id, report) {
    const s1 = report.stage1;
    const s2 = report.stage2 || {};
    const s3 = report.stage3 || { matrix: [] };
    const s4 = report.stage4 || {};
    const mods = s1.modules || {};
    const v3Score = report.v3HealthScore || s1.v3HealthScore;
    const dec = report.decisionEngine;
    const encId = encodeURIComponent(id);
    const dual = s4.dualNarrative;

    /* TAB 1: 2-PAGE DOSSIER (Email 1 PDF) */
    if (activeWorkspaceTab === 'brief') {
      const briefArt = s4.pdfArtifacts && s4.pdfArtifacts.brief;
      const previewUrl = '/api/audits/' + encId + '/brief/preview?t=' + Date.now();
      const inlinePdfUrl = '/api/audits/' + encId + '/brief/pdf?inline=1';
      const downloadPdfUrl = '/api/audits/' + encId + '/brief/pdf';
      const b = dual && dual.brief;

      return '<div style="display:flex;flex-direction:column;gap:14px">' +
        '<div class="card" style="padding:14px 18px">' +
          '<div class="proof-toolbar" role="toolbar" aria-label="2-page dossier actions">' +
            '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
              '<strong style="font-size:14.5px">2-Page Executive Dossier</strong>' +
              '<span class="badge ' + (briefArt && briefArt.overflowWarnings && briefArt.overflowWarnings.length ? 'badge-warn' : 'badge-pass') + '">' +
                (briefArt ? (briefArt.pageCount + ' pages · ' + (briefArt.overflowWarnings.length ? briefArt.overflowWarnings.length + ' overflow' : 'Ready for Email 1')) : 'Ready for Email 1') +
              '</span>' +
            '</div>' +
            '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
              '<button type="button" class="btn btn-sm" data-zoom="0.75">75%</button>' +
              '<button type="button" class="btn btn-sm" data-zoom="1">100%</button>' +
              '<button type="button" class="btn btn-sm" data-zoom="1.25">125%</button>' +
              '<button type="button" class="btn btn-sm" id="btn-proof-fs" data-fs-doc="brief">Full screen</button>' +
              '<a class="btn btn-sm" href="' + inlinePdfUrl + '" target="_blank">Open PDF</a>' +
              '<a class="btn btn-primary btn-sm" href="' + downloadPdfUrl + '">Download 2-page PDF</a>' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<details class="card ws-collapse" id="details-edit-brief">' +
          '<summary>Edit 2-page dossier copy</summary>' +
          '<div class="ws-collapse-body">' +
            (b
              ? renderCopyField('ed-brief-headline', 'Cover headline', b.coverHeadline, 76, false) +
                renderCopyField('ed-brief-brand', 'Who you serve (brand snapshot)', b.brandSnapshot, 220, true) +
                renderCopyField('ed-brief-verdict', 'Executive verdict', b.executiveVerdict, 245, true) +
                renderCopyField('ed-brief-comp', 'Competitor takeaway', b.competitorTakeaway, 160, true) +
                renderCopyField('ed-brief-bridge', 'Microsite / 8-page bridge teaser', b.dossierBridgeTeaser, 210, true) +
                '<div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap">' +
                  '<button type="button" class="btn btn-sm" id="btn-edit-resynth">Regenerate with AI</button>' +
                  '<button type="button" class="btn btn-primary btn-sm" id="btn-save-brief-copy">Save &amp; recompile</button>' +
                '</div>'
              : '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">' +
                  '<span style="font-size:13px;color:var(--text-secondary)">Narrative has not been compiled for this audit yet.</span>' +
                  '<button type="button" class="btn btn-primary btn-sm" id="btn-edit-resynth">Compile narrative now</button>' +
                '</div>') +
          '</div>' +
        '</details>' +

        '<div class="proof-desk">' +
          (briefArt || (s4.pdf && s4.pdf.pageCount)
            ? '<iframe id="proof-iframe" class="proof-iframe" src="' + previewUrl + '" style="transform:scale(' + currentZoom + ');transform-origin:top center" title="2-Page Dossier Preview"></iframe>'
            : '<div style="padding:36px 24px;text-align:center;max-width:460px">' +
                '<p style="font-size:14px;color:var(--text-secondary);margin-bottom:14px">2-page PDF preview HTML has not been compiled yet.</p>' +
                '<button type="button" class="btn btn-primary btn-sm" id="btn-proof-compile">Compile PDFs now</button>' +
              '</div>') +
        '</div>' +
      '</div>';
    }

    /* TAB 2: MICROSITE (8-PAGE BREAKDOWN) */
    if (activeWorkspaceTab === 'microsite') {
      const slug = report.publicSlug || s1.target.registrableDomain || id;
      const encSlug = encodeURIComponent(slug);
      const isLive = report.micrositeEnabled !== false;
      const micrositePath = '/r/' + encSlug;
      const dossierPdfUrl = '/api/audits/' + encId + '/dossier/pdf';
      const dossierPreviewUrl = '/api/audits/' + encId + '/dossier/preview?t=' + Date.now();
      const d = dual && dual.dossier;
      const matrix = s3.matrix || [];
      const backups = (s2.selection && s2.selection.backupCandidates) || [];
      const compCount = matrix.filter((r) => r.role === 'competitor').length;

      const humanOpr = (val) => {
        if (!val) return '—';
        if (val.includes('insufficient_data')) return 'Unranked';
        if (val.includes('skipped')) return 'Skipped';
        if (val.includes('blocked')) return 'Blocked';
        if (val.includes('timeout')) return 'Timed out';
        if (val.includes('error')) return 'Unavailable';
        return val;
      };

      return '<div style="display:flex;flex-direction:column;gap:14px">' +
        '<div class="card" style="padding:14px 18px">' +
          '<div class="proof-toolbar" role="toolbar" aria-label="Microsite and 8-page dossier actions">' +
            '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
              '<span class="badge ' + (isLive ? 'badge-pass' : 'badge-neutral') + '">' +
                (isLive ? 'Live · /r/' + esc(slug) : 'Unpublished') +
              '</span>' +
              '<div class="seg-group">' +
                '<button type="button" class="seg-btn ' + (activeMicrositeView === 'web' ? 'active' : '') + '" data-ms-view="web">Web microsite</button>' +
                '<button type="button" class="seg-btn ' + (activeMicrositeView === 'pdf' ? 'active' : '') + '" data-ms-view="pdf">8-page PDF layout</button>' +
              '</div>' +
            '</div>' +
            '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
              '<span class="copy-status-tip" id="ms-copy-tip" role="status"></span>' +
              '<button type="button" class="btn btn-primary btn-sm" id="btn-copy-microsite-url" data-ms-path="' + esc(micrositePath) + '">Copy microsite link</button>' +
              (isLive ? '<a class="btn btn-sm" href="' + micrositePath + '" target="_blank">Open /r/' + esc(slug) + '</a>' : '') +
              '<a class="btn btn-sm" href="' + dossierPdfUrl + '">Download 8-page PDF</a>' +
              '<button type="button" class="btn btn-sm" id="btn-toggle-microsite" data-next-enabled="' + (isLive ? '0' : '1') + '">' +
                (isLive ? 'Unpublish' : 'Publish') +
              '</button>' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<details class="card ws-collapse" id="details-swap-competitors">' +
          '<summary>Competitors benchmarked (' + compCount + ') — swap or block</summary>' +
          '<div class="ws-collapse-body">' +
            (matrix.length
              ? '<div class="table-wrap"><table class="matrix-table"><thead><tr><th>Domain</th><th>Google</th><th>Mobile</th><th>Authority</th><th>Security</th><th>DMARC</th><th>Schema</th><th>Action</th></tr></thead><tbody>' +
                  matrix.map((r) => '<tr>' +
                    '<td style="font-weight:600">' + esc(r.domain) + (r.role === 'prospect' ? ' <span class="badge badge-neutral">You</span>' : '') + '</td>' +
                    '<td class="num">' + (r.googleRank != null ? '#' + r.googleRank : '—') + '</td>' +
                    '<td class="num">' + esc(r.mobilePerformance && r.mobilePerformance.display) + '</td>' +
                    '<td class="num">' + esc(humanOpr(r.openPageRank && r.openPageRank.display)) + '</td>' +
                    '<td>' + esc(r.securityGrade && r.securityGrade.display) + '</td>' +
                    '<td>' + esc(r.dmarcStatus && r.dmarcStatus.display) + '</td>' +
                    '<td>' + esc(r.hasLocalOrOrgSchema && r.hasLocalOrOrgSchema.display) + '</td>' +
                    '<td>' + (r.role === 'competitor' ? '<button type="button" class="btn btn-sm" data-swap-open="' + esc(r.domain) + '">Swap</button>' : '—') + '</td>' +
                  '</tr>').join('') +
                '</tbody></table></div>'
              : '<p style="color:var(--text-secondary);font-size:13px">No competitors recorded for this audit.</p>') +
            (compCount === 0
              ? '<div style="margin-top:12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
                  '<input class="input" id="inp-add-competitor" placeholder="Add competitor domain (e.g. rival.co.za)" style="max-width:280px" />' +
                  '<button type="button" class="btn btn-sm btn-primary" id="btn-add-competitor">Add competitor</button>' +
                '</div>'
              : '') +
            (backups.length
              ? '<div style="margin-top:10px;font-size:12.5px;color:var(--text-secondary);display:flex;gap:6px;flex-wrap:wrap;align-items:center">Backup candidates: ' + backups.map((b) => '<button type="button" class="var-pill mono" data-add-comp-cand="' + esc(b.domain) + '">' + esc(b.domain) + '</button>').join(' ') + '</div>'
              : '') +
          '</div>' +
        '</details>' +

        '<details class="card ws-collapse" id="details-edit-dossier">' +
          '<summary>Edit 8-page breakdown copy</summary>' +
          '<div class="ws-collapse-body">' +
            (d
              ? renderCopyField('ed-dos-exec', 'Executive summary', d.executiveSummary, 360, true) +
                renderCopyField('ed-dos-ux', 'UX teardown narrative', d.uxTeardownNarrative, 230, true) +
                renderCopyField('ed-dos-speed', 'Speed & mobile load narrative', d.speedNarrative, 220, true) +
                renderCopyField('ed-dos-activity', 'Online activity & social narrative', d.onlineActivityNarrative, 230, true) +
                renderCopyField('ed-dos-comp', 'Competitor showdown narrative', d.competitorShowdownNarrative, 220, true) +
                renderCopyField('ed-dos-tech', 'Technical SEO, email & AI narrative', d.technicalAndAiNarrative, 220, true) +
                renderCopyField('ed-dos-demand', 'Buyer demand & missing pages narrative', d.buyerDemandNarrative, 220, true) +
                renderCopyField('ed-dos-roadmap', 'Roadmap intro', d.roadmapIntro, 190, true) +
                '<div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap">' +
                  '<button type="button" class="btn btn-sm" id="btn-edit-resynth">Regenerate with AI</button>' +
                  '<button type="button" class="btn btn-primary btn-sm" id="btn-save-dossier-copy">Save &amp; recompile</button>' +
                '</div>'
              : '<p style="font-size:13px;color:var(--text-secondary)">8-page narrative not compiled yet.</p>') +
          '</div>' +
        '</details>' +

        (activeMicrositeView === 'pdf'
          ? '<div class="proof-desk"><iframe id="proof-iframe" class="proof-iframe" src="' + dossierPreviewUrl + '" title="8-Page Dossier PDF Layout"></iframe></div>'
          : (isLive
              ? '<div class="microsite-frame-wrap"><iframe id="microsite-iframe" class="microsite-iframe" src="' + micrositePath + '?preview=1&t=' + Date.now() + '" title="Live Microsite 8-Page Breakdown"></iframe></div>'
              : '<div class="card" style="text-align:center;padding:36px 24px">' +
                  '<p style="font-size:14px;color:var(--text-secondary);margin-bottom:12px">This microsite is currently unpublished (returns 404 to visitors).</p>' +
                  '<button type="button" class="btn btn-primary btn-sm" id="btn-publish-inline">Publish /r/' + esc(slug) + '</button>' +
                '</div>')) +
      '</div>';
    }

    /* TAB 3: RAW SIGNALS (Collapsible <details> sections) */
    const pillars = v3Score ? Object.values(v3Score.pillarScores) : Object.values(s1.healthScore.pillarScores);
    const opps = (dec && dec.opportunities) ? dec.opportunities : [];
    const vis = mods.visualCapture && mods.visualCapture.data;
    const ux = mods.uxCroBrand && mods.uxCroBrand.data;
    const crawl = mods.multiPageCrawl && mods.multiPageCrawl.data;
    const bp = ux && ux.brandProfile;
    const brRep = s2.brandReputation && s2.brandReputation.data;
    const soc = mods.socialActivity && mods.socialActivity.data;
    const ads = mods.paidAdSignals && mods.paidAdSignals.data;
    const wb = mods.waybackHistory && mods.waybackHistory.data;
    const sm = mods.sitemapAiReadiness && mods.sitemapAiReadiness.data;
    const gaps = (s3.pageGapDiff && s3.pageGapDiff.gaps) ? s3.pageGapDiff.gaps : [];
    const log = (s2.selection && s2.selection.serpCandidatesLog) ? s2.selection.serpCandidatesLog : [];

    const deskFile = activeVisualMode === 'annotated' ? 'desktop-annotated.jpg' : 'desktop-hero.jpg';
    const mobFile = activeVisualMode === 'annotated' ? 'mobile-annotated.jpg' : 'mobile-hero.jpg';
    const deskSrc = '/api/audits/' + encId + '/assets/' + deskFile + '?t=' + Date.now();
    const mobSrc = '/api/audits/' + encId + '/assets/' + mobFile + '?t=' + Date.now();

    const cro = ux && ux.croAudit;
    const croItems = cro ? [
      ['Desktop Above-Fold CTA', cro.hasAboveFoldCtaDesktop, cro.primaryCtaText || 'Missing'],
      ['Mobile Above-Fold CTA', cro.hasAboveFoldCtaMobile, cro.hasAboveFoldCtaMobile ? 'Visible' : 'Missing'],
      ['Click-to-Call (tel:)', cro.hasClickToCall, cro.phoneNumbersCount + ' link(s)'],
      ['WhatsApp Widget', cro.hasWhatsAppWidget, cro.hasWhatsAppWidget ? 'Active' : 'Missing'],
      ['Lead / Contact Form', cro.hasLeadOrContactForm, cro.hasLeadOrContactForm ? 'Detected' : 'Missing'],
      ['Live Chat', cro.hasLiveChat, cro.liveChatProvider || 'None'],
      ['Trust Signals', cro.hasTrustSignals, (cro.trustSignalDetails || []).join(', ') || 'None'],
      ['Mobile Overflow', !cro.mobileHorizontalOverflow, cro.mobileHorizontalOverflow ? 'Overflows 390px' : 'Clean'],
      ['Small Tap Targets', cro.smallTapTargetsCount <= 2, cro.smallTapTargetsCount + ' cramped'],
      ['Broken Images', cro.brokenImagesCount === 0, cro.brokenImagesCount + ' broken'],
    ] : [];

    const modRows = Object.values(mods).filter(Boolean).map((m) => {
      const badgeCls = m.status === 'ok' ? 'badge-pass' : (m.status === 'blocked' || m.status === 'error' ? 'badge-fail' : 'badge-neutral');
      return '<tr>' +
        '<td class="mono" style="font-weight:600">' + esc(m.source) + '</td>' +
        '<td><span class="badge ' + badgeCls + '">' + esc(m.status) + '</span></td>' +
        '<td class="num">' + esc(m.durationMs) + 'ms</td>' +
        '<td>' + (m.fromCache ? '<span class="badge badge-neutral">cache</span>' : 'live') + '</td>' +
        '<td style="color:var(--text-secondary);font-size:12.5px">' + esc(m.reason || (m.status === 'ok' ? 'Verified live telemetry' : '')) + '</td>' +
      '</tr>';
    }).join('');

    return '<div style="display:flex;flex-direction:column;gap:14px">' +
      /* 1. Scorecard & Prioritized Opportunities (Open by default) */
      '<details class="card ws-collapse" open>' +
        '<summary>6-pillar scorecard &amp; prioritized opportunities (' + opps.length + ')</summary>' +
        '<div class="ws-collapse-body">' +
          '<div class="audit-grid-2col" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 24px;margin-bottom:20px">' +
            pillars.map((p) => {
              const sc = p.score;
              const col = sc == null ? 'var(--text-muted)' : (sc >= 75 ? 'var(--pass-fg)' : (sc >= 50 ? 'var(--warn-fg)' : 'var(--fail-fg)'));
              return '<div>' +
                '<div style="display:flex;justify-content:space-between;font-size:13px;font-weight:600;margin-bottom:5px">' +
                  '<span>' + esc(p.label) + ' <span style="font-weight:400;color:var(--text-muted)">(' + esc(p.effectiveWeight) + '%)</span></span>' +
                  '<span class="num" style="color:' + col + '">' + (sc != null ? sc + '/100' : 'Excluded') + '</span>' +
                '</div>' +
                '<div class="bar-track"><div class="bar-fill" style="width:' + (sc != null ? sc : 0) + '%;background:' + col + '"></div></div>' +
              '</div>';
            }).join('') +
          '</div>' +
          (opps.length
            ? '<div class="table-wrap"><table><thead><tr><th>Roadmap</th><th>Opportunity</th><th>Quadrant</th><th>Impact / Effort</th><th>Evidence</th></tr></thead><tbody>' +
                opps.map((o) => {
                  const qTok = safeCssToken(o.quadrant);
                  const qCls = qTok === 'quick_win' ? 'badge-pass' : (qTok === 'major_project' ? 'badge-warn' : 'badge-neutral');
                  const phaseLabel = o.roadmapPhase === 'days_1_30' ? 'Days 1–30' : o.roadmapPhase === 'days_31_60' ? 'Days 31–60' : o.roadmapPhase === 'days_61_90' ? 'Days 61–90' : String(o.roadmapPhase || '').replace(/_/g, ' ');
                  return '<tr>' +
                    '<td class="mono" style="white-space:nowrap">' + esc(phaseLabel) + '</td>' +
                    '<td style="font-weight:600">' + esc(o.title) + '</td>' +
                    '<td><span class="badge ' + qCls + '">' + esc((o.quadrant || '').replace(/_/g, ' ')) + '</span></td>' +
                    '<td class="num">' + esc(o.impactScore) + ' / ' + esc(o.effortScore) + '</td>' +
                    '<td style="font-size:12.5px;color:var(--text-secondary)">' + esc(o.evidence) + '</td>' +
                  '</tr>';
                }).join('') +
              '</tbody></table></div>'
            : '<p style="color:var(--text-secondary)">No decision engine opportunities generated.</p>') +
        '</div>' +
      '</details>' +

      /* 2. Screenshots, CRO & Accessibility */
      '<details class="card ws-collapse">' +
        '<summary>Screenshots, CRO checklist &amp; accessibility (@axe-core)</summary>' +
        '<div class="ws-collapse-body">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;flex-wrap:wrap;gap:10px">' +
            '<strong style="font-size:14px">Website captures</strong>' +
            '<div class="seg-group">' +
              '<button type="button" class="seg-btn ' + (activeVisualMode === 'annotated' ? 'active' : '') + '" data-vis-mode="annotated">Annotated callouts</button>' +
              '<button type="button" class="seg-btn ' + (activeVisualMode === 'raw' ? 'active' : '') + '" data-vis-mode="raw">Raw screenshots</button>' +
            '</div>' +
          '</div>' +
          (vis
            ? '<div class="audit-grid-2col" style="display:grid;grid-template-columns:2fr 1fr;gap:16px;align-items:start;margin-bottom:16px">' +
                '<div class="screenshot-frame" role="button" tabindex="0" data-zoom-src="' + deskSrc + '" data-zoom-title="Desktop (1440x900)">' +
                  '<img src="' + deskSrc + '" data-fallback-src="/api/audits/' + encId + '/assets/desktop-hero.jpg" onerror="if(!this.dataset.triedFallback && this.dataset.fallbackSrc && this.src.indexOf(this.dataset.fallbackSrc)===-1){this.dataset.triedFallback=1;this.src=this.dataset.fallbackSrc;}else{this.style.display=\\'none\\';if(this.nextElementSibling)this.nextElementSibling.textContent=\\'Screenshot unavailable\\';}" alt="Desktop capture" />' +
                  '<div style="padding:8px 12px;font-size:12px;color:var(--text-secondary);border-top:1px solid var(--border)">Desktop 1440x900 (click to zoom)</div>' +
                '</div>' +
                '<div class="screenshot-frame" role="button" tabindex="0" data-zoom-src="' + mobSrc + '" data-zoom-title="Mobile (390x844)">' +
                  '<img src="' + mobSrc + '" data-fallback-src="/api/audits/' + encId + '/assets/mobile-hero.jpg" onerror="if(!this.dataset.triedFallback && this.dataset.fallbackSrc && this.src.indexOf(this.dataset.fallbackSrc)===-1){this.dataset.triedFallback=1;this.src=this.dataset.fallbackSrc;}else{this.style.display=\\'none\\';if(this.nextElementSibling)this.nextElementSibling.textContent=\\'Screenshot unavailable\\';}" alt="Mobile capture" />' +
                  '<div style="padding:8px 12px;font-size:12px;color:var(--text-secondary);border-top:1px solid var(--border)">Mobile 390x844 (click to zoom)</div>' +
                '</div>' +
              '</div>'
            : '<p style="color:var(--text-secondary);margin-bottom:16px">Visual screenshots were skipped or unavailable.</p>') +
          '<div class="grid-2">' +
            '<div>' +
              '<strong style="font-size:13.5px;display:block;margin-bottom:8px">CRO checklist</strong>' +
              '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">' +
                croItems.map(([lbl, ok, det]) =>
                  '<div style="border:1px solid var(--border);border-radius:7px;padding:8px 10px;display:flex;justify-content:space-between;align-items:center;gap:8px">' +
                    '<div><div style="font-size:12.5px;font-weight:600">' + esc(lbl) + '</div><div style="font-size:11.5px;color:var(--text-secondary)">' + esc(det) + '</div></div>' +
                    '<span class="badge ' + (ok ? 'badge-pass' : 'badge-warn') + '">' + (ok ? 'Pass' : 'Fix') + '</span>' +
                  '</div>'
                ).join('') +
              '</div>' +
            '</div>' +
            '<div>' +
              '<strong style="font-size:13.5px;display:block;margin-bottom:8px">WCAG 2.1 AA (@axe-core)</strong>' +
              (ux
                ? '<div style="margin-bottom:10px"><span class="badge ' + (ux.accessibility.totalViolations === 0 ? 'badge-pass' : 'badge-warn') + '">' + ux.accessibility.totalViolations + ' violations</span> <span style="font-size:12.5px;color:var(--text-secondary);margin-left:8px">Critical: ' + ux.accessibility.criticalCount + ' · Serious: ' + ux.accessibility.seriousCount + '</span></div>' +
                  (ux.accessibility.topViolations.length
                    ? '<div class="table-wrap"><table><thead><tr><th>Rule</th><th>Impact</th><th>Nodes</th></tr></thead><tbody>' +
                        ux.accessibility.topViolations.map((v) => '<tr><td class="mono">' + esc(v.id) + '</td><td>' + esc(v.impact) + '</td><td class="num">' + v.nodesCount + '</td></tr>').join('') +
                      '</tbody></table></div>'
                    : '<p style="color:var(--pass-fg);font-size:13px">Zero automated WCAG 2.1 AA violations detected.</p>')
                : '<p style="color:var(--text-secondary)">Accessibility telemetry unavailable.</p>') +
            '</div>' +
          '</div>' +
        '</div>' +
      '</details>' +

      /* 3. Multi-Page Crawl & Missing Commercial Pages */
      '<details class="card ws-collapse">' +
        '<summary>Multi-page site crawl (' + (crawl ? crawl.summary.pagesAudited : 0) + ' pages) &amp; missing pages (' + gaps.length + ')</summary>' +
        '<div class="ws-collapse-body">' +
          (crawl && crawl.pagesCrawled.length
            ? '<div class="table-wrap" style="margin-bottom:16px"><table><thead><tr><th>Path</th><th>Status</th><th>Words</th><th>H1s</th><th>Missing Alts</th><th>OG Share Card</th></tr></thead><tbody>' +
                crawl.pagesCrawled.map((p) => '<tr><td class="mono">' + esc(p.path) + '</td><td><span class="badge ' + (p.statusCode >= 400 ? 'badge-fail' : 'badge-pass') + '">' + p.statusCode + '</span></td><td class="num">' + p.wordCount + '</td><td class="num">' + p.h1Count + '</td><td class="num">' + p.imgsMissingAlt + '</td><td>' + (p.hasOgTitle && p.hasOgImage ? 'Ready' : 'Incomplete') + '</td></tr>').join('') +
              '</tbody></table></div>'
            : '<p style="color:var(--text-secondary);margin-bottom:16px">Multi-page crawl data unavailable.</p>') +
          (gaps.length
            ? '<div class="table-wrap"><table><thead><tr><th>Missing Commercial Topic</th><th>Priority</th><th>Competitor Path</th></tr></thead><tbody>' +
                gaps.map((g) => '<tr><td style="font-weight:600">' + esc(g.topicLabel) + '</td><td><span class="badge ' + (g.priority === 'high' ? 'badge-warn' : 'badge-neutral') + '">' + esc(g.priority) + '</span></td><td class="mono" style="font-size:12px">' + esc((g.competitorExamples || []).slice(0, 2).map((e) => e.domain + e.path).join(', ')) + '</td></tr>').join('') +
              '</tbody></table></div>'
            : '<p style="color:var(--text-secondary)">No missing commercial page gaps detected.</p>') +
        '</div>' +
      '</details>' +

      /* 4. Brand, GBP, Social & Ad Stack */
      '<details class="card ws-collapse">' +
        '<summary>Brand, Google Business Profile, social &amp; ad stack</summary>' +
        '<div class="ws-collapse-body">' +
          '<div class="grid-2" style="margin-bottom:16px">' +
            '<div>' +
              '<div style="font-size:13.5px;font-weight:600;margin-bottom:6px">Brand &amp; archive</div>' +
              '<div style="font-size:13px;color:var(--text-secondary);display:grid;gap:4px">' +
                '<div><strong>CMS / Stack:</strong> ' + esc((mods.browserRecon && mods.browserRecon.data && mods.browserRecon.data.cmsAndStack.join(', ')) || 'Custom / Unknown') + '</div>' +
                '<div><strong>GBP:</strong> ' + (brRep && brRep.prospectGbp && brRep.prospectGbp.found ? esc(brRep.prospectGbp.rating || 'N/A') + ' rating (' + esc(brRep.prospectGbp.reviewCount || 0) + ' reviews)' : 'Not surfaced') + '</div>' +
                '<div><strong>First archived:</strong> ' + esc((wb && wb.firstArchivedYear) || 'N/A') + ' · <strong>Sitemap updated:</strong> ' + esc(sm && sm.daysSinceLastUpdate != null ? sm.daysSinceLastUpdate + 'd ago' : 'Unknown') + '</div>' +
                (bp && bp.brandColors && bp.brandColors.length ? '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px">' + bp.brandColors.filter((hex) => isValidHexColor(hex)).map((hex) => { const safeHex = String(hex).trim(); return '<span class="swatch-pill"><span class="swatch-dot" style="background:' + safeHex + '"></span>' + esc(safeHex) + '</span>'; }).join('') + '</div>' : '') +
              '</div>' +
            '</div>' +
            '<div>' +
              '<div style="font-size:13.5px;font-weight:600;margin-bottom:6px">Marketing &amp; paid ads</div>' +
              (ads
                ? '<div style="font-size:13px;color:var(--text-secondary);display:grid;gap:4px">' +
                    '<div><strong>Ad pixels:</strong> ' + esc(ads.adPixels.join(', ') || 'None') + '</div>' +
                    '<div><strong>Analytics:</strong> ' + esc(ads.analyticsTools.join(', ') || 'None') + '</div>' +
                    '<div><strong>CRM / Email:</strong> ' + esc(ads.crmAndEmail.join(', ') || 'None') + '</div>' +
                    (ads.adSpendLeakWarning ? '<div class="badge badge-fail" style="white-space:normal;border-radius:7px;padding:8px;margin-top:4px">' + esc(ads.adSpendLeakReason) + '</div>' : '') +
                  '</div>'
                : '<p style="color:var(--text-secondary);font-size:13px">Ad telemetry unavailable.</p>') +
            '</div>' +
          '</div>' +
          (soc
            ? '<div class="table-wrap"><table><thead><tr><th>Platform</th><th>Status</th><th>Handle</th><th>URL</th></tr></thead><tbody>' +
                soc.channels.map((ch) => {
                  const cls = (ch.status === 'linked_and_found' || ch.status === 'linked_unverified') ? 'badge-pass' : (ch.status === 'found_in_serp_not_linked' ? 'badge-warn' : (ch.status === 'broken_link' ? 'badge-fail' : 'badge-neutral'));
                  return '<tr><td style="font-weight:600">' + esc(ch.platform) + '</td><td><span class="badge ' + cls + '">' + esc(ch.status.replace(/_/g, ' ')) + '</span></td><td class="mono">' + esc(ch.handle || '—') + '</td><td style="font-size:12px;color:var(--text-secondary)">' + esc(ch.url || '—') + '</td></tr>';
                }).join('') +
              '</tbody></table></div>'
            : '') +
        '</div>' +
      '</details>' +

      /* 5. 18-Module Telemetry & SERP Log */
      '<details class="card ws-collapse">' +
        '<summary>18-module telemetry &amp; SERP discovery log (' + log.length + ' candidates)</summary>' +
        '<div class="ws-collapse-body">' +
          '<div style="display:flex;justify-content:flex-end;margin-bottom:10px">' +
            '<a class="btn btn-sm" href="/api/audits/' + encId + '/json">Export raw JSON</a>' +
          '</div>' +
          '<div class="table-wrap" style="margin-bottom:16px"><table><thead><tr><th>Module</th><th>Status</th><th>Latency</th><th>Source</th><th>Notes</th></tr></thead><tbody>' + modRows + '</tbody></table></div>' +
          (log.length
            ? '<div class="table-wrap"><table><thead><tr><th>Candidate Domain</th><th>Classification</th><th>Score</th><th>Decision</th><th>Reason</th></tr></thead><tbody>' +
                log.map((l) => '<tr><td class="mono">' + esc(l.domain) + '</td><td>' + esc(l.classification) + '</td><td class="num">' + l.relevanceScore + '</td><td><span class="badge ' + (l.decision === 'selected' ? 'badge-pass' : 'badge-neutral') + '">' + esc(l.decision) + '</span></td><td style="font-size:12px;color:var(--text-secondary)">' + esc(l.reason) + '</td></tr>').join('') +
              '</tbody></table></div>'
            : '') +
        '</div>' +
      '</details>' +
    '</div>';
  }
`;
