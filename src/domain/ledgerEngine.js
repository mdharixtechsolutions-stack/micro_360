/**
 * Pure Domain Ledger & Passbook Engine (Plain JS)
 * Normalizes passbook repayment ledgers, running balances, totals, and thermal receipt models.
 */
import { round2 } from './loanMath.js';

export function normalizePassbookEntry(entry = {}, idx = 0) {
  const principalPaid = round2(entry.principal_paid ?? entry.principal_amount ?? 0);
  const interestPaid = round2(entry.interest_paid ?? entry.interest_amount ?? 0);
  const partPrincipalPaid = round2(entry.part_principal_paid ?? 0);
  const savingsPaid = round2(entry.savings_paid ?? entry.savings_amount ?? 0);
  const penaltyPaid = round2(entry.penalty_paid ?? entry.penalty_amount ?? 0);
  const rawTotal = entry.total_paid ?? entry.paid_amount;
  const totalPaid = round2(
    rawTotal !== undefined && rawTotal !== null
      ? rawTotal
      : principalPaid + interestPaid + savingsPaid + penaltyPaid
  );
  const remPrin = round2(entry.remaining_principal_balance ?? entry.balance_after ?? 0);

  return {
    ...entry,
    sno: entry.sno || idx + 1,
    receipt_no: entry.receipt_no || '-',
    collection_date: entry.collection_date || '',
    due_installment_no: entry.due_installment_no || 1,
    payment_mode: entry.payment_mode || 'CASH',
    approval_status: entry.approval_status || 'APPROVED',
    is_settlement: Number(entry.is_settlement || 0) === 1,
    principal_paid: principalPaid,
    interest_paid: interestPaid,
    part_principal_paid: partPrincipalPaid,
    savings_paid: savingsPaid,
    penalty_paid: penaltyPaid,
    total_paid: totalPaid,
    remaining_principal_balance: remPrin,
    collected_by_name: entry.collected_by_name || entry.staff_name || '-'
  };
}

/**
 * Builds a complete chronological repayment ledger from backend passbook payload
 * or raw collections + installments arrays.
 */
export function buildPassbookLedger({ loan = null, ledger = [], collections = [], installments = [] } = {}) {
  const rawRows = Array.isArray(ledger) && ledger.length > 0
    ? ledger
    : (Array.isArray(collections) ? collections : []);

  const filtered = rawRows.filter((row) => String(row.approval_status || 'APPROVED').toUpperCase() !== 'REJECTED');
  const sorted = [...filtered].sort((a, b) => {
    const da = String(a.collection_date || '');
    const db = String(b.collection_date || '');
    if (da !== db) return da.localeCompare(db);
    return Number(a.id || 0) - Number(b.id || 0);
  });

  const isMonthly = String(loan?.interest_basis || '').toUpperCase() === 'MONTHLY';
  let runningPrincipal = loan ? round2(loan.principal_amount || 0) : null;

  return sorted.map((raw, idx) => {
    const norm = normalizePassbookEntry(raw, idx);

    let partPrincipal = norm.part_principal_paid;
    if (partPrincipal === 0 && norm.principal_paid > 0) {
      if (isMonthly || norm.is_settlement) {
        partPrincipal = norm.principal_paid;
      } else if (installments.length > 0) {
        const scheduled = installments.find((i) => Number(i.installment_no) === Number(norm.due_installment_no));
        const schedPrin = scheduled ? round2(scheduled.principal_due || 0) : 0;
        if (norm.principal_paid > schedPrin) {
          partPrincipal = round2(norm.principal_paid - schedPrin);
        }
      }
    }

    let computedRemaining = norm.remaining_principal_balance;
    if (runningPrincipal !== null) {
      if (norm.approval_status === 'APPROVED') {
        runningPrincipal = round2(Math.max(0, runningPrincipal - norm.principal_paid));
        computedRemaining = runningPrincipal;
      } else if (raw.remaining_principal_balance === undefined) {
        computedRemaining = round2(Math.max(0, runningPrincipal - norm.principal_paid));
      }
    }

    return {
      ...norm,
      sno: idx + 1,
      part_principal_paid: partPrincipal,
      remaining_principal_balance: computedRemaining
    };
  });
}

