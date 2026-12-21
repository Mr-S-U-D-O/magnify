/**
 * Magnify client-side hash router, Audit Command Center shell + Tab 7 interactive wiring,
 * Worker polling fallback for background jobs, and Settings (`#/settings`).
 */
export const DASHBOARD_CLIENT_JS = `
  async function loadOutreachPrepData(id, report) {
    const icpHost = $('prep-icp-host');
    const contactsHost = $('prep-contacts-host');
    const enrollHost = $('prep-enroll-host');
    if (!icpHost || !contactsHost || !enrollHost) return;

    const s1 = report.stage1 || {};
    const mods = s1.modules || {};
    const domain = (s1.target && s1.target.registrableDomain) || id;
    const dec = report.decisionEngine || {};
    const ads = mods.paidAdSignals && mods.paidAdSignals.data;
    const psi = mods.pagespeed && mods.pagespeed.data && mods.pagespeed.data.mobile;
    const dns = mods.dnsHygiene && mods.dnsHygiene.data;
    const gaps = (report.stage3 && report.stage3.pageGapDiff && report.stage3.pageGapDiff.gaps) || [];

    const [leadsRes, campRes, tplRes, opRes] = await Promise.all([
      fetch('/api/leads?q=' + encodeURIComponent(domain)).catch(() => null),
      fetch('/api/campaigns').catch(() => null),
      fetch('/api/templates').catch(() => null),
      fetch('/api/operator').catch(() => null),
    ]);

    const leadsList = leadsRes && leadsRes.ok ? ((await leadsRes.json()).leads || []) : [];
    const matchedLead = leadsList.find((l) => l.registrableDomain === domain) || leadsList[0] || null;
    const campaigns = campRes && campRes.ok ? ((await campRes.json()).campaigns || []) : [];
    const templates = tplRes && tplRes.ok ? ((await tplRes.json()).templates || []) : [];
    const operator = opRes && opRes.ok ? ((await opRes.json()).operator || {}) : {};

    let leadDetail = null;
    if (matchedLead) {
      const detRes = await fetch('/api/leads/' + encodeURIComponent(matchedLead.id)).catch(() => null);
      if (detRes && detRes.ok) leadDetail = await detRes.json();
    }

    const lead = (leadDetail && leadDetail.lead) || matchedLead;
    const contacts = (leadDetail && leadDetail.contacts) || [];
    const enrolledEmails = (leadDetail && leadDetail.outreachEmails) || [];

    /* (a) ICP Fit & Pain Signals */
    const icpTier = lead && lead.icpTier ? lead.icpTier.toUpperCase() : 'UNSCORED';
    const icpScore = lead && lead.icpFitScore != null ? lead.icpFitScore + '/100' : 'Pending';
    const abilitySignals = [
      ads && ads.adPixels && ads.adPixels.length ? 'Running ad pixels (' + ads.adPixels.join(', ') + ')' : 'No ad pixels detected',
      ads && ads.analyticsTools && ads.analyticsTools.length ? 'Analytics: ' + ads.analyticsTools.join(', ') : 'No analytics detected',
      ads && ads.crmAndEmail && ads.crmAndEmail.length ? 'CRM: ' + ads.crmAndEmail.join(', ') : 'No CRM widget detected',
    ];
    const painSignals = [
      psi && psi.vitals && psi.vitals.lcpDisplay ? 'Mobile LCP: ' + psi.vitals.lcpDisplay : null,
      dns ? 'DMARC: ' + dns.dmarcStatus : null,
      gaps.length > 0 ? gaps.length + ' missing commercial page(s)' : null,
      dec.primaryOutreachHook || null,
    ].filter(Boolean);

    icpHost.innerHTML =
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">' +
        '<h3 style="font-size:16px">ICP Fit &amp; Signals</h3>' +
        '<span class="badge ' + (icpTier === 'HOT' ? 'badge-pass' : (icpTier === 'WARM' ? 'badge-warn' : 'badge-neutral')) + '">' + esc(icpTier) + ' · ' + esc(icpScore) + '</span>' +
      '</div>' +
      '<div style="font-size:13px;display:grid;gap:8px">' +
        '<div><strong>Ability-to-pay signals:</strong><ul style="margin:4px 0 0 18px;color:var(--text-secondary)">' +
          abilitySignals.map((s) => '<li>' + esc(s) + '</li>').join('') +
        '</ul></div>' +
        '<div><strong>Verified pain signals:</strong><ul style="margin:4px 0 0 18px;color:var(--text-secondary)">' +
          (painSignals.length ? painSignals.map((s) => '<li>' + esc(s) + '</li>').join('') : '<li>Run Full Audit to populate pain signals.</li>') +
        '</ul></div>' +
      '</div>';

    /* (b) Discovered Contacts + Add Contact + Verify MX */
    contactsHost.innerHTML =
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px">' +
        '<h3 style="font-size:16px">Contacts (' + contacts.length + ')</h3>' +
        (lead ? '<button type="button" class="btn btn-sm" id="btn-prep-verify-contacts"' + (contacts.length === 0 ? ' disabled' : '') + '>Verify Contacts (DoH MX)</button>' : '') +
      '</div>' +
      (!lead
        ? '<p style="font-size:13px;color:var(--text-muted)">Click Approve Review Gate above to sync this audit into CRM and manage contacts.</p>'
        : (contacts.length === 0
            ? '<p style="font-size:13px;color:var(--text-muted);margin-bottom:10px">No contacts discovered yet. Add a decision-maker email below.</p>'
            : '<div class="table-wrap" style="margin-bottom:12px"><table><thead><tr><th>Name</th><th>Email</th><th>Type</th><th>Status</th></tr></thead><tbody>' +
                contacts.map((ct) =>
                  '<tr>' +
                    '<td>' + esc(ct.fullName || ct.firstName || '—') + (ct.isPrimary ? ' <span class="badge badge-ink">Primary</span>' : '') + '</td>' +
                    '<td class="mono" style="font-size:12px">' + esc(ct.email) + '</td>' +
                    '<td>' + esc(ct.emailType) + '</td>' +
                    '<td><span class="badge ' + (ct.verificationStatus === 'verified_deliverable' || ct.verificationStatus === 'syntax_mx_ok' ? 'badge-pass' : 'badge-warn') + '">' + esc(ct.verificationStatus) + '</span></td>' +
                  '</tr>'
                ).join('') +
              '</tbody></table></div>') +
          '<form id="frm-prep-add-contact" style="display:grid;grid-template-columns:1fr 1.2fr auto;gap:8px;align-items:center">' +
            '<input class="input" id="prep-c-name" placeholder="Full name" />' +
            '<input class="input mono" type="email" id="prep-c-email" placeholder="name@' + esc(domain) + '" required />' +
            '<button type="submit" class="btn btn-sm btn-primary">Add</button>' +
          '</form>');

    if (lead) {
      const verifyBtn = $('btn-prep-verify-contacts');
      if (verifyBtn) {
        verifyBtn.addEventListener('click', async () => {
          showToast('Verifying MX records via DNS-over-HTTPS...');
          const vRes = await fetch('/api/leads/' + encodeURIComponent(lead.id) + '/verify-contacts', { method: 'POST' });
          if (vRes.ok) {
            showToast('Contacts verified');
            loadOutreachPrepData(id, report);
          } else {
            showToast('Verification failed');
          }
        });
      }
      const addForm = $('frm-prep-add-contact');
      if (addForm) {
        addForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          const email = ($('prep-c-email').value || '').trim();
          const fullName = ($('prep-c-name').value || '').trim();
          if (!email) return;
          const aRes = await fetch('/api/leads/' + encodeURIComponent(lead.id) + '/contacts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fullName: fullName || undefined, email, isPrimary: contacts.length === 0 }),
          });
          if (aRes.ok) {
            showToast('Contact added');
            loadOutreachPrepData(id, report);
          } else {
            const err = await aRes.json().catch(() => ({}));
            showToast(err.error || 'Could not add contact');
          }
        });
      }
    }

    /* (d) Campaign Enrollment & 4-Stage Gate Preview */
    const primaryContact = contacts.find((c) => c.isPrimary) || contacts[0] || null;
    const postalOk = Boolean(operator.physicalPostalAddress && operator.physicalPostalAddress.trim().length >= 8);
    const reviewApproved = Boolean(report.micrositeEnabled);
    const contactOk = Boolean(primaryContact);

    const previewVars = {
      first_name: (primaryContact && primaryContact.firstName) || '',
      company_name: (lead && lead.companyName) || domain,
      domain,
      health_score: (report.v3HealthScore && report.v3HealthScore.overallScore) || (s1.healthScore && s1.healthScore.overallScore) || 0,
      archetype_label: (dec.archetype && dec.archetype.label) || 'Local business',
      top_finding_1: dec.primaryOutreachHook || 'mobile speed and search visibility gaps',
      top_finding_evidence: dec.primaryOutreachHook || 'verified audit signals',
      top_competitor: (report.stage3 && report.stage3.matrix && report.stage3.matrix.find((m) => m.role === 'competitor') && report.stage3.matrix.find((m) => m.role === 'competitor').domain) || '',
      mobile_lcp: (psi && psi.vitals && psi.vitals.lcpDisplay) || '3.8s',
      missing_pages_count: String(gaps.length),
      dmarc_status: (dns && dns.dmarcStatus) || 'missing',
      revenue_leak_summary: 'Competitors are capturing buyer searches on commercial service pages',
      quick_win_fix: 'DMARC + Schema Fix for ' + domain,
      lead_magnet_url: location.origin + '/r/' + encodeURIComponent(report.publicSlug || domain),
      booking_link: operator.bookingLink || '',
      unsubscribe_url: location.origin + '/unsubscribe/preview',
    };

    function renderTplClient(tplStr) {
      let out = String(tplStr || '').replace(/\\{\\{#if\\s+([a-zA-Z0-9_]+)\\s*\\}\\}([\\s\\S]*?)\\{\\{\\/if\\}\\}/g, (_, k, inner) =>
        previewVars[k] ? inner : ''
      );
      out = out.replace(/\\{\\{\\s*([a-zA-Z0-9_]+)(?:\\s*\\|\\s*default\\s*:\\s*"([^"]*)")?\\s*\\}\\}/g, (_, k, defVal) => {
        const val = previewVars[k];
        if (val !== undefined && val !== null && String(val).trim() !== '') return String(val);
        return defVal !== undefined ? defVal : '{{' + k + '}}';
      });
      return out;
    }

    const previewSteps = templates.slice(0, 4).map((t, idx) => {
      const subj = renderTplClient(t.subjectTemplate);
      const body = renderTplClient(t.bodyTextTemplate);
      const lint = lintOutreachCopyClient(subj, body);
      const hasUnresolved = /\\{\\{[^}]+\\}\\}/.test(subj + '\\n' + body);
      return { step: idx + 1, name: t.name, subj, body, lint, hasUnresolved };
    });

    enrollHost.innerHTML =
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px">' +
        '<div>' +
          '<h3 style="font-size:16px">Sequence Enrollment &amp; 4-Stage Gate</h3>' +
          '<p style="font-size:13px;color:var(--text-secondary)">Preview rendered Steps 1–4 with live pre-send checks before queueing drafts.</p>' +
        '</div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
          '<span class="badge ' + (reviewApproved ? 'badge-pass' : 'badge-warn') + '">' + (reviewApproved ? 'Review Gate Approved' : 'Review Gate Pending') + '</span>' +
          '<span class="badge ' + (contactOk ? 'badge-pass' : 'badge-warn') + '">' + (contactOk ? 'Contact Ready' : 'Need Contact') + '</span>' +
          '<span class="badge ' + (postalOk ? 'badge-pass' : 'badge-warn') + '">' + (postalOk ? 'Postal Address OK' : 'Postal Address Missing') + '</span>' +
        '</div>' +
      '</div>' +

      (enrolledEmails.length > 0
        ? '<div class="notice-banner" style="margin-bottom:12px">This lead already has <strong>' + enrolledEmails.length + '</strong> enrolled outreach step(s). Manage them in <a href="#/outreach" style="color:inherit;text-decoration:underline">Campaigns &amp; Templates</a>.</div>'
        : '') +

      '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:14px">' +
        '<select class="select" id="prep-campaign-select" style="max-width:340px">' +
          (campaigns.length === 0
            ? '<option value="">No campaigns yet (connect Gmail in Settings)</option>'
            : campaigns.map((c) => '<option value="' + esc(c.id) + '">' + esc(c.name) + ' (' + esc(c.status) + ')</option>').join('')) +
        '</select>' +
        '<button type="button" class="btn btn-primary btn-sm" id="btn-prep-enroll"' + (!lead || campaigns.length === 0 || !contactOk ? ' disabled' : '') + '>Enroll &amp; Queue Drafts</button>' +
      '</div>' +

      '<div class="grid-2">' +
        previewSteps.map((st) =>
          '<div style="border:1px solid var(--border-hairline);border-radius:10px;padding:12px;background:var(--bg-subtle)">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:6px">' +
              '<strong style="font-size:13px">Step ' + st.step + ': ' + esc(st.name) + '</strong>' +
              '<span class="badge ' + (st.hasUnresolved || !st.lint.valid ? 'badge-fail' : (st.lint.warnings.length ? 'badge-warn' : 'badge-pass')) + '">' +
                (st.hasUnresolved ? 'Unresolved token' : (st.lint.warnings.length ? st.lint.warnings.length + ' lint note' : 'Gate Pass')) +
              '</span>' +
            '</div>' +
            '<div style="font-size:12.5px;font-weight:600;margin-bottom:4px">' + esc(st.subj) + '</div>' +
            '<pre style="font-family:inherit;font-size:12px;white-space:pre-wrap;color:var(--text-secondary);max-height:110px;overflow:auto">' + esc(st.body) + '</pre>' +
          '</div>'
        ).join('') +
      '</div>';

    const enrollBtn = $('btn-prep-enroll');
    if (enrollBtn && lead) {
      enrollBtn.addEventListener('click', async () => {
        const campaignId = $('prep-campaign-select').value;
        if (!campaignId) return;
        const eRes = await fetch('/api/leads/' + encodeURIComponent(lead.id) + '/enroll', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            campaignId,
            ...(primaryContact ? { contactId: primaryContact.id } : {}),
          }),
        });
        const eData = await eRes.json().catch(() => ({}));
        if (eRes.ok) {
          showToast('Enrolled lead · ' + (eData.emails ? eData.emails.length : 0) + ' draft(s) queued');
          loadOutreachPrepData(id, report);
        } else {
          showToast(eData.error || 'Enrollment blocked by pre-draft gate');
        }
      });
    }
  }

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

    async function runApproveReviewGate(openAfter) {
      const res = await fetch('/api/audits/' + encId + '/approve-review', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        report.micrositeEnabled = true;
        report.publicSlug = data.publicSlug || report.publicSlug || id;
        showToast('Review Gate approved — microsite live at /r/' + report.publicSlug);
        renderAuditTabOnly(id, report);
        if (openAfter) {
          window.open('/r/' + encodeURIComponent(report.publicSlug), '_blank', 'noopener');
        }
      } else {
        showToast('Could not approve Review Gate: ' + (data.error || ('HTTP ' + res.status)));
      }
    }

    const approveBtn = $('btn-approve-review-gate');
    if (approveBtn) {
      approveBtn.addEventListener('click', () => runApproveReviewGate(false));
    }

    document.querySelectorAll('[data-copy-fix]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const key = btn.getAttribute('data-copy-fix');
        const el = $('fix-code-' + key);
        if (el) {
          await navigator.clipboard.writeText(el.textContent || '');
          showToast('Fix snippet copied');
        }
      });
    });

    if (activeWorkspaceTab === 'outreach_prep') {
      loadOutreachPrepData(id, report);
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
          showToast('Dual narrative & PDFs regenerated');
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
          if (d.queued && d.job) {
            watchBackgroundJob(d.job);
            showToast('PDF recompile queued on remote runner');
          } else {
            const b = d.pdfArtifacts && d.pdfArtifacts.brief;
            const dos = d.pdfArtifacts && d.pdfArtifacts.dossier;
            showToast('Re-branded: Brief ' + (b ? b.pageCount : 2) + 'p · Dossier ' + (dos ? dos.pageCount : 8) + 'p');
            renderAuditWorkspace(id);
          }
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
          showToast('Saved: Brief ' + (b ? b.pageCount : 2) + 'p · Dossier ' + (dos ? dos.pageCount : 8) + 'p');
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

    const btnCompileProof = $('btn-proof-compile');
    if (btnCompileProof) {
      btnCompileProof.addEventListener('click', async () => {
        showToast('Compiling Brief & Dossier PDFs...');
        const res = await fetch('/api/audits/' + encId + '/recompile-pdfs', { method: 'POST' });
        if (res.ok) {
          const d = await res.json();
          if (d.queued && d.job) {
            watchBackgroundJob(d.job);
            showToast('PDF compile queued on remote runner');
          } else {
            showToast('Brief & Dossier PDFs compiled');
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

  async function renderAuditWorkspace(id) {
    $('topbar-crumb').textContent = 'Magnify / ' + id;
    $('app-view').innerHTML = '<div class="page-wrap"><div class="card">Loading audit workspace...</div></div>';
    const res = await fetch('/api/audits/' + encodeURIComponent(id));
    if (!res.ok) {
      $('app-view').innerHTML = '<div class="page-wrap"><div class="card">Audit not found. <a href="#/sheet">Back to Leads Sheet</a></div></div>';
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
      (s1.modules.uxCroBrand && s1.modules.uxCroBrand.data && s1.modules.uxCroBrand.data.brandProfile && s1.modules.uxCroBrand.data.brandProfile.businessName) ||
      s1.target.registrableDomain;
    const arch = report.decisionEngine && report.decisionEngine.archetype;
    const warnings = (s4.warnings || []).filter((w) => {
      if (w.startsWith('Cleaned AI slop in ')) return false;
      if (w === 'Used deterministic fallback compiler (--no-ai).' && s4.dualNarrative) return false;
      return true;
    });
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
          '<a href="#/sheet" class="btn btn-sm">← Back to CRM</a>' +
          '<div>' +
            '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
              '<h1 style="font-size:20px;font-weight:600">' + esc(clientName) + '</h1>' +
              '<span class="mono" style="font-size:12.5px;color:var(--text-secondary)">' + esc(s1.target.registrableDomain) + '</span>' +
              '<span class="badge ' + scoreClass(score) + '">' + score + '/100</span>' +
              (arch ? '<span class="badge badge-neutral">' + esc(arch.label) + '</span>' : '') +
            '</div>' +
            '<div class="wf-bar">' +
              '<select class="select" id="wf-status" aria-label="Workflow status" style="width:auto;padding:4px 10px;font-size:12.5px;height:30px">' +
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
          '<button type="button" class="btn btn-sm btn-danger" id="btn-ws-delete">Delete</button>' +
          '<button type="button" class="btn btn-primary btn-sm" id="btn-ws-go-proof">PDF Proof Studio</button>' +
        '</div>' +
      '</div>' +
      '<div class="ws-tabs">' +
        tabs.map(([k, lbl]) => '<button type="button" class="ws-tab ' + (activeWorkspaceTab === k ? 'active' : '') + '" data-ws-tab="' + k + '">' + lbl + '</button>').join('') +
      '</div>' +
      '<div class="page-wrap">' +
        (warnings.length ? '<div class="notice-banner" style="margin-bottom:16px"><strong>Review Notices:</strong> ' + esc(warnings.slice(0, 3).join(' · ')) + '</div>' : '') +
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

  const activeJobSources = new Map();
  const activeJobPollers = new Map();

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
      lnk.textContent = 'Open audit';
      lnk.href = '#/audits/' + encodeURIComponent(job.auditId || job.domain);
      lnk.onclick = null;
      lnk.hidden = false;
    } else if (job.status === 'failed') {
      dot.className = 'dot dot-fail';
      txt.textContent = 'Failed: ' + job.domain;
      lnk.hidden = true;
    } else {
      dot.className = 'dot dot-warn';
      txt.textContent = 'Audit: ' + job.domain + ' · ' + job.stage;
      lnk.hidden = true;
    }
  }

  async function onJobTerminal(job) {
    await refreshSidebarAndStatus();
    if (location.hash === '#/sheet' || location.hash === '' || location.hash === '#/') {
      await renderSheetView();
    } else if (job.auditId && location.hash.startsWith('#/audits/')) {
      await renderAuditWorkspace(job.auditId);
    }
  }

  function startJobPollingFallback(jobId) {
    if (activeJobPollers.has(jobId)) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch('/api/jobs/' + encodeURIComponent(jobId));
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

  async function renderSettings() {
    $('topbar-crumb').textContent = 'Magnify / Branding & Settings';
    const [opRes, bRes, blRes, gRes, supRes] = await Promise.all([
      fetch('/api/operator').catch(() => null),
      fetch('/api/branding'),
      fetch('/api/blocklist'),
      fetch('/api/oauth/gmail/status').catch(() => null),
      fetch('/api/suppression').catch(() => null),
    ]);
    const opData = opRes && opRes.ok ? await opRes.json() : { operator: {} };
    const op = opData.operator || {};
    const bData = await bRes.json();
    const blData = await blRes.json();
    const gData = gRes && gRes.ok ? await gRes.json() : { connections: [] };
    const supData = supRes && supRes.ok ? await supRes.json() : { entries: [] };

    const gmailConns = gData.connections || [];
    const primaryGmail = gmailConns[0] || null;
    const supEntries = supData.entries || [];
    const hashQuery = (location.hash.split('?')[1] || '');
    const hashParams = new URLSearchParams(hashQuery);
    const gmailParam = hashParams.get('gmail');
    const gmailErr = hashParams.get('gmail_error');
    const gmailEmailParam = hashParams.get('email');
    const br = bData.branding;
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

    $('app-view').innerHTML = '<div class="page-wrap">' +
      /* Operator & Outreach Defaults (U11) */
      '<div class="card" id="operator-profile-card">' +
        '<h1 class="page-title" style="margin-bottom:4px">Operator &amp; Outreach Defaults</h1>' +
        '<p class="page-sub" style="margin-bottom:16px">Configure your sender identity, physical postal address (required by CAN-SPAM/POPIA before creating Gmail drafts), booking link, and daily send window.</p>' +
        '<form id="frm-operator">' +
          '<div class="form-row-2">' +
            '<div class="form-group"><label class="form-label" for="op-display-name">Sender display name</label><input class="input" id="op-display-name" value="' + esc(op.displayName || '') + '" required /></div>' +
            '<div class="form-group"><label class="form-label" for="op-booking">Booking / qualification link</label><input class="input" id="op-booking" value="' + esc(op.bookingLink || '') + '" placeholder="https://calendly.com/your-agency/15min" /></div>' +
          '</div>' +
          '<div class="form-group">' +
            '<label class="form-label" for="op-postal">Physical postal address (compliance footer)</label>' +
            '<input class="input" id="op-postal" value="' + esc(op.physicalPostalAddress || '') + '" placeholder="123 Main Rd, Sandton, Johannesburg, 2196" />' +
          '</div>' +
          '<div class="form-row-3">' +
            '<div class="form-group"><label class="form-label" for="op-cap">Daily send cap</label><input class="input num" type="number" min="1" max="200" id="op-cap" value="' + esc(op.dailySendCap || 25) + '" /></div>' +
            '<div class="form-group"><label class="form-label" for="op-tz">Timezone</label><input class="input mono" id="op-tz" value="' + esc(op.timezone || 'UTC') + '" placeholder="Africa/Johannesburg" /></div>' +
            '<div class="form-group"><label class="form-label">Send window (UTC)</label>' +
              '<div style="display:flex;gap:8px;align-items:center">' +
                '<input class="input mono" id="op-win-start" value="' + esc(op.sendWindowStartUtc || '07:00') + '" placeholder="07:00" />' +
                '<span>to</span>' +
                '<input class="input mono" id="op-win-end" value="' + esc(op.sendWindowEndUtc || '15:00') + '" placeholder="15:00" />' +
              '</div>' +
            '</div>' +
          '</div>' +
          '<button type="submit" class="btn btn-primary btn-sm" id="btn-op-save">Save Operator Defaults</button>' +
        '</form>' +
      '</div>' +

      /* Agency Branding Studio */
      '<div class="card">' +
        '<h2 style="font-size:18px;margin-bottom:4px">Agency Branding Studio</h2>' +
        '<p class="page-sub" style="margin-bottom:16px">Customize how your brand appears on every 2-Page Brief &amp; 8-Page Dossier.</p>' +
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
              (bData.logoDataUri ? '<img id="br-logo-prev" src="' + bData.logoDataUri + '" alt="Agency logo" style="height:36px;border:1px solid var(--border-hairline);border-radius:6px;padding:3px" />' : '<span id="br-logo-prev" style="font-size:12.5px;color:var(--text-muted)">No logo uploaded</span>') +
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
          '<button type="submit" class="btn btn-primary btn-sm">Save Agency Branding</button>' +
        '</form>' +
      '</div>' +

      '<div class="grid-2">' +
        '<div class="card" id="gmail-oauth-card"><h3 style="font-size:16px;margin-bottom:8px">Gmail OAuth2 Connection (Drafts-Only)</h3>' +
          (gmailErr
            ? '<div style="padding:10px 12px;border-radius:8px;background:var(--fail-bg);color:var(--fail-fg);font-size:13px;margin-bottom:10px"><strong>Gmail Connection Failed:</strong> ' + esc(gmailErr) + '</div>'
            : gmailParam === 'connected'
              ? '<div style="padding:10px 12px;border-radius:8px;background:var(--pass-bg);color:var(--pass-fg);font-size:13px;margin-bottom:10px"><strong>Gmail Connected:</strong> ' + esc(gmailEmailParam || (primaryGmail && primaryGmail.senderEmail) || 'Account linked') + ' is ready to create drafts.</div>'
              : '') +
          (primaryGmail
            ? '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;background:var(--bg-subtle);border-radius:8px;margin-bottom:10px;font-size:13px">' +
                '<div><strong class="mono">' + esc(primaryGmail.senderEmail) + '</strong> <span style="color:var(--text-secondary)">(' + esc(primaryGmail.accountType) + ')</span></div>' +
                '<span class="badge ' + (primaryGmail.status === 'connected' ? 'badge-pass' : 'badge-fail') + '">' + esc(primaryGmail.status) + '</span>' +
              '</div>'
            : '<div style="font-size:13px;color:var(--text-muted);margin-bottom:10px">No Gmail account connected yet.</div>') +
          '<p style="font-size:12.5px;color:var(--text-secondary);margin-bottom:8px">Magnify requests <code>gmail.compose</code> + <code>gmail.readonly</code> only (never <code>gmail.send</code>). Publish your Google OAuth app to <strong>In Production</strong> or <strong>Internal</strong> to prevent 7-day Testing token expiry.</p>' +
          '<p style="font-size:12px;color:var(--text-muted);margin-bottom:12px">Ensure your sending domain has valid SPF and DMARC records before sending drafts.</p>' +
          '<a href="/api/oauth/gmail/start" class="btn btn-primary btn-sm">' + (primaryGmail ? 'Reconnect Gmail' : 'Connect Gmail') + '</a>' +
        '</div>' +

        /* Active Suppression List Manager (U11) */
        '<div class="card" id="suppression-panel"><h3 style="font-size:16px;margin-bottom:8px">Active Suppression List (' + supEntries.length + ')</h3>' +
          '<p style="font-size:12.5px;color:var(--text-secondary);margin-bottom:10px">Checked before every outreach draft and sequence step.</p>' +
          '<div style="display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap">' +
            '<input class="input" id="sup-val-inp" placeholder="email@domain.com or domain.com" style="flex:1;min-width:170px" />' +
            '<select class="select" id="sup-reason-sel" style="width:auto">' +
              '<option value="manual_block">Manual block</option>' +
              '<option value="unsubscribed">Unsubscribed</option>' +
              '<option value="hard_bounce">Hard bounce</option>' +
              '<option value="negative_reply">Negative reply</option>' +
              '<option value="competitor_or_client">Competitor / client</option>' +
            '</select>' +
            '<button type="button" class="btn btn-sm btn-primary" id="btn-sup-add">Suppress</button>' +
          '</div>' +
          '<div id="sup-list">' +
            (supEntries.length === 0
              ? '<div style="font-size:12.5px;color:var(--text-muted)">No suppressed emails or domains yet.</div>'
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
        '</div>' +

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
          '<div style="display:flex;flex-direction:column;gap:8px;margin-bottom:16px">' +
            apis.map((a) => '<div style="display:flex;justify-content:space-between;align-items:center"><span>' + esc(a.label) + '</span><span class="badge ' + (a.configured ? 'badge-pass' : 'badge-warn') + '">' + (a.configured ? 'Configured' : 'Unset') + '</span></div>').join('') +
          '</div>' +
          '<h3 style="font-size:15px;margin-bottom:8px">Custom Directory Blocklist (' + domains.length + ')</h3>' +
          '<div style="display:flex;gap:8px;margin-bottom:10px"><input class="input" id="bl-add-inp" placeholder="directory.co.za" /><button type="button" class="btn btn-sm" id="btn-bl-add">Add</button></div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
            domains.map((d) => '<span class="swatch-pill">' + esc(d) + ' <button type="button" data-bl-del="' + esc(d) + '" style="border:none;background:none;cursor:pointer;color:var(--fail-fg)">×</button></span>').join('') +
          '</div>' +
        '</div>' +
      '</div>' +
    '</div>';

    /* Operator Profile submit */
    $('frm-operator').addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        displayName: $('op-display-name').value.trim(),
        physicalPostalAddress: $('op-postal').value.trim(),
        bookingLink: $('op-booking').value.trim() || null,
        dailySendCap: Number($('op-cap').value) || 25,
        timezone: $('op-tz').value.trim() || 'UTC',
        sendWindowStartUtc: $('op-win-start').value.trim() || '07:00',
        sendWindowEndUtc: $('op-win-end').value.trim() || '15:00',
      };
      const res = await fetch('/api/operator', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        showToast('Operator defaults saved');
      } else {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'Failed to save operator defaults');
      }
    });

    /* Suppression CRUD */
    $('btn-sup-add').addEventListener('click', async () => {
      const val = ($('sup-val-inp').value || '').trim().toLowerCase();
      const reason = $('sup-reason-sel').value || 'manual_block';
      if (!val) { showToast('Enter an email or domain'); return; }
      const entryType = val.includes('@') ? 'email' : 'domain';
      const res = await fetch('/api/suppression', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entryType, value: val, reason }),
      });
      if (res.ok) {
        showToast('Added to suppression list');
        renderSettings();
      } else {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'Could not suppress entry');
      }
    });

    document.querySelectorAll('[data-sup-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const sid = btn.getAttribute('data-sup-del');
        const res = await fetch('/api/suppression/' + encodeURIComponent(sid), { method: 'DELETE' });
        if (res.ok) {
          showToast('Removed from suppression list');
          renderSettings();
        }
      });
    });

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

  async function route() {
    const rawHash = location.hash || '#/sheet';
    const pathHash = rawHash.split('?')[0];
    const resolvedNav = (pathHash === '#/' || pathHash === '#/dashboard' || pathHash === '#/intake')
      ? 'sheet'
      : (pathHash.startsWith('#/outreach') ? 'outreach'
        : pathHash.startsWith('#/inbox') ? 'inbox'
        : pathHash.startsWith('#/pipeline') ? 'pipeline'
        : pathHash.startsWith('#/settings') ? 'settings'
        : pathHash.startsWith('#/sheet') ? 'sheet' : '');

    document.querySelectorAll('.nav-link').forEach((a) => {
      a.classList.toggle('active', resolvedNav !== '' && a.getAttribute('data-nav') === resolvedNav);
    });

    if (!systemStatus) await refreshSidebarAndStatus();

    if (pathHash.startsWith('#/audits/')) {
      const id = decodeURIComponent(pathHash.slice('#/audits/'.length));
      await renderAuditWorkspace(id);
    } else if (pathHash.startsWith('#/outreach')) {
      await renderOutreachView();
    } else if (pathHash.startsWith('#/inbox')) {
      await renderInboxView();
    } else if (pathHash.startsWith('#/pipeline')) {
      await renderPipelineView();
    } else if (pathHash.startsWith('#/settings')) {
      await renderSettings();
    } else if (pathHash === '#/intake') {
      await renderSheetView();
      if (typeof toggleIntakePanel === 'function') toggleIntakePanel(true);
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
  refreshSidebarAndStatus().then(() => { route(); syncActiveJobs(); });
})();
`;
