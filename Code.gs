/**
 * Our Little Nest — Google Apps Script Backend
 *
 * Deploy as: Web App → Execute as: Me → Who has access: Anyone
 * Paste the resulting URL into the app's config (APPS_SCRIPT_URL).
 */

const SHEET_NAME = 'Database';
const SAVINGS_SHEET_NAME = 'Savings';
const SAVINGS_META_SHEET_NAME = 'SavingsMeta';
const CONFIG_SHEET_NAME = 'Config';

function getOrCreateSheet(name, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    if (headers && headers.length) {
      sheet.appendRow(headers);
    }
  } else if (sheet.getLastRow() === 0 && headers && headers.length) {
    sheet.appendRow(headers);
  }
  return sheet;
}

function doGet(e) {
  try {
    const action = e && e.parameter ? e.parameter.action : '';

    if (action === 'get_transactions') {
      return respond(getTransactionsData());
    }
    if (action === 'get_savings') {
      return respond(getSavingsData());
    }
    if (action === 'get_budget') {
      return respond(getBudgetData());
    }

    const out = { ok: true, status: 'alive' };
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    out.sheets = ss.getSheets().map(s => s.getName());
    return respond(out);
  } catch (err) {
    return respond({ ok: false, error: err.message });
  }
}

function getTransactionsData() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME);
  if (!sheet) return { ok: true, transactions: [] };
  const values = sheet.getDataRange().getValues();
  const transactions = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (!row || row.length < 4) continue;
    const rawDate = row[0];
    const amount = parseFloat(String(row[1]).replace(/RM/gi, '').replace(/,/g, '').trim());
    if (!rawDate || isNaN(amount)) continue;
    const d = rawDate instanceof Date ? rawDate : new Date(rawDate);
    if (isNaN(d.getTime())) continue;
    transactions.push({
      date: d.toISOString(),
      amount,
      description: String(row[2] || 'Unspecified'),
      category: String(row[3] || 'Other')
    });
  }
  return { ok: true, transactions };
}

function getSavingsData() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const metaSheet = ss.getSheetByName(SAVINGS_META_SHEET_NAME);
  const banks = [];
  const pots = [];

  if (metaSheet) {
    const metaRows = metaSheet.getDataRange().getValues();
    for (let i = 1; i < metaRows.length; i++) {
      const r = metaRows[i];
      const type = String(r[0] || '').trim();
      const id = String(r[1] || '').trim();
      if (!id) continue;
      if (type === 'bank') {
        banks.push({
          id,
          name: String(r[3] || '').trim(),
          color: String(r[4] || '#E93C88').trim()
        });
      } else if (type === 'pot') {
        const targetRaw = parseFloat(r[5]);
        pots.push({
          id,
          bankId: String(r[2] || '').trim(),
          name: String(r[3] || '').trim(),
          target: !isNaN(targetRaw) && targetRaw > 0 ? targetRaw : null
        });
      }
    }
  }

  const savingsSheet = ss.getSheetByName(SAVINGS_SHEET_NAME);
  const entries = [];
  if (savingsSheet) {
    const rows = savingsSheet.getDataRange().getValues();
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const bankName = String(r[0] || '').trim();
      const potId = String(r[1] || '').trim();
      const potName = String(r[2] || '').trim();
      const rawDate = r[3];
      const amount = parseFloat(r[4]);
      const note = String(r[5] || '').trim();
      const entryId = String(r[6] || '').trim();

      if (isNaN(amount) || !potName) continue;
      // Skip legacy malformed TRANSFER rows
      if (bankName === 'TRANSFER') continue;

      const d = rawDate instanceof Date ? rawDate : new Date(rawDate);
      entries.push({
        id: entryId || ('row_' + i),
        bankName,
        potId,
        potName,
        date: isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString(),
        amount,
        note
      });
    }
  }

  return { ok: true, banks, pots, entries };
}

function getBudgetData() {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG_SHEET_NAME);
  if (!sheet) return { ok: true, budget: null };
  const rows = sheet.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0] || '').trim() === 'budget') {
      const val = parseFloat(rows[i][1]);
      return { ok: true, budget: !isNaN(val) && val > 0 ? val : null };
    }
  }
  return { ok: true, budget: null };
}

function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);

    if (data.action === 'savings') return handleSavingsPost(data);
    if (data.action === 'save_bank') return handleSaveBank(data);
    if (data.action === 'delete_bank') return handleDeleteBank(data);
    if (data.action === 'save_pot') return handleSavePot(data);
    if (data.action === 'delete_pot') return handleDeletePot(data);
    if (data.action === 'save_budget') return handleSaveBudget(data);

    const amount = parseFloat(data.amount);
    const description = String(data.description || 'Manual entry');
    const category = String(data.category || 'Other');

    if (isNaN(amount) || amount === 0) {
      throw new Error('Invalid amount');
    }

    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_NAME);
    if (!sheet) throw new Error('Sheet "' + SHEET_NAME + '" not found');

    const timestamp = new Date();
    sheet.appendRow([timestamp, amount, description, category]);

    return respond({ ok: true, amount, description, category, date: timestamp.toISOString() });
  } catch (err) {
    return respond({ ok: false, error: err.message });
  }
}

