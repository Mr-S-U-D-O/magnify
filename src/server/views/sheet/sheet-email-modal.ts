/**
 * Magnify 2-Step Email Modal (`Email 1 — Intro + 2-page PDF attached` & `Email 2 — Reply with micropage link`).
 */
export const DASHBOARD_SHEET_MODAL_JS = `
  function bindSheetEmailModalEvents() {
    let activeEmailLeadId = null;
    let activeEmailMode = 'email1_brief';
    let modalGenSeq = 0;

    function updateEmailModalWarnings(serverErrorHtml) {
      const box = $('dlg-em-warnings');
      if (!box) return;
      const subj = $('dlg-em-subject').value || '';
      const body = $('dlg-em-body').value || '';
      const lint = lintOutreachCopyClient(subj, body);
      const msgs = [];
      if (!operatorPostalCache || operatorPostalCache.trim().length < 8) {
        msgs.push('Physical postal address is unset — required before Gmail draft creation. <a href="#/settings" id="lnk-em-settings" style="color:inherit;text-decoration:underline">Configure in Settings</a>');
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

    async function generateForModal(leadId, mode, instructions) {
      const seq = ++modalGenSeq;
      const regenBtn = $('btn-em-regen');
      if (regenBtn) regenBtn.disabled = true;
      showToast(instructions ? 'Redrafting email with your instructions...' : 'Generating AI email...');
      try {
        const res = await apiFetch('/api/sheet/' + encodeURIComponent(leadId) + '/generate-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode,
            instructions: instructions || undefined,
            currentSubject: instructions ? $('dlg-em-subject').value : undefined,
            currentBody: instructions ? $('dlg-em-body').value : undefined,
          }),
        });
        if (seq !== modalGenSeq || leadId !== activeEmailLeadId || mode !== activeEmailMode) {
          return;
        }
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          const row = sheetRowsCache.find((r) => r.lead.id === leadId);
          if (row) row.crmOutreach = data.crmOutreach;
          showToast('AI email ready');
        } else {
          const errMsg = data.error || 'Could not generate AI email';
          updateEmailModalWarnings(esc(errMsg));
          showToast(errMsg);
        }
      } finally {
        if (regenBtn) regenBtn.disabled = false;
      }
    }

    function openEmailModal(leadId, preferredMode) {
      const row = sheetRowsCache.find((r) => r.lead.id === leadId);
      if (!row) return;
      modalGenSeq += 1;
      activeEmailLeadId = leadId;
      const crm = row.crmOutreach || {};
      activeEmailMode = preferredMode || (crm.followUp ? 'followup_microsite' : 'email1_brief');

      $('dlg-em-title').textContent = (row.lead.companyName || row.lead.registrableDomain) + ' — 2-step outreach';
      $('dlg-em-subtitle').textContent = row.primaryContact ? row.primaryContact.email : 'No contact email added yet (you can still copy)';
      const briefBtn = $('btn-em-brief-pdf');
      briefBtn.href = row.briefPdfUrl || '#';
      briefBtn.hidden = activeEmailMode !== 'email1_brief';
      const copyWaBtn = $('btn-em-copy-wa');
      if (copyWaBtn) {
        copyWaBtn.hidden = !row.whatsappOutreachMessage;
      }
      $('dlg-em-instructions').value = '';

      function syncModalFields() {
        const curRow = sheetRowsCache.find((r) => r.lead.id === activeEmailLeadId) || row;
        const curCrm = curRow.crmOutreach || {};
        const isE1 = activeEmailMode === 'email1_brief';
        $('tab-em-1').classList.toggle('active', isE1);
        $('tab-em-1').setAttribute('aria-selected', isE1 ? 'true' : 'false');
        $('tab-em-2').classList.toggle('active', !isE1);
        $('tab-em-2').setAttribute('aria-selected', !isE1 ? 'true' : 'false');
        briefBtn.hidden = !isE1;

        const draft = isE1 ? curCrm.email1 : curCrm.followUp;
        if (isE1) {
          $('dlg-em-note').textContent = 'Email 1 — Intro + 2-page PDF attached: Share the 2-page Executive Brief PDF and ask if they want the full breakdown.';
          $('btn-em-mark-sent').textContent = 'Mark Email 1 sent';
        } else {
          $('dlg-em-note').textContent = 'Email 2 — Reply with micropage link: Same-thread reply after they respond, linking /r/' + ((curRow.latestAudit && curRow.latestAudit.publicSlug) || curRow.lead.registrableDomain) + '.';
          $('btn-em-mark-sent').textContent = 'Mark Email 2 sent';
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

    $('dlg-em-subject').addEventListener('input', () => updateEmailModalWarnings());
    $('dlg-em-body').addEventListener('input', () => updateEmailModalWarnings());

    $('btn-dlg-em-close').addEventListener('click', () => {
      modalGenSeq += 1;
      $('dlg-sheet-email').close();
      renderSheetView();
    });
    $('btn-em-copy-subj').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText($('dlg-em-subject').value || '');
        showToast('Subject copied');
      } catch {
        showToast('Could not copy subject');
      }
    });
    $('btn-em-copy-body').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText($('dlg-em-body').value || '');
        showToast('Message copied');
      } catch {
        showToast('Could not copy message');
      }
    });
    const copyWaBtn = $('btn-em-copy-wa');
    if (copyWaBtn) {
      copyWaBtn.addEventListener('click', async () => {
        const curRow = sheetRowsCache.find((x) => x.lead.id === activeEmailLeadId);
        if (!curRow || !curRow.whatsappOutreachMessage) return;
        try {
          await navigator.clipboard.writeText(curRow.whatsappOutreachMessage);
          showToast('WhatsApp intro copied');
        } catch {
          showToast('Could not copy WhatsApp intro');
        }
      });
    }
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
      const btn = $('btn-em-gmail-draft');
      if (btn) btn.disabled = true;
      try {
        const res = await apiFetch('/api/sheet/' + encodeURIComponent(activeEmailLeadId) + '/gmail-draft', {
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
          showToast('Saved to Gmail drafts');
        } else if (res.status === 401 && data.reauthRequired) {
          const msg = data.error || 'Gmail connection expired — reconnect in Settings';
          updateEmailModalWarnings(esc(msg) + ' <a href="#/settings" id="lnk-em-reauth" style="color:inherit;text-decoration:underline">Reconnect Gmail</a>');
          const lnk = $('lnk-em-reauth');
          if (lnk) lnk.addEventListener('click', () => $('dlg-sheet-email').close());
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
      } finally {
        if (btn) btn.disabled = false;
      }
    });
    $('btn-em-mark-sent').addEventListener('click', async () => {
      if (!activeEmailLeadId) return;
      const btn = $('btn-em-mark-sent');
      if (btn) btn.disabled = true;
      try {
        const targetStatus = activeEmailMode === 'email1_brief' ? 'email_1_sent' : 'followup_sent';
        const res = await apiFetch('/api/sheet/' + encodeURIComponent(activeEmailLeadId) + '/email-status', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            emailStatus: targetStatus,
            subject: $('dlg-em-subject').value,
            bodyText: $('dlg-em-body').value,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          showToast(targetStatus === 'email_1_sent' ? 'Email 1 marked sent — tracking started' : 'Email 2 marked sent');
          $('dlg-sheet-email').close();
          renderSheetView();
        } else {
          const msg = data.error || 'Failed to update email status';
          updateEmailModalWarnings(esc(msg));
          showToast(msg);
        }
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    return { openEmailModal, generateForModal };
  }
`;
