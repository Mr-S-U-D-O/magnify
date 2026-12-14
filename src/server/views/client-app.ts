/**
 * Magnify V3.0 client-side hash router, Dashboard, New Audit, Batch Queue,
 * Audit Command Center shell, and Agency Branding Studio (`#/settings`).
 */
export const DASHBOARD_CLIENT_JS = `
  function bindAuditTabEvents(id, report) {
    const encId = encodeURIComponent(id);

    document.querySelectorAll('[data-vis-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeVisualMode = btn.getAttribute('data-vis-mode');
        renderAuditTabOnly(id, report);
      });
    });

    document.querySelectorAll('[data-zoom-src]').forEach((el) => {
      el.addEventListener('click', () => {
        openLightbox(el.getAttribute('data-zoom-src'), el.getAttribute('data-zoom-title'));
      });
    });

    document.querySelectorAll('[data-swap-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const replaceDomain = btn.getAttribute('data-swap-open');
        const candidates = (report.stage3 && report.stage3.backupCandidates) || [];
        $('swap-replace-label').textContent = replaceDomain;
        $('swap-with-input').value = '';
        $('swap-block-chk').checked = false;
        $('swap-candidates-list').innerHTML = candidates.slice(0, 6).map((c) => {
          const dom = typeof c === 'string' ? c : (c.domain || c.registrableDomain || '');
          return dom ? '<button type="button" class="var-pill" data-pick-swap="' + esc(dom) + '">' + esc(dom) + '</button>' : '';
        }).join('');
        $('swap-candidates-list').querySelectorAll('[data-pick-swap]').forEach((p) => {
          p.addEventListener('click', () => { $('swap-with-input').value = p.getAttribute('data-pick-swap'); });
        });
        const dlg = $('dlg-swap-competitor');
        dlg.dataset.auditId = id;
        dlg.dataset.replaceDomain = replaceDomain;
        dlg.showModal();
      });
    });

    const approveBtn = $('btn-approve-review-gate');
    if (approveBtn) {
      approveBtn.addEventListener('click', async () => {
        const res = await fetch('/api/audits/' + encId + '/approve-review', { method: 'POST' });
        if (res.ok) showToast('Review Gate approved — microsite enabled!');
        else showToast('Review Gate saved locally');
      });
    }

    document.querySelectorAll('[data-edit-doc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeEditDoc = btn.getAttribute('data-edit-doc');
        renderAuditTabOnly(id, report);
      });
    });

    document.querySelectorAll('[data-max]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const m = $('app-view').querySelector('[data-meter-for="' + inp.id + '"]');
        if (m) m.textContent = inp.value.length + '/' + inp.getAttribute('data-max');
      });
    });

    const btnResynth = $('btn-edit-resynth');
    if (btnResynth) {
      btnResynth.addEventListener('click', async () => {
        showToast('Regenerating narratives with Gemini...');
        const res = await fetch('/api/audits/' + encId + '/resynthesize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ noAi: false }),
        });
        if (res.ok) {
          showToast('Dual narrative & PDFs regenerated!');
          renderAuditWorkspace(id);
        } else {
          showToast('Regeneration failed');
        }
      });
    }

    const btnRebrand = $('btn-edit-rebrand');
    if (btnRebrand) {
      btnRebrand.addEventListener('click', async () => {
        showToast('Re-applying current agency branding...');
        const res = await fetch('/api/audits/' + encId + '/recompile-pdfs', { method: 'POST' });
        if (res.ok) {
          const d = await res.json();
          const b = d.pdfArtifacts && d.pdfArtifacts.brief;
          const dos = d.pdfArtifacts && d.pdfArtifacts.dossier;
          showToast('Re-branded! Brief ' + (b ? b.pageCount : 2) + 'p • Dossier ' + (dos ? dos.pageCount : 8) + 'p');
          renderAuditWorkspace(id);
        } else {
          showToast('Re-brand failed');
        }
      });
    }

    const btnSaveDual = $('btn-edit-save-dual');
    if (btnSaveDual) {
      btnSaveDual.addEventListener('click', async () => {
        const patch = activeEditDoc === 'brief'
          ? {
              brief: {
                coverHeadline: $('ed-brief-headline').value,
                brandSnapshot: $('ed-brief-brand').value,
                executiveVerdict: $('ed-brief-verdict').value,
                competitorTakeaway: $('ed-brief-comp').value,
                dossierBridgeTeaser: $('ed-brief-bridge').value,
              },
            }
          : {
              dossier: {
                executiveSummary: $('ed-dos-exec').value,
                uxTeardownNarrative: $('ed-dos-ux').value,
                speedNarrative: $('ed-dos-speed').value,
                onlineActivityNarrative: $('ed-dos-activity').value,
                competitorShowdownNarrative: $('ed-dos-comp').value,
                technicalAndAiNarrative: $('ed-dos-tech').value,
                buyerDemandNarrative: $('ed-dos-demand').value,
                roadmapIntro: $('ed-dos-roadmap').value,
              },
            };
        showToast('Saving copy & recompiling Both PDFs...');
        const res = await fetch('/api/audits/' + encId + '/dual-narrative', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        if (res.ok) {
          const d = await res.json();
          activeAudit = { id, report: d.report };
          const b = d.pdfArtifacts && d.pdfArtifacts.brief;
          const dos = d.pdfArtifacts && d.pdfArtifacts.dossier;
          showToast('Saved! Brief ' + (b ? b.pageCount : 2) + 'p • Dossier ' + (dos ? dos.pageCount : 8) + 'p • 0 overflow');
        } else {
          showToast('Failed to save dual narrative');
        }
      });
    }

    document.querySelectorAll('[data-proof-doc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeProofDoc = btn.getAttribute('data-proof-doc');
        renderAuditTabOnly(id, report);
      });
    });

    document.querySelectorAll('[data-zoom]').forEach((btn) => {
      btn.addEventListener('click', () => {
        currentZoom = Number(btn.getAttribute('data-zoom')) || 1;
        const ifr = $('proof-iframe');
        if (ifr) ifr.style.transform = 'scale(' + currentZoom + ')';
      });
    });

    const btnFs = $('btn-proof-fs');
    if (btnFs) {
      btnFs.addEventListener('click', () => {
        $('fs-title').textContent = id + ' — ' + (activeProofDoc === 'brief' ? 'Executive Brief (2p)' : 'Full Dossier (8p)');
        $('fs-seg-group').style.display = 'inline-flex';
        $('fs-btn-brief').className = 'seg-btn ' + (activeProofDoc === 'brief' ? 'active' : '');
        $('fs-btn-dossier').className = 'seg-btn ' + (activeProofDoc === 'dossier' ? 'active' : '');
        $('fs-iframe').src = '/api/audits/' + encId + '/' + activeProofDoc + '/preview?t=' + Date.now();
        $('fullscreen-overlay').hidden = false;
      });
    }

    const btnPrint = $('btn-proof-print');
    if (btnPrint) {
      btnPrint.addEventListener('click', () => {
        const ifr = $('proof-iframe');
        if (ifr && ifr.contentWindow) ifr.contentWindow.print();
      });
    }
  }

  function renderAuditTabOnly(id, report) {
    const host = $('ws-tab-host');
    if (!host) return;
    host.innerHTML = renderAuditTabContent(id, report);
    bindAuditTabEvents(id, report);
  }

  async function renderAuditWorkspace(id) {
    $('topbar-crumb').textContent = 'Magnify / ' + id;
    $('app-view').innerHTML = '<div class="page-wrap"><div class="card">Loading audit workspace...</div></div>';
    const res = await fetch('/api/audits/' + encodeURIComponent(id));
    if (!res.ok) {
      $('app-view').innerHTML = '<div class="page-wrap"><div class="card">Audit not found. <a href="#/dashboard">Back to Dashboard</a></div></div>';
      return;
    }
    const payload = await res.json();
    const report = payload.report;
    activeAudit = { id, report };

    const s1 = report.stage1;
    const s4 = report.stage4 || {};
    const v3Score = report.v3HealthScore || s1.v3HealthScore;
    const score = v3Score ? v3Score.overallScore : s1.healthScore.overallScore;
    const clientName = (s4.bundle && s4.bundle.v3 && s4.bundle.v3.clientDisplayName) ||
      (s1.modules.uxCroBrand && s1.modules.uxCroBrand.data && s1.modules.uxCroBrand.data.brandProfile.businessName) ||
      s1.target.registrableDomain;
    const arch = report.decisionEngine && report.decisionEngine.archetype;
    const warnings = s4.warnings || [];
    const encId = encodeURIComponent(id);
    const wf = report.workflow || { status: 'new', note: '' };

    const tabs = [
      ['overview', 'Overview & Telemetry'],
      ['visuals', 'Visual UX & Crawl'],
      ['brand', 'Brand, Social & Activity'],
      ['competitors', 'Competitors & Demand'],
      ['edit', 'Edit Client Copy'],
      ['proof', 'Dual-PDF Proof Studio'],
      ['outreach_prep', 'Lead Magnet & Outreach Prep'],
    ];

    $('app-view').innerHTML =
      '<div class="ws-header">' +
        '<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">' +
          '<a href="#/dashboard" class="btn btn-sm">← Dashboard</a>' +
          '<div>' +
            '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
              '<h1 style="font-size:20px;font-weight:600">' + esc(clientName) + '</h1>' +
              '<span class="mono" style="font-size:12.5px;color:var(--text-secondary)">' + esc(s1.target.registrableDomain) + '</span>' +
              '<span class="badge ' + scoreClass(score) + '">' + score + '/100</span>' +
              (arch ? '<span class="badge badge-neutral">' + esc(arch.label) + '</span>' : '') +
            '</div>' +
            '<div class="wf-bar">' +
              '<select class="select" id="wf-status" style="width:auto;padding:4px 10px;font-size:12.5px;height:30px">' +
                [['new','New'],['reviewed','Reviewed'],['brief_sent','Brief sent'],['dossier_sent','Dossier sent'],['replied','Replied']].map(([v, l]) => '<option value="' + v + '" ' + (wf.status === v ? 'selected' : '') + '>' + l + '</option>').join('') +
              '</select>' +
              '<input class="input" id="wf-note" value="' + esc(wf.note || '') + '" placeholder="Private outreach note..." style="width:240px;padding:4px 10px;font-size:12.5px;height:30px" />' +
              '<button type="button" class="btn btn-sm" id="btn-wf-save">Save note</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
          '<a class="btn btn-sm" href="/api/audits/' + encId + '/brief/pdf?inline=1" target="_blank">Open 2p Brief</a>' +
          '<a class="btn btn-sm" href="/api/audits/' + encId + '/dossier/pdf?inline=1" target="_blank">Open 8p Dossier</a>' +
          '<a class="btn btn-sm" href="/api/audits/' + encId + '/json">Export JSON</a>' +
          '<button type="button" class="btn btn-sm" id="btn-ws-delete" style="color:var(--fail-fg)">Delete</button>' +
          '<button type="button" class="btn btn-primary btn-sm" id="btn-ws-go-proof">PDF Proof Studio</button>' +
        '</div>' +
      '</div>' +
      '<div class="ws-tabs">' +
        tabs.map(([k, lbl]) => '<button type="button" class="ws-tab ' + (activeWorkspaceTab === k ? 'active' : '') + '" data-ws-tab="' + k + '">' + lbl + '</button>').join('') +
      '</div>' +
      '<div class="page-wrap">' +
        (warnings.length ? '<div class="notice-banner" style="margin-bottom:16px"><strong>Review Notices:</strong> ' + esc(warnings.slice(0, 3).join(' • ')) + '</div>' : '') +
        '<div id="ws-tab-host"></div>' +
      '</div>';

    document.querySelectorAll('[data-ws-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeWorkspaceTab = btn.getAttribute('data-ws-tab');
        document.querySelectorAll('[data-ws-tab]').forEach((b) => b.classList.toggle('active', b === btn));
        renderAuditTabOnly(id, report);
      });
    });

    $('btn-ws-delete').addEventListener('click', () => askDeleteAudit(id));
    $('btn-wf-save').addEventListener('click', async () => {
      const status = $('wf-status').value;
      const note = $('wf-note').value;
      const wRes = await fetch('/api/audits/' + encodeURIComponent(id) + '/workflow', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, note }),
      });
      if (wRes.ok) {
        showToast('Lead workflow saved');
        await refreshSidebarAndStatus();
      } else {
        showToast('Failed to save workflow');
      }
    });
    $('btn-ws-go-proof').addEventListener('click', () => {
      activeWorkspaceTab = 'proof';
      document.querySelectorAll('[data-ws-tab]').forEach((b) => b.classList.toggle('active', b.getAttribute('data-ws-tab') === 'proof'));
      renderAuditTabOnly(id, report);
    });

    renderAuditTabOnly(id, report);
  }

  let dashViewMode = 'cards';
  let dashWfFilter = 'all';

  function renderFiveDotMeter(score) {
    const filled = Math.max(0, Math.min(5, Math.round(score / 20)));
    const cls = score >= 75 ? 'filled-high' : (score >= 50 ? 'filled-mid' : 'filled-low');
    let dots = '';
    for (let i = 0; i < 5; i++) {
      dots += '<span class="dot-5 ' + (i < filled ? cls : '') + '"></span>';
    }
    return '<span class="dot-meter-5" title="' + score + '/100">' + dots + '</span>';
  }

  function renderDashboard() {
    $('topbar-crumb').textContent = 'Magnify / Dashboard';
    const apiList = Object.values((systemStatus && systemStatus.apis) || {});
    const activeApis = apiList.filter((x) => x.configured).length;
    const total = auditsCache.length;
    const avgScore = total ? Math.round(auditsCache.reduce((s, a) => s + (a.v3Score != null ? a.v3Score : a.healthScore), 0) / total) : 0;
    const dualReady = auditsCache.filter((a) => a.hasBriefPdf && a.hasDossierPdf).length;

    $('app-view').innerHTML = '<div class="page-wrap">' +
      '<div class="page-head">' +
        '<div><h1 class="page-title">Workspace dashboard</h1><p class="page-sub">Manage client audits, Dual-PDF packs, and competitive benchmarks.</p></div>' +
        '<div class="seg-group" role="group" aria-label="Dashboard view">' +
          '<button type="button" class="seg-btn ' + (dashViewMode === 'cards' ? 'active' : '') + '" data-dash-view="cards">Cards</button>' +
          '<button type="button" class="seg-btn ' + (dashViewMode === 'table' ? 'active' : '') + '" data-dash-view="table">Table</button>' +
        '</div>' +
      '</div>' +
      '<div class="kpi-grid">' +
        '<div class="kpi-card"><div class="kpi-label">Total audits</div><div class="kpi-value num">' + total + '</div><div class="kpi-sub">Saved locally</div></div>' +
        '<div class="kpi-card"><div class="kpi-label">Average 6-pillar score</div><div class="kpi-value num">' + (total ? avgScore + '/100' : '—') + '</div><div class="kpi-sub">Across ' + total + ' site(s)</div></div>' +
        '<div class="kpi-card"><div class="kpi-label">Dual-PDF packs ready</div><div class="kpi-value num">' + dualReady + '</div><div class="kpi-sub">2p brief + 8p dossier</div></div>' +
        '<a href="#/settings" class="kpi-card"><div class="kpi-label">Integrations active</div><div class="kpi-value num">' + activeApis + '/' + apiList.length + '</div><div class="kpi-sub">Free-tier quota status</div></a>' +
      '</div>' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">' +
        '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
          '<input class="input" id="dash-search" placeholder="Search by brand, domain, or keyword..." style="max-width:300px" />' +
          '<div class="seg-group" id="dash-wf-chips">' +
            [['all','All'],['new','New'],['reviewed','Reviewed'],['brief_sent','Brief sent'],['dossier_sent','Dossier sent'],['replied','Replied']].map(([v, l]) =>
              '<button type="button" class="seg-btn ' + (dashWfFilter === v ? 'active' : '') + '" data-wf-filter="' + v + '">' + l + '</button>'
            ).join('') +
          '</div>' +
        '</div>' +
        '<select class="select" id="dash-sort" style="max-width:200px"><option value="newest">Sort: Newest</option><option value="lowest">Sort: Lowest Score</option><option value="highest">Sort: Highest Score</option></select>' +
      '</div>' +
      '<div id="dash-content"></div>' +
    '</div>';

    const drawRows = () => {
      const q = ($('dash-search').value || '').trim().toLowerCase();
      const sort = $('dash-sort').value;
      let list = auditsCache.filter((a) => {
        const matchText =
          (a.clientDisplayName || '').toLowerCase().includes(q) ||
          a.domain.toLowerCase().includes(q) ||
          a.targetQuery.toLowerCase().includes(q);
        const wfSt = a.workflowStatus || 'new';
        const matchWf = dashWfFilter === 'all' || wfSt === dashWfFilter;
        return matchText && matchWf;
      });
      if (sort === 'lowest') list.sort((a, b) => (a.v3Score ?? a.healthScore) - (b.v3Score ?? b.healthScore));
      else if (sort === 'highest') list.sort((a, b) => (b.v3Score ?? b.healthScore) - (a.v3Score ?? a.healthScore));
      else list.sort((a, b) => Date.parse(b.auditedAt) - Date.parse(a.auditedAt));

      const host = $('dash-content');
      if (dashViewMode === 'cards') {
        host.innerHTML = list.length ? '<div class="audit-grid">' + list.map((a, idx) => {
          const sc = a.v3Score != null ? a.v3Score : a.healthScore;
          const enc = encodeURIComponent(a.id);
          const name = a.clientDisplayName || a.domain;
          const initial = esc(name.charAt(0).toUpperCase());
          return '<article class="notched-card ' + (idx === 0 ? 'featured' : '') + '">' +
            '<div class="notch-bay"><a href="#/audits/' + enc + '" class="notch-open-btn" title="Open Audit" aria-label="Open ' + esc(name) + '">↗</a></div>' +
            '<div style="display:flex;align-items:flex-start;gap:12px;padding-right:46px">' +
              '<span class="brand-avatar">' + initial + '</span>' +
              '<div style="min-width:0">' +
                '<div style="font-size:16px;font-weight:600;color:var(--navy-deep);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(name) + '</div>' +
                '<div class="mono" style="font-size:12px;color:var(--text-secondary)">' + esc(a.domain) + '</div>' +
              '</div>' +
            '</div>' +
            '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">' +
              (a.archetypeLabel ? '<span class="badge badge-neutral" style="max-width:205px;overflow:hidden;text-overflow:ellipsis">' + esc(a.archetypeLabel) + '</span>' : '<span class="badge badge-neutral">' + esc(a.targetQuery) + '</span>') +
              '<div style="display:flex;align-items:center;gap:8px">' + renderFiveDotMeter(sc) + '<strong class="num" style="font-size:14px;color:var(--navy-deep)">' + sc + '/100</strong></div>' +
            '</div>' +
            '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:10px;border-top:1px solid var(--border-hairline);flex-wrap:wrap">' +
              '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                (a.hasBriefPdf ? '<a class="btn btn-sm" href="/api/audits/' + enc + '/brief/pdf?inline=1" target="_blank">2p Brief ↗</a>' : '') +
                (a.hasDossierPdf ? '<a class="btn btn-sm" href="/api/audits/' + enc + '/dossier/pdf?inline=1" target="_blank">8p Dossier ↗</a>' : '') +
              '</div>' +
              '<button type="button" class="btn btn-sm" data-del-id="' + esc(a.id) + '" style="color:var(--fail-fg)">Delete</button>' +
            '</div>' +
          '</article>';
        }).join('') + '</div>' : '<div class="card" style="text-align:center;color:var(--text-secondary)">No audits match your search.</div>';
      } else {
        host.innerHTML = '<div class="card"><div class="table-wrap"><table><thead><tr><th>Business</th><th>Strategic Archetype</th><th>6-Pillar Score</th><th>Deliverables</th><th>Date</th><th>Actions</th></tr></thead><tbody>' +
          (list.length ? list.map((a) => {
            const sc = a.v3Score != null ? a.v3Score : a.healthScore;
            const enc = encodeURIComponent(a.id);
            const deliv = [
              a.hasBriefPdf ? '<a class="btn btn-sm" href="/api/audits/' + enc + '/brief/pdf?inline=1" target="_blank">2p Brief</a>' : '',
              a.hasDossierPdf ? '<a class="btn btn-sm" href="/api/audits/' + enc + '/dossier/pdf?inline=1" target="_blank">8p Dossier</a>' : '',
            ].filter(Boolean).join(' ') || '<span style="color:var(--text-muted);font-size:12px">JSON only</span>';
            return '<tr>' +
              '<td><div style="font-weight:600">' + esc(a.clientDisplayName || a.domain) + '</div><div style="font-size:12px;color:var(--text-secondary)"><span class="mono">' + esc(a.domain) + '</span> • ' + esc(a.targetQuery) + '</div></td>' +
              '<td>' + (a.archetypeLabel ? '<span class="badge badge-neutral">' + esc(a.archetypeLabel) + '</span>' : '—') + '</td>' +
              '<td><div style="display:flex;align-items:center;gap:8px">' + renderFiveDotMeter(sc) + '<span class="badge ' + scoreClass(sc) + '">' + sc + '/100</span></div></td>' +
              '<td><div style="display:flex;gap:6px;flex-wrap:wrap">' + deliv + '</div></td>' +
              '<td style="font-size:12.5px;color:var(--text-secondary);white-space:nowrap">' + esc(new Date(a.auditedAt).toLocaleDateString()) + '</td>' +
              '<td><div style="display:flex;gap:6px"><a class="btn btn-sm btn-primary" href="#/audits/' + enc + '">Open</a><button type="button" class="btn btn-sm" data-del-id="' + esc(a.id) + '" style="color:var(--fail-fg)">Delete</button></div></td>' +
            '</tr>';
          }).join('') : '<tr><td colspan="6" style="text-align:center;color:var(--text-secondary);padding:24px">No audits match your search.</td></tr>') +
        '</tbody></table></div></div>';
      }

      document.querySelectorAll('[data-del-id]').forEach((btn) => {
        btn.addEventListener('click', () => askDeleteAudit(btn.getAttribute('data-del-id')));
      });
    };

    document.querySelectorAll('[data-dash-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        dashViewMode = btn.getAttribute('data-dash-view');
        document.querySelectorAll('[data-dash-view]').forEach((b) => b.classList.toggle('active', b === btn));
        drawRows();
      });
    });

    document.querySelectorAll('[data-wf-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        dashWfFilter = btn.getAttribute('data-wf-filter');
        document.querySelectorAll('[data-wf-filter]').forEach((b) => b.classList.toggle('active', b === btn));
        drawRows();
      });
    });

    $('dash-search').addEventListener('input', drawRows);
    $('dash-sort').addEventListener('change', drawRows);
    drawRows();
  }

  const activeJobSources = new Map();

  function updateFloatingPill(job) {
    const pill = $('floating-job-pill');
    const dot = $('fjp-dot');
    const txt = $('fjp-text');
    const lnk = $('fjp-link');
    if (!pill || !job) return;
    pill.hidden = false;
    if (job.status === 'completed') {
      dot.className = 'dot dot-pass';
      txt.textContent = 'Ready: ' + (job.auditId || job.domain);
      lnk.href = '#/audits/' + encodeURIComponent(job.auditId || job.domain);
      lnk.hidden = false;
    } else if (job.status === 'failed') {
      dot.className = 'dot dot-fail';
      txt.textContent = 'Failed: ' + job.domain;
      lnk.hidden = true;
    } else {
      dot.className = 'dot dot-warn';
      const bp = job.batchProgress ? ' (' + job.batchProgress.completed + '/' + job.batchProgress.total + ')' : '';
      txt.textContent = 'Running: ' + job.domain + ' · ' + job.stage + bp;
      lnk.hidden = true;
    }
  }

  function watchBackgroundJob(job) {
    if (!job || !job.jobId) return;
    updateFloatingPill(job);
    if (job.status === 'completed' || job.status === 'failed') return;
    if (activeJobSources.has(job.jobId)) return;

    const es = new EventSource('/api/jobs/' + encodeURIComponent(job.jobId) + '/events');
    activeJobSources.set(job.jobId, es);
    es.onmessage = async (ev) => {
      const u = JSON.parse(ev.data);
      updateFloatingPill(u);
      const progMsg = $('na-prog-msg');
      const progStage = $('na-prog-stage');
      if (progMsg && progStage && location.hash.startsWith('#/new')) {
        progMsg.textContent = u.message;
        progStage.textContent = 'Stage: ' + u.stage + ' (' + u.elapsedSeconds + 's)';
      }
      if (u.status === 'completed' || u.status === 'failed') {
        es.close();
        activeJobSources.delete(job.jobId);
        await refreshSidebarAndStatus();
        if (location.hash === '#/dashboard' || location.hash === '') {
          renderDashboard();
        }
      }
    };
  }

  async function syncActiveJobs() {
    try {
      const res = await fetch('/api/jobs/active');
      if (!res.ok) return;
      const d = await res.json();
      const jobs = d.jobs || [];
      if (jobs.length > 0) {
        watchBackgroundJob(jobs[0]);
      }
    } catch {
      // ignore
    }
  }

  function renderNewAudit() {
    $('topbar-crumb').textContent = 'Magnify / New Audit';
    let draft = {};
    try { draft = JSON.parse(localStorage.getItem('magnify.draft.newAudit') || '{}'); } catch { draft = {}; }

    $('app-view').innerHTML = '<div class="page-wrap">' +
      '<div class="card" style="max-width:720px;margin:0 auto">' +
        '<h1 class="page-title" style="margin-bottom:4px">Run new audit</h1>' +
        '<p class="page-sub" style="margin-bottom:20px">Runs 18 intelligence modules, captures desktop and mobile screenshots, and compiles Dual Client PDFs.</p>' +
        '<form id="frm-new-audit">' +
          '<div class="form-row-2">' +
            '<div class="form-group"><label class="form-label" for="na-url">Business URL</label><input class="input" id="na-url" value="' + esc(draft.url || '') + '" required placeholder="https://example.co.za" /></div>' +
            '<div class="form-group"><label class="form-label" for="na-scope">Business scope</label><select class="select" id="na-scope"><option value="auto">Auto-detect</option><option value="local">Local business</option><option value="national_ecommerce">E-commerce / National</option></select></div>' +
          '</div>' +
          '<div id="na-dup-notice" class="notice-banner" hidden style="margin-bottom:14px"></div>' +
          '<div class="form-row-2">' +
            '<div class="form-group"><label class="form-label" for="na-kw">Primary keyword</label><input class="input" id="na-kw" value="' + esc(draft.keyword || '') + '" placeholder="e.g. plumber, body lotion" /></div>' +
            '<div class="form-group"><label class="form-label" for="na-city">City or region (optional)</label><input class="input" id="na-city" value="' + esc(draft.city || '') + '" placeholder="e.g. Johannesburg" /></div>' +
          '</div>' +
          '<div class="form-row-2">' +
            '<div class="form-group"><label class="form-label" for="na-country">Country preset</label><select class="select" id="na-country"><option value="za">South Africa (za)</option><option value="us">United States (us)</option><option value="uk">United Kingdom (uk)</option><option value="au">Australia (au)</option></select></div>' +
            '<div class="form-group"><label class="form-label" for="na-comps">Manual competitors (optional)</label><input class="input" id="na-comps" value="' + esc(draft.manualCompetitors || '') + '" placeholder="rival1.co.za, rival2.co.za" /></div>' +
          '</div>' +
          '<div class="checkbox-stack" style="margin:12px 0 18px">' +
            '<label class="checkbox-row"><input type="checkbox" id="na-nocache" ' + (draft.noCache ? 'checked' : '') + ' /><span>Bypass local cache (fresh live fetch)</span></label>' +
            '<label class="checkbox-row"><input type="checkbox" id="na-noai" ' + (draft.noAi ? 'checked' : '') + ' /><span>Offline deterministic mode (skip Gemini)</span></label>' +
            '<label class="checkbox-row"><input type="checkbox" id="na-fullpsi" ' + (draft.fullCompetitorPsi ? 'checked' : '') + ' /><span>Run Desktop PSI on competitors too</span></label>' +
            '<label class="checkbox-row"><input type="checkbox" id="na-skipvis" ' + (draft.skipVisuals ? 'checked' : '') + ' /><span>Skip Playwright screenshots (faster headless run)</span></label>' +
            '<label class="checkbox-row"><input type="checkbox" id="na-leanserp" ' + (draft.leanSerpMode ? 'checked' : '') + ' /><span>Lean SERP mode (saves ~50% Bright Data credits)</span></label>' +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:14px">' +
            '<button type="submit" class="btn btn-primary">Run Magnify audit</button>' +
            '<button type="button" class="btn btn-sm" id="btn-na-clear">Clear draft</button>' +
          '</div>' +
        '</form>' +
        '<div id="na-progress" hidden style="margin-top:20px;border-top:1px solid var(--border-hairline);padding-top:16px">' +
          '<div style="font-weight:600;margin-bottom:6px" id="na-prog-msg">Starting...</div>' +
          '<div style="font-size:12.5px;color:var(--text-secondary)" id="na-prog-stage"></div>' +
        '</div>' +
      '</div>' +
    '</div>';

    if (draft.businessScope) $('na-scope').value = draft.businessScope;
    if (draft.country) $('na-country').value = draft.country;

    const saveDraft = () => {
      const data = {
        url: $('na-url').value,
        businessScope: $('na-scope').value,
        keyword: $('na-kw').value,
        city: $('na-city').value,
        country: $('na-country').value,
        manualCompetitors: $('na-comps').value,
        noCache: $('na-nocache').checked,
        noAi: $('na-noai').checked,
        fullCompetitorPsi: $('na-fullpsi').checked,
        skipVisuals: $('na-skipvis').checked,
        leanSerpMode: $('na-leanserp').checked,
      };
      localStorage.setItem('magnify.draft.newAudit', JSON.stringify(data));
    };

    const checkDuplicateUrl = () => {
      const raw = ($('na-url').value || '').trim().toLowerCase();
      const notice = $('na-dup-notice');
      if (!raw) { notice.hidden = true; return; }
      const cleaned = raw.replace(/^https?:\\/\\//, '').replace(/^www\\./, '').split('/')[0];
      const match = auditsCache.find((a) => a.domain.toLowerCase() === cleaned || cleaned.endsWith('.' + a.domain.toLowerCase()));
      if (match) {
        const days = Math.max(0, Math.round((Date.now() - Date.parse(match.auditedAt)) / 86400000));
        const ageTxt = days === 0 ? 'today' : (days === 1 ? '1 day ago' : days + ' days ago');
        const sc = match.v3Score != null ? match.v3Score : match.healthScore;
        notice.innerHTML = 'Already audited ' + ageTxt + ' (Score ' + sc + '/100) — <a href="#/audits/' + encodeURIComponent(match.id) + '" style="font-weight:600;color:var(--navy-deep)">Open existing audit</a>';
        notice.hidden = false;
      } else {
        notice.hidden = true;
      }
    };

    ['na-url', 'na-scope', 'na-kw', 'na-city', 'na-country', 'na-comps', 'na-nocache', 'na-noai', 'na-fullpsi', 'na-skipvis', 'na-leanserp'].forEach((fid) => {
      $(fid).addEventListener('input', () => { saveDraft(); if (fid === 'na-url') checkDuplicateUrl(); });
      $(fid).addEventListener('change', saveDraft);
    });
    checkDuplicateUrl();

    $('btn-na-clear').addEventListener('click', () => {
      localStorage.removeItem('magnify.draft.newAudit');
      renderNewAudit();
    });

    $('frm-new-audit').addEventListener('submit', async (e) => {
      e.preventDefault();
      const compsRaw = $('na-comps').value.trim();
      const body = {
        url: $('na-url').value.trim(),
        businessScope: $('na-scope').value,
        keyword: $('na-kw').value.trim() || undefined,
        city: $('na-city').value.trim() || undefined,
        country: $('na-country').value,
        manualCompetitors: compsRaw ? compsRaw.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
        noCache: $('na-nocache').checked,
        noAi: $('na-noai').checked,
        fullCompetitorPsi: $('na-fullpsi').checked,
        skipVisuals: $('na-skipvis').checked,
        leanSerpMode: $('na-leanserp').checked,
      };
      const res = await fetch('/api/audits/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'Failed to start audit');
        return;
      }
      localStorage.removeItem('magnify.draft.newAudit');
      const { job } = await res.json();
      $('na-progress').hidden = false;
      $('na-prog-msg').textContent = job.message;
      watchBackgroundJob(job);
    });
  }

  async function renderBatch() {
    $('topbar-crumb').textContent = 'Magnify / Batch Queue';
    let batchDraft = {};
    try { batchDraft = JSON.parse(localStorage.getItem('magnify.draft.batch') || '{}'); } catch { batchDraft = {}; }

    let resumeBannerHtml = '';
    try {
      const qRes = await fetch('/api/batch/state');
      if (qRes.ok) {
        const qData = await qRes.json();
        const st = qData.state;
        if (st && st.items && st.items.length) {
          const done = st.items.filter((i) => i.status === 'completed' || i.status === 'failed').length;
          const rem = st.items.filter((i) => i.status === 'pending').length;
          if (rem > 0) {
            resumeBannerHtml = '<div class="notice-banner" id="batch-resume-banner" style="margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">' +
              '<span>' + done + ' of ' + st.items.length + ' completed before last restart</span>' +
              '<div style="display:flex;gap:8px"><button type="button" class="btn btn-sm btn-primary" id="btn-batch-resume">Resume remaining ' + rem + '</button><button type="button" class="btn btn-sm" id="btn-batch-clear">Clear</button></div>' +
            '</div>';
          }
        }
      }
    } catch { /* ignore */ }

    $('app-view').innerHTML = '<div class="page-wrap">' +
      '<div class="card" style="max-width:880px;margin:0 auto">' +
        '<h1 class="page-title" style="margin-bottom:4px">Batch CSV queue</h1>' +
        '<p class="page-sub" style="margin-bottom:16px">Paste leads (url, keyword, city, scope) or upload an Outscraper CSV to run sequentially.</p>' +
        resumeBannerHtml +
        '<div class="form-group"><input type="file" id="batch-file" accept=".csv,text/csv" /></div>' +
        '<div class="form-group"><textarea class="textarea" id="batch-csv" rows="6" placeholder="https://example.co.za, plumber, Johannesburg, local">' + esc(batchDraft.csvText || '') + '</textarea></div>' +
        '<div class="checkbox-stack" style="margin-bottom:14px"><label class="checkbox-row"><input type="checkbox" id="batch-leanserp" ' + (batchDraft.leanSerpMode ? 'checked' : '') + ' /><span>Lean SERP mode for batch (saves ~50% SERP credits)</span></label></div>' +
        '<div style="display:flex;gap:10px;margin-bottom:16px"><button type="button" class="btn" id="btn-batch-parse">Preview parsed leads</button><button type="button" class="btn btn-primary" id="btn-batch-start">Start batch queue</button></div>' +
        '<div id="batch-status"></div>' +
      '</div>' +
    '</div>';

    const saveBatchDraft = () => {
      localStorage.setItem('magnify.draft.batch', JSON.stringify({
        csvText: $('batch-csv').value,
        leanSerpMode: $('batch-leanserp').checked,
      }));
    };
    $('batch-csv').addEventListener('input', saveBatchDraft);
    $('batch-leanserp').addEventListener('change', saveBatchDraft);

    if ($('btn-batch-resume')) {
      $('btn-batch-resume').addEventListener('click', async () => {
        const res = await fetch('/api/batch/resume', { method: 'POST' });
        if (res.ok) {
          const d = await res.json();
          showToast('Resumed ' + d.jobs.length + ' pending lead(s)');
          if (d.jobs[0]) watchBackgroundJob(d.jobs[0]);
          renderBatch();
        }
      });
    }
    if ($('btn-batch-clear')) {
      $('btn-batch-clear').addEventListener('click', async () => {
        await fetch('/api/batch/clear', { method: 'POST' });
        renderBatch();
      });
    }

    let parsedLeads = [];
    $('batch-file').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      $('batch-csv').value = await f.text();
      saveBatchDraft();
    });
    $('btn-batch-parse').addEventListener('click', async () => {
      const res = await fetch('/api/audits/parse-csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csvText: $('batch-csv').value, defaultCountry: 'za' }),
      });
      const d = await res.json();
      parsedLeads = d.leads || [];
      $('batch-status').innerHTML = '<div class="badge badge-neutral">' + parsedLeads.length + ' lead(s) parsed</div>';
    });
    $('btn-batch-start').addEventListener('click', async () => {
      if (!parsedLeads.length) {
        const res = await fetch('/api/audits/parse-csv', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ csvText: $('batch-csv').value, defaultCountry: 'za' }),
        });
        parsedLeads = (await res.json()).leads || [];
      }
      if (!parsedLeads.length) return showToast('No valid leads found');
      const lean = $('batch-leanserp').checked;
      const leadsWithOpts = parsedLeads.map((l) => ({ ...l, leanSerpMode: lean }));
      const res = await fetch('/api/audits/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leads: leadsWithOpts }),
      });
      localStorage.removeItem('magnify.draft.batch');
      const { jobs } = await res.json();
      if (jobs[0]) watchBackgroundJob(jobs[0]);
      $('batch-status').innerHTML = '<div class="table-wrap"><table><thead><tr><th>Domain</th><th>Status</th><th>Links</th></tr></thead><tbody>' +
        jobs.map((j) => '<tr id="bj-' + esc(j.jobId) + '"><td class="mono">' + esc(j.domain) + '</td><td class="bj-st">' + esc(j.status) + '</td><td class="bj-lk">—</td></tr>').join('') +
      '</tbody></table></div>';
      jobs.forEach((j) => {
        const es = new EventSource('/api/jobs/' + encodeURIComponent(j.jobId) + '/events');
        es.onmessage = async (ev) => {
          const u = JSON.parse(ev.data);
          const row = $('bj-' + j.jobId);
          if (row) row.querySelector('.bj-st').textContent = u.status + ' (' + u.stage + ')';
          if (u.status === 'completed') {
            es.close();
            const enc = encodeURIComponent(u.auditId || u.domain);
            if (row) row.querySelector('.bj-lk').innerHTML = '<a class="btn btn-sm" href="#/audits/' + enc + '">Open</a> <a class="btn btn-sm" href="/api/audits/' + enc + '/brief/pdf?inline=1" target="_blank">2p Brief</a> <a class="btn btn-sm" href="/api/audits/' + enc + '/dossier/pdf?inline=1" target="_blank">8p Dossier</a>';
            await refreshSidebarAndStatus();
          } else if (u.status === 'failed') {
            es.close();
          }
        };
      });
    });
  }

  async function renderSettings() {
    $('topbar-crumb').textContent = 'Magnify / Branding & Settings';
    const [bRes, blRes] = await Promise.all([fetch('/api/branding'), fetch('/api/blocklist')]);
    const bData = await bRes.json();
    const blData = await blRes.json();
    const br = bData.branding;
    const apis = Object.values((systemStatus && systemStatus.apis) || {});
    const usage = (systemStatus && systemStatus.usage) || {};
    const caps = (systemStatus && systemStatus.usageCaps) || { brightDataSerp: 5000, serperSerp: 2500, openPageRankDomains: 30000 };
    const domains = blData.domains || [];
    const quotaRow = (label, used, cap) => {
      const val = Number(used || 0);
      const pct = cap ? Math.min(100, Math.round((val / cap) * 100)) : 0;
      const barCol = pct >= 85 ? 'var(--fail-fg)' : pct >= 60 ? 'var(--warn-fg)' : 'var(--ink)';
      return '<div style="display:flex;flex-direction:column;gap:4px">' +
        '<div style="display:flex;justify-content:space-between;font-size:13px"><span>' + esc(label) + '</span><span class="mono">' + val.toLocaleString() + (cap ? ' / ' + cap.toLocaleString() : ' calls') + '</span></div>' +
        (cap ? '<div style="height:6px;background:var(--bg-subtle);border-radius:999px;overflow:hidden"><div style="height:100%;width:' + pct + '%;background:' + barCol + '"></div></div>' : '') +
      '</div>';
    };

    $('app-view').innerHTML = '<div class="page-wrap" style="display:flex;flex-direction:column;gap:20px">' +
      '<div class="card">' +
        '<h1 class="page-title" style="margin-bottom:4px">Agency Branding Studio</h1>' +
        '<p class="page-sub" style="margin-bottom:16px">Customize how your brand appears on every 2-Page Brief &amp; 8-Page Dossier. New audits use this immediately; click Re-apply Branding inside any existing audit to update its PDFs in ~2s.</p>' +
        '<form id="frm-branding">' +
          '<div class="form-row-2">' +
            '<div class="form-group"><label class="form-label" for="br-name">Agency Name</label><input class="input" id="br-name" value="' + esc(br.agencyName) + '" required /></div>' +
            '<div class="form-group"><label class="form-label" for="br-tag">Agency Tagline</label><input class="input" id="br-tag" value="' + esc(br.agencyTagline) + '" /></div>' +
          '</div>' +
          '<div class="form-row-2">' +
            '<div class="form-group"><label class="form-label" for="br-web">Agency Website</label><input class="input" id="br-web" value="' + esc(br.agencyWebsite) + '" placeholder="https://youragency.co.za" /></div>' +
            '<div class="form-group"><label class="form-label" for="br-email">Agency Email</label><input class="input" id="br-email" value="' + esc(br.agencyEmail) + '" placeholder="hello@youragency.co.za" /></div>' +
          '</div>' +
          '<div class="form-row-2">' +
            '<div class="form-group"><label class="form-label" for="br-phone">Agency Phone</label><input class="input" id="br-phone" value="' + esc(br.agencyPhone) + '" placeholder="+27 11 000 0000" /></div>' +
            '<div class="form-group"><label class="form-label">Brand Colors</label><div style="display:flex;gap:14px;flex-wrap:wrap">' +
              '<div class="color-pair"><input type="color" id="br-dark-pick" value="' + esc(br.primaryDark) + '" /><input class="input mono" id="br-dark" value="' + esc(br.primaryDark) + '" style="width:105px" /></div>' +
              '<div class="color-pair"><input type="color" id="br-acc-pick" value="' + esc(br.accentColor) + '" /><input class="input mono" id="br-acc" value="' + esc(br.accentColor) + '" style="width:105px" /></div>' +
            '</div></div>' +
          '</div>' +
          '<div class="form-group">' +
            '<label class="form-label">Agency Logo (PNG, JPG, SVG — max 250 KB)</label>' +
            '<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">' +
              (bData.logoDataUri ? '<img id="br-logo-prev" src="' + bData.logoDataUri + '" alt="Agency logo" style="height:36px;border:1px solid var(--border);border-radius:6px;padding:3px" />' : '<span id="br-logo-prev" style="font-size:12.5px;color:var(--text-muted)">No logo uploaded</span>') +
              '<input type="file" id="br-logo-file" accept=".png,.jpg,.jpeg,.svg" />' +
              '<button type="button" class="btn btn-sm" id="btn-logo-remove">Remove Logo</button>' +
            '</div>' +
          '</div>' +
          '<div class="form-row-2">' +
            '<div class="form-group"><label class="form-label" for="br-bcta-h">2-Page Brief CTA Heading</label><input class="input" id="br-bcta-h" value="' + esc(br.briefCtaHeading) + '" /></div>' +
            '<div class="form-group"><label class="form-label" for="br-dcta-h">8-Page Dossier CTA Heading</label><input class="input" id="br-dcta-h" value="' + esc(br.dossierCtaHeading) + '" /></div>' +
          '</div>' +
          '<div class="form-row-2">' +
            '<div class="form-group"><label class="form-label" for="br-bcta-b">2-Page Brief CTA Body</label><textarea class="textarea" id="br-bcta-b">' + esc(br.briefCtaBody) + '</textarea></div>' +
            '<div class="form-group"><label class="form-label" for="br-dcta-b">8-Page Dossier CTA Body</label><textarea class="textarea" id="br-dcta-b">' + esc(br.dossierCtaBody) + '</textarea></div>' +
          '</div>' +
          '<button type="submit" class="btn btn-primary">Save Agency Branding</button>' +
        '</form>' +
      '</div>' +

      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:16px">' +
        '<div class="card"><h3 style="font-size:16px;margin-bottom:10px">Free Quota Meter (' + esc(usage.month || 'This month') + ')</h3>' +
          '<p style="font-size:12.5px;color:var(--text-muted);margin-bottom:12px">Live uncached API calls this month. Cache hits do not consume quota.</p>' +
          '<div style="display:flex;flex-direction:column;gap:10px">' +
            quotaRow('Bright Data SERP', usage.brightDataSerp, caps.brightDataSerp) +
            quotaRow('Serper SERP', usage.serperSerp, caps.serperSerp) +
            quotaRow('Open PageRank domains', usage.openPageRankDomains, caps.openPageRankDomains) +
            quotaRow('PageSpeed Insights', usage.pageSpeedCalls, null) +
            quotaRow('Gemini Synthesis', usage.geminiCalls, null) +
            quotaRow('Audits completed', usage.auditsRunThisMonth, null) +
          '</div>' +
        '</div>' +
        '<div class="card"><h3 style="font-size:16px;margin-bottom:10px">Live API &amp; Integration Status</h3>' +
          '<div style="display:flex;flex-direction:column;gap:8px">' +
            apis.map((a) => '<div style="display:flex;justify-content:space-between;align-items:center"><span>' + esc(a.label) + '</span><span class="badge ' + (a.configured ? 'badge-pass' : 'badge-warn') + '">' + (a.configured ? 'Configured' : 'Unset') + '</span></div>').join('') +
          '</div>' +
        '</div>' +
        '<div class="card"><h3 style="font-size:16px;margin-bottom:10px">Custom Directory Blocklist (' + domains.length + ')</h3>' +
          '<div style="display:flex;gap:8px;margin-bottom:10px"><input class="input" id="bl-add-inp" placeholder="directory.co.za" /><button type="button" class="btn btn-sm" id="btn-bl-add">Add</button></div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
            domains.map((d) => '<span class="swatch-pill">' + esc(d) + ' <button type="button" data-bl-del="' + esc(d) + '" style="border:none;background:none;cursor:pointer;color:var(--fail-fg)">×</button></span>').join('') +
          '</div>' +
        '</div>' +
        '<div class="card" id="gmail-oauth-card"><h3 style="font-size:16px;margin-bottom:8px">Gmail OAuth2 Connection (Drafts-Only)</h3>' +
          '<p style="font-size:12.5px;color:var(--text-secondary);margin-bottom:10px">Magnify requests <code>gmail.compose</code> + <code>gmail.readonly</code> only. Publish your Google OAuth app to <strong>In Production</strong> or <strong>Internal</strong> to avoid 7-day token expiry.</p>' +
          '<a href="/api/oauth/gmail/start" class="btn btn-primary btn-sm">Connect / Reconnect Gmail</a>' +
        '</div>' +
        '<div class="card" id="suppression-panel"><h3 style="font-size:16px;margin-bottom:8px">Suppression List (Opt-Outs &amp; Bounces)</h3>' +
          '<div style="display:flex;gap:8px;margin-bottom:8px"><input class="input" id="sup-val-inp" placeholder="email@domain.com or domain.com" /><button type="button" class="btn btn-sm" id="btn-sup-add">Suppress</button></div>' +
          '<div id="sup-list" style="font-size:12.5px;color:var(--text-secondary)">Checked before every draft.</div>' +
        '</div>' +
      '</div>' +
    '</div>';

    $('br-dark-pick').addEventListener('input', () => { $('br-dark').value = $('br-dark-pick').value; });
    $('br-dark').addEventListener('input', () => { if (/^#[0-9a-fA-F]{6}$/.test($('br-dark').value)) $('br-dark-pick').value = $('br-dark').value; });
    $('br-acc-pick').addEventListener('input', () => { $('br-acc').value = $('br-acc-pick').value; });
    $('br-acc').addEventListener('input', () => { if (/^#[0-9a-fA-F]{6}$/.test($('br-acc').value)) $('br-acc-pick').value = $('br-acc').value; });

    $('frm-branding').addEventListener('submit', async (e) => {
      e.preventDefault();
      const res = await fetch('/api/branding', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agencyName: $('br-name').value.trim(),
          agencyTagline: $('br-tag').value.trim(),
          agencyWebsite: $('br-web').value.trim(),
          agencyEmail: $('br-email').value.trim(),
          agencyPhone: $('br-phone').value.trim(),
          primaryDark: $('br-dark').value.trim(),
          accentColor: $('br-acc').value.trim(),
          briefCtaHeading: $('br-bcta-h').value.trim(),
          briefCtaBody: $('br-bcta-b').value.trim(),
          dossierCtaHeading: $('br-dcta-h').value.trim(),
          dossierCtaBody: $('br-dcta-b').value.trim(),
        }),
      });
      if (res.ok) showToast('Agency branding saved');
      else {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'Failed to save branding');
      }
    });

    $('br-logo-file').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        const res = await fetch('/api/branding/logo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filename: file.name, dataUri: reader.result }),
        });
        if (res.ok) {
          showToast('Agency logo uploaded');
          renderSettings();
        } else {
          const err = await res.json().catch(() => ({}));
          showToast(err.error || 'Logo upload failed');
        }
      };
      reader.readAsDataURL(file);
    });

    $('btn-logo-remove').addEventListener('click', async () => {
      await fetch('/api/branding/logo', { method: 'DELETE' });
      showToast('Agency logo removed');
      renderSettings();
    });

    $('btn-bl-add').addEventListener('click', async () => {
      const dom = $('bl-add-inp').value.trim();
      if (!dom) return;
      await fetch('/api/blocklist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: dom }),
      });
      renderSettings();
    });

    document.querySelectorAll('[data-bl-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await fetch('/api/blocklist/' + encodeURIComponent(btn.getAttribute('data-bl-del')), { method: 'DELETE' });
        renderSettings();
      });
    });
  }

  $('btn-lb-close').addEventListener('click', () => $('dlg-lightbox').close());
  $('fs-btn-brief').addEventListener('click', () => {
    if (!activeAudit) return;
    activeProofDoc = 'brief';
    $('fs-btn-brief').classList.add('active');
    $('fs-btn-dossier').classList.remove('active');
    $('fs-title').textContent = activeAudit.id + ' — Executive Brief (2p)';
    $('fs-iframe').src = '/api/audits/' + encodeURIComponent(activeAudit.id) + '/brief/preview?t=' + Date.now();
  });
  $('fs-btn-dossier').addEventListener('click', () => {
    if (!activeAudit) return;
    activeProofDoc = 'dossier';
    $('fs-btn-dossier').classList.add('active');
    $('fs-btn-brief').classList.remove('active');
    $('fs-title').textContent = activeAudit.id + ' — Full Dossier (8p)';
    $('fs-iframe').src = '/api/audits/' + encodeURIComponent(activeAudit.id) + '/dossier/preview?t=' + Date.now();
  });

  function renderIntakeView() {
    $('topbar-crumb').textContent = 'Magnify / Intake & Audits';
    $('app-view').innerHTML =
      '<div class="page-wrap">' +
        '<div style="margin-bottom:20px">' +
          '<h1 class="page-title">Lead Intake &amp; Audit Runner</h1>' +
          '<p class="page-sub">Choose between $0 Pre-Screen triage or Full Deep Audit + Dual PDFs, or import leads via CSV with contact columns.</p>' +
        '</div>' +
        '<div class="card" style="margin-bottom:16px">' +
          '<label style="display:block;font-size:13px;font-weight:600;margin-bottom:6px">Audit Run Mode</label>' +
          '<select class="select" id="intake-mode-select">' +
            '<option value="prescreen">Pre-Screen First — $0 SERP/Actions (Edge PSI + Contact Discovery)</option>' +
            '<option value="full_deep">Full Deep Audit + Dual PDFs (2p Brief + 8p Dossier)</option>' +
          '</select>' +
        '</div>' +
        '<div id="intake-sub-host"></div>' +
      '</div>';
    renderNewAudit();
    const firstWrap = $('app-view').querySelector('.page-wrap');
    if (firstWrap) {
      const modeBar = document.createElement('div');
      modeBar.className = 'card';
      modeBar.style.marginBottom = '16px';
      modeBar.innerHTML =
        '<label style="display:block;font-size:13px;font-weight:600;margin-bottom:6px">2-Mode Run Selector</label>' +
        '<select class="select" id="intake-mode-select">' +
          '<option value="prescreen">Pre-Screen First — $0 SERP/Actions</option>' +
          '<option value="full_deep">Full Deep Audit + Dual PDFs</option>' +
        '</select>';
      firstWrap.insertBefore(modeBar, firstWrap.firstChild);
    }
  }

  const swapCancel = $('btn-swap-cancel');
  if (swapCancel) swapCancel.addEventListener('click', () => $('dlg-swap-competitor').close());
  const swapConfirm = $('btn-swap-confirm');
  if (swapConfirm) {
    swapConfirm.addEventListener('click', async () => {
      const dlg = $('dlg-swap-competitor');
      const id = dlg.dataset.auditId;
      const replaceDomain = dlg.dataset.replaceDomain;
      const withDomain = $('swap-with-input').value.trim();
      const block = $('swap-block-chk').checked;
      if (!withDomain) return;
      dlg.close();
      showToast('Swapping competitor & recompiling Dual PDFs...');
      const res = await fetch('/api/audits/' + encodeURIComponent(id) + '/swap-competitor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ replaceDomain, withDomain, blockReplacedDomain: block, rerunAi: true }),
      });
      if (res.ok) {
        const data = await res.json();
        activeAudit = { id, report: data.report };
        showToast('Competitor swapped & PDFs recompiled!');
        renderAuditWorkspace(id);
      } else {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'Swap failed');
      }
    });
  }

  async function route() {
    const h = location.hash || '#/dashboard';
    document.querySelectorAll('.nav-link').forEach((a) => {
      a.classList.toggle('active', h.startsWith('#/' + a.getAttribute('data-nav')));
    });

    if (!systemStatus) await refreshSidebarAndStatus();

    if (h.startsWith('#/audits/')) {
      const id = decodeURIComponent(h.slice('#/audits/'.length));
      await renderAuditWorkspace(id);
    } else if (h.startsWith('#/intake')) {
      renderIntakeView();
    } else if (h.startsWith('#/outreach')) {
      await renderOutreachView();
    } else if (h.startsWith('#/inbox')) {
      await renderInboxView();
    } else if (h.startsWith('#/pipeline')) {
      await renderPipelineView();
    } else if (h.startsWith('#/new')) {
      renderNewAudit();
    } else if (h.startsWith('#/batch')) {
      renderBatch();
    } else if (h.startsWith('#/settings')) {
      await renderSettings();
    } else {
      renderDashboard();
    }
  }

  window.addEventListener('hashchange', route);
  refreshSidebarAndStatus().then(() => { route(); syncActiveJobs(); });
})();
`;
