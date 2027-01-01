import crypto from 'node:crypto';
import { getSettingMap, getWorkspaceSnapshot } from './ledgerService.mjs';

export const DEFAULT_SHEETS_SPREADSHEET_URL =
  'https://docs.google.com/spreadsheets/d/1j4EvYPNuIJclRkiN75GtOdu-ARrEI--FPZZSZiC91Ug/edit';
export const ARCHIVE_2026_SPREADSHEET_URL =
  'https://docs.google.com/spreadsheets/d/1Lrdlg0cZtitrxcvw39fs8dmLQ2DIKMEQhy4CtpT7sGo/edit';

const MONTHS_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

export function extractSpreadsheetId(urlOrId = '') {
  const raw = String(urlOrId || '').trim();
  if (!raw) return '';
  const m = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{15,})/);
  if (m) return m[1];
  if (/^[a-zA-Z0-9_-]{15,}$/.test(raw)) return raw;
  return '';
}

export function formatSheetDate(isoDate = '') {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(isoDate || '');
  const year = m[1];
  const monthIdx = Math.max(0, Math.min(11, Number(m[2]) - 1));
  const day = Number(m[3]);
  return `${day}-${MONTHS_SHORT[monthIdx]}-${year}`;
}

function orderSortKey(orderCode = '', fallbackId = 0) {
  const m = String(orderCode || '').match(/(\d+)$/);
  return m ? Number(m[1]) : 100000 + Number(fallbackId || 0);
}

export function buildSyntraSheetPayload(db) {
  const snapshot = getWorkspaceSnapshot(db);
  const s = snapshot.settings || {};
  const spreadsheetUrl =
    String(db.prepare("SELECT value FROM app_settings WHERE key = 'sheets_spreadsheet_url'").get()?.value || '').trim() ||
    DEFAULT_SHEETS_SPREADSHEET_URL;
  const syncYear = String(
    db.prepare("SELECT value FROM app_settings WHERE key = 'sheets_sync_year'").get()?.value || ''
  ).trim();
  const spreadsheetId = extractSpreadsheetId(spreadsheetUrl);

  const filteredOrders =
    /^\d{4}$/.test(syncYear)
      ? snapshot.orders.filter((o) => String(o.order_date || '').startsWith(`${syncYear}-`))
      : snapshot.orders;

  const ordersAsc = [...filteredOrders].sort((a, b) => {
    const ka = orderSortKey(a.order_code, a.id);
    const kb = orderSortKey(b.order_code, b.id);
    if (ka !== kb) return ka - kb;
    return a.id - b.id;
  });

  // Preserve exact Syntra - 2026 column positions (A..F) so Profit Calculation,
  // Monthly Analysis, and Yearly Analysis SUMIFS formulas keep working untouched.
  const clientRows = ordersAsc.map((o) => {
    let clientStatus = '';
    if (o.payment_status === 'Paid') clientStatus = 'Completed';
    else if (o.payment_status === 'Partially paid') clientStatus = 'Partially paid';
    else if (o.payment_status === 'Rate Pending') clientStatus = '';

    const noteParts = [];
    if (o.title && o.title !== o.category) noteParts.push(o.title);
    if (o.notes) noteParts.push(o.notes);

    return {
      order_code: o.order_code,
      cols_af: [
        o.order_code,
        formatSheetDate(o.order_date),
        o.client_name,
        o.category,
        o.amount === null || o.amount === undefined ? '' : Number(o.amount),
        clientStatus,
      ],
      notes: noteParts.join(' — '),
    };
  });

  const editorRows = ordersAsc.map((o) => {
    let editorStatus = '';
    if (o.editor_payout_status === 'Paid') editorStatus = 'Completed';
    else if (o.editor_payout_status === 'Partially paid') editorStatus = 'Partially paid';

    return {
      order_code: o.order_code,
      cols_af: [
        o.order_code,
        formatSheetDate(o.order_date),
        o.editor_name || '',
        o.category,
        Number(o.editor_cost || 0),
        editorStatus,
      ],
    };
  });

  return {
    spreadsheetId,
    spreadsheetUrl,
    syncYear,
    agencyName: s.agency_name || 'SYN Studio',
    updatedAt: new Date().toISOString(),
    rowCount: ordersAsc.length,
    clientRows,
    editorRows,
  };
}

export function ensureSheetsSecret(db) {
  let secret = db.prepare("SELECT value FROM app_settings WHERE key = 'sheets_secret'").get()?.value || '';
  if (!secret) {
    secret = crypto.randomBytes(18).toString('base64url');
    db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('sheets_secret', ?)").run(secret);
  }
  return secret;
}

