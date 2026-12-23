/**
 * Client-side RFC 4180 CSV parser & batch preview aligned with `src/utils/csv.ts`.
 */
export const DASHBOARD_SHEET_CSV_JS = `
  function parseCsvRowsClient(rawText) {
    const raw = (rawText || '').replace(/^\\uFEFF/, '');
    const rows = [];
    let row = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (inQ) {
        if (ch === '"' && raw[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else if (ch === '"') {
          inQ = false;
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        inQ = true;
      } else if (ch === ',') {
        row.push(cur.trim());
        cur = '';
      } else if (ch === '\\r' || ch === '\\n') {
        if (ch === '\\r' && raw[i + 1] === '\\n') i += 1;
        row.push(cur.trim());
        if (row.some((cell) => cell.length > 0)) rows.push(row);
        row = [];
        cur = '';
      } else {
        cur += ch;
      }
    }
    row.push(cur.trim());
    if (row.some((cell) => cell.length > 0)) rows.push(row);
    return rows;
  }

  function isValidEmailClient(email) {
    const s = String(email || '').trim();
    if (!s || s.length > 254 || /[<>\\s]/.test(s)) return false;
    return /^[a-zA-Z0-9.!#$%&'*+/=?^_\`{|}~-]+@[a-zA-Z0-9-]+(?:\\.[a-zA-Z0-9-]+)+$/.test(s);
  }

  function isSafeHostClient(rawUrl) {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed || /^[=+\\-@]/.test(trimmed) || /[<>]/.test(trimmed)) return null;
    const host = trimmed
      .toLowerCase()
      .replace(/^https?:\\/\\//, '')
      .split('/')[0]
      .split('?')[0]
      .split(':')[0]
      .replace(/^www\\./, '');
    if (!host || !host.includes('.')) return null;
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return null;
    }
    return host;
  }

  function previewBatchTextClient(rawText) {
    const rows = parseCsvRowsClient(rawText);
    const batchCap = (typeof systemStatus !== 'undefined' && systemStatus && systemStatus.runtime === 'cloudflare_worker') ? 15 : 50;
    if (rows.length === 0) {
      return { validRows: 0, duplicateCount: 0, invalidCount: 0, invalidEmailCount: 0, exceedsCap: false, batchCap };
    }

    const firstCols = rows[0].map((c) => c.toLowerCase().replace(/[\\s-]+/g, '_'));
    const urlAliases = ['url', 'website', 'website_url', 'site', 'domain', 'web', 'source_url', 'company_url', 'homepage', 'link'];
    const emailAliases = ['email', 'contact_email', 'e_mail', 'email_address'];
    const urlIdx = firstCols.findIndex((h) => urlAliases.includes(h));
    const emailIdxHeader = firstCols.findIndex((h) => emailAliases.includes(h));
    const hasHeader = urlIdx >= 0 || (firstCols.length >= 2 && urlAliases.some((a) => firstCols.includes(a)));
    const startIdx = hasHeader ? 1 : 0;
    const colIdx = urlIdx >= 0 ? urlIdx : 0;
    const emailColIdx = hasHeader ? emailIdxHeader : 3;

    const existingDomains = new Set(
      (typeof sheetRowsCache !== 'undefined' ? sheetRowsCache : []).map((r) => (r.lead.registrableDomain || '').toLowerCase()),
    );

    let validRows = 0;
    let duplicateCount = 0;
    let invalidCount = 0;
    let invalidEmailCount = 0;

    for (let i = startIdx; i < rows.length; i++) {
      const cols = rows[i];
      const rawUrl = (cols[colIdx] || '').trim();
      const host = isSafeHostClient(rawUrl);
      if (!host) {
        invalidCount += 1;
        continue;
      }
      if (emailColIdx >= 0 && cols[emailColIdx] && !isValidEmailClient(cols[emailColIdx])) {
        invalidEmailCount += 1;
      }
      if (existingDomains.has(host)) duplicateCount += 1;
      validRows += 1;
    }

    return {
      validRows,
      duplicateCount,
      invalidCount,
      invalidEmailCount,
      exceedsCap: validRows > batchCap,
      batchCap,
    };
  }
`;