function handleSavingsPost(data) {
  const sheet = getOrCreateSheet(SAVINGS_SHEET_NAME, ['Bank', 'Pot Id', 'Pot Name', 'Date', 'Amount', 'Note', 'Entry Id']);

  if (data.type === 'transfer') {
    const from = String(data.from || 'main');
    const to = String(data.to || 'main');
    const amount = parseFloat(data.amount);
    const note = String(data.note || 'Transfer');
    const now = new Date();

    if (isNaN(amount) || amount <= 0) throw new Error('Invalid transfer amount');

    if (from !== 'main' && data.fromPotName) {
      sheet.appendRow([
        String(data.fromBank || ''),
        from,
        String(data.fromPotName),
        now,
        -amount,
        note,
        String(data.fromEntryId || '')
      ]);
    }
    if (to !== 'main' && data.toPotName) {
      sheet.appendRow([
        String(data.toBank || ''),
        to,
        String(data.toPotName),
        now,
        amount,
        note,
        String(data.toEntryId || '')
      ]);
    }

    return respond({ ok: true, type: 'transfer', from, to, amount, note });
  }

  const bank = String(data.bank || '');
  const potId = String(data.potId || '');
  const potName = String(data.potName || '');
  const amount = parseFloat(data.amount);
  const note = String(data.note || '');
  const entryId = String(data.entryId || '');

  if (isNaN(amount) || amount === 0) throw new Error('Invalid savings amount');
  if (!potName) throw new Error('Missing pot name');

  sheet.appendRow([bank, potId, potName, new Date(), amount, note, entryId]);

  return respond({ ok: true, bank, potName, amount, note, entryId });
}

function upsertMetaRow(type, id, bankId, name, color, target) {
  const sheet = getOrCreateSheet(SAVINGS_META_SHEET_NAME, ['Type', 'Id', 'BankId', 'Name', 'Color', 'Target', 'UpdatedAt']);
  const rows = sheet.getDataRange().getValues();
  const now = new Date();
  const rowData = [type, id, bankId || '', name, color || '', target != null ? target : '', now];

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0] || '').trim() === type && String(rows[i][1] || '').trim() === id) {
      sheet.getRange(i + 1, 1, 1, rowData.length).setValues([rowData]);
      return;
    }
  }
  sheet.appendRow(rowData);
}

function handleSaveBank(data) {
  const id = String(data.id || '').trim();
  const name = String(data.name || '').trim();
  const color = String(data.color || '#E93C88').trim();
  if (!id || !name) throw new Error('Missing bank id or name');

  upsertMetaRow('bank', id, '', name, color, '');
  return respond({ ok: true, id, name, color });
}

function handleDeleteBank(data) {
  const id = String(data.id || '').trim();
  if (!id) throw new Error('Missing bank id');

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const metaSheet = ss.getSheetByName(SAVINGS_META_SHEET_NAME);
  const potIds = {};

  if (metaSheet) {
    const rows = metaSheet.getDataRange().getValues();
    for (let i = rows.length - 1; i >= 1; i--) {
      const type = String(rows[i][0] || '').trim();
      const rowId = String(rows[i][1] || '').trim();
      const bankId = String(rows[i][2] || '').trim();
      if ((type === 'bank' && rowId === id) || (type === 'pot' && bankId === id)) {
        if (type === 'pot') potIds[rowId] = true;
        metaSheet.deleteRow(i + 1);
      }
    }
  }

  const savingsSheet = ss.getSheetByName(SAVINGS_SHEET_NAME);
  if (savingsSheet && Object.keys(potIds).length > 0) {
    const rows = savingsSheet.getDataRange().getValues();
    for (let i = rows.length - 1; i >= 1; i--) {
      const potId = String(rows[i][1] || '').trim();
      if (potIds[potId]) {
        savingsSheet.deleteRow(i + 1);
      }
    }
  }

  return respond({ ok: true, deletedBankId: id });
}

function handleSavePot(data) {
  const id = String(data.id || '').trim();
  const bankId = String(data.bankId || '').trim();
  const name = String(data.name || '').trim();
  const target = data.target != null && data.target !== '' ? parseFloat(data.target) : '';
  if (!id || !bankId || !name) throw new Error('Missing pot id, bankId, or name');

  upsertMetaRow('pot', id, bankId, name, '', !isNaN(target) && target > 0 ? target : '');
  return respond({ ok: true, id, bankId, name, target });
}

function handleDeletePot(data) {
  const id = String(data.id || '').trim();
  if (!id) throw new Error('Missing pot id');

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const metaSheet = ss.getSheetByName(SAVINGS_META_SHEET_NAME);
  if (metaSheet) {
    const rows = metaSheet.getDataRange().getValues();
    for (let i = rows.length - 1; i >= 1; i--) {
      if (String(rows[i][0] || '').trim() === 'pot' && String(rows[i][1] || '').trim() === id) {
        metaSheet.deleteRow(i + 1);
      }
    }
  }

  const savingsSheet = ss.getSheetByName(SAVINGS_SHEET_NAME);
  if (savingsSheet) {
    const rows = savingsSheet.getDataRange().getValues();
    for (let i = rows.length - 1; i >= 1; i--) {
      if (String(rows[i][1] || '').trim() === id) {
        savingsSheet.deleteRow(i + 1);
      }
    }
  }

  return respond({ ok: true, deletedPotId: id });
}

function handleSaveBudget(data) {
  const budget = parseFloat(data.budget);
  if (isNaN(budget) || budget <= 0) throw new Error('Invalid budget');

  const sheet = getOrCreateSheet(CONFIG_SHEET_NAME, ['Key', 'Value', 'UpdatedAt']);
  const rows = sheet.getDataRange().getValues();
  const now = new Date();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0] || '').trim() === 'budget') {
      sheet.getRange(i + 1, 1, 1, 3).setValues([['budget', budget, now]]);
      return respond({ ok: true, budget });
    }
  }
  sheet.appendRow(['budget', budget, now]);
  return respond({ ok: true, budget });
}

function respond(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}
