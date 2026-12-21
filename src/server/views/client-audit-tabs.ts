/**
 * Magnify Audit Command Center — 7 Sub-Tab Renderers (Tabs 1-6 + Full Interactive Tab 7 Outreach Prep).
 * Included inside the main IIFE in `index.ts` so it shares `esc()`, `$()`, `showToast()`, and `activeAudit`.
 */
export const DASHBOARD_AUDIT_TABS_JS = `
  let activeProofDoc = 'brief';
  let activeVisualMode = 'annotated';
  let activeEditDoc = 'brief';

  function openLightbox(src, title) {
    $('lb-img').src = src;
    $('lb-title').textContent = title || 'Screenshot Preview';
    $('dlg-lightbox').showModal();
  }

  function buildClientFixPackPreview(id, report) {
    const s1 = report.stage1 || {};
    const mods = s1.modules || {};
    const domain = (s1.target && s1.target.registrableDomain) || id;
    const origin = (s1.target && s1.target.origin) || ('https://' + domain);
    const br = mods.browserRecon && mods.browserRecon.data;
    const dns = mods.dnsHygiene && mods.dnsHygiene.data;
    const bp = mods.uxCroBrand && mods.uxCroBrand.data && mods.uxCroBrand.data.brandProfile;
    const s4 = report.stage4 || {};
    const name = (s4.bundle && s4.bundle.v3 && s4.bundle.v3.clientDisplayName) || (bp && bp.businessName) || domain;
    const dmarcRecord = (dns && (dns.recommendedDmarcRecord || dns.dmarcRecord)) || ('v=DMARC1; p=none; rua=mailto:dmarc@' + domain + '; adkim=r; aspf=r');
    const jsonLd = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name,
      url: origin,
      ...(bp && bp.taglineOrDescription ? { description: bp.taglineOrDescription } : {}),
    }, null, 2);
    const paths = (br && Array.isArray(br.navLinks) && br.navLinks.length)
      ? br.navLinks.slice(0, 6).map((n) => n.path || '/').filter(Boolean)
      : ['/', '/services', '/about', '/contact'];
    const llmsTxt = ['# ' + name, '> ' + ((bp && bp.primaryOfferingSummary) || name + ' (' + domain + ')'), '', '## Key Pages']
      .concat(paths.map((p) => '- ' + origin.replace(/\\/+$/, '') + (p.startsWith('/') ? p : '/' + p)))
      .join('\\n');
    const titleVal = (br && br.title) || name;
    const metaDesc = (br && br.metaDescription) || (name + ' — verified services and direct contact.');
    return {
      dmarcHost: '_dmarc.' + domain,
      dmarcRecord,
      jsonLdSnippet: '<script type="application/ld+json">\\n' + jsonLd + '\\n<' + '/script>',
      llmsTxt,
      metaTagsSnippet: '<title>' + titleVal.slice(0, 60) + '</title>\\n<meta name="description" content="' + metaDesc.slice(0, 155) + '" />',
    };
  }

  function renderAuditTabContent(id, report) {
    const s1 = report.stage1;
    const s2 = report.stage2;
    const s3 = report.stage3;
    const s4 = report.stage4 || {};
    const mods = s1.modules || {};
    const v3Score = report.v3HealthScore || s1.v3HealthScore;
    const dec = report.decisionEngine;
    const encId = encodeURIComponent(id);

    if (activeWorkspaceTab === 'overview') {
      const pillars = v3Score ? Object.values(v3Score.pillarScores) : Object.values(s1.healthScore.pillarScores);
      const opps = (dec && dec.opportunities) ? dec.opportunities : [];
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

      return '<div class="card" style="margin-bottom:20px">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">' +
          '<div><h3 style="font-size:16px">6-Pillar Digital Scorecard</h3>' +
          (dec ? '<div style="font-size:13px;color:var(--text-secondary);margin-top:2px">Archetype: <strong>' + esc(dec.archetype.label) + '</strong> — ' + esc(dec.archetype.summary || '') + '</div>' : '') +
          '</div>' +
          (v3Score ? '<span class="badge ' + scoreClass(v3Score.overallScore) + '">' + v3Score.overallScore + '/100 (' + esc(v3Score.confidence) + ')</span>' : '') +
        '</div>' +
        '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 24px">' +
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
      '</div>' +

      '<div class="card" style="margin-bottom:20px">' +
        '<h3 style="font-size:16px;margin-bottom:12px">Prioritized Decision Engine Opportunities (' + opps.length + ')</h3>' +
        (opps.length ? '<div class="table-wrap"><table><thead><tr><th>Roadmap</th><th>Opportunity</th><th>Quadrant</th><th>Impact / Effort</th><th>Evidence</th></tr></thead><tbody>' +
          opps.map((o) => {
            const qCls = o.quadrant === 'quick_win' ? 'badge-pass' : (o.quadrant === 'major_project' ? 'badge-warn' : 'badge-neutral');
            return '<tr>' +
              '<td class="mono" style="white-space:nowrap">' + esc((o.roadmapPhase || '').replace(/_/g, ' ')) + '</td>' +
              '<td style="font-weight:600">' + esc(o.title) + '</td>' +
              '<td><span class="badge ' + qCls + '">' + esc((o.quadrant || '').replace(/_/g, ' ')) + '</span></td>' +
              '<td class="num">' + esc(o.impactScore) + ' / ' + esc(o.effortScore) + '</td>' +
              '<td style="font-size:12.5px;color:var(--text-secondary)">' + esc(o.evidence) + '</td>' +
            '</tr>';
          }).join('') +
        '</tbody></table></div>' : '<p style="color:var(--text-secondary)">No decision engine opportunities generated.</p>') +
      '</div>' +

      '<div class="card">' +
        '<h3 style="font-size:16px;margin-bottom:12px">18-Source Verified Telemetry Inspector</h3>' +
        '<div class="table-wrap"><table><thead><tr><th>Module</th><th>Status</th><th>Latency</th><th>Source</th><th>Notes</th></tr></thead><tbody>' + modRows + '</tbody></table></div>' +
      '</div>';
    }

    if (activeWorkspaceTab === 'visuals') {
      const vis = mods.visualCapture && mods.visualCapture.data;
      const ux = mods.uxCroBrand && mods.uxCroBrand.data;
      const crawl = mods.multiPageCrawl && mods.multiPageCrawl.data;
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

      return '<div class="card" style="margin-bottom:20px">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;flex-wrap:wrap;gap:10px">' +
          '<h3 style="font-size:16px">Live Website Screenshots Showcase</h3>' +
          '<div class="seg-group">' +
            '<button type="button" class="seg-btn ' + (activeVisualMode === 'annotated' ? 'active' : '') + '" data-vis-mode="annotated">Annotated Callouts</button>' +
            '<button type="button" class="seg-btn ' + (activeVisualMode === 'raw' ? 'active' : '') + '" data-vis-mode="raw">Clean Raw Screenshots</button>' +
          '</div>' +
        '</div>' +
        (vis ? '<div style="display:grid;grid-template-columns:2fr 1fr;gap:16px;align-items:start">' +
          '<div class="screenshot-frame" data-zoom-src="' + deskSrc + '" data-zoom-title="Desktop (1440x900)">' +
            '<img src="' + deskSrc + '" alt="Desktop capture" />' +
            '<div style="padding:8px 12px;font-size:12px;color:var(--text-secondary);border-top:1px solid var(--border)">Desktop 1440x900 (click to zoom)</div>' +
          '</div>' +
          '<div class="screenshot-frame" data-zoom-src="' + mobSrc + '" data-zoom-title="Mobile (390x844)">' +
            '<img src="' + mobSrc + '" alt="Mobile capture" />' +
            '<div style="padding:8px 12px;font-size:12px;color:var(--text-secondary);border-top:1px solid var(--border)">Mobile 390x844 (click to zoom)</div>' +
          '</div>' +
        '</div>' : '<p style="color:var(--text-secondary)">Visual screenshots were skipped or unavailable for this audit.</p>') +
        (vis && vis.annotations && vis.annotations.length ? '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;margin-top:14px">' +
          vis.annotations.map((a) => {
            const bCls = a.severity === 'critical' ? 'badge-fail' : (a.severity === 'warning' ? 'badge-warn' : 'badge-pass');
            return '<div style="border:1px solid var(--border);border-radius:8px;padding:10px 12px;background:var(--surface-subtle)">' +
              '<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px"><span class="badge ' + bCls + '">Pin ' + a.pinNumber + '</span><strong>' + esc(a.label) + '</strong></div>' +
              '<div style="font-size:12.5px;color:var(--text-secondary)">' + esc(a.detail) + '</div>' +
            '</div>';
          }).join('') +
        '</div>' : '') +
        (vis && vis.crops && vis.crops.length ? '<div style="display:flex;gap:12px;margin-top:12px;flex-wrap:wrap">' +
          vis.crops.map((c) => {
            const cSrc = '/api/audits/' + encId + '/assets/' + encodeURIComponent(c.filename);
            return '<div class="screenshot-frame" style="max-width:280px" data-zoom-src="' + cSrc + '" data-zoom-title="' + esc(c.filename) + '"><img src="' + cSrc + '" alt="Element crop" style="max-height:140px" /></div>';
          }).join('') +
        '</div>' : '') +
      '</div>' +

      '<div style="display:grid;grid-template-columns:1.2fr 1fr;gap:16px;margin-bottom:20px">' +
        '<div class="card">' +
          '<h3 style="font-size:16px;margin-bottom:12px">Conversion Readiness (CRO) Checklist</h3>' +
          '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">' +
            croItems.map(([lbl, ok, det]) =>
              '<div style="border:1px solid var(--border);border-radius:7px;padding:8px 10px;display:flex;justify-content:space-between;align-items:center;gap:8px">' +
                '<div><div style="font-size:12.5px;font-weight:600">' + esc(lbl) + '</div><div style="font-size:11.5px;color:var(--text-secondary)">' + esc(det) + '</div></div>' +
                '<span class="badge ' + (ok ? 'badge-pass' : 'badge-warn') + '">' + (ok ? 'Pass' : 'Fix') + '</span>' +
              '</div>'
            ).join('') +
          '</div>' +
        '</div>' +
        '<div class="card">' +
          '<h3 style="font-size:16px;margin-bottom:12px">Usability &amp; Accessibility (@axe-core)</h3>' +
          (ux ? '<div style="margin-bottom:10px"><span class="badge ' + (ux.accessibility.totalViolations === 0 ? 'badge-pass' : 'badge-warn') + '">' + ux.accessibility.totalViolations + ' WCAG 2.1 AA Violations</span> <span style="font-size:12.5px;color:var(--text-secondary);margin-left:8px">Critical: ' + ux.accessibility.criticalCount + ' · Serious: ' + ux.accessibility.seriousCount + '</span></div>' +
            (ux.accessibility.topViolations.length ? '<div class="table-wrap"><table><thead><tr><th>Rule</th><th>Impact</th><th>Nodes</th></tr></thead><tbody>' +
              ux.accessibility.topViolations.map((v) => '<tr><td class="mono">' + esc(v.id) + '</td><td>' + esc(v.impact) + '</td><td class="num">' + v.nodesCount + '</td></tr>').join('') +
            '</tbody></table></div>' : '<p style="color:var(--pass-fg);font-size:13px">Zero automated WCAG 2.1 AA violations detected.</p>')
          : '<p style="color:var(--text-secondary)">Accessibility telemetry unavailable.</p>') +
        '</div>' +
      '</div>' +

      '<div class="card">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">' +
          '<h3 style="font-size:16px">Multi-Page Deep Site Crawl</h3>' +
          (crawl ? '<span class="badge badge-neutral">' + crawl.summary.pagesAudited + ' pages · ' + crawl.summary.brokenPagesCount + ' broken · ' + crawl.summary.thinContentPages.length + ' thin · ' + crawl.summary.totalImgsMissingAlt + ' missing alts</span>' : '') +
        '</div>' +
        (crawl && crawl.pagesCrawled.length ? '<div class="table-wrap"><table><thead><tr><th>Path</th><th>Status</th><th>Words</th><th>H1s</th><th>Missing Alts</th><th>OG Share Card</th></tr></thead><tbody>' +
          crawl.pagesCrawled.map((p) => '<tr><td class="mono">' + esc(p.path) + '</td><td><span class="badge ' + (p.statusCode >= 400 ? 'badge-fail' : 'badge-pass') + '">' + p.statusCode + '</span></td><td class="num">' + p.wordCount + '</td><td class="num">' + p.h1Count + '</td><td class="num">' + p.imgsMissingAlt + '</td><td>' + (p.hasOgTitle && p.hasOgImage ? 'Ready' : 'Incomplete') + '</td></tr>').join('') +
        '</tbody></table></div>' : '<p style="color:var(--text-secondary)">Multi-page crawl data unavailable.</p>') +
      '</div>';
    }

    if (activeWorkspaceTab === 'brand') {
      const ux = mods.uxCroBrand && mods.uxCroBrand.data;
      const bp = ux && ux.brandProfile;
      const br = s2.brandReputation && s2.brandReputation.data;
      const soc = mods.socialActivity && mods.socialActivity.data;
      const ads = mods.paidAdSignals && mods.paidAdSignals.data;
      const wb = mods.waybackHistory && mods.waybackHistory.data;
      const sm = mods.sitemapAiReadiness && mods.sitemapAiReadiness.data;

      return '<div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-bottom:20px">' +
        '<div class="card">' +
          '<h3 style="font-size:16px;margin-bottom:10px">Brand Identity Profile</h3>' +
          '<div style="font-size:14px;font-weight:600;margin-bottom:6px">' + esc((s4.bundle && s4.bundle.v3 && s4.bundle.v3.clientDisplayName) || (bp && bp.businessName) || s1.target.registrableDomain) + '</div>' +
          '<p style="font-size:13px;color:var(--text-secondary);margin-bottom:10px">' + esc((bp && (bp.taglineOrDescription || bp.primaryOfferingSummary)) || 'No meta/hero tagline extracted.') + '</p>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
            ((bp && bp.brandColors && bp.brandColors.length) ? bp.brandColors.map((hex) => '<span class="swatch-pill"><span class="swatch-dot" style="background:' + esc(hex) + '"></span>' + esc(hex) + '</span>').join('') : '<span class="badge badge-neutral">No palette sampled</span>') +
          '</div>' +
          '<div style="font-size:12.5px;color:var(--text-secondary)">CMS / Stack: <strong>' + esc((mods.browserRecon.data && mods.browserRecon.data.cmsAndStack.join(', ')) || 'Custom / Unknown') + '</strong></div>' +
        '</div>' +
        '<div class="card">' +
          '<h3 style="font-size:16px;margin-bottom:10px">Google Business Profile &amp; Reputation</h3>' +
          (br ? '<div>' +
            '<div style="margin-bottom:8px">' + (br.prospectGbp.found ? '<span class="badge badge-pass">GBP Found: ' + esc(br.prospectGbp.rating || 'N/A') + ' rating (' + esc(br.prospectGbp.reviewCount || 0) + ' reviews)</span>' : '<span class="badge badge-warn">No GBP / Knowledge Panel on Brand SERP</span>') + '</div>' +
            '<div style="font-size:13px;color:var(--text-secondary);margin-bottom:6px">Brand #1 Ownership: <strong>' + (br.brandSerpOwnership.holdsRank1 ? 'Yes (#1)' : 'No (Rank ' + esc(br.brandSerpOwnership.prospectRank || 'N/A') + ')') + '</strong></div>' +
            '<div style="font-size:12.5px;color:var(--text-secondary)">3rd-Party Review Sites: ' + esc(br.thirdPartyReviewSites.map((r) => r.platform).join(', ') || 'None surfaced') + '</div>' +
          '</div>' : '<p style="color:var(--text-secondary)">Brand SERP telemetry unavailable.</p>') +
        '</div>' +
      '</div>' +

      '<div class="card" style="margin-bottom:20px">' +
        '<h3 style="font-size:16px;margin-bottom:12px">Social Ecosystem &amp; Link Health</h3>' +
        (soc ? '<div class="table-wrap"><table><thead><tr><th>Platform</th><th>Status</th><th>Handle</th><th>URL</th></tr></thead><tbody>' +
          soc.channels.map((ch) => {
            const cls = (ch.status === 'linked_and_found' || ch.status === 'linked_unverified') ? 'badge-pass' : (ch.status === 'found_in_serp_not_linked' ? 'badge-warn' : (ch.status === 'broken_link' ? 'badge-fail' : 'badge-neutral'));
            const label = ch.status === 'linked_and_found' ? 'Linked & Active' : (ch.status === 'linked_unverified' ? 'Linked (Unverified WAF)' : (ch.status === 'found_in_serp_not_linked' ? 'Found on Google — Not Linked' : (ch.status === 'broken_link' ? 'Broken Link (404)' : 'Not Detected')));
            return '<tr><td style="font-weight:600">' + esc(ch.platform) + '</td><td><span class="badge ' + cls + '">' + label + '</span></td><td class="mono">' + esc(ch.handle || '—') + '</td><td style="font-size:12px;color:var(--text-secondary)">' + esc(ch.url || '—') + '</td></tr>';
          }).join('') +
        '</tbody></table></div>' : '<p style="color:var(--text-secondary)">Social audit unavailable.</p>') +
      '</div>' +

      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:16px">' +
        '<div class="card">' +
          '<h3 style="font-size:16px;margin-bottom:10px">Marketing &amp; Paid Ad Stack</h3>' +
          (ads ? '<div style="font-size:13px;display:flex;flex-direction:column;gap:6px">' +
            '<div><strong>Ad Pixels:</strong> ' + esc(ads.adPixels.join(', ') || 'None') + '</div>' +
            '<div><strong>Analytics:</strong> ' + esc(ads.analyticsTools.join(', ') || 'None') + '</div>' +
            '<div><strong>CRM / Email:</strong> ' + esc(ads.crmAndEmail.join(', ') || 'None') + '</div>' +
            '<div><strong>Conversion:</strong> ' + esc(ads.conversionTools.join(', ') || 'None') + '</div>' +
            (ads.adSpendLeakWarning ? '<div class="badge badge-fail" style="white-space:normal;border-radius:7px;padding:8px">' + esc(ads.adSpendLeakReason) + '</div>' : '') +
            '<div style="margin-top:6px"><a class="btn btn-sm" href="' + esc(ads.googleAdsTransparencyUrl) + '" target="_blank" rel="noopener noreferrer">Inspect Google Ads Transparency</a></div>' +
          '</div>' : '') +
        '</div>' +
        '<div class="card">' +
          '<h3 style="font-size:16px;margin-bottom:10px">Wayback History &amp; Sitemap Freshness</h3>' +
          (wb ? '<div style="font-size:13px;display:flex;flex-direction:column;gap:6px">' +
            '<div><strong>First Archived:</strong> ' + esc(wb.firstArchivedYear || 'N/A') + '</div>' +
            '<div><strong>Monthly Captures:</strong> ' + esc(wb.totalMonthlyCaptures) + ' (' + esc(wb.capturesLast12Months) + ' in last 12m)</div>' +
            '<div><strong>Est. Last Major Redesign:</strong> ' + esc(wb.estimatedLastMajorChangeDate || 'No >35% jump detected') + '</div>' +
            '<div><strong>Sitemap Freshness:</strong> ' + esc(sm && sm.daysSinceLastUpdate != null ? sm.daysSinceLastUpdate + ' days ago' : 'Unknown') + '</div>' +
          '</div>' : '<p style="color:var(--text-secondary)">Wayback archive history unavailable.</p>') +
        '</div>' +
      '</div>';
    }

    if (activeWorkspaceTab === 'competitors') {
      const comp1 = s3.matrix.find((r) => r.role === 'competitor');
      const br = s2.brandReputation && s2.brandReputation.data;
      const paa = (br && br.peopleAlsoAsk) ? br.peopleAlsoAsk : [];
      const related = (br && br.relatedSearches) ? br.relatedSearches : [];
      const backups = (s2.selection.backupCandidates || []);
      const log = s2.selection.serpCandidatesLog || [];
      const gaps = (s3.pageGapDiff && s3.pageGapDiff.gaps) ? s3.pageGapDiff.gaps : [];

      const humanOpr = (d) => {
        if (!d) return '—';
        if (d.includes('insufficient_data')) return 'Unranked';
        if (d.includes('skipped')) return 'Skipped';
        if (d.includes('blocked')) return 'Blocked';
        if (d.includes('timeout')) return 'Timed out';
        if (d.includes('error')) return 'Unavailable';
        return d;
      };
      const humanDmarc = (d) => {
        if (!d) return '—';
        if (d === 'enforced') return 'Enforced';
        if (d === 'monitoring_only') return 'Monitor';
        if (d === 'missing') return 'Missing';
        if (d === 'invalid') return 'Invalid';
        if (d.includes('insufficient_data')) return 'Low data';
        return d;
      };

      const vis = mods.visualCapture && mods.visualCapture.data;
      const hasShowdown = Boolean(vis || comp1);
      const showdownHtml = hasShowdown
        ? '<div class="card" style="margin-bottom:20px">' +
            '<h3 style="font-size:16px;margin-bottom:12px">Side-by-Side Visual Showdown</h3>' +
            '<div style="display:grid;grid-template-columns:1fr 1fr;gap:16px">' +
              (vis
                ? '<div class="screenshot-frame" data-zoom-src="/api/audits/' + encId + '/assets/desktop-hero.jpg?t=' + Date.now() + '" data-zoom-title="Your Site">' +
                    '<img src="/api/audits/' + encId + '/assets/desktop-hero.jpg?t=' + Date.now() + '" alt="Prospect hero" onerror="this.style.display=\\'none\\'" />' +
                    '<div style="padding:8px 12px;font-size:12.5px;border-top:1px solid var(--border)"><strong>Your Website:</strong> ' + esc(s1.target.registrableDomain) + '</div>' +
                  '</div>'
                : '<div style="padding:16px;border:1px solid var(--border-hairline);border-radius:10px;color:var(--text-secondary);font-size:13px"><strong>Your Website:</strong> ' + esc(s1.target.registrableDomain) + '</div>') +
              (comp1
                ? '<div class="screenshot-frame" data-zoom-src="/api/audits/' + encId + '/assets/competitor1-desktop.jpg?t=' + Date.now() + '" data-zoom-title="Competitor #1">' +
                    '<img src="/api/audits/' + encId + '/assets/competitor1-desktop.jpg?t=' + Date.now() + '" alt="Competitor 1 hero" onerror="this.style.display=\\'none\\'" />' +
                    '<div style="padding:8px 12px;font-size:12.5px;border-top:1px solid var(--border)"><strong>Top Rival:</strong> ' + esc(comp1.domain) + '</div>' +
                  '</div>'
                : '<div style="padding:16px;border:1px solid var(--border-hairline);border-radius:10px;color:var(--text-secondary);font-size:13px">No verified competitor screenshot available.</div>') +
            '</div>' +
          '</div>'
        : '';

      return showdownHtml +

      '<div class="card" style="margin-bottom:20px">' +
        '<h3 style="font-size:16px;margin-bottom:12px">Verified Competitor Benchmark Matrix</h3>' +
        '<div class="table-wrap"><table class="matrix-table"><thead><tr><th>Domain</th><th>Google</th><th>Bing</th><th>Mobile</th><th>OPR (Ref)</th><th>Sec</th><th>DMARC</th><th>Schema</th><th>Action</th></tr></thead><tbody>' +
          s3.matrix.map((r) => '<tr>' +
            '<td style="font-weight:600">' + esc(r.domain) + (r.role === 'prospect' ? ' <span class="badge badge-neutral">You</span>' : '') + '</td>' +
            '<td class="num">' + (r.googleRank != null ? '#' + r.googleRank : '—') + '</td>' +
            '<td class="num">' + (r.bingRank != null ? '#' + r.bingRank : '—') + '</td>' +
            '<td class="num">' + esc(r.mobilePerformance.display) + '</td>' +
            '<td class="num">' + esc(humanOpr(r.openPageRank.display)) + (r.referringDomains != null ? ' (' + r.referringDomains + ')' : '') + '</td>' +
            '<td>' + esc(r.securityGrade.display) + '</td>' +
            '<td>' + esc(humanDmarc(r.dmarcStatus.display)) + '</td>' +
            '<td>' + esc(r.hasLocalOrOrgSchema.display) + '</td>' +
            '<td>' + (r.role === 'competitor' ? '<button type="button" class="btn btn-sm" data-swap-open="' + esc(r.domain) + '">Swap</button>' : '—') + '</td>' +
          '</tr>').join('') +
        '</tbody></table></div>' +
        (backups.length ? '<div style="margin-top:10px;font-size:12.5px;color:var(--text-secondary)">Backup candidates: ' + backups.map((b) => '<span class="mono">' + esc(b.domain) + '</span>').join(', ') + '</div>' : '') +
      '</div>' +

      '<div style="display:grid;grid-template-columns:1.2fr 1fr;gap:16px;margin-bottom:20px">' +
        '<div class="card">' +
          '<h3 style="font-size:16px;margin-bottom:10px">Missing Money Pages (' + gaps.length + ')</h3>' +
          (gaps.length ? '<div class="table-wrap"><table><thead><tr><th>Topic</th><th>Priority</th><th>Competitor Path</th></tr></thead><tbody>' +
            gaps.map((g) => '<tr><td style="font-weight:600">' + esc(g.topicLabel) + '</td><td><span class="badge ' + (g.priority === 'high' ? 'badge-warn' : 'badge-neutral') + '">' + esc(g.priority) + '</span></td><td class="mono" style="font-size:12px">' + esc(g.competitorExamples.slice(0, 2).map((e) => e.domain + e.path).join(', ')) + '</td></tr>').join('') +
          '</tbody></table></div>' : '<p style="color:var(--text-secondary)">No missing commercial page gaps detected.</p>') +
        '</div>' +
        '<div class="card">' +
          '<h3 style="font-size:16px;margin-bottom:10px">What Your Buyers Ask Google</h3>' +
          (paa.length ? '<ul style="padding-left:18px;font-size:13px;margin-bottom:10px">' + paa.map((q) => '<li style="margin-bottom:4px">' + esc(q.question) + '</li>').join('') + '</ul>' : '<p style="color:var(--text-secondary);font-size:13px">No People Also Ask questions surfaced.</p>') +
          (related.length ? '<div style="display:flex;gap:6px;flex-wrap:wrap">' + related.map((r) => '<span class="badge badge-neutral">' + esc(r) + '</span>').join('') + '</div>' : '') +
        '</div>' +
      '</div>' +

      '<details class="card"><summary style="cursor:pointer;font-weight:600;font-size:14px">SERP Discovery Audit Log (' + log.length + ' candidates evaluated)</summary>' +
        (log.length ? '<div class="table-wrap" style="margin-top:12px"><table><thead><tr><th>Domain</th><th>Classification</th><th>Score</th><th>Decision</th><th>Reason</th></tr></thead><tbody>' +
          log.map((l) => '<tr><td class="mono">' + esc(l.domain) + '</td><td>' + esc(l.classification) + '</td><td class="num">' + l.relevanceScore + '</td><td><span class="badge ' + (l.decision === 'selected' ? 'badge-pass' : 'badge-neutral') + '">' + esc(l.decision) + '</span></td><td style="font-size:12px;color:var(--text-secondary)">' + esc(l.reason) + '</td></tr>').join('') +
        '</tbody></table></div>' : '<p style="margin-top:8px;color:var(--text-secondary)">No SERP log recorded.</p>') +
      '</details>';
    }

    if (activeWorkspaceTab === 'edit') {
      const dual = s4.dualNarrative;
      if (!dual) {
        return '<div class="card"><p style="color:var(--text-secondary);margin-bottom:12px">Dual-PDF narrative has not been compiled for this audit yet.</p><button type="button" class="btn btn-primary" id="btn-edit-resynth">Compile Dual Narrative Now</button></div>';
      }
      const b = dual.brief;
      const d = dual.dossier;
      const field = (idAttr, label, val, maxLen, isTextarea) =>
        '<div class="form-group">' +
          '<div style="display:flex;justify-content:space-between;align-items:center"><label class="form-label" for="' + idAttr + '">' + esc(label) + '</label><span class="num" style="font-size:11.5px;color:var(--text-muted)" data-meter-for="' + idAttr + '">' + (val || '').length + '/' + maxLen + '</span></div>' +
          (isTextarea ? '<textarea class="textarea" id="' + idAttr + '" maxlength="' + maxLen + '" data-max="' + maxLen + '">' + esc(val || '') + '</textarea>' : '<input class="input" id="' + idAttr + '" value="' + esc(val || '') + '" maxlength="' + maxLen + '" data-max="' + maxLen + '" />') +
        '</div>';

      return '<div class="card" style="max-width:880px">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;flex-wrap:wrap;gap:10px">' +
          '<div class="seg-group">' +
            '<button type="button" class="seg-btn ' + (activeEditDoc === 'brief' ? 'active' : '') + '" data-edit-doc="brief">2-Page Executive Brief Copy</button>' +
            '<button type="button" class="seg-btn ' + (activeEditDoc === 'dossier' ? 'active' : '') + '" data-edit-doc="dossier">8-Page Full Dossier Copy</button>' +
          '</div>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
            '<button type="button" class="btn btn-sm" id="btn-edit-resynth">Regenerate with Gemini</button>' +
            '<button type="button" class="btn btn-sm" id="btn-edit-rebrand">Re-apply Current Agency Branding</button>' +
            '<button type="button" class="btn btn-primary btn-sm" id="btn-edit-save-dual">Save &amp; Recompile Both PDFs</button>' +
          '</div>' +
        '</div>' +
        (activeEditDoc === 'brief'
          ? field('ed-brief-headline', 'Cover Headline', b.coverHeadline, 76, false) +
            field('ed-brief-brand', 'Who You Serve (Brand Snapshot)', b.brandSnapshot, 220, true) +
            field('ed-brief-verdict', 'Executive Verdict', b.executiveVerdict, 245, true) +
            field('ed-brief-comp', 'Competitor Takeaway', b.competitorTakeaway, 160, true) +
            field('ed-brief-bridge', 'Full Dossier Unlock Teaser', b.dossierBridgeTeaser, 210, true)
          : field('ed-dos-exec', 'Executive Summary', d.executiveSummary, 360, true) +
            field('ed-dos-ux', 'UX Teardown Narrative', d.uxTeardownNarrative, 230, true) +
            field('ed-dos-speed', 'Speed & Mobile Drop-Off Narrative', d.speedNarrative, 220, true) +
            field('ed-dos-activity', 'Online Activity & Social Narrative', d.onlineActivityNarrative, 230, true) +
            field('ed-dos-comp', 'Competitor Showdown Narrative', d.competitorShowdownNarrative, 220, true) +
            field('ed-dos-tech', 'Technical SEO, Email & AI Narrative', d.technicalAndAiNarrative, 220, true) +
            field('ed-dos-demand', 'Buyer Demand & Missing Pages Narrative', d.buyerDemandNarrative, 220, true) +
            field('ed-dos-roadmap', 'Roadmap Intro', d.roadmapIntro, 190, true)
        ) +
      '</div>';
    }

    if (activeWorkspaceTab === 'outreach_prep') {
      const slug = report.publicSlug || encodeURIComponent(id);
      const isLive = Boolean(report.micrositeEnabled);
      const fixPack = buildClientFixPackPreview(id, report);

      return '<div id="prep-root" style="display:flex;flex-direction:column;gap:18px">' +
        '<div class="card">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">' +
            '<div>' +
              '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
                '<h2 style="font-size:16px">Lead Magnet &amp; Outreach Prep</h2>' +
                (isLive
                  ? '<span class="badge badge-pass">Microsite Live (/r/' + esc(slug) + ')</span>'
                  : '<span class="badge badge-warn">Locked until Approved</span>') +
              '</div>' +
              '<p style="font-size:13px;color:var(--text-secondary);margin-top:4px">Review ICP signals, verify contacts, inspect the Quick-Win Fix Pack, approve the Review Gate, and enroll into a sequence.</p>' +
            '</div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
              (isLive ? '<a class="btn btn-sm" href="/r/' + esc(slug) + '" target="_blank">Open Live Microsite</a>' : '') +
              '<button type="button" class="btn btn-primary btn-sm" id="btn-approve-review-gate" data-approve-audit="' + esc(id) + '">' + (isLive ? 'Re-Approve Review Gate' : 'Approve Review Gate &amp; Publish /r/' + esc(slug)) + '</button>' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<div class="grid-2">' +
          '<div class="card" id="prep-icp-host"><div style="font-size:13px;color:var(--text-muted)">Loading ICP fit &amp; pain signals...</div></div>' +
          '<div class="card" id="prep-contacts-host"><div style="font-size:13px;color:var(--text-muted)">Loading discovered contacts...</div></div>' +
        '</div>' +

        '<div class="card" id="prep-fixpack-host">' +
          '<h3 style="font-size:16px;margin-bottom:10px">Quick-Win Fix Pack Preview</h3>' +
          '<div class="grid-2">' +
            '<div>' +
              '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><strong style="font-size:13px">DMARC TXT (' + esc(fixPack.dmarcHost) + ')</strong><button type="button" class="btn btn-sm" data-copy-fix="dmarc">Copy</button></div>' +
              '<pre class="code-block" id="fix-code-dmarc">' + esc(fixPack.dmarcRecord) + '</pre>' +
              '<div style="display:flex;justify-content:space-between;align-items:center;margin:12px 0 6px"><strong style="font-size:13px">llms.txt Starter</strong><button type="button" class="btn btn-sm" data-copy-fix="llms">Copy</button></div>' +
              '<pre class="code-block" id="fix-code-llms">' + esc(fixPack.llmsTxt) + '</pre>' +
            '</div>' +
            '<div>' +
              '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><strong style="font-size:13px">Schema JSON-LD</strong><button type="button" class="btn btn-sm" data-copy-fix="jsonld">Copy</button></div>' +
              '<pre class="code-block" id="fix-code-jsonld">' + esc(fixPack.jsonLdSnippet) + '</pre>' +
              '<div style="display:flex;justify-content:space-between;align-items:center;margin:12px 0 6px"><strong style="font-size:13px">Meta Tags</strong><button type="button" class="btn btn-sm" data-copy-fix="meta">Copy</button></div>' +
              '<pre class="code-block" id="fix-code-meta">' + esc(fixPack.metaTagsSnippet) + '</pre>' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<div class="card" id="prep-enroll-host"><div style="font-size:13px;color:var(--text-muted)">Loading sequence campaigns...</div></div>' +
      '</div>';
    }

    // Tab 6: Dual-PDF Proof Studio
    const briefArt = s4.pdfArtifacts && s4.pdfArtifacts.brief;
    const dossierArt = s4.pdfArtifacts && s4.pdfArtifacts.dossier;
    const activeArt = activeProofDoc === 'brief' ? briefArt : dossierArt;
    const previewUrl = '/api/audits/' + encId + '/' + activeProofDoc + '/preview?t=' + Date.now();
    const inlinePdfUrl = '/api/audits/' + encId + '/' + activeProofDoc + '/pdf?inline=1';

    return '<div class="card" style="padding:14px">' +
      '<div class="proof-toolbar">' +
        '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
          '<div class="seg-group">' +
            '<button type="button" class="seg-btn ' + (activeProofDoc === 'brief' ? 'active' : '') + '" data-proof-doc="brief">Executive Brief (2 Pages)</button>' +
            '<button type="button" class="seg-btn ' + (activeProofDoc === 'dossier' ? 'active' : '') + '" data-proof-doc="dossier">Full Growth Dossier (8 Pages)</button>' +
          '</div>' +
          (activeArt ? '<span class="badge ' + (activeArt.overflowWarnings.length ? 'badge-warn' : 'badge-pass') + '">' + activeArt.pageCount + ' pages · ' + activeArt.overflowWarnings.length + ' overflow</span>' : '') +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
          '<button type="button" class="btn btn-sm" data-zoom="0.75">75%</button>' +
          '<button type="button" class="btn btn-sm" data-zoom="1">100%</button>' +
          '<button type="button" class="btn btn-sm" data-zoom="1.25">125%</button>' +
          '<button type="button" class="btn btn-sm" id="btn-proof-fs">Full Screen</button>' +
          '<a class="btn btn-sm" href="' + inlinePdfUrl + '" target="_blank">Open PDF</a>' +
          '<button type="button" class="btn btn-sm" id="btn-proof-print">Print</button>' +
          '<a class="btn btn-sm" href="/api/audits/' + encId + '/brief/pdf">Export Brief</a>' +
          '<a class="btn btn-sm" href="/api/audits/' + encId + '/dossier/pdf">Export Dossier</a>' +
          '<a class="btn btn-sm" href="/api/audits/' + encId + '/json">Export JSON</a>' +
        '</div>' +
      '</div>' +
      '<div class="proof-desk" style="margin-top:12px">' +
        (activeArt || (s4.pdf && s4.pdf.pageCount)
          ? '<iframe id="proof-iframe" class="proof-iframe" src="' + previewUrl + '" style="transform:scale(' + currentZoom + ');transform-origin:top center" title="Dual PDF Proof"></iframe>'
          : '<div style="padding:36px 24px;text-align:center;max-width:460px">' +
              '<p style="font-size:14px;color:var(--text-secondary);margin-bottom:14px">PDF preview HTML has not been compiled for this audit yet.</p>' +
              '<button type="button" class="btn btn-primary btn-sm" id="btn-proof-compile">Compile Brief &amp; Dossier PDFs</button>' +
            '</div>') +
      '</div>' +
    '</div>';
  }
`;