export function summarizePassbookTotals(ledger = [], loan = null) {
  const approvedOrAll = ledger.filter((r) => String(r.approval_status || 'APPROVED').toUpperCase() !== 'REJECTED');
  const approvedOnly = approvedOrAll.filter((r) => String(r.approval_status || 'APPROVED').toUpperCase() === 'APPROVED');
  const rowsForSum = approvedOnly.length > 0 ? approvedOnly : approvedOrAll;

  const totalPrincipalPaid = round2(rowsForSum.reduce((s, r) => s + Number(r.principal_paid || 0), 0));
  const totalInterestPaid = round2(rowsForSum.reduce((s, r) => s + Number(r.interest_paid || 0), 0));
  const totalPartPrincipalPaid = round2(rowsForSum.reduce((s, r) => s + Number(r.part_principal_paid || 0), 0));
  const totalSavingsPaid = round2(rowsForSum.reduce((s, r) => s + Number(r.savings_paid || 0), 0));
  const totalPenaltyPaid = round2(rowsForSum.reduce((s, r) => s + Number(r.penalty_paid || 0), 0));
  const totalCollected = round2(rowsForSum.reduce((s, r) => s + Number(r.total_paid || 0), 0));

  const remainingPrincipal = loan
    ? round2(loan.outstanding_principal ?? Math.max(0, Number(loan.principal_amount || 0) - totalPrincipalPaid))
    : 0;
  const remainingTotal = loan
    ? round2(Number(loan.outstanding_principal || 0) + Number(loan.outstanding_interest || 0))
    : 0;

  return {
    receiptsCount: approvedOrAll.length,
    approvedCount: approvedOnly.length,
    pendingCount: approvedOrAll.length - approvedOnly.length,
    totalPrincipalPaid,
    totalInterestPaid,
    totalPartPrincipalPaid,
    totalSavingsPaid,
    totalPenaltyPaid,
    totalCollected,
    remainingPrincipal,
    remainingTotal
  };
}

/**
 * Normalizes a receipt object alongside Company Profile & Receipt Settings
 * so 54mm & 80mm thermal receipts and reprints share one authoritative layout model.
 */
export function normalizeReceiptRecord(receipt, { company = null, receiptSettings = null, isReprint = false } = {}) {
  if (!receipt) return null;
  const c = company || {};
  const rs = receiptSettings || {};
  const prin = round2(receipt.principal_amount ?? receipt.principal_paid ?? 0);
  const intr = round2(receipt.interest_amount ?? receipt.interest_paid ?? 0);
  const sav = round2(receipt.savings_amount ?? receipt.savings_paid ?? 0);
  const pen = round2(receipt.penalty_amount ?? receipt.penalty_paid ?? 0);
  const paid = round2(receipt.paid_amount ?? receipt.total_paid ?? (prin + intr + sav));

  const reprintFlag = Boolean(isReprint || receipt.isReprint || Number(receipt.reprint_count || 0) > 0 && receipt._openedAsReprint);

  return {
    ...receipt,
    receiptNo: receipt.receipt_no || '-',
    collectionDate: receipt.collection_date || '',
    customerName: receipt.customer_name || '-',
    customerMobile: receipt.customer_mobile || '',
    loanNo: receipt.loan_no || '-',
    loanCategory: receipt.loan_category || '',
    groupName: receipt.group_name || '',
    installmentNo: receipt.due_installment_no || 1,
    paymentMode: receipt.payment_mode || 'CASH',
    paymentRef: receipt.payment_ref || '',
    approvalStatus: receipt.approval_status || 'APPROVED',
    isSettlement: Number(receipt.is_settlement || 0) === 1,
    principalPaid: prin,
    interestPaid: intr,
    savingsPaid: sav,
    penaltyPaid: pen,
    totalPaid: paid,
    grandTotalPaid: round2(paid + (Number(receipt.is_settlement || 0) === 1 ? 0 : pen)),
    balanceAfter: round2(receipt.balance_after ?? receipt.remaining_principal_balance ?? 0),
    staffName: receipt.staff_name || receipt.collected_by_name || 'Staff',
    reprintCount: Number(receipt.reprint_count || 0),
    isReprint: reprintFlag,
    companyHeader: {
      companyName: c.companyName || rs.headerTitle || 'Micro360 Microfinance ERP',
      tagline: rs.branchHeaderText || 'Official Loan Repayment Receipt',
      branchName: receipt.branch_name || 'Head Office Branch',
      branchAddress: receipt.branch_address || c.address || '',
      contact: receipt.branch_contact || c.phone || '',
      email: c.email || '',
      registrationNo: c.registrationNo || ''
    }
  };
}
