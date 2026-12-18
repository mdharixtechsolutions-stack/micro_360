/**
 * Double-Entry Accounting Auto-Posting Service
 * Ledger Codes:
 *  1001 - Cash in Hand (ASSET)
 *  1002 - Operating Bank Account (ASSET)
 *  1201 - Microfinance Loan Portfolio (ASSET)
 *  2101 - Credit Life Insurance Payable (LIABILITY)
 *  4001 - Interest Income on Loans (INCOME)
 *  4002 - Loan Processing Fee Income (INCOME)
 */

async function getLedgerMap(conn) {
  const [rows] = await conn.query('SELECT id, ledger_code FROM accounting_ledgers');
  return rows.reduce((map, row) => {
    map[row.ledger_code] = row.id;
    return map;
  }, {});
}

async function postJournalEntry(conn, {
  voucherNo,
  branchId,
  entryDate,
  sourceType,
  sourceId,
  narration,
  createdBy,
  lines
}) {
  const totalDebit = lines.reduce((sum, l) => sum + Number(l.debit || 0), 0);
  const totalCredit = lines.reduce((sum, l) => sum + Number(l.credit || 0), 0);

  if (Math.abs(totalDebit - totalCredit) > 0.01) {
    throw new Error(`Unbalanced journal entry: Dr=${totalDebit}, Cr=${totalCredit}`);
  }

  const [jeResult] = await conn.query(
    `INSERT INTO journal_entries
      (voucher_no, branch_id, entry_date, source_type, source_id, narration, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [voucherNo, branchId, entryDate, sourceType, sourceId, narration, createdBy]
  );

  const jeId = jeResult.insertId;
  for (const line of lines) {
    if (Number(line.debit || 0) === 0 && Number(line.credit || 0) === 0) continue;
    await conn.query(
      `INSERT INTO journal_lines (journal_entry_id, ledger_id, debit_amount, credit_amount)
       VALUES (?, ?, ?, ?)`,
      [jeId, line.ledgerId, Number(line.debit || 0), Number(line.credit || 0)]
    );
  }

  return jeId;
}

async function postLoanDisbursementVoucher(conn, {
  branchId,
  entryDate,
  sourceId,
  voucherNo,
  principalTotal,
  processingFeeTotal,
  insuranceTotal,
  netDisbursedTotal,
  paymentAccountCode = '1001',
  createdBy,
  narration
}) {
  const ledgers = await getLedgerMap(conn);
  return postJournalEntry(conn, {
    voucherNo,
    branchId,
    entryDate,
    sourceType: 'DISBURSEMENT',
    sourceId,
    narration,
    createdBy,
    lines: [
      { ledgerId: ledgers['1201'], debit: principalTotal, credit: 0 },
      { ledgerId: ledgers[paymentAccountCode], debit: 0, credit: netDisbursedTotal },
      { ledgerId: ledgers['4002'], debit: 0, credit: processingFeeTotal },
      { ledgerId: ledgers['2101'], debit: 0, credit: insuranceTotal }
    ]
  });
}

async function postEmiCollectionVoucher(conn, {
  branchId,
  entryDate,
  receiptId,
  receiptNo,
  paymentMode,
  amountPaid,
  principalComponent,
  interestComponent,
  createdBy,
  narration
}) {
  const ledgers = await getLedgerMap(conn);
  const debitCode = paymentMode === 'CASH' ? '1001' : '1002';

  return postJournalEntry(conn, {
    voucherNo: `JE-${receiptNo}`,
    branchId,
    entryDate,
    sourceType: 'EMI_COLLECTION',
    sourceId: receiptId,
    narration,
    createdBy,
    lines: [
      { ledgerId: ledgers[debitCode], debit: amountPaid, credit: 0 },
      { ledgerId: ledgers['1201'], debit: 0, credit: principalComponent },
      { ledgerId: ledgers['4001'], debit: 0, credit: interestComponent }
    ]
  });
}

module.exports = {
  postJournalEntry,
  postLoanDisbursementVoucher,
  postEmiCollectionVoucher
};