export function generateAppsScriptCode({ spreadsheetId, secret, syncYear = '2027' }) {
  const safeId = spreadsheetId || '1j4EvYPNuIJclRkiN75GtOdu-ARrEI--FPZZSZiC91Ug';
  const safeSecret = secret || 'CHANGE_ME_SECRET';
  const safeYear = syncYear || '2027';
  return `// EditDesk <-> Google Sheets Live Sync (Syntra - ${safeYear})
// 1. Open your Google Sheet -> Extensions -> Apps Script
// 2. Replace everything in Code.gs with this script and Save
// 3. Click Deploy -> New deployment -> Web app
//    - Execute as: Me
//    - Who has access: Anyone
// 4. Copy the Web App URL into EditDesk Settings -> Google Sheets Live Sync

const SPREADSHEET_ID = '${safeId}';
const SYNC_SECRET = '${safeSecret}';

function doPost(e) {
  try {
    const payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (SYNC_SECRET && payload.secret !== SYNC_SECRET) {
      return jsonOut({ ok: false, error: 'Unauthorized secret' });
    }

    const ss = SpreadsheetApp.openById(payload.spreadsheetId || SPREADSHEET_ID);
    const clientSheet = ss.getSheetByName('Client Payments');
    const editorSheet = ss.getSheetByName('Editor Payments');
    const profitSheet = ss.getSheetByName('Profit Calculation');

    if (!clientSheet || !editorSheet) {
      return jsonOut({ ok: false, error: 'Missing Client Payments or Editor Payments tab' });
    }

    const clientRows = Array.isArray(payload.clientRows) ? payload.clientRows : [];
    const editorRows = Array.isArray(payload.editorRows) ? payload.editorRows : [];
    const n = clientRows.length;

    if (n > 0) {
      const cValues = clientRows.map((r) => r.cols_af);
      const cNotes = clientRows.map((r) => [r.notes || '']);
      clientSheet.getRange(2, 1, n, 6).setValues(cValues);
      clientSheet.getRange(2, 9, n, 1).setValues(cNotes);

      const eValues = editorRows.map((r) => r.cols_af);
      editorSheet.getRange(2, 1, n, 6).setValues(eValues);
    }

    // Clear stale rows beyond synced count (only columns B..F and I; keep pre-numbered IDs in col A if desired)
    const maxClear = Math.max(clientSheet.getLastRow(), editorSheet.getLastRow());
    const startClear = n + 2;
    if (maxClear >= startClear && !payload.syncYear) {
      const count = Math.min(maxClear - startClear + 1, 200);
      clientSheet.getRange(startClear, 2, count, 5).clearContent();
      clientSheet.getRange(startClear, 9, count, 1).clearContent();
      editorSheet.getRange(startClear, 2, count, 5).clearContent();
    } else if (maxClear >= startClear && payload.syncYear) {
      const count = Math.min(maxClear - startClear + 1, 200);
      clientSheet.getRange(startClear, 2, count, 5).clearContent();
      clientSheet.getRange(startClear, 9, count, 1).clearContent();
      editorSheet.getRange(startClear, 2, count, 5).clearContent();
    }

    // Ensure Profit Calculation formulas cover every row without overwriting existing ones
    if (profitSheet && n > 0) {
      const existingRows = profitSheet.getLastRow();
      for (let r = Math.max(2, existingRows + 1); r <= n + 1; r++) {
        profitSheet.getRange(r, 1, 1, 4).setFormulas([[
          "='Client Payments'!A" + r,
          "='Client Payments'!B" + r,
          "='Client Payments'!E" + r + "-'Editor Payments'!E" + r,
          "=IF('Client Payments'!E" + r + "=0,\\"0%\\",IF(C" + r + ">0,TEXT((C" + r + "/'Client Payments'!E" + r + ")*100,\\"0.00\\")&\\"%\\",\\"\\"))"
        ]]);
      }
    }

    return jsonOut({ ok: true, syncedRows: n, updatedAt: new Date().toISOString() });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function doGet() {
  return jsonOut({ ok: true, service: 'EditDesk Sheets Sync' });
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
`;
}

export async function pushToGoogleSheets(db, override = {}) {
  const settings = getSettingMap(db);
  const webhookUrl = String(override.webhook_url || settings.sheets_webhook_url || '').trim();
  const spreadsheetUrl =
    String(override.spreadsheet_url || settings.sheets_spreadsheet_url || '').trim() ||
    DEFAULT_SHEETS_SPREADSHEET_URL;
  const secret = String(override.secret || settings.sheets_secret || ensureSheetsSecret(db)).trim();

  if (!webhookUrl) {
    throw new Error('Google Apps Script Web App URL is not set in Settings -> Google Sheets Live Sync');
  }

  const payload = {
    ...buildSyntraSheetPayload(db),
    spreadsheetUrl,
    spreadsheetId: extractSpreadsheetId(spreadsheetUrl),
    secret,
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const resp = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'follow',
      signal: controller.signal,
    });
    const text = await resp.text();
    let data = {};
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text.slice(0, 200) };
    }
    if (!resp.ok || data.ok === false) {
      const msg = data.error || `Sheets webhook HTTP ${resp.status}`;
      db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('sheets_last_error', ?)").run(msg);
      throw new Error(msg);
    }
    const now = new Date().toISOString();
    const stmt = db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)');
    stmt.run('sheets_last_sync', now);
    stmt.run('sheets_last_error', '');
    if (override.webhook_url) stmt.run('sheets_webhook_url', webhookUrl);
    if (override.spreadsheet_url) stmt.run('sheets_spreadsheet_url', spreadsheetUrl);
    return {
      ok: true,
      syncedRows: data.syncedRows ?? payload.rowCount,
      syncedAt: now,
      spreadsheetUrl,
    };
  } catch (err) {
    const msg = err?.name === 'AbortError' ? 'Google Sheets sync timed out' : String(err?.message || err);
    try {
      db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('sheets_last_error', ?)").run(msg);
    } catch {
      // ignore db error on error recording
    }
    throw new Error(msg);
  } finally {
    clearTimeout(timer);
  }
}
