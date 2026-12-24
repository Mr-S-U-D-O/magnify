/**
 * Magnify client-side hash router, 3-Tab Audit Workspace shell,
 * Worker polling fallback for background jobs, and Settings (`#/settings`).
 */
export const DASHBOARD_CLIENT_JS = `
  let copyTipToggle = false;
  let copyTipTimer = null;

  function bindAuditTabEvents(id, report) {
    const encId = encodeURIComponent(id);

    document.querySelectorAll('[data-vis-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeVisualMode = btn.getAttribute('data-vis-mode');
        renderAuditTabOnly(id, report);
      });
    });

    document.querySelectorAll('[data-ms-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeMicrositeView = btn.getAttribute('data-ms-view') || 'web';
        renderAuditTabOnly(id, report);
      });
    });

    document.querySelectorAll('[data-zoom-src]').forEach((el) => {
      const openZoom = () => openLightbox(el.getAttribute('data-zoom-src'), el.getAttribute('data-zoom-title'));
      el.addEventListener('click', openZoom);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openZoom();
        }
      });
    });

    document.querySelectorAll('[data-swap-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const replaceDomain = btn.getAttribute('data-swap-open');
        const candidates =
          (report.stage2 && report.stage2.selection && report.stage2.selection.backupCandidates) ||
          (report.stage3 && report.stage3.backupCandidates) ||
          [];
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

    document.querySelectorAll('[data-add-comp-cand]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const inp = $('inp-add-competitor');
        if (inp) {
          inp.value = btn.getAttribute('data-add-comp-cand') || '';
          inp.focus();
        }
      });
    });

    const addCompBtn = $('btn-add-competitor');
    if (addCompBtn) {
      addCompBtn.addEventListener('click', async () => {
        const withDomain = ($('inp-add-competitor') && $('inp-add-competitor').value || '').trim();
        if (!withDomain) { showToast('Enter a competitor domain'); return; }
        addCompBtn.disabled = true;
        try {
          const res = await apiFetch('/api/audits/' + encId + '/swap-competitor', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ replaceDomain: '', withDomain, rerunAi: true }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok) {
            if (data.queued && data.job) {
              watchBackgroundJob(data.job);
              showToast('Competitor benchmark queued');
            } else {
              activeAudit = { id, report: data.report };
              showToast('Competitor added & PDFs recompiled');
              renderAuditWorkspace(id);
            }
          } else {
            showToast(data.error || 'Could not add competitor');
          }
        } finally {
          addCompBtn.disabled = false;
        }
      });
    }

    const copyUrlBtn = $('btn-copy-microsite-url');
    if (copyUrlBtn) {
      copyUrlBtn.addEventListener('click', async () => {
        const relPath = copyUrlBtn.getAttribute('data-ms-path') || ('/r/' + encodeURIComponent(id));
        const fullUrl = location.origin + relPath;
        const tip = $('ms-copy-tip');
        try {
          await navigator.clipboard.writeText(fullUrl);
          if (tip) {
            copyTipToggle = !copyTipToggle;
            tip.textContent = copyTipToggle ? 'Link copied' : 'Link copied\\u00A0';
            tip.classList.add('is-visible');
            if (copyTipTimer) clearTimeout(copyTipTimer);
            copyTipTimer = setTimeout(() => {
              tip.classList.remove('is-visible');
            }, 1800);
          } else {
            showToast('Microsite link copied');
          }
        } catch {
          showToast('Copy failed — use ' + fullUrl);
        }
      });
    }

    async function setMicrositePublished(nextEnabled) {
      const res = await fetch('/api/audits/' + encId + '/toggle-microsite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        report.micrositeEnabled = Boolean(data.micrositeEnabled);
        if (data.publicSlug) report.publicSlug = data.publicSlug;
        showToast(report.micrositeEnabled ? 'Microsite published at /r/' + report.publicSlug : 'Microsite unpublished');
        renderAuditTabOnly(id, report);
      } else {
        showToast(data.error || 'Could not update microsite state');
      }
    }

    const toggleMsBtn = $('btn-toggle-microsite');
    if (toggleMsBtn) {
      toggleMsBtn.addEventListener('click', () => {
        const nextEnabled = toggleMsBtn.getAttribute('data-next-enabled') === '1';
        setMicrositePublished(nextEnabled);
      });
    }

    const publishInlineBtn = $('btn-publish-inline');
    if (publishInlineBtn) {
      publishInlineBtn.addEventListener('click', () => setMicrositePublished(true));
    }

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
          showToast('2-page dossier & 8-page microsite regenerated');
          renderAuditWorkspace(id);
        } else {
          showToast('Regeneration failed');
        }
      });
    }

    const btnSaveBrief = $('btn-save-brief-copy');
    if (btnSaveBrief) {
      btnSaveBrief.addEventListener('click', async () => {
        const patch = {
          brief: {
            coverHeadline: $('ed-brief-headline').value,
            brandSnapshot: $('ed-brief-brand').value,
            executiveVerdict: $('ed-brief-verdict').value,
            competitorTakeaway: $('ed-brief-comp').value,
            dossierBridgeTeaser: $('ed-brief-bridge').value,
          },
        };
        showToast('Saving 2-page dossier & recompiling PDF...');
        const res = await fetch('/api/audits/' + encId + '/dual-narrative', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        if (res.ok) {
          const d = await res.json();
          activeAudit = { id, report: d.report };
          showToast('2-page dossier saved & recompiled');
          renderAuditWorkspace(id);
        } else {
          showToast('Failed to save 2-page dossier copy');
        }
      });
    }

    const btnSaveDossier = $('btn-save-dossier-copy');
    if (btnSaveDossier) {
      btnSaveDossier.addEventListener('click', async () => {
        const patch = {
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
        showToast('Saving 8-page breakdown & updating microsite...');
        const res = await fetch('/api/audits/' + encId + '/dual-narrative', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        if (res.ok) {
          const d = await res.json();
          activeAudit = { id, report: d.report };
          showToast('8-page microsite & PDF updated');
          renderAuditWorkspace(id);
        } else {
          showToast('Failed to save 8-page breakdown copy');
        }
      });
    }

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
        activeProofDoc = btnFs.getAttribute('data-fs-doc') || 'brief';
        $('fs-title').textContent = id + ' — ' + (activeProofDoc === 'brief' ? '2-page dossier' : '8-page dossier');
        $('fs-seg-group').style.display = 'inline-flex';
        $('fs-btn-brief').className = 'seg-btn ' + (activeProofDoc === 'brief' ? 'active' : '');
        $('fs-btn-dossier').className = 'seg-btn ' + (activeProofDoc === 'dossier' ? 'active' : '');
        $('fs-iframe').src = '/api/audits/' + encId + '/' + activeProofDoc + '/preview?t=' + Date.now();
        openFullscreenOverlay(btnFs);
      });
    }

    const btnCompileProof = $('btn-proof-compile');
    if (btnCompileProof) {
      btnCompileProof.addEventListener('click', async () => {
        showToast('Compiling 2-page & 8-page PDFs...');
        const res = await fetch('/api/audits/' + encId + '/recompile-pdfs', { method: 'POST' });
        if (res.ok) {
          const d = await res.json();
          if (d.queued && d.job) {
            watchBackgroundJob(d.job);
            showToast('PDF compile queued on remote runner');
          } else {
            showToast('2-page & 8-page PDFs compiled');
            renderAuditWorkspace(id);
          }
        } else {
          showToast('Could not compile PDFs');
        }
      });
    }
  }

  function renderAuditTabOnly(id, report) {
    const host = $('ws-tab-host');
    if (!host) return;
    host.innerHTML = renderAuditTabContent(id, report);
    bindAuditTabEvents(id, report);
  }

  async function renderAuditWorkspace(id, seq, signal) {
    $('topbar-crumb').textContent = 'Magnify / ' + id;
    $('app-view').innerHTML = '<div class="page-wrap"><div class="card">Loading audit workspace...</div></div>';
    let res;
    try {
      res = await apiFetch('/api/audits/' + encodeURIComponent(id), signal ? { signal } : undefined);
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      throw err;
    }
    if (seq != null && seq !== routeSeq) return;
    if (!res.ok) {
      if (res.status === 401) return;
      $('app-view').innerHTML = '<div class="page-wrap"><div class="card">Audit not found. <a href="#/sheet">Back to leads</a></div></div>';
      return;
    }
    const payload = await res.json();
    if (seq != null && seq !== routeSeq) return;
    const report = payload.report;
    activeAudit = { id, report };

    const s1 = report.stage1;
    const s4 = report.stage4 || {};
    const v3Score = report.v3HealthScore || s1.v3HealthScore;
    const score = v3Score ? v3Score.overallScore : s1.healthScore.overallScore;
    const clientName = (s4.bundle && s4.bundle.v3 && s4.bundle.v3.clientDisplayName) ||
      (s1.modules.uxCroBrand && s1.modules.uxCroBrand.data && s1.modules.uxCroBrand.data.brandProfile && s1.modules.uxCroBrand.data.brandProfile.businessName) ||
      s1.target.registrableDomain;
    const arch = report.decisionEngine && report.decisionEngine.archetype;
    const warnings = (s4.warnings || []).filter((w) => {
      if (w.startsWith('Cleaned AI slop in ')) return false;
      if (w === 'Used deterministic fallback compiler (--no-ai).' && s4.dualNarrative) return false;
      return true;
    });

    if (!['brief', 'microsite', 'signals'].includes(activeWorkspaceTab)) {
      activeWorkspaceTab = 'brief';
    }

    const tabs = [
      ['brief', '2-page dossier'],
      ['microsite', 'Microsite (8-page)'],
      ['signals', 'Raw signals'],
    ];

    $('app-view').innerHTML =
      '<div class="ws-header">' +
        '<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">' +
          '<a href="#/sheet" class="btn btn-sm">Back to leads</a>' +
          '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
            '<h1 style="font-size:19px;font-weight:600">' + esc(clientName) + '</h1>' +
            '<span class="mono" style="font-size:12.5px;color:var(--text-secondary)">' + esc(s1.target.registrableDomain) + '</span>' +
            '<span class="badge ' + scoreClass(score) + '">' + score + '/100</span>' +
            (arch ? '<span class="badge badge-neutral">' + esc(arch.label) + '</span>' : '') +
          '</div>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:8px">' +
          '<button type="button" class="btn btn-sm btn-danger" id="btn-ws-delete">Delete</button>' +
        '</div>' +
      '</div>' +
      '<div class="ws-tabs" role="tablist" aria-label="Deliverable views">' +
        tabs.map(([k, lbl]) => '<button type="button" role="tab" aria-selected="' + (activeWorkspaceTab === k ? 'true' : 'false') + '" class="ws-tab ' + (activeWorkspaceTab === k ? 'active' : '') + '" data-ws-tab="' + k + '">' + lbl + '</button>').join('') +
      '</div>' +
      '<div class="page-wrap">' +
        (warnings.length ? '<div class="notice-banner" style="margin-bottom:16px"><strong>Review Notices:</strong> ' + esc(warnings.slice(0, 3).join(' · ')) + '</div>' : '') +
        '<div id="ws-tab-host"></div>' +
      '</div>';

    document.querySelectorAll('[data-ws-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeWorkspaceTab = btn.getAttribute('data-ws-tab');
        document.querySelectorAll('[data-ws-tab]').forEach((b) => {
          const isAct = b === btn;
          b.classList.toggle('active', isAct);
          b.setAttribute('aria-selected', isAct ? 'true' : 'false');
        });
        renderAuditTabOnly(id, report);
      });
    });

    $('btn-ws-delete').addEventListener('click', () => askDeleteAudit(id));

    renderAuditTabOnly(id, report);
  }

  const activeJobSources = new Map();
  const activeJobPollers = new Map();
  const activeJobsMap = new Map();

  const STAGE_LABELS = {
    queued: 'Waiting for runner',
    dispatched: 'Waiting for runner',
    stage1_recon: 'Crawling site & screenshots',
    stage2_serp: 'Finding local competitors',
    stage3_benchmark: 'Benchmarking rivals',
    stage4_synthesis: 'Writing brief & building PDFs',
    uploading: 'Saving reports',
    completed: 'Audit complete',
    failed: 'Audit failed',
  };
  const STAGE_PCT = {
    queued: 12,
    dispatched: 16,
    stage1_recon: 34,
    stage2_serp: 54,
    stage3_benchmark: 72,
    stage4_synthesis: 88,
    uploading: 95,
    completed: 100,
    failed: 100,
  };
  let fjpElapsedTimer = null;
  let fjpActiveJobId = null;

  function resolveJobDomain(job) {
    if (!job) return '';
    if (job.domain && String(job.domain).trim()) return String(job.domain).trim();
    if (job.url && String(job.url).trim()) {
      try {
        return new URL(job.url).hostname.replace(/^www\\./, '');
      } catch {
        // ignore
      }
    }
    if (job.auditId && Array.isArray(auditsCache)) {
      const matched = auditsCache.find((a) => a.id === job.auditId || a.domain === job.auditId);
      if (matched && matched.domain) return matched.domain;
    }
    return '';
  }

  function formatElapsedSec(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const mins = Math.floor(s / 60);
    const rem = s % 60;
    return mins + ':' + (rem < 10 ? '0' + rem : rem);
  }

  function stopAllJobWatchers() {
    for (const es of activeJobSources.values()) {
      try { es.close(); } catch { /* ignore */ }
    }
    activeJobSources.clear();
    for (const timer of activeJobPollers.values()) {
      clearInterval(timer);
    }
    activeJobPollers.clear();
    if (fjpElapsedTimer) {
      clearInterval(fjpElapsedTimer);
      fjpElapsedTimer = null;
    }
  }

  function updateFloatingPill(job) {
    const pill = $('floating-job-pill');
    const dot = $('fjp-dot');
    const titleEl = $('fjp-title');
    const timerEl = $('fjp-timer');
    const stageEl = $('fjp-stage');
    const barFill = $('fjp-bar-fill');
    const lnk = $('fjp-link');
    if (!pill || !job) return;
    if (job.jobId) activeJobsMap.set(job.jobId, job);
    const runningCount = Array.from(activeJobsMap.values()).filter(
      (j) => j.status !== 'completed' && j.status !== 'failed',
    ).length;

    const domainLabel = resolveJobDomain(job) || 'website audit';
    const openTarget = job.auditId || domainLabel;
    const stageKey = job.status === 'completed' ? 'completed' : job.status === 'failed' ? 'failed' : (job.stage || job.status || 'queued');
    const stageText = STAGE_LABELS[stageKey] || String(stageKey).replace(/_/g, ' ');
    const pct = STAGE_PCT[stageKey] || 25;

    const createdMs = job.createdAt ? Date.parse(job.createdAt) : NaN;
    const baseElapsed = Number.isFinite(createdMs)
      ? Math.max(0, Math.floor((Date.now() - createdMs) / 1000))
      : Math.floor(job.elapsedSeconds || 0);

    pill.hidden = false;
    if (titleEl) titleEl.textContent = (runningCount > 1 ? '(' + runningCount + ') ' : '') + domainLabel;
    if (stageEl) stageEl.textContent = stageText;
    if (barFill) barFill.style.width = pct + '%';

    if (fjpElapsedTimer) {
      clearInterval(fjpElapsedTimer);
      fjpElapsedTimer = null;
    }

    if (job.status === 'completed') {
      if (dot) dot.className = 'dot dot-pass';
      if (timerEl) timerEl.textContent = formatElapsedSec(baseElapsed);
      if (lnk) {
        lnk.textContent = 'Open audit';
        lnk.href = '#/audits/' + encodeURIComponent(openTarget);
        lnk.onclick = null;
        lnk.hidden = false;
      }
    } else if (job.status === 'failed') {
      if (dot) dot.className = 'dot dot-fail';
      if (timerEl) timerEl.textContent = formatElapsedSec(baseElapsed);
      if (lnk) lnk.hidden = true;
    } else {
      if (dot) dot.className = 'dot dot-warn';
      if (lnk) lnk.hidden = true;
      fjpActiveJobId = job.jobId || null;
      if (timerEl) timerEl.textContent = formatElapsedSec(baseElapsed);
      const startTs = Number.isFinite(createdMs) ? createdMs : Date.now() - baseElapsed * 1000;
      fjpElapsedTimer = setInterval(() => {
        if (!fjpActiveJobId || pill.hidden) {
          clearInterval(fjpElapsedTimer);
          fjpElapsedTimer = null;
          return;
        }
        const el = $('fjp-timer');
        if (el) el.textContent = formatElapsedSec((Date.now() - startTs) / 1000);
      }, 1000);
    }
  }

  async function onJobTerminal(job) {
    await refreshSidebarAndStatus();
    const domainLabel = resolveJobDomain(job) || 'audit';
    const targetId = job.auditId || domainLabel;
    if (job.status === 'completed' && targetId) {
      showToast('Audit complete for ' + domainLabel, {
        label: 'Open',
        href: '#/audits/' + encodeURIComponent(targetId),
      });
    } else if (job.status === 'failed') {
      showToast('Audit failed for ' + domainLabel);
    }

    const hash = location.hash || '#/sheet';
    const onSheet = hash === '#/sheet' || hash === '' || hash === '#/';
    const hasOpenModal = Boolean(document.querySelector('dialog[open]'));
    const activeEl = document.activeElement;
    const isEditingInline = Boolean(
      activeEl &&
      activeEl.matches &&
      activeEl.matches('.gsheet-cell-input, .gsheet-select, #intake-url, #intake-batch-text')
    );

    if (onSheet && !hasOpenModal && !isEditingInline) {
      await renderSheetView();
    } else if (targetId && hash === '#/audits/' + encodeURIComponent(targetId) && !hasOpenModal) {
      await renderAuditWorkspace(targetId);
    }
  }

  function startJobPollingFallback(jobId) {
    if (activeJobPollers.has(jobId)) return;
    const timer = setInterval(async () => {
      try {
        const res = await apiFetch('/api/jobs/' + encodeURIComponent(jobId));
        if (!res.ok) {
          clearInterval(timer);
          activeJobPollers.delete(jobId);
          return;
        }
        const data = await res.json();
        const u = data.job;
        if (u) {
          updateFloatingPill(u);
          if (u.status === 'completed' || u.status === 'failed') {
            clearInterval(timer);
            activeJobPollers.delete(jobId);
            await onJobTerminal(u);
          }
        }
      } catch {
        // retry next tick
      }
    }, 2500);
    activeJobPollers.set(jobId, timer);
  }

  function watchBackgroundJob(job) {
    if (!job || !job.jobId) return;
    updateFloatingPill(job);
    if (job.status === 'completed' || job.status === 'failed') return;
    if (activeJobSources.has(job.jobId) || activeJobPollers.has(job.jobId)) return;

    if (typeof EventSource === 'undefined') {
      startJobPollingFallback(job.jobId);
      return;
    }

    const es = new EventSource('/api/jobs/' + encodeURIComponent(job.jobId) + '/events');
    activeJobSources.set(job.jobId, es);
    es.onmessage = async (ev) => {
      const u = JSON.parse(ev.data);
      updateFloatingPill(u);
      if (u.status === 'completed' || u.status === 'failed') {
        es.close();
        activeJobSources.delete(job.jobId);
        await onJobTerminal(u);
      }
    };
    es.onerror = () => {
      es.close();
      activeJobSources.delete(job.jobId);
      startJobPollingFallback(job.jobId);
    };
  }

  async function syncActiveJobs() {
    try {
      const res = await apiFetch('/api/jobs/active');
      if (!res.ok) return;
      const d = await res.json();
      const jobs = d.jobs || [];
      for (const j of jobs) {
        watchBackgroundJob(j);
      }
    } catch {
      // ignore
    }
  }

  async function renderSettings(seq, signal) {
    $('topbar-crumb').textContent = 'Magnify / Settings';
    const fetchOpts = signal ? { signal } : undefined;
    let opRes, blRes, gRes, supRes, brRes;
    try {
      [opRes, blRes, gRes, supRes, brRes] = await Promise.all([
        apiFetch('/api/operator', fetchOpts).catch(() => null),
        apiFetch('/api/blocklist', fetchOpts),
        apiFetch('/api/oauth/gmail/status', fetchOpts).catch(() => null),
        apiFetch('/api/suppression', fetchOpts).catch(() => null),
        apiFetch('/api/branding', fetchOpts).catch(() => null),
      ]);
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      throw err;
    }
    if (seq != null && seq !== routeSeq) return;
    if ((opRes && opRes.status === 401) || blRes.status === 401) return;

    const opData = opRes && opRes.ok ? await opRes.json() : { operator: {} };
    const op = opData.operator || {};
    const blData = blRes.ok ? await blRes.json() : { domains: [] };
    const gData = gRes && gRes.ok ? await gRes.json() : { connections: [] };
    const supData = supRes && supRes.ok ? await supRes.json() : { entries: [] };
    const brData = brRes && brRes.ok ? await brRes.json() : { branding: {}, hasLogo: false, logoDataUri: null };
    const branding = brData.branding || {};

    const gmailConns = gData.connections || [];
    const primaryGmail = gmailConns[0] || null;
    const supEntries = supData.entries || [];
    const hashQuery = (location.hash.split('?')[1] || '');
    const hashParams = new URLSearchParams(hashQuery);
    const gmailParam = hashParams.get('gmail');
    const gmailErr = hashParams.get('gmail_error');
    const gmailEmailParam = hashParams.get('email');
    const apis = Object.values((systemStatus && systemStatus.apis) || {});
    const usage = (systemStatus && systemStatus.usage) || {};
    const caps = (systemStatus && systemStatus.usageCaps) || { brightDataSerp: 5000, serperSerp: 2500, openPageRankDomains: 30000 };
    const domains = blData.domains || [];

    const quotaRow = (label, used, cap) => {
      const val = Number(used || 0);
      const pct = cap ? Math.min(100, Math.round((val / cap) * 100)) : 0;
      const barCol = pct >= 85 ? 'var(--fail-fg)' : pct >= 60 ? 'var(--warn-fg)' : 'var(--navy-main)';
      return '<div style="display:flex;flex-direction:column;gap:4px">' +
        '<div style="display:flex;justify-content:space-between;font-size:13px"><span>' + esc(label) + '</span><span class="mono">' + val.toLocaleString() + (cap ? ' / ' + cap.toLocaleString() : ' calls') + '</span></div>' +
        (cap ? '<div style="height:6px;background:var(--bg-subtle);border-radius:999px;overflow:hidden"><div style="height:100%;width:' + pct + '%;background:' + barCol + '"></div></div>' : '') +
      '</div>';
    };

    $('app-view').innerHTML = '<div class="page-wrap" style="display:flex;flex-direction:column;gap:16px">' +
      '<div class="grid-2">' +
        /* Card 1: Your Info */
        '<div class="card" id="operator-profile-card">' +
          '<h1 class="page-title" style="margin-bottom:4px">Your info</h1>' +
          '<p class="page-sub" style="margin-bottom:16px">Used on your email footer and booking links</p>' +
          '<form id="frm-operator">' +
            '<div class="form-group"><label class="form-label" for="op-display-name">Your name</label><input class="input" id="op-display-name" value="' + esc(op.displayName || '') + '" required /></div>' +
            '<div class="form-group"><label class="form-label" for="op-booking">Booking / Tally link</label><input class="input" id="op-booking" value="' + esc(op.bookingLink || '') + '" placeholder="https://tally.so/r/..." /></div>' +
            '<div class="form-group">' +
              '<label class="form-label" for="op-postal">Postal address (required in email footer)</label>' +
              '<input class="input" id="op-postal" value="' + esc(op.physicalPostalAddress || '') + '" placeholder="123 Main Rd, Sandton, Johannesburg, 2196" />' +
            '</div>' +
            '<details style="margin-bottom:16px">' +
              '<summary style="font-size:12.5px;color:var(--text-secondary);cursor:pointer">Daily sending limit &amp; timezone</summary>' +
              '<div class="form-row-2" style="margin-top:12px">' +
                '<div class="form-group"><label class="form-label" for="op-cap">Daily limit</label><input class="input num" type="number" min="1" max="200" id="op-cap" value="' + esc(op.dailySendCap || 25) + '" /></div>' +
                '<div class="form-group"><label class="form-label" for="op-tz">Timezone</label><input class="input mono" id="op-tz" value="' + esc(op.timezone || 'UTC') + '" placeholder="Africa/Johannesburg" /></div>' +
              '</div>' +
            '</details>' +
            '<button type="submit" class="btn btn-primary btn-sm" id="btn-op-save" hidden>Save settings</button>' +
          '</form>' +
        '</div>' +

        /* Card 2: Gmail Connection */
        '<div class="card" id="gmail-oauth-card"><h2 style="font-size:17px;margin-bottom:6px">Gmail connection (drafts-only)</h2>' +
          '<p class="page-sub" style="margin-bottom:12px">Magnify only creates drafts in your Gmail — it never sends emails without you</p>' +
          (gmailErr
            ? '<div style="padding:10px 12px;border-radius:8px;background:var(--fail-bg);color:var(--fail-fg);font-size:13px;margin-bottom:10px"><strong>Connection failed:</strong> ' + esc(gmailErr) + '</div>'
            : gmailParam === 'connected'
              ? '<div style="padding:10px 12px;border-radius:8px;background:var(--pass-bg);color:var(--pass-fg);font-size:13px;margin-bottom:10px"><strong>Connected:</strong> ' + esc(gmailEmailParam || (primaryGmail && primaryGmail.senderEmail) || 'Gmail linked') + '</div>'
              : '') +
          (primaryGmail
            ? '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;background:var(--bg-subtle);border-radius:8px;margin-bottom:12px;font-size:13px">' +
                '<strong class="mono">' + esc(primaryGmail.senderEmail) + '</strong>' +
                '<span class="badge ' + ((primaryGmail.status === 'connected' || primaryGmail.status === 'active') ? 'badge-pass' : 'badge-fail') + '">' + esc(primaryGmail.status) + '</span>' +
              '</div>'
            : '<div style="font-size:13px;color:var(--text-muted);margin-bottom:12px">No Gmail account connected yet.</div>') +
          '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
            '<a href="/api/oauth/gmail/start" class="btn btn-primary btn-sm">' + (primaryGmail ? 'Reconnect Gmail' : 'Connect Gmail') + '</a>' +
            (primaryGmail && (primaryGmail.status === 'connected' || primaryGmail.status === 'active')
              ? '<button type="button" class="btn btn-sm btn-danger" id="btn-gmail-disconnect" data-conn-id="' + esc(primaryGmail.id) + '">Disconnect Gmail</button>'
              : '') +
          '</div>' +
        '</div>' +
      '</div>' +

      /* Card 2B: Agency Branding */
      '<div class="card" id="agency-branding-card">' +
        '<h2 style="font-size:17px;margin-bottom:6px">Agency branding</h2>' +
        '<p class="page-sub" style="margin-bottom:16px">Applied to 2-page PDFs, 8-page dossiers, and hosted micropages</p>' +
        '<form id="frm-branding">' +
          '<div class="form-row-2">' +
            '<div class="form-group"><label class="form-label" for="br-name">Agency name</label><input class="input" id="br-name" value="' + esc(branding.agencyName || '') + '" placeholder="Magnify" /></div>' +
            '<div class="form-group"><label class="form-label" for="br-tagline">Tagline</label><input class="input" id="br-tagline" value="' + esc(branding.agencyTagline || '') + '" placeholder="Digital Growth &amp; SEO Audits" /></div>' +
            '<div class="form-group"><label class="form-label" for="br-email">Agency email</label><input class="input mono" id="br-email" type="email" value="' + esc(branding.agencyEmail || '') + '" placeholder="hello@agency.co.za" /></div>' +
            '<div class="form-group"><label class="form-label" for="br-phone">Agency phone</label><input class="input" id="br-phone" value="' + esc(branding.agencyPhone || '') + '" placeholder="+27 11 555 0100" /></div>' +
            '<div class="form-group"><label class="form-label" for="br-web">Agency website</label><input class="input mono" id="br-web" value="' + esc(branding.agencyWebsite || '') + '" placeholder="https://agency.co.za" /></div>' +
            '<div class="form-group"><label class="form-label">Brand colors (ink / accent)</label>' +
              '<div style="display:flex;gap:8px;align-items:center">' +
                '<input class="input mono" id="br-ink" value="' + esc(branding.primaryInkColor || '#0D3852') + '" placeholder="#0D3852" style="width:110px" />' +
                '<input class="input mono" id="br-accent" value="' + esc(branding.accentColor || '#FE8C08') + '" placeholder="#FE8C08" style="width:110px" />' +
              '</div>' +
            '</div>' +
          '</div>' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:8px">' +
            '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
              (brData.logoDataUri ? '<img src="' + esc(brData.logoDataUri) + '" alt="Agency logo preview" style="max-height:32px;border-radius:4px;border:1px solid var(--border-hairline)" />' : '') +
              '<label for="br-logo-file" class="btn btn-sm" style="cursor:pointer">Upload logo</label>' +
              '<input type="file" id="br-logo-file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden />' +
              (brData.hasLogo ? '<button type="button" class="btn btn-sm btn-danger" id="btn-br-logo-del">Remove logo</button>' : '') +
            '</div>' +
            '<button type="submit" class="btn btn-primary btn-sm" id="btn-br-save" hidden>Save branding</button>' +
          '</div>' +
        '</form>' +
      '</div>' +

      /* Card 3: Do-Not-Email & Blocked Domains */
      '<div class="card" id="suppression-panel"><h2 style="font-size:16px;margin-bottom:6px">Do-not-email list (' + supEntries.length + ')</h2>' +
        '<p style="font-size:12.5px;color:var(--text-secondary);margin-bottom:12px">Magnify skips these emails and domains automatically</p>' +
        '<div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap">' +
          '<input class="input" id="sup-val-inp" placeholder="email@domain.com or domain.com" style="flex:1;min-width:170px" />' +
          '<select class="select" id="sup-reason-sel" style="width:auto">' +
            '<option value="manual_block">Manual block</option>' +
            '<option value="unsubscribed">Unsubscribed</option>' +
            '<option value="hard_bounce">Hard bounce</option>' +
            '<option value="negative_reply">Negative reply</option>' +
            '<option value="competitor_or_client">Competitor / client</option>' +
          '</select>' +
          '<button type="button" class="btn btn-sm btn-primary" id="btn-sup-add">Block</button>' +
        '</div>' +
        '<div id="sup-list" style="margin-bottom:12px">' +
          (supEntries.length === 0
            ? '<div style="font-size:12.5px;color:var(--text-muted)">No blocked emails or domains yet.</div>'
            : '<div class="table-wrap"><table><thead><tr><th>Type</th><th>Value</th><th>Reason</th><th>Action</th></tr></thead><tbody>' +
                supEntries.map((s) =>
                  '<tr>' +
                    '<td><span class="badge badge-neutral">' + esc(s.entryType) + '</span></td>' +
                    '<td class="mono" style="font-size:12px">' + esc(s.value) + '</td>' +
                    '<td style="font-size:12px">' + esc(s.reason) + '</td>' +
                    '<td><button type="button" class="btn btn-sm btn-danger" data-sup-del="' + esc(s.id) + '">Remove</button></td>' +
                  '</tr>'
                ).join('') +
              '</tbody></table></div>') +
        '</div>' +
        '<details>' +
          '<summary style="font-size:12.5px;color:var(--text-secondary);cursor:pointer">Competitor directory blocklist (' + domains.length + ')</summary>' +
          '<div style="margin-top:12px">' +
            '<div style="display:flex;gap:8px;margin-bottom:12px"><input class="input" id="bl-add-inp" placeholder="directory.co.za" /><button type="button" class="btn btn-sm" id="btn-bl-add">Add</button></div>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
              domains.map((d) => '<span class="swatch-pill">' + esc(d) + ' <button type="button" data-bl-del="' + esc(d) + '" aria-label="Remove blocked domain" style="border:none;background:none;cursor:pointer;color:var(--fail-fg)">×</button></span>').join('') +
            '</div>' +
          '</div>' +
        '</details>' +
      '</div>' +

      /* Card 4: Collapsible API Status & Monthly Quota */
      '<details class="card ws-collapse">' +
        '<summary>API status &amp; monthly quota (' + esc(usage.month || 'This month') + ')</summary>' +
        '<div class="ws-collapse-body">' +
          '<div class="grid-2">' +
            '<div style="display:flex;flex-direction:column;gap:10px">' +
              quotaRow('Bright Data SERP', usage.brightDataSerp, caps.brightDataSerp) +
              quotaRow('Serper SERP', usage.serperSerp, caps.serperSerp) +
              quotaRow('Open PageRank domains', usage.openPageRankDomains, caps.openPageRankDomains) +
              quotaRow('PageSpeed Insights', usage.pageSpeedCalls, null) +
              quotaRow('Gemini synthesis', usage.geminiCalls, null) +
              quotaRow('Audits completed', usage.auditsRunThisMonth, null) +
            '</div>' +
            '<div style="display:flex;flex-direction:column;gap:8px">' +
              apis.map((a) => '<div style="display:flex;justify-content:space-between;align-items:center"><span>' + esc(a.label) + '</span><span class="badge ' + (a.configured ? 'badge-pass' : 'badge-warn') + '">' + (a.configured ? 'Ready' : 'Unset') + '</span></div>').join('') +
            '</div>' +
          '</div>' +
        '</div>' +
      '</details>' +
    '</div>';

    const getOpSnapshot = () => JSON.stringify({
      displayName: $('op-display-name').value.trim(),
      physicalPostalAddress: $('op-postal').value.trim(),
      bookingLink: $('op-booking').value.trim() || null,
      dailySendCap: Number($('op-cap').value) || 25,
      timezone: $('op-tz').value.trim() || 'UTC',
    });
    let opInitialSnapshot = getOpSnapshot();
    const syncOpDirty = () => {
      const btn = $('btn-op-save');
      if (btn) btn.hidden = getOpSnapshot() === opInitialSnapshot;
    };
    ['op-display-name', 'op-booking', 'op-postal', 'op-cap', 'op-tz'].forEach((fid) => {
      const el = $(fid);
      if (el) {
        el.addEventListener('input', syncOpDirty);
        el.addEventListener('change', syncOpDirty);
      }
    });

    $('frm-operator').addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        displayName: $('op-display-name').value.trim(),
        physicalPostalAddress: $('op-postal').value.trim(),
        bookingLink: $('op-booking').value.trim() || null,
        dailySendCap: Number($('op-cap').value) || 25,
        timezone: $('op-tz').value.trim() || 'UTC',
      };
      const res = await apiFetch('/api/operator', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        opInitialSnapshot = getOpSnapshot();
        syncOpDirty();
        showToast('Settings saved');
        await refreshSidebarAndStatus();
      } else {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'Failed to save settings');
      }
    });

    const disconnectBtn = $('btn-gmail-disconnect');
    if (disconnectBtn) {
      disconnectBtn.addEventListener('click', async () => {
        disconnectBtn.disabled = true;
        try {
          const connId = disconnectBtn.getAttribute('data-conn-id');
          const res = await apiFetch('/api/oauth/gmail/disconnect', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(connId ? { connectionId: connId } : {}),
          });
          if (res.ok) {
            showToast('Gmail disconnected');
            await refreshSidebarAndStatus();
            renderSettings();
          } else {
            const err = await res.json().catch(() => ({}));
            showToast(err.error || 'Could not disconnect Gmail');
          }
        } finally {
          disconnectBtn.disabled = false;
        }
      });
    }

    const getBrSnapshot = () => JSON.stringify({
      agencyName: $('br-name').value.trim(),
      agencyTagline: $('br-tagline').value.trim(),
      agencyEmail: $('br-email').value.trim(),
      agencyPhone: $('br-phone').value.trim(),
      agencyWebsite: $('br-web').value.trim(),
      primaryInkColor: $('br-ink').value.trim(),
      accentColor: $('br-accent').value.trim(),
    });
    let brInitialSnapshot = getBrSnapshot();
    const syncBrDirty = () => {
      const btn = $('btn-br-save');
      if (btn) btn.hidden = getBrSnapshot() === brInitialSnapshot;
    };
    ['br-name', 'br-tagline', 'br-email', 'br-phone', 'br-web', 'br-ink', 'br-accent'].forEach((fid) => {
      const el = $(fid);
      if (el) {
        el.addEventListener('input', syncBrDirty);
        el.addEventListener('change', syncBrDirty);
      }
    });

    $('frm-branding').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('btn-br-save');
      if (btn) btn.disabled = true;
      try {
        const payload = {
          agencyName: $('br-name').value.trim(),
          agencyTagline: $('br-tagline').value.trim(),
          agencyEmail: $('br-email').value.trim(),
          agencyPhone: $('br-phone').value.trim(),
          agencyWebsite: $('br-web').value.trim(),
          primaryInkColor: $('br-ink').value.trim(),
          accentColor: $('br-accent').value.trim(),
        };
        const res = await apiFetch('/api/branding', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (res.ok) {
          showToast('Branding saved');
          await refreshSidebarAndStatus();
          renderSettings();
        } else {
          const err = await res.json().catch(() => ({}));
          showToast(err.error || 'Failed to save branding');
        }
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    const brLogoInp = $('br-logo-file');
    if (brLogoInp) {
      brLogoInp.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async () => {
          const res = await apiFetch('/api/branding/logo', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ dataUrl: String(reader.result || ''), filename: file.name }),
          });
          if (res.ok) {
            showToast('Logo uploaded');
            renderSettings();
          } else {
            const err = await res.json().catch(() => ({}));
            showToast(err.error || 'Logo upload failed');
          }
        };
        reader.readAsDataURL(file);
      });
    }

    const brLogoDel = $('btn-br-logo-del');
    if (brLogoDel) {
      brLogoDel.addEventListener('click', async () => {
        const res = await apiFetch('/api/branding/logo', { method: 'DELETE' });
        if (res.ok) {
          showToast('Logo removed');
          renderSettings();
        } else {
          showToast('Could not remove logo');
        }
      });
    }

    $('btn-sup-add').addEventListener('click', async () => {
      const val = ($('sup-val-inp').value || '').trim().toLowerCase();
      const reason = $('sup-reason-sel').value || 'manual_block';
      if (!val) { showToast('Enter an email or domain'); return; }
      const entryType = val.includes('@') ? 'email' : 'domain';
      const res = await apiFetch('/api/suppression', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entryType, value: val, reason }),
      });
      if (res.ok) {
        showToast('Blocked');
        renderSettings();
      } else {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'Could not block entry');
      }
    });

    document.querySelectorAll('[data-sup-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const sid = btn.getAttribute('data-sup-del');
        const res = await apiFetch('/api/suppression/' + encodeURIComponent(sid), { method: 'DELETE' });
        if (res.ok) {
          showToast('Removed');
          renderSettings();
        }
      });
    });

    $('btn-bl-add').addEventListener('click', async () => {
      const dom = $('bl-add-inp').value.trim();
      if (!dom) return;
      const res = await apiFetch('/api/blocklist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: dom }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'Invalid domain');
        return;
      }
      renderSettings();
    });

    document.querySelectorAll('[data-bl-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await apiFetch('/api/blocklist/' + encodeURIComponent(btn.getAttribute('data-bl-del')), { method: 'DELETE' });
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
        if (data.queued && data.job) {
          watchBackgroundJob(data.job);
          showToast('Competitor swap queued');
        } else {
          activeAudit = { id, report: data.report };
          showToast('Competitor swapped & PDFs recompiled');
          renderAuditWorkspace(id);
        }
      } else {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'Swap failed');
      }
    });
  }

  let routeSeq = 0;
  let routeAbortController = null;

  async function route() {
    const seq = ++routeSeq;
    if (routeAbortController) {
      try { routeAbortController.abort(); } catch { /* ignore */ }
    }
    routeAbortController = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const signal = routeAbortController ? routeAbortController.signal : undefined;

    if (typeof document !== 'undefined' && document.body.classList.contains('sidebar-open')) {
      document.body.classList.remove('sidebar-open');
      if (typeof syncSidebarToggleAria === 'function') syncSidebarToggleAria();
    }

    const rawHash = location.hash || '#/sheet';
    const pathHash = rawHash.split('?')[0];
    const resolvedNav = (pathHash === '#/' || pathHash === '#/dashboard' || pathHash === '#/intake')
      ? 'sheet'
      : ((pathHash.startsWith('#/outreach') || pathHash.startsWith('#/inbox') || pathHash.startsWith('#/pipeline')) ? 'outreach'
        : pathHash.startsWith('#/settings') ? 'settings'
        : pathHash.startsWith('#/sheet') ? 'sheet' : '');

    document.querySelectorAll('.nav-link').forEach((a) => {
      a.classList.toggle('active', resolvedNav !== '' && a.getAttribute('data-nav') === resolvedNav);
    });

    if (!systemStatus) await refreshSidebarAndStatus();
    if (seq !== routeSeq) return;

    if (pathHash.startsWith('#/audits/')) {
      const id = decodeURIComponent(pathHash.slice('#/audits/'.length)).trim();
      if (!id) {
        location.hash = '#/sheet';
        return;
      }
      await renderAuditWorkspace(id, seq, signal);
    } else if (pathHash.startsWith('#/outreach') || pathHash.startsWith('#/pipeline')) {
      await renderOutreachView('replies');
    } else if (pathHash.startsWith('#/inbox')) {
      await renderOutreachView('replies');
    } else if (pathHash.startsWith('#/settings')) {
      await renderSettings(seq, signal);
    } else if (pathHash === '#/intake') {
      await renderSheetView();
      if (seq === routeSeq && typeof toggleIntakePanel === 'function') toggleIntakePanel(true);
    } else {
      await renderSheetView();
    }
  }

  const topbarNewLead = $('btn-topbar-new-lead');
  if (topbarNewLead) {
    topbarNewLead.addEventListener('click', async () => {
      const pathHash = (location.hash || '#/sheet').split('?')[0];
      const onSheet = pathHash === '#/sheet' || pathHash === '#/' || pathHash === '#/dashboard' || pathHash === '#/intake';
      if (!onSheet) {
        location.hash = '#/sheet';
        await new Promise((r) => setTimeout(r, 60));
        if (typeof toggleIntakePanel === 'function') toggleIntakePanel(true);
      } else if (typeof toggleIntakePanel === 'function') {
        toggleIntakePanel();
      }
    });
  }

  window.addEventListener('hashchange', route);
  window.addEventListener('focus', () => {
    if (!sessionExpiredShown) refreshSidebarAndStatus();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !sessionExpiredShown) refreshSidebarAndStatus();
  });
  setInterval(() => {
    if (!document.hidden && !sessionExpiredShown) refreshSidebarAndStatus();
  }, 30000);
  refreshSidebarAndStatus().then(() => { route(); syncActiveJobs(); });
})();
`;
