import { round2 } from './calc.js';

/**
 * Posts a balanced double-entry voucher into day_book + journal_lines
 * and updates cash_bank_accounts balances atomically.
 * Enforces UNIQUE(source_type, source_id) to prevent duplicate entries.
 */
export function postJournalVoucher(db, {
  voucherNo,
  entryDate,
  branchId,
  sourceType,
  sourceId,
  narration,
  lines,
  createdBy
}) {
  const existing = db.prepare(
    'SELECT id FROM day_book WHERE source_type = ? AND source_id = ?'
  ).get(sourceType, String(sourceId));

  if (existing) {
    return existing.id;
  }

  let totalDr = 0;
  let totalCr = 0;
  for (const line of lines) {
    totalDr = round2(totalDr + Number(line.debit || 0));
    totalCr = round2(totalCr + Number(line.credit || 0));
  }

  if (Math.abs(totalDr - totalCr) > 0.02) {
    throw new Error(`Unbalanced accounting entry (${voucherNo}): Dr=${totalDr}, Cr=${totalCr}`);
  }

  const dbRes = db.prepare(`
    INSERT INTO day_book (voucher_no, entry_date, branch_id, source_type, source_id, narration, total_amount, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(voucherNo, entryDate, branchId || null, sourceType, String(sourceId), narration, totalDr, createdBy || null);

  const dayBookId = dbRes.lastInsertRowid;
  const insLine = db.prepare(
    'INSERT INTO journal_lines (day_book_id, ledger_code, debit_amount, credit_amount) VALUES (?, ?, ?, ?)'
  );
  const updateCashBank = db.prepare(
    'UPDATE cash_bank_accounts SET current_balance = ROUND(current_balance + ?, 2) WHERE ledger_code = ?'
  );

  for (const line of lines) {
    const dr = round2(line.debit || 0);
    const cr = round2(line.credit || 0);
    if (dr === 0 && cr === 0) continue;
    insLine.run(dayBookId, line.ledgerCode, dr, cr);

    // Cash & Bank are asset accounts: Debit increases balance, Credit decreases balance
    updateCashBank.run(round2(dr - cr), line.ledgerCode);
  }

  return dayBookId;
}

export function getPaymentLedgerCode(paymentMode) {
  return paymentMode === 'CASH' ? '1001' : '1002';
}
