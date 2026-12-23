import express from 'express';
import { resolveCollectionDate } from '../../src/domain/collectionCalendar.js';
import { calculateFixedOverduePenalty } from '../../src/domain/penalty.js';
import db, { runInTransaction } from '../db.js';
import { requireAuth, requirePerm, buildScopeFilter, resolveEffectiveScope } from '../auth.js';
import { addInstallmentDate, calculateLoanSchedule, calculateOverduePenalty, round2 } from '../calc.js';
import { postJournalVoucher, getPaymentLedgerCode } from '../accounting.js';
import { generatePrefixedCode } from '../prefixes.js';
import { assertValidKycFields, logAudit } from '../audit.js';

const router = express.Router();

function getCollectionCalendar() {
  const settings = db.prepare('SELECT skip_sundays FROM collection_calendar_settings WHERE id = 1').get();
  const holidays = db.prepare('SELECT holiday_date, holiday_name FROM collection_holidays').all();
  return { skipSundays: settings ? Boolean(settings.skip_sundays) : true, holidays };
}

function collectionDateInfo(dueDate, calendar) {
  return resolveCollectionDate(dueDate, calendar);
}

function getLoanPenaltyDue(loanId, penaltyAmount, asOfDate) {
  const installments = db.prepare('SELECT due_date, paid_date, status, paid_penalty FROM loan_installments WHERE loan_id = ? AND due_date < ?').all(loanId, asOfDate);
  return calculateFixedOverduePenalty(installments, penaltyAmount, asOfDate);
}

// ============================================================================
// HELPER: DISBURSEMENT ACCOUNTING POSTING
// ============================================================================
function disburseLoanVoucher(tx, loan, customerName, staffId) {
  const payLedger = getPaymentLedgerCode(loan.disbursement_mode || 'CASH');
  const configuredNetDisbursement = loan.net_disbursement !== null && loan.net_disbursement !== undefined && loan.net_disbursement !== ''
    ? Number(loan.net_disbursement)
    : Number(loan.principal_amount || 0);
  const netDisb = round2(Math.max(0, configuredNetDisbursement));
  const procFee = round2(Math.max(0, Number(loan.processing_fee || 0)));
  const insFee = round2(Math.max(0, Number(loan.insurance_fee || 0)));
  const extraFee = round2(Math.max(0, Number(loan.extra_fee || 0)));
  const totalDeducted = round2(Math.max(0, Number(loan.principal_amount || 0) - netDisb));
  const isPreInterest = String(loan.interest_method || '').toUpperCase() === 'PRE';
  const upfrontInterest = isPreInterest ? round2(Math.max(0, totalDeducted - procFee - insFee - extraFee)) : 0;
  const processingAndDocCredit = round2(Math.max(0, totalDeducted - insFee - upfrontInterest));

  const lines = [
    { ledgerCode: '1201', debit: round2(loan.principal_amount), credit: 0 },
    { ledgerCode: payLedger, debit: 0, credit: netDisb }
  ];
  if (processingAndDocCredit > 0) lines.push({ ledgerCode: '4002', debit: 0, credit: processingAndDocCredit });
  if (insFee > 0) lines.push({ ledgerCode: '4005', debit: 0, credit: insFee });
  if (upfrontInterest > 0) lines.push({ ledgerCode: '4001', debit: 0, credit: upfrontInterest });

  postJournalVoucher(tx, {
    voucherNo: `JV-DIS-${loan.loan_no}`,
    entryDate: loan.disbursement_date || loan.loan_date,
    branchId: loan.branch_id,
    sourceType: 'LOAN_DISBURSEMENT',
    sourceId: loan.id,
    narration: `Loan Disbursement ${loan.loan_no} (${customerName}) · Sanctioned ₹${round2(loan.principal_amount)} | Net ₹${netDisb} | Fees ₹${totalDeducted}`,
    createdBy: staffId,
    lines
  });
}

function orderInstallmentsForTarget(unpaidRows, targetInstallmentNo = null) {
  const rows = Array.isArray(unpaidRows) ? unpaidRows : [];
  if (!targetInstallmentNo) return rows;
  const targetNum = Number(targetInstallmentNo);
  const targetRow = rows.find((r) => Number(r.installment_no) === targetNum);
  if (!targetRow) return rows;
  return [targetRow, ...rows.filter((r) => Number(r.installment_no) !== targetNum)];
}

function isSupervisor(user) {
  return ['SUPER_ADMIN', 'MANAGER'].includes(String(user?.role_code || '').toUpperCase());
}

const LOAN_STAGE_ORDER = [
  { key: 'SURVEY_DRAFT', label: 'Survey / Draft' },
  { key: 'GRT_KYC_CHECK', label: 'GRT / KYC Check' },
  { key: 'PENDING_APPROVAL', label: 'Pending Approval' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'DISBURSED', label: 'Disbursed' },
  { key: 'ACTIVE', label: 'Active' },
  { key: 'CLOSED', label: 'Closed' }
];

const DOC_TYPES = [
  ['CUSTOMER_PHOTO', 'Customer Photo'],
  ['ID_PROOF', 'ID Proof'],
  ['ADDRESS_PROOF', 'Address Proof'],
  ['BANK_PASSBOOK_ENACH', 'Bank Passbook / e-NACH'],
  ['NOMINEE_GUARANTOR_PROOF', 'Nominee / Guarantor Proof'],
  ['SIGNED_A4_APPLICATION', 'Signed A4 Application']
];

function appendLoanStageTx(tx, loanId, stageKey, remarks = '', user = null) {
  const normKey = String(stageKey || 'SURVEY_DRAFT').toUpperCase();
  const matched = LOAN_STAGE_ORDER.find((s) => s.key === normKey);
  const label = matched?.label || (normKey === 'REJECTED' ? 'Rejected' : normKey);
  const nowTs = new Date().toISOString().slice(0, 19).replace('T', ' ');
  tx.prepare(`
    INSERT INTO loan_stage_logs (loan_id, stage_key, stage_label, remarks, acted_by, acted_by_name, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    Number(loanId),
    normKey,
    label,
    String(remarks || ''),
    user?.id ? Number(user.id) : null,
    user?.full_name || 'System',
    nowTs
  );
}

function initLoanStagesAndDocsTx(tx, loan, customer, user, { isDisbursed = false, hasEnach = false } = {}) {
  appendLoanStageTx(tx, loan.id, 'SURVEY_DRAFT', 'Loan application initiated', user);
  appendLoanStageTx(tx, loan.id, 'GRT_KYC_CHECK', 'KYC & digital signatures verified', user);
  appendLoanStageTx(tx, loan.id, 'PENDING_APPROVAL', isDisbursed ? 'Auto-submitted for supervisor sanction' : 'Queued for manager sanction', user);
  if (isDisbursed) {
    appendLoanStageTx(tx, loan.id, 'APPROVED', 'Sanctioned by supervisor', user);
    appendLoanStageTx(tx, loan.id, 'DISBURSED', `Disbursed via ${loan.disbursement_mode || 'CASH'}`, user);
    appendLoanStageTx(tx, loan.id, 'ACTIVE', 'Repayment schedule activated', user);
  }

  const insDoc = tx.prepare(`
    INSERT OR IGNORE INTO loan_documents
      (loan_id, doc_type, doc_label, status, file_data, remarks, verified_by, verified_by_name, verified_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const nowTs = new Date().toISOString().slice(0, 19).replace('T', ' ');

  for (const [dType, dLabel] of DOC_TYPES) {
    let fData = '';
    let st = isDisbursed ? 'VERIFIED' : 'UPLOADED';
    if (dType === 'CUSTOMER_PHOTO') fData = customer?.photo_data || '';
    if (dType === 'ID_PROOF') fData = customer?.kyc_doc_data || '';
    if (dType === 'ADDRESS_PROOF') fData = customer?.kyc_doc_data || '';
    if (dType === 'NOMINEE_GUARANTOR_PROOF') {
      fData = customer?.nominee_photo_data || '';
      if (!customer?.nominee_name && !fData && !isDisbursed) st = 'PENDING';
    }
    if (dType === 'BANK_PASSBOOK_ENACH' && !hasEnach && !isDisbursed) st = 'PENDING';
    if (dType === 'SIGNED_A4_APPLICATION') {
      fData = loan?.customer_signature_data || customer?.signature_data || '';
      if (!fData && !isDisbursed) st = 'PENDING';
    }
    if (!fData && (dType === 'CUSTOMER_PHOTO' || dType === 'ID_PROOF') && !isDisbursed) {
      st = 'PENDING';
    }
    insDoc.run(
      loan.id,
      dType,
      dLabel,
      st,
      fData,
      st === 'VERIFIED' ? 'Verified on sanction' : (st === 'UPLOADED' ? 'Uploaded during loan entry' : 'Pending upload'),
      st === 'VERIFIED' ? (user?.id || null) : null,
      st === 'VERIFIED' ? (user?.full_name || 'Supervisor') : '',
      st === 'VERIFIED' ? nowTs : ''
    );
  }
}

function applyApprovedCollectionTx(tx, colRow, approverId, remarks = '') {
  const loan = tx.prepare('SELECT * FROM loans WHERE id = ?').get(Number(colRow.loan_id));
  if (!loan) throw new Error('Loan not found');
  if (loan.loan_status === 'CLOSED' || loan.loan_status === 'REJECTED') {
    throw new Error(`Loan ${loan.loan_no} is already closed or rejected`);
  }
  if (loan.approval_status !== 'APPROVED') {
    throw new Error(`Loan ${loan.loan_no} must be approved before applying collections`);
  }

  const cust = tx.prepare('SELECT * FROM customers WHERE id = ?').get(loan.customer_id);
  const cDate = colRow.collection_date || new Date().toISOString().slice(0, 10);

  const rawInstallments = tx.prepare(`
    SELECT * FROM loan_installments
    WHERE loan_id = ? AND status != 'PAID'
    ORDER BY installment_no ASC
  `).all(loan.id);
  const targetNo = colRow.target_installment_no || null;
  const installments = orderInstallmentsForTarget(rawInstallments, targetNo);

  let principalPaidTotal = 0;
  let interestPaidTotal = 0;
  let savingsPaidTotal = 0;
  const dueInstNo = installments[0]?.installment_no || loan.tenure;
  const firstDueAmt = installments[0] ? round2(installments[0].total_due - installments[0].paid_amount) : 0;

  let newOutPrin = loan.outstanding_principal;
  let newOutInt = loan.outstanding_interest;
  let newSavBal = loan.savings_balance || 0;
  let newLoanStatus = loan.loan_status;

  if (String(loan.interest_basis || '').toUpperCase() === 'MONTHLY') {
    const monthlyRate = Number(loan.monthly_interest_rate || 0);
    // Flat Monthly Interest on Original Sanctioned Principal until loan closure
    const currentMonthInterest = round2((loan.principal_amount * monthlyRate) / 100);
    const hasExplicitSplit = (Number(colRow.interest_amount || 0) > 0 || Number(colRow.principal_amount || 0) > 0)
      && Math.abs(round2(Number(colRow.interest_amount || 0) + Number(colRow.principal_amount || 0)) - round2(colRow.paid_amount)) <= 0.05;

    if (hasExplicitSplit) {
      interestPaidTotal = round2(Math.max(0, Number(colRow.interest_amount || 0)));
      principalPaidTotal = round2(Math.min(loan.outstanding_principal, Math.max(0, Number(colRow.principal_amount || 0))));
    } else {
      interestPaidTotal = round2(Math.min(Number(colRow.paid_amount || 0), currentMonthInterest));
      principalPaidTotal = round2(Math.min(loan.outstanding_principal, Math.max(0, round2(Number(colRow.paid_amount || 0) - interestPaidTotal))));
    }
    savingsPaidTotal = round2(Math.max(0, round2(Number(colRow.paid_amount || 0) - interestPaidTotal - principalPaidTotal)));

    newOutPrin = round2(Math.max(0, loan.outstanding_principal - principalPaidTotal));
    const nextMonthInterest = newOutPrin <= 0.01 ? 0 : round2((loan.principal_amount * monthlyRate) / 100);

    if (installments.length > 0) {
      const currentInst = installments[0];
      tx.prepare(`
        UPDATE loan_installments
        SET paid_principal = ?, paid_interest = ?, paid_savings = ?, paid_amount = ?, status = 'PAID', paid_date = ?
        WHERE id = ?
      `).run(
        round2((currentInst.paid_principal || 0) + principalPaidTotal),
        round2((currentInst.paid_interest || 0) + interestPaidTotal),
        round2((currentInst.paid_savings || 0) + savingsPaidTotal),
        round2((currentInst.paid_amount || 0) + principalPaidTotal + interestPaidTotal + savingsPaidTotal),
        cDate,
        currentInst.id
      );

      const remainingInsts = installments.slice(1);
      if (newOutPrin <= 0.01) {
        for (const rem of remainingInsts) {
          tx.prepare(`
            UPDATE loan_installments
            SET principal_due = 0, interest_due = 0, total_due = savings_due, status = 'PAID', paid_date = ?
            WHERE id = ?
          `).run(cDate, rem.id);
        }
      } else if (remainingInsts.length === 0) {
        const nextNo = Number(currentInst.installment_no || 0) + 1;
        const nextDue = addInstallmentDate(currentInst.due_date || cDate, 'MONTHLY', 1);
        const savDue = round2(loan.savings_per_term || 0);
        tx.prepare(`
          INSERT INTO loan_installments (loan_id, installment_no, due_date, principal_due, interest_due, savings_due, total_due)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(loan.id, nextNo, nextDue, newOutPrin, nextMonthInterest, savDue, round2(newOutPrin + nextMonthInterest + savDue));
      } else {
        remainingInsts.forEach((rem, idx) => {
          const isLast = idx === remainingInsts.length - 1;
          const nextPrin = isLast ? newOutPrin : 0;
          const nextSav = round2(rem.savings_due || 0);
          const nextTot = round2(nextPrin + nextMonthInterest + nextSav);
          tx.prepare(`
            UPDATE loan_installments
            SET principal_due = ?, interest_due = ?, total_due = ?
            WHERE id = ?
          `).run(nextPrin, nextMonthInterest, nextTot, rem.id);
        });
      }
    } else if (newOutPrin > 0.01) {
      const lastInst = tx.prepare('SELECT * FROM loan_installments WHERE loan_id = ? ORDER BY installment_no DESC LIMIT 1').get(loan.id);
      const nextNo = Number(lastInst?.installment_no || 0) + 1;
      const nextDue = addInstallmentDate(lastInst?.due_date || cDate, 'MONTHLY', 1);
      const savDue = round2(loan.savings_per_term || 0);
      tx.prepare(`
        INSERT INTO loan_installments (loan_id, installment_no, due_date, principal_due, interest_due, savings_due, total_due)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(loan.id, nextNo, nextDue, newOutPrin, nextMonthInterest, savDue, round2(newOutPrin + nextMonthInterest + savDue));
    }

    const remIntRow = tx.prepare(`
      SELECT COALESCE(SUM(MAX(0, interest_due - paid_interest)), 0) AS rem_int
      FROM loan_installments
      WHERE loan_id = ? AND status != 'PAID'
    `).get(loan.id);
    newOutInt = newOutPrin <= 0.01 ? 0 : round2(remIntRow?.rem_int ?? nextMonthInterest);
    newSavBal = round2((loan.savings_balance || 0) + savingsPaidTotal);
    newLoanStatus = newOutPrin <= 0.01 ? 'CLOSED' : 'ACTIVE';

    const nextInstallmentAmt = newOutPrin > 0.01 ? round2(nextMonthInterest + (loan.savings_per_term || 0)) : 0;
    tx.prepare(`
      UPDATE loans
      SET outstanding_principal = ?, outstanding_interest = ?, savings_balance = ?, installment_amount = ?, loan_status = ?
      WHERE id = ?
    `).run(newOutPrin, newOutInt, newSavBal, nextInstallmentAmt, newLoanStatus, loan.id);
  } else {
    let remaining = round2(colRow.paid_amount);
    const updInst = tx.prepare(`
      UPDATE loan_installments
      SET paid_principal = ?, paid_interest = ?, paid_savings = ?, paid_amount = ?, status = ?, paid_date = ?
      WHERE id = ?
    `);

    for (const inst of installments) {
      if (remaining <= 0) break;
      const instUnpaid = round2(inst.total_due - inst.paid_amount);
      const applyAmt = round2(Math.min(remaining, instUnpaid));

      const intUnpaid = round2(Math.max(0, inst.interest_due - inst.paid_interest));
      const intPart = round2(Math.min(applyAmt, intUnpaid));

      const savUnpaid = round2(Math.max(0, (inst.savings_due || 0) - (inst.paid_savings || 0)));
      const savPart = round2(Math.min(round2(applyAmt - intPart), savUnpaid));

      const prinPart = round2(applyAmt - intPart - savPart);

      const newPaidPrin = round2(inst.paid_principal + prinPart);
      const newPaidInt = round2(inst.paid_interest + intPart);
      const newPaidSav = round2((inst.paid_savings || 0) + savPart);
      const newPaidTotal = round2(inst.paid_amount + applyAmt);
      const newStatus = newPaidTotal >= round2(inst.total_due - 0.01) ? 'PAID' : 'PARTIAL';

      updInst.run(newPaidPrin, newPaidInt, newPaidSav, newPaidTotal, newStatus, newStatus === 'PAID' ? cDate : (inst.paid_date || cDate), inst.id);

      principalPaidTotal = round2(principalPaidTotal + prinPart);
      interestPaidTotal = round2(interestPaidTotal + intPart);
      savingsPaidTotal = round2(savingsPaidTotal + savPart);
      remaining = round2(remaining - applyAmt);
    }

    if (remaining > 0.01) {
      savingsPaidTotal = round2(savingsPaidTotal + remaining);
    }

    newOutPrin = round2(Math.max(0, loan.outstanding_principal - principalPaidTotal));
    newOutInt = round2(Math.max(0, loan.outstanding_interest - interestPaidTotal));
    newSavBal = round2((loan.savings_balance || 0) + savingsPaidTotal);
    newLoanStatus = newOutPrin <= 0.01 && newOutInt <= 0.01 ? 'CLOSED' : 'ACTIVE';

    tx.prepare(`
      UPDATE loans SET outstanding_principal = ?, outstanding_interest = ?, savings_balance = ?, loan_status = ?
      WHERE id = ?
    `).run(newOutPrin, newOutInt, newSavBal, newLoanStatus, loan.id);
  }

  let penaltyRemaining = round2(Math.max(0, Number(colRow.penalty_amount || 0)));
  if (penaltyRemaining > 0) {
    const overduePenaltyRows = tx.prepare(`
      SELECT * FROM loan_installments
      WHERE loan_id = ? AND due_date < ?
      ORDER BY due_date ASC, installment_no ASC
    `).all(loan.id, cDate);
    for (const inst of overduePenaltyRows) {
      if (penaltyRemaining <= 0.009) break;
      if (String(inst.status || '').toUpperCase() === 'PAID' && inst.paid_date && inst.paid_date <= inst.due_date) continue;
      const accrued = Math.max(0, Number(loan.penalty_amount || 0) - Number(inst.paid_penalty || 0));
      const applied = round2(Math.min(penaltyRemaining, accrued));
      if (applied <= 0) continue;
      tx.prepare('UPDATE loan_installments SET paid_penalty = ? WHERE id = ?')
        .run(round2(Number(inst.paid_penalty || 0) + applied), inst.id);
      penaltyRemaining = round2(penaltyRemaining - applied);
    }
  }

  if (newLoanStatus === 'CLOSED') {
    const approverStaff = approverId ? tx.prepare('SELECT id, full_name FROM staff WHERE id = ?').get(Number(approverId)) : null;
    appendLoanStageTx(tx, loan.id, 'CLOSED', 'Full principal and interest recovered; loan closed', approverStaff || { id: approverId, full_name: 'System' });
  }

  const advanceAmount = round2(Math.max(0, Number(colRow.paid_amount) - firstDueAmt));
  const nowIso = new Date().toISOString().slice(0, 19).replace('T', ' ');
  tx.prepare(`
    UPDATE collections
    SET due_installment_no = ?, principal_amount = ?, interest_amount = ?, savings_amount = ?,
        advance_amount = ?, balance_after = ?, approval_status = 'APPROVED',
        approved_by = ?, approved_at = ?, approval_remarks = ?
    WHERE id = ?
  `).run(
    dueInstNo, principalPaidTotal, interestPaidTotal, savingsPaidTotal,
    advanceAmount, round2(newOutPrin + newOutInt),
    approverId, nowIso, remarks || colRow.approval_remarks || '', colRow.id
  );

  const penaltyAmt = Number(colRow.penalty_amount || 0);
  const totalCashIn = round2(Number(colRow.paid_amount) + penaltyAmt);
  const payLedger = getPaymentLedgerCode(colRow.payment_mode || 'CASH');
  const lines = [{ ledgerCode: payLedger, debit: totalCashIn, credit: 0 }];
  if (principalPaidTotal > 0) lines.push({ ledgerCode: '1201', debit: 0, credit: principalPaidTotal });
  if (interestPaidTotal > 0) lines.push({ ledgerCode: '4001', debit: 0, credit: interestPaidTotal });
  if (savingsPaidTotal > 0) lines.push({ ledgerCode: '2101', debit: 0, credit: savingsPaidTotal });
  if (penaltyAmt > 0) lines.push({ ledgerCode: '4003', debit: 0, credit: round2(penaltyAmt) });

  postJournalVoucher(tx, {
    voucherNo: `JV-${colRow.receipt_no}`,
    entryDate: cDate,
    branchId: loan.branch_id,
    sourceType: 'COLLECTION',
    sourceId: colRow.id,
    narration: `EMI Receipt ${colRow.receipt_no} (${cust.full_name} · ${loan.loan_no})`,
    createdBy: approverId || colRow.collected_by,
    lines
  });

  return fetchEnrichedCollectionById(tx, colRow.id);
}

function fetchEnrichedCollectionById(txOrDb, collectionId) {
  return txOrDb.prepare(`
    SELECT col.*, l.loan_no, l.loan_category, l.installment_frequency, l.interest_basis,
           l.monthly_interest_rate, l.outstanding_principal, l.outstanding_interest,
           c.full_name AS customer_name, c.mobile AS customer_mobile, c.customer_code,
           b.branch_name, b.address AS branch_address, b.contact_number AS branch_contact,
           g.group_name, g.group_code, s.full_name AS staff_name
    FROM collections col
    JOIN loans l ON l.id = col.loan_id
    JOIN customers c ON c.id = col.customer_id
    JOIN branches b ON b.id = col.branch_id
    LEFT JOIN groups_master g ON g.id = col.group_id
    LEFT JOIN staff s ON s.id = col.collected_by
    WHERE col.id = ?
  `).get(Number(collectionId));
}

function normalizeIsoDateInput(dateStr) {
  const s = String(dateStr || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return new Date().toISOString().slice(0, 10);
}

function recordCollectionTx(tx, {
  loanId, paidAmount, interestPaid = null, principalPaid = null, penaltyAmount = 0, targetInstallmentNo = null,
  paymentMode = 'CASH', paymentRef = '', collectionDate, requestId, remarks = '', batchReceiptNo = '',
  staffId, approvalStatus = 'APPROVED', gpsLat = null, gpsLng = null, gpsCapturedAt = ''
}) {
  if (requestId) {
    const dup = tx.prepare('SELECT * FROM collections WHERE request_id = ?').get(String(requestId));
    if (dup) return dup;
  }

  const loan = tx.prepare('SELECT * FROM loans WHERE id = ?').get(Number(loanId));
  if (!loan) throw new Error('Loan not found');
  if (loan.loan_status === 'CLOSED' || loan.loan_status === 'REJECTED') {
    throw new Error(`Loan ${loan.loan_no} is already closed or rejected`);
  }
  if (loan.approval_status !== 'APPROVED') {
    throw new Error(`Loan ${loan.loan_no} is pending approval and cannot accept collections yet`);
  }

  const cDate = normalizeIsoDateInput(collectionDate);
  const receiptNo = generatePrefixedCode(tx, 'receipt', 'collections', 'receipt_no');

  const rawInstallments = tx.prepare(`
    SELECT * FROM loan_installments
    WHERE loan_id = ? AND status != 'PAID'
    ORDER BY installment_no ASC
  `).all(loan.id);
  const accruedPenalty = getLoanPenaltyDue(loan.id, loan.penalty_amount, cDate);
  if (Number(penaltyAmount || 0) > accruedPenalty + 0.01) {
    throw new Error(`Penalty exceeds the accrued overdue amount (${round2(accruedPenalty).toFixed(2)})`);
  }
  const installments = orderInstallmentsForTarget(rawInstallments, targetInstallmentNo);

  let pEst = 0;
  let iEst = 0;
  let sEst = 0;
  let effectivePaid = round2(paidAmount);
  const dueInstNo = installments[0]?.installment_no || loan.tenure;
  const firstDueAmt = installments[0] ? round2(installments[0].total_due - installments[0].paid_amount) : 0;

  if (String(loan.interest_basis || '').toUpperCase() === 'MONTHLY') {
    const monthlyRate = Number(loan.monthly_interest_rate || 0);
    const currentMonthInterest = round2((loan.principal_amount * monthlyRate) / 100);
    if (interestPaid !== null || principalPaid !== null) {
      iEst = round2(Math.max(0, Number(interestPaid ?? 0)));
      pEst = round2(Math.min(loan.outstanding_principal, Math.max(0, Number(principalPaid ?? 0))));
      effectivePaid = round2(iEst + pEst);
    } else {
      iEst = round2(Math.min(effectivePaid, currentMonthInterest));
      pEst = round2(Math.min(loan.outstanding_principal, Math.max(0, round2(effectivePaid - iEst))));
      effectivePaid = round2(iEst + pEst);
    }
    if (effectivePaid <= 0) {
      throw new Error('Collection amount must be positive');
    }
  } else {
    let remaining = round2(paidAmount);
    for (const inst of installments) {
      if (remaining <= 0) break;
      const instUnpaid = round2(inst.total_due - inst.paid_amount);
      const applyAmt = round2(Math.min(remaining, instUnpaid));
      const intUnpaid = round2(Math.max(0, inst.interest_due - inst.paid_interest));
      const intPart = round2(Math.min(applyAmt, intUnpaid));
      const savUnpaid = round2(Math.max(0, (inst.savings_due || 0) - (inst.paid_savings || 0)));
      const savPart = round2(Math.min(round2(applyAmt - intPart), savUnpaid));
      const prinPart = round2(applyAmt - intPart - savPart);
      pEst = round2(pEst + prinPart);
      iEst = round2(iEst + intPart);
      sEst = round2(sEst + savPart);
      remaining = round2(remaining - applyAmt);
    }
    if (remaining > 0.01) sEst = round2(sEst + remaining);
  }

  const advanceEst = round2(Math.max(0, effectivePaid - firstDueAmt));
  const estBalanceAfter = round2(Math.max(0, loan.outstanding_principal - pEst) + Math.max(0, loan.outstanding_interest - iEst));

  const isPending = approvalStatus === 'PENDING';
  const colRes = tx.prepare(`
    INSERT INTO collections
      (receipt_no, batch_receipt_no, request_id, loan_id, customer_id, group_id, branch_id, collected_by,
       collection_date, due_installment_no, target_installment_no, paid_amount, principal_amount, interest_amount, savings_amount,
       penalty_amount, advance_amount, balance_after, payment_mode, payment_ref, approval_status, remarks,
       gps_lat, gps_lng, gps_captured_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    receiptNo, batchReceiptNo, requestId || null, loan.id, loan.customer_id, loan.group_id || null,
    loan.branch_id, staffId, cDate, dueInstNo, targetInstallmentNo ? Number(targetInstallmentNo) : null,
    effectivePaid, pEst, iEst, sEst, round2(penaltyAmount),
    advanceEst, estBalanceAfter, paymentMode, paymentRef, isPending ? 'PENDING' : 'APPROVED', remarks,
    gpsLat !== null && gpsLat !== '' ? Number(gpsLat) : null,
    gpsLng !== null && gpsLng !== '' ? Number(gpsLng) : null,
    String(gpsCapturedAt || '')
  );

  const inserted = tx.prepare('SELECT * FROM collections WHERE id = ?').get(colRes.lastInsertRowid);
  if (isPending) {
    return fetchEnrichedCollectionById(tx, inserted.id);
  }

  return applyApprovedCollectionTx(tx, inserted, staffId, remarks);
}

// ============================================================================
// 1. LOAN ENTRY MODULE (List, View, Edit, Delete, Group & Individual Creation)
// ============================================================================
router.get('/loans/next-id', requireAuth, (req, res) => {
  const category = String(req.query.category || 'INDIVIDUAL').toUpperCase();
  const typeKey = category === 'GROUP' ? 'groupLoan' : 'individualLoan';
  res.json({ loanNo: generatePrefixedCode(db, typeKey, 'loans', 'loan_no') });
});

router.get('/loans/next-batch-id', requireAuth, (_req, res) => {
  res.json({ voucherNo: generatePrefixedCode(db, 'voucher', 'group_loan_batches', 'voucher_no') });
});

router.get('/loans', requireAuth, (req, res) => {
  const { category = '', branchId = '', groupId = '', status = '', frequency = '', interestBasis = '', q = '' } = req.query;
  const scope = buildScopeFilter(req.user, {
    branchCol: 'l.branch_id',
    ownerCols: ['l.staff_id', 'l.created_by'],
    requestedBranchId: branchId
  });
  let sql = `
    SELECT l.*, c.full_name AS customer_name, c.mobile AS customer_mobile, c.customer_code,
           c.dob AS customer_dob, c.blood_relation AS customer_blood_relation, c.gender AS customer_gender, c.occupation AS customer_occupation,
           c.aadhaar_no AS customer_aadhaar, c.pan_no AS customer_pan, c.kyc_status AS customer_kyc_status,
           c.photo_data AS customer_photo_data, c.kyc_doc_data AS customer_kyc_doc_data,
           c.thumb_data AS profile_thumb_data, c.signature_data AS profile_signature_data, c.nominee_signature_data AS profile_nominee_signature_data,
           c.nominee_name, c.nominee_relation, c.nominee_age, c.nominee_dob, c.nominee_mobile, c.nominee_id_ref, c.nominee_address, c.nominee_photo_data,
           c.guarantor_name, c.guarantor_relation, c.guarantor_mobile, c.guarantor_address, c.address AS customer_address,
           b.branch_name, loc.location_name, g.group_name, g.group_code, g.grt_stage, g.grt_special_flow,
           glb.voucher_no AS batch_voucher_no,
           COALESCE(s.scheme_name, 'Direct / Custom Loan') AS scheme_name,
           COALESCE(s.scheme_code, '') AS scheme_code,
           COALESCE(s.late_penalty_pct, 2.0) AS late_penalty_pct,
           COALESCE(s.preclosure_charge_pct, 2.0) AS preclosure_charge_pct,
           COALESCE(NULLIF((SELECT COUNT(*) FROM loan_installments li WHERE li.loan_id = l.id), 0), l.tenure) AS due_count_total,
           CASE
             WHEN l.approval_status != 'APPROVED' THEN 0
             ELSE COALESCE((
               SELECT COUNT(*) FROM loan_installments li
               WHERE li.loan_id = l.id
                 AND (UPPER(li.status) = 'PAID' OR (li.total_due > 0 AND ROUND(li.paid_amount, 2) >= ROUND(li.total_due - 0.01, 2)))
             ), 0)
           END AS due_count_paid,
           CASE
             WHEN l.approval_status != 'APPROVED' THEN 0
             WHEN EXISTS (SELECT 1 FROM collections col WHERE col.loan_id = l.id AND col.approval_status = 'APPROVED')
               THEN ROUND(COALESCE((SELECT SUM(col.paid_amount) FROM collections col WHERE col.loan_id = l.id AND col.approval_status = 'APPROVED'), 0), 2)
             ELSE ROUND(COALESCE((SELECT SUM(li.paid_amount) FROM loan_installments li WHERE li.loan_id = l.id), 0), 2)
           END AS paid_due,
           CASE
             WHEN l.loan_status IN ('CLOSED', 'REJECTED') THEN 0
             WHEN l.approval_status != 'APPROVED' THEN ROUND(COALESCE((SELECT SUM(li.total_due) FROM loan_installments li WHERE li.loan_id = l.id), l.total_repayable), 2)
             WHEN UPPER(COALESCE(l.interest_basis, 'ANNUAL')) = 'MONTHLY' THEN ROUND(COALESCE(
               (SELECT SUM(MAX(0, li.total_due - li.paid_amount)) FROM loan_installments li WHERE li.loan_id = l.id),
               l.outstanding_principal + l.outstanding_interest
             ), 2)
             ELSE ROUND(MAX(0, COALESCE((SELECT SUM(li.total_due) FROM loan_installments li WHERE li.loan_id = l.id), l.total_repayable) - (
               CASE
                 WHEN EXISTS (SELECT 1 FROM collections col WHERE col.loan_id = l.id AND col.approval_status = 'APPROVED')
                   THEN COALESCE((SELECT SUM(col.paid_amount) FROM collections col WHERE col.loan_id = l.id AND col.approval_status = 'APPROVED'), 0)
                 ELSE COALESCE((SELECT SUM(li.paid_amount) FROM loan_installments li WHERE li.loan_id = l.id), 0)
               END
             )), 2)
           END AS non_paid_due,
           CASE
             WHEN UPPER(COALESCE(l.interest_basis, 'ANNUAL')) = 'MONTHLY' THEN ROUND(
               CASE
                 WHEN l.approval_status != 'APPROVED' THEN 0
                 WHEN EXISTS (SELECT 1 FROM collections col WHERE col.loan_id = l.id AND col.approval_status = 'APPROVED')
                   THEN COALESCE((SELECT SUM(col.paid_amount) FROM collections col WHERE col.loan_id = l.id AND col.approval_status = 'APPROVED'), 0)
                 ELSE COALESCE((SELECT SUM(li.paid_amount) FROM loan_installments li WHERE li.loan_id = l.id), 0)
               END +
               CASE
                 WHEN l.loan_status IN ('CLOSED', 'REJECTED') THEN 0
                 ELSE COALESCE((SELECT SUM(MAX(0, li.total_due - li.paid_amount)) FROM loan_installments li WHERE li.loan_id = l.id), l.outstanding_principal + l.outstanding_interest)
               END,
               2
             )
             ELSE ROUND(COALESCE(
               (SELECT SUM(li.total_due) FROM loan_installments li WHERE li.loan_id = l.id),
               l.total_repayable
             ), 2)
           END AS total_due,
           st.full_name AS staff_name, st.employee_code AS staff_code,
           pl.loan_no AS parent_loan_no,
           mnd.mandate_code, mnd.mandate_status, mnd.umrn,
           mnd.bank_name AS mandate_bank_name, mnd.account_no AS mandate_account_no,
           mnd.ifsc_code AS mandate_ifsc_code, mnd.account_type AS mandate_account_type,
           mnd.max_debit_limit AS mandate_max_debit_limit,
           COALESCE(
             (SELECT lsl.stage_key FROM loan_stage_logs lsl WHERE lsl.loan_id = l.id ORDER BY lsl.id DESC LIMIT 1),
             CASE
               WHEN l.loan_status = 'CLOSED' THEN 'CLOSED'
               WHEN l.approval_status = 'REJECTED' THEN 'REJECTED'
               WHEN l.disbursement_status = 'DISBURSED' THEN 'ACTIVE'
               WHEN l.approval_status = 'APPROVED' THEN 'APPROVED'
               ELSE 'PENDING_APPROVAL'
             END
           ) AS stage_status
    FROM loans l
    JOIN customers c ON c.id = l.customer_id
    JOIN branches b ON b.id = l.branch_id
    LEFT JOIN locations loc ON loc.id = l.location_id
    LEFT JOIN schemes s ON s.id = l.scheme_id
    LEFT JOIN groups_master g ON g.id = l.group_id
    LEFT JOIN group_loan_batches glb ON glb.id = l.batch_id
    LEFT JOIN staff st ON st.id = l.staff_id
    LEFT JOIN loans pl ON pl.id = l.parent_loan_id
    LEFT JOIN enach_mandates mnd ON mnd.loan_id = l.id
    WHERE 1=1 ${scope.sql}
  `;
  const params = [...scope.params];
  if (category) { sql += ' AND l.loan_category = ?'; params.push(category); }
  if (groupId) { sql += ' AND l.group_id = ?'; params.push(Number(groupId)); }
  if (status) { sql += ' AND l.loan_status = ?'; params.push(status); }
  if (frequency) { sql += ' AND l.installment_frequency = ?'; params.push(frequency); }
  if (interestBasis) { sql += ' AND l.interest_basis = ?'; params.push(String(interestBasis).toUpperCase()); }
  if (q) {
    sql += ' AND (l.loan_no LIKE ? OR c.full_name LIKE ? OR c.mobile LIKE ? OR c.customer_code LIKE ?)';
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  sql += ' ORDER BY l.id DESC';
  res.json(db.prepare(sql).all(...params));
});

router.get('/loans/:id/installments', requireAuth, (req, res) => {
  res.json(db.prepare('SELECT * FROM loan_installments WHERE loan_id = ? ORDER BY installment_no ASC').all(req.params.id));
});

// ============================================================================
// 1A. PASSBOOK / REPAYMENT CARD + STAGE TRACKER + KYC DOCUMENT CHECKLIST
// ============================================================================
function getCompanyProfile() {
  const row = db.prepare("SELECT setting_value FROM app_settings WHERE setting_key = 'company_profile'").get();
  if (!row) return { companyName: 'Micro360 Microfinance ERP', gstNo: '', address: '' };
  try {
    return JSON.parse(row.setting_value);
  } catch {
    return { companyName: 'Micro360 Microfinance ERP' };
  }
}

function buildPassbookPayload(loan) {
  const company = getCompanyProfile();
  const installments = db.prepare('SELECT * FROM loan_installments WHERE loan_id = ? ORDER BY installment_no ASC').all(loan.id);
  const collections = db.prepare(`
    SELECT col.*, st.full_name AS collected_by_name
    FROM collections col
    LEFT JOIN staff st ON st.id = col.collected_by
    WHERE col.loan_id = ? AND col.approval_status != 'REJECTED'
    ORDER BY col.collection_date ASC, col.id ASC
  `).all(loan.id);

  let runningPrin = round2(loan.principal_amount);
  const ledger = collections.map((col, idx) => {
    const prinPaid = round2(col.principal_amount || 0);
    const intPaid = round2(col.interest_amount || 0);
    const savPaid = round2(col.savings_amount || 0);
    const penPaid = round2(col.penalty_amount || 0);
    const totalPaid = round2(col.paid_amount || 0);

    let partPrincipal = 0;
    if (String(loan.interest_basis || '').toUpperCase() === 'MONTHLY' || Number(col.is_settlement || 0) === 1) {
      partPrincipal = prinPaid;
    } else {
      const scheduledInst = installments.find((i) => Number(i.installment_no) === Number(col.due_installment_no));
      const scheduledPrin = scheduledInst ? round2(scheduledInst.principal_due || 0) : 0;
      partPrincipal = prinPaid > scheduledPrin ? round2(prinPaid - scheduledPrin) : 0;
    }
    if (col.approval_status === 'APPROVED') {
      runningPrin = round2(Math.max(0, runningPrin - prinPaid));
    }
    const displayRemainingPrin = col.approval_status === 'APPROVED'
      ? runningPrin
      : round2(Math.max(0, runningPrin - prinPaid));

    return {
      sno: idx + 1,
      id: col.id,
      receipt_no: col.receipt_no,
      collection_date: col.collection_date,
      due_installment_no: col.due_installment_no,
      payment_mode: col.payment_mode,
      payment_ref: col.payment_ref || '',
      approval_status: col.approval_status,
      is_settlement: Number(col.is_settlement || 0),
      reprint_count: Number(col.reprint_count || 0),
      remarks: col.remarks || '',
      principal_paid: prinPaid,
      interest_paid: intPaid,
      part_principal_paid: partPrincipal,
      savings_paid: savPaid,
      penalty_paid: penPaid,
      total_paid: totalPaid,
      principal_amount: prinPaid,
      interest_amount: intPaid,
      savings_amount: savPaid,
      penalty_amount: penPaid,
      paid_amount: totalPaid,
      remaining_principal_balance: displayRemainingPrin,
      collected_by_name: col.collected_by_name || '-'
    };
  });

  const stages = db.prepare('SELECT * FROM loan_stage_logs WHERE loan_id = ? ORDER BY id ASC').all(loan.id);
  const documents = db.prepare('SELECT * FROM loan_documents WHERE loan_id = ? ORDER BY id ASC').all(loan.id);
  const isMonthly = String(loan.interest_basis || '').toUpperCase() === 'MONTHLY';

  return {
    company,
    loan: {
      ...loan,
      collection_type_label: isMonthly ? 'Monthly Interest (Flat)' : loan.installment_frequency,
      interest_rate_display: isMonthly ? `${loan.monthly_interest_rate}% / mo (Flat)` : `${loan.interest_rate}% p.a. (${loan.interest_type})`
    },
    installments,
    ledger,
    stages,
    documents
  };
}

router.get('/loans/:id/passbook', requireAuth, (req, res) => {
  const scope = buildScopeFilter(req.user, {
    branchCol: 'l.branch_id',
    ownerCols: ['l.staff_id', 'l.created_by']
  });
  const loan = db.prepare(`
    SELECT l.*, c.full_name AS customer_name, c.mobile AS customer_mobile, c.customer_code,
           c.address AS customer_address, c.photo_data AS customer_photo_data, c.aadhaar_no AS customer_aadhaar,
           b.branch_name, b.address AS branch_address, b.contact_number AS branch_contact,
           g.group_name, g.group_code, COALESCE(s.scheme_name, 'Direct / Custom Loan') AS scheme_name,
           st.full_name AS staff_name
    FROM loans l
    JOIN customers c ON c.id = l.customer_id
    JOIN branches b ON b.id = l.branch_id
    LEFT JOIN groups_master g ON g.id = l.group_id
    LEFT JOIN schemes s ON s.id = l.scheme_id
    LEFT JOIN staff st ON st.id = l.staff_id
    WHERE l.id = ? ${scope.sql}
  `).get(req.params.id, ...scope.params);
  if (!loan) return res.status(404).json({ error: 'Loan not found or access denied' });
  res.json(buildPassbookPayload(loan));
});

router.get('/customers/:id/passbook', requireAuth, (req, res) => {
  const scope = buildScopeFilter(req.user, {
    branchCol: 'l.branch_id',
    ownerCols: ['l.staff_id', 'l.created_by']
  });
  const customer = db.prepare(`
    SELECT c.*, b.branch_name, b.address AS branch_address, b.contact_number AS branch_contact,
           g.group_name, g.group_code
    FROM customers c
    LEFT JOIN branches b ON b.id = c.branch_id
    LEFT JOIN groups_master g ON g.id = c.group_id
    WHERE c.id = ?
  `).get(req.params.id);
  if (!customer) return res.status(404).json({ error: 'Customer not found' });

  const loans = db.prepare(`
    SELECT l.*, c.full_name AS customer_name, c.mobile AS customer_mobile, c.customer_code,
           c.address AS customer_address, c.photo_data AS customer_photo_data, c.aadhaar_no AS customer_aadhaar,
           b.branch_name, b.address AS branch_address, b.contact_number AS branch_contact,
           g.group_name, g.group_code, COALESCE(s.scheme_name, 'Direct / Custom Loan') AS scheme_name,
           st.full_name AS staff_name
    FROM loans l
    JOIN customers c ON c.id = l.customer_id
    JOIN branches b ON b.id = l.branch_id
    LEFT JOIN groups_master g ON g.id = l.group_id
    LEFT JOIN schemes s ON s.id = l.scheme_id
    LEFT JOIN staff st ON st.id = l.staff_id
    WHERE l.customer_id = ? ${scope.sql}
    ORDER BY l.id DESC
  `).all(req.params.id, ...scope.params);

  const selectedLoanId = req.query.loanId ? Number(req.query.loanId) : (loans[0]?.id || null);
  const activeLoan = loans.find((l) => Number(l.id) === Number(selectedLoanId)) || loans[0] || null;
  const passbook = activeLoan ? buildPassbookPayload(activeLoan) : null;

  res.json({
    company: getCompanyProfile(),
    customer,
    loans: loans.map((l) => ({
      id: l.id,
      loan_no: l.loan_no,
      loan_category: l.loan_category,
      principal_amount: l.principal_amount,
      outstanding_principal: l.outstanding_principal,
      loan_status: l.loan_status,
      loan_date: l.loan_date,
      collection_type_label: String(l.interest_basis || '').toUpperCase() === 'MONTHLY' ? 'Monthly Interest (Flat)' : l.installment_frequency
    })),
    passbook
  });
});

router.get('/loans/:id/stages-docs', requireAuth, (req, res) => {
  const loan = db.prepare(`
    SELECT l.id, l.loan_no, l.loan_category, l.loan_status, l.approval_status, l.disbursement_status,
           l.customer_id, c.full_name AS customer_name, c.customer_code, c.photo_data, c.kyc_doc_data,
           c.nominee_photo_data, l.customer_signature_data, l.customer_thumb_data, l.nominee_signature_data,
           COALESCE(
             (SELECT lsl.stage_key FROM loan_stage_logs lsl WHERE lsl.loan_id = l.id ORDER BY lsl.id DESC LIMIT 1),
             CASE
               WHEN l.loan_status = 'CLOSED' THEN 'CLOSED'
               WHEN l.approval_status = 'REJECTED' THEN 'REJECTED'
               WHEN l.disbursement_status = 'DISBURSED' THEN 'ACTIVE'
               WHEN l.approval_status = 'APPROVED' THEN 'APPROVED'
               ELSE 'PENDING_APPROVAL'
             END
           ) AS stage_status
    FROM loans l
    JOIN customers c ON c.id = l.customer_id
    WHERE l.id = ?
  `).get(req.params.id);
  if (!loan) return res.status(404).json({ error: 'Loan not found' });

  const stages = db.prepare('SELECT * FROM loan_stage_logs WHERE loan_id = ? ORDER BY id ASC').all(loan.id);
  let documents = db.prepare('SELECT * FROM loan_documents WHERE loan_id = ? ORDER BY id ASC').all(loan.id);
  if (documents.length === 0) {
    runInTransaction((tx) => {
      initLoanStagesAndDocsTx(tx, loan, loan, req.user, {
        isDisbursed: loan.approval_status === 'APPROVED',
        hasEnach: false
      });
    });
    documents = db.prepare('SELECT * FROM loan_documents WHERE loan_id = ? ORDER BY id ASC').all(loan.id);
  }
  res.json({
    loan,
    stageSteps: LOAN_STAGE_ORDER,
    stages,
    documents
  });
});

router.post('/loans/:id/stages', requireAuth, (req, res) => {
  try {
    const { stageKey, remarks = '' } = req.body || {};
    const valid = LOAN_STAGE_ORDER.map((s) => s.key).concat(['REJECTED']);
    const norm = String(stageKey || '').toUpperCase();
    if (!valid.includes(norm)) {
      return res.status(400).json({ error: 'Invalid loan lifecycle stage' });
    }
    const loan = db.prepare('SELECT id, loan_no, branch_id FROM loans WHERE id = ?').get(req.params.id);
    if (!loan) return res.status(404).json({ error: 'Loan not found' });

    runInTransaction((tx) => {
      appendLoanStageTx(tx, loan.id, norm, remarks, req.user);
      logAudit(tx, {
        actorId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role_code,
        branchId: loan.branch_id,
        moduleKey: 'entry',
        actionType: 'UPDATE',
        entityType: 'LOAN_STAGE',
        entityId: loan.loan_no,
        summary: `Updated loan ${loan.loan_no} stage tracker to ${norm}`
      });
    });
    res.json({ ok: true, stages: db.prepare('SELECT * FROM loan_stage_logs WHERE loan_id = ? ORDER BY id ASC').all(loan.id) });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/loans/:id/documents', requireAuth, (req, res) => {
  try {
    const { docType, docLabel = '', status = 'UPLOADED', fileData, remarks = '' } = req.body || {};
    const normStatus = String(status || 'UPLOADED').toUpperCase();
    if (!['PENDING', 'UPLOADED', 'VERIFIED', 'REJECTED'].includes(normStatus)) {
      return res.status(400).json({ error: 'Status must be PENDING, UPLOADED, VERIFIED, or REJECTED' });
    }
    if ((normStatus === 'VERIFIED' || normStatus === 'REJECTED') && !isSupervisor(req.user) && !req.permissions?.entry?.edit) {
      return res.status(403).json({ error: 'Insufficient permission to verify or reject documents' });
    }
    const loan = db.prepare('SELECT id, loan_no, branch_id FROM loans WHERE id = ?').get(req.params.id);
    if (!loan) return res.status(404).json({ error: 'Loan not found' });

    const matchedLabel = DOC_TYPES.find((d) => d[0] === docType)?.[1] || docLabel || docType;
    const nowTs = new Date().toISOString().slice(0, 19).replace('T', ' ');

    runInTransaction((tx) => {
      const existing = tx.prepare('SELECT * FROM loan_documents WHERE loan_id = ? AND doc_type = ?').get(loan.id, String(docType));
      const nextFileData = fileData !== undefined ? String(fileData || '') : (existing?.file_data || '');
      const isVer = normStatus === 'VERIFIED' || normStatus === 'REJECTED';

      tx.prepare(`
        INSERT INTO loan_documents
          (loan_id, doc_type, doc_label, status, file_data, remarks, verified_by, verified_by_name, verified_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(loan_id, doc_type) DO UPDATE SET
          doc_label = excluded.doc_label,
          status = excluded.status,
          file_data = CASE WHEN excluded.file_data != '' THEN excluded.file_data ELSE loan_documents.file_data END,
          remarks = excluded.remarks,
          verified_by = excluded.verified_by,
          verified_by_name = excluded.verified_by_name,
          verified_at = excluded.verified_at,
          updated_at = excluded.updated_at
      `).run(
        loan.id,
        String(docType),
        matchedLabel,
        normStatus,
        nextFileData,
        String(remarks || ''),
        isVer ? req.user.id : (existing?.verified_by || null),
        isVer ? req.user.full_name : (existing?.verified_by_name || ''),
        isVer ? nowTs : (existing?.verified_at || ''),
        nowTs
      );

      logAudit(tx, {
        actorId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role_code,
        branchId: loan.branch_id,
        moduleKey: 'entry',
        actionType: 'UPDATE',
        entityType: 'LOAN_DOCUMENT',
        entityId: loan.loan_no,
        summary: `Updated document ${matchedLabel} (${normStatus}) for ${loan.loan_no}`
      });
    });

    res.json({
      ok: true,
      documents: db.prepare('SELECT * FROM loan_documents WHERE loan_id = ? ORDER BY id ASC').all(loan.id)
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

function updateCustomerNomineeIfProvided(tx, customerId, nominee) {
  if (!customerId || !nominee || typeof nominee !== 'object') return;
  const hasAny = [
    nominee.nomineeName, nominee.nomineeRelation, nominee.nomineeAge, nominee.nomineeDob,
    nominee.nomineeMobile, nominee.nomineeIdRef, nominee.nomineeAddress, nominee.nomineePhotoData,
    nominee.nomineeSignatureData, nominee.signatureData, nominee.thumbData,
    nominee.dob, nominee.photoData, nominee.kycDocData
  ].some((v) => String(v || '').trim() !== '');
  if (!hasAny) return;

  if (nominee.nomineeMobile || nominee.nomineeIdRef) {
    assertValidKycFields({
      mobile: nominee.nomineeMobile,
      mobileRequired: false,
      aadhaar: nominee.nomineeIdRef && /^\d[\d\s]{10,14}$/.test(String(nominee.nomineeIdRef).trim()) ? nominee.nomineeIdRef : '',
      aadhaarRequired: false,
      label: 'Nominee'
    });
  }

  const existing = tx.prepare('SELECT * FROM customers WHERE id = ?').get(Number(customerId));
  if (!existing) return;

  tx.prepare(`
    UPDATE customers
    SET dob = ?, photo_data = ?, kyc_doc_data = ?, thumb_data = ?, signature_data = ?,
        nominee_name = ?, nominee_relation = ?, nominee_age = ?, nominee_dob = ?,
        nominee_mobile = ?, nominee_id_ref = ?, nominee_address = ?, nominee_photo_data = ?, nominee_signature_data = ?
    WHERE id = ?
  `).run(
    nominee.dob || existing.dob || '',
    nominee.photoData || existing.photo_data || '',
    nominee.kycDocData || existing.kyc_doc_data || '',
    nominee.thumbData || existing.thumb_data || '',
    nominee.signatureData || existing.signature_data || '',
    nominee.nomineeName ?? existing.nominee_name ?? '',
    nominee.nomineeRelation ?? existing.nominee_relation ?? '',
    nominee.nomineeAge ?? existing.nominee_age ?? '',
    nominee.nomineeDob ?? existing.nominee_dob ?? '',
    nominee.nomineeMobile ?? existing.nominee_mobile ?? '',
    nominee.nomineeIdRef ?? existing.nominee_id_ref ?? '',
    nominee.nomineeAddress ?? existing.nominee_address ?? '',
    nominee.nomineePhotoData || existing.nominee_photo_data || '',
    nominee.nomineeSignatureData || existing.nominee_signature_data || '',
    Number(customerId)
  );
}

function createCustomerInsideTx(tx, newCust, loanType, branchId, locationId, groupId) {
  if (!newCust?.fullName || !newCust?.mobile || !newCust?.address) {
    throw new Error('New customer name, mobile, and address are required');
  }
  if (newCust.dob) {
    const dob = String(newCust.dob).trim();
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(dob) ? new Date(`${dob}T00:00:00.000Z`) : null;
    if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== dob || dob > new Date().toISOString().slice(0, 10)) {
      throw new Error('Date of birth must be a valid date and cannot be in the future');
    }
  }
  assertValidKycFields({
    mobile: newCust.mobile,
    mobileRequired: true,
    aadhaar: newCust.aadhaarNo,
    aadhaarRequired: false,
    pan: newCust.panNo,
    panRequired: false,
    label: 'Customer'
  });
  if (newCust.nomineeMobile || newCust.nomineeIdRef) {
    assertValidKycFields({
      mobile: newCust.nomineeMobile,
      mobileRequired: false,
      aadhaar: newCust.nomineeIdRef && /^\d[\d\s]{10,14}$/.test(String(newCust.nomineeIdRef).trim()) ? newCust.nomineeIdRef : '',
      aadhaarRequired: false,
      label: 'Nominee'
    });
  }

  const byCode = newCust.customerCode
    ? tx.prepare('SELECT id FROM customers WHERE UPPER(customer_code) = UPPER(?)').get(newCust.customerCode.trim())
    : null;
  if (byCode) {
    updateCustomerNomineeIfProvided(tx, byCode.id, newCust);
    return byCode.id;
  }
  const existing = tx.prepare('SELECT id FROM customers WHERE mobile = ?').get(newCust.mobile.trim());
  if (existing) {
    updateCustomerNomineeIfProvided(tx, existing.id, newCust);
    return existing.id;
  }

  const code = (newCust.customerCode && newCust.customerCode.trim()) || generatePrefixedCode(tx, 'customer', 'customers', 'customer_code');
  const ins = tx.prepare(`
    INSERT INTO customers
      (customer_code, loan_type, branch_id, location_id, group_id, full_name, mobile, address, dob, gender, occupation,
       aadhaar_no, pan_no, id_proof_type, id_proof_number, photo_data, kyc_doc_data, thumb_data, signature_data, kyc_status,
       nominee_name, nominee_relation, nominee_age, nominee_dob, nominee_mobile, nominee_id_ref, nominee_address, nominee_photo_data, nominee_signature_data,
       guarantor_name, guarantor_mobile, blood_relation, gps_lat, gps_lng, location_address, gps_captured_at, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')
  `).run(
    code, loanType, branchId ? Number(branchId) : null, locationId ? Number(locationId) : null, groupId ? Number(groupId) : null,
    newCust.fullName.trim(), newCust.mobile.trim(), newCust.address.trim(),
    newCust.dob || '', newCust.gender || 'FEMALE', newCust.occupation || '',
    newCust.aadhaarNo || '', (newCust.panNo || '').toUpperCase(),
    'Aadhaar', newCust.aadhaarNo || '', newCust.photoData || '', newCust.kycDocData || '',
    newCust.thumbData || '', newCust.signatureData || '', 'VERIFIED',
    newCust.nomineeName || '', newCust.nomineeRelation || '', newCust.nomineeAge || '', newCust.nomineeDob || '',
    newCust.nomineeMobile || '', newCust.nomineeIdRef || '', newCust.nomineeAddress || '',
    newCust.nomineePhotoData || '', newCust.nomineeSignatureData || '',
    newCust.guarantorName || '', newCust.guarantorMobile || '', newCust.bloodRelation || '',
    newCust.gpsLat !== null && newCust.gpsLat !== '' && newCust.gpsLat !== undefined ? Number(newCust.gpsLat) : null,
    newCust.gpsLng !== null && newCust.gpsLng !== '' && newCust.gpsLng !== undefined ? Number(newCust.gpsLng) : null,
    newCust.locationAddress || '', newCust.gpsCapturedAt || ''
  );

  if (groupId && loanType === 'GROUP') {
    tx.prepare("INSERT OR IGNORE INTO group_members (group_id, customer_id, member_role, status) VALUES (?, ?, 'MEMBER', 'ACTIVE')")
      .run(Number(groupId), ins.lastInsertRowid);
  }
  return ins.lastInsertRowid;
}

function registerEnachMandateTx(tx, mandate, loan) {
  if (!mandate || !mandate.enabled) return null;
  if (!mandate.bankName || !mandate.accountNo || !mandate.ifscCode) {
    throw new Error('e-NACH Bank Name, Account Number, and IFSC Code are required when e-NACH is enabled');
  }
  const maxCnt = tx.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM enach_mandates').get().m + 1;
  const code = `MND-${String(maxCnt).padStart(4, '0')}`;
  const ins = tx.prepare(`
    INSERT INTO enach_mandates
      (mandate_code, loan_id, customer_id, branch_id, bank_name, account_no, ifsc_code, account_type,
       max_debit_limit, frequency, umrn, mandate_status, start_date)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    code, loan.id, loan.customer_id, loan.branch_id,
    String(mandate.bankName).trim(), String(mandate.accountNo).trim(),
    String(mandate.ifscCode).trim().toUpperCase(),
    String(mandate.accountType || 'SAVINGS').toUpperCase(),
    round2(mandate.maxDebitLimit || (loan.installment_amount * 1.5)),
    mandate.frequency || loan.installment_frequency || 'WEEKLY',
    String(mandate.umrn || `UMRN${Date.now().toString().slice(-10)}`).trim().toUpperCase(),
    String(mandate.mandateStatus || 'ACTIVE').toUpperCase(),
    loan.loan_date
  );
  return ins.lastInsertRowid;
}

router.post('/loans/group', requireAuth, requirePerm('entry', 'create'), (req, res) => {
  try {
    const {
      groupId, schemeId, staffId = null, loanDate, firstDueDate = '',
      voucherNo: clientVoucherNo = '',
      interestType, interestMethod, interestRate, tenure,
      installmentFrequency, processingFees, insuranceFees, extraFees = null, savingsEnabled, savingsAmount,
      approvalStatus: rawApprovalStatus = 'PENDING', disbursementMode = 'CASH',
      disbursementDate, disbursementRef = '', members = [],
      customerSignatureData = '', customerThumbData = '', nomineeSignatureData = '',
      gpsLat = null, gpsLng = null, gpsCapturedAt = '',
      locationAddress = '',
      parentLoanId = null, isAddonLoan = false, enachMandate = null
    } = req.body || {};

    if (!groupId || !schemeId || !loanDate || !Array.isArray(members) || members.length === 0) {
      return res.status(400).json({ error: 'Group, scheme, loan date, and at least one member allocation are required' });
    }

    const effectiveApproval = isSupervisor(req.user) && rawApprovalStatus === 'APPROVED' ? 'APPROVED' : 'PENDING';

    const result = runInTransaction((tx) => {
      const group = tx.prepare('SELECT * FROM groups_master WHERE id = ?').get(Number(groupId));
      const scheme = tx.prepare('SELECT * FROM schemes WHERE id = ?').get(Number(schemeId));
      if (!group || !scheme) throw new Error('Invalid group or scheme selected');

      if (String(group.grt_stage || 'GRT_1').toUpperCase() !== 'GRT_DONE') {
        throw new Error(`Group ${group.group_name} (${group.group_code}) is at ${group.grt_stage || 'GRT_1'}. Complete GRT 1 → 2 → 3 → GRT Done inside Group Master before Group Loan disbursement.`);
      }

      const resolvedStaffId = staffId ? Number(staffId) : (group.staff_id || req.user.id);
      const totalBatchAmount = members.reduce((s, m) => round2(s + Number(m.loanAmount || 0)), 0);
      const cleanClientVch = String(clientVoucherNo || '').trim();
      const voucherTaken = cleanClientVch && tx.prepare('SELECT 1 FROM group_loan_batches WHERE voucher_no = ?').get(cleanClientVch);
      const voucherNo = (cleanClientVch && !voucherTaken)
        ? cleanClientVch
        : generatePrefixedCode(tx, 'voucher', 'group_loan_batches', 'voucher_no');

      const batchRes = tx.prepare(`
        INSERT INTO group_loan_batches (voucher_no, group_id, branch_id, scheme_id, loan_date, total_amount, member_count, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(voucherNo, group.id, group.branch_id, scheme.id, loanDate, totalBatchAmount, members.length, req.user.id);

      const batchId = batchRes.lastInsertRowid;
      const isDisbursed = effectiveApproval === 'APPROVED';
      const createdLoans = [];

      const insLoan = tx.prepare(`
        INSERT INTO loans
          (loan_no, loan_category, batch_id, branch_id, location_id, group_id, customer_id, scheme_id, scheme_based, staff_id, loan_date, first_due_date,
           principal_amount, interest_type, interest_method, interest_rate, tenure, installment_frequency, installment_amount,
           processing_fee, insurance_fee, savings_per_term, net_disbursement, total_interest, total_savings, total_repayable,
           outstanding_principal, outstanding_interest, approval_status, disbursement_status, disbursement_mode,
           disbursement_date, disbursement_ref, loan_status, created_by, approved_by,
           parent_loan_id, is_addon_loan, customer_signature_data, customer_thumb_data, nominee_signature_data,
           gps_lat, gps_lng, gps_captured_at)
        VALUES (?, 'GROUP', ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insInst = tx.prepare(`
        INSERT INTO loan_installments (loan_id, installment_no, due_date, principal_due, interest_due, savings_due, total_due)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);

      members.forEach((m) => {
        const principal = Number(m.loanAmount || 0);
        if (principal <= 0) throw new Error('Member loan amount must be greater than zero');

        const sigCust = m.customerSignatureData || customerSignatureData || '';
        const thumbCust = m.customerThumbData || customerThumbData || '';
        const sigNom = m.nomineeSignatureData || nomineeSignatureData || '';

        let customerId = m.customerId ? Number(m.customerId) : null;
        if (!customerId && m.newCustomer) {
          customerId = createCustomerInsideTx(
            tx,
            { ...m.newCustomer, ...(m.nominee || {}), signatureData: sigCust, thumbData: thumbCust, nomineeSignatureData: sigNom },
            'GROUP', group.branch_id, group.location_id, group.id
          );
        } else if (customerId) {
          tx.prepare("INSERT OR IGNORE INTO group_members (group_id, customer_id, member_role, status) VALUES (?, ?, 'MEMBER', 'ACTIVE')")
            .run(group.id, customerId);
          updateCustomerNomineeIfProvided(tx, customerId, {
            ...(m.nominee || m.newCustomer || {}),
            signatureData: sigCust,
            thumbData: thumbCust,
            nomineeSignatureData: sigNom
          });
        }

        const cust = tx.prepare('SELECT * FROM customers WHERE id = ?').get(customerId);
        if (!cust) throw new Error('Valid customer is required for each group member');

        const calc = calculateLoanSchedule({
          principal,
          interestType: interestType || scheme.interest_type,
          interestMethod: interestMethod || scheme.interest_method || 'POST',
          interestRate: Number(interestRate ?? scheme.interest_rate),
          tenure: Number(tenure ?? scheme.tenure),
          frequency: installmentFrequency || scheme.installment_frequency,
          loanDate,
          firstDueDate,
          processingFees: Number(processingFees ?? scheme.processing_fees ?? 0),
          insuranceFees: Number(insuranceFees ?? scheme.insurance_fees ?? 0),
          extraFees: Number(extraFees ?? scheme.extra_fees ?? 0),
          savingsEnabled: savingsEnabled !== undefined ? Boolean(savingsEnabled) : Boolean(scheme.savings_enabled),
          savingsAmount: Number(savingsAmount ?? scheme.savings_amount ?? 0)
        });

        const clientLoanNo = String(m.loanNo || '').trim();
        const loanNoTaken = clientLoanNo && tx.prepare('SELECT 1 FROM loans WHERE loan_no = ?').get(clientLoanNo);
        const loanNo = (clientLoanNo && !loanNoTaken)
          ? clientLoanNo
          : generatePrefixedCode(tx, 'groupLoan', 'loans', 'loan_no');

        const lRes = insLoan.run(
          loanNo, batchId, group.branch_id, group.location_id, group.id, cust.id, scheme.id, resolvedStaffId, loanDate, calc.firstDueDate,
          calc.principal, interestType || scheme.interest_type, interestMethod || scheme.interest_method || 'POST',
          Number(interestRate ?? scheme.interest_rate), Number(tenure ?? scheme.tenure),
          installmentFrequency || scheme.installment_frequency, calc.installmentAmount,
          calc.processingFees, calc.insuranceFees,
          (savingsEnabled !== undefined ? Boolean(savingsEnabled) : Boolean(scheme.savings_enabled)) ? Number(savingsAmount ?? scheme.savings_amount ?? 0) : 0,
          calc.netDisbursement, calc.totalInterest, calc.totalSavings, calc.totalRepayable,
          calc.principal, calc.totalInterest,
          effectiveApproval, isDisbursed ? 'DISBURSED' : 'PENDING', disbursementMode,
          isDisbursed ? (disbursementDate || loanDate) : '', disbursementRef,
          isDisbursed ? 'ACTIVE' : 'PENDING', req.user.id, isDisbursed ? req.user.id : null,
          m.parentLoanId ? Number(m.parentLoanId) : (parentLoanId ? Number(parentLoanId) : null),
          (m.isAddonLoan || isAddonLoan) ? 1 : 0,
          sigCust || cust.signature_data || '',
          thumbCust || cust.thumb_data || '',
          sigNom || cust.nominee_signature_data || '',
          gpsLat !== null && gpsLat !== '' ? Number(gpsLat) : null,
          gpsLng !== null && gpsLng !== '' ? Number(gpsLng) : null,
          String(gpsCapturedAt || '')
        );

        tx.prepare('UPDATE loans SET penalty_amount = ? WHERE id = ?').run(
          Math.max(0, Number(scheme.penalty_amount || 0)), lRes.lastInsertRowid
        );
        tx.prepare('UPDATE loans SET extra_fee = ? WHERE id = ?').run(calc.extraFees, lRes.lastInsertRowid);
        tx.prepare('UPDATE loans SET location_address = ? WHERE id = ?').run(String(locationAddress || ''), lRes.lastInsertRowid);
        const loanId = lRes.lastInsertRowid;

        for (const inst of calc.schedule) {
          insInst.run(loanId, inst.installmentNo, inst.dueDate, inst.principalDue, inst.interestDue, inst.savingsDue, inst.totalDue);
        }

        const insertedLoan = tx.prepare('SELECT * FROM loans WHERE id = ?').get(loanId);
        initLoanStagesAndDocsTx(tx, insertedLoan, cust, req.user, {
          isDisbursed,
          hasEnach: Boolean(enachMandate?.enabled)
        });
        if (enachMandate?.enabled) {
          registerEnachMandateTx(tx, enachMandate, insertedLoan);
        }
        if (isDisbursed) {
          disburseLoanVoucher(tx, insertedLoan, cust.full_name, req.user.id);
        }
        createdLoans.push(insertedLoan);
      });

      logAudit(tx, {
        actorId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role_code,
        branchId: group.branch_id,
        moduleKey: 'entry',
        actionType: 'CREATE',
        entityType: 'GROUP_LOAN_BATCH',
        entityId: voucherNo,
        summary: `Created ${createdLoans.length} group loan(s) under ${group.group_name} (${effectiveApproval})`
      });

      return { batchId, voucherNo, createdLoans };
    });

    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/loans/individual', requireAuth, requirePerm('entry', 'create'), (req, res) => {
  try {
    const {
      customerId, newCustomer, nominee, branchId, locationId,
      schemeBased = true, schemeId = null, staffId = null,
      loanNo: clientLoanNo = '', loanDate, firstDueDate = '', loanAmount,
      interestType = 'FLAT', interestMethod = 'POST', interestRate = 18,
      interestBasis = 'ANNUAL', monthlyInterestRate = null, monthlyStyle = 'MONTHLY_FLAT',
      tenure = 12, installmentFrequency = 'WEEKLY',
      processingFees = null, insuranceFees = null, extraFees = null, savingsEnabled = false, savingsAmount = 0,
      penaltyAmount = null,
      approvalStatus: rawApprovalStatus = 'PENDING', disbursementMode = 'CASH', disbursementDate, disbursementRef = '',
      customerSignatureData = '', customerThumbData = '', nomineeSignatureData = '',
      gpsLat = null, gpsLng = null, gpsCapturedAt = '',
      locationAddress = '',
      parentLoanId = null, isAddonLoan = false, enachMandate = null
    } = req.body || {};

    const isMonthlyInterestFreq = ['MONTHLY_REDUCING', 'MONTHLY_FLAT', 'MONTHLY_INTEREST'].includes(String(installmentFrequency || '').toUpperCase());
    const basis = (String(interestBasis || 'ANNUAL').toUpperCase() === 'MONTHLY' || isMonthlyInterestFreq) ? 'MONTHLY' : 'ANNUAL';
    const isSchemeBased = basis === 'MONTHLY' ? false : (schemeBased !== false && schemeBased !== 'NO' && schemeBased !== 0);
    if (isSchemeBased && !schemeId) {
      return res.status(400).json({ error: 'Loan scheme is required when Scheme Based is Yes' });
    }
    if (!loanDate || Number(loanAmount) <= 0) {
      return res.status(400).json({ error: 'Loan date and positive loan amount are required' });
    }

    const effectiveApproval = isSupervisor(req.user) && rawApprovalStatus === 'APPROVED' ? 'APPROVED' : 'PENDING';

    const created = runInTransaction((tx) => {
      const scheme = (isSchemeBased && schemeId) ? tx.prepare('SELECT * FROM schemes WHERE id = ?').get(Number(schemeId)) : null;
      if (isSchemeBased && !scheme) throw new Error('Scheme not found');

      let resolvedCustId = customerId ? Number(customerId) : null;
      const fallbackBranchId = branchId || tx.prepare('SELECT id FROM branches LIMIT 1').get()?.id;
      const sigPayload = {
        signatureData: customerSignatureData || newCustomer?.signatureData || '',
        thumbData: customerThumbData || newCustomer?.thumbData || '',
        nomineeSignatureData: nomineeSignatureData || nominee?.nomineeSignatureData || newCustomer?.nomineeSignatureData || ''
      };
      if (!resolvedCustId) {
        resolvedCustId = createCustomerInsideTx(
          tx,
          { ...(newCustomer || {}), ...(nominee || {}), ...sigPayload },
          'INDIVIDUAL', fallbackBranchId, locationId, null
        );
      } else {
        updateCustomerNomineeIfProvided(tx, resolvedCustId, { ...(newCustomer || {}), ...(nominee || {}), ...sigPayload });
      }

      const cust = tx.prepare('SELECT * FROM customers WHERE id = ?').get(resolvedCustId);
      if (!cust) throw new Error('Customer not found');

      const resolvedBranchId = branchId ? Number(branchId) : (cust.branch_id || fallbackBranchId);
      const resolvedLocationId = locationId ? Number(locationId) : (cust.location_id || null);
      const branch = tx.prepare('SELECT * FROM branches WHERE id = ?').get(resolvedBranchId);

      const resolvedMStyle = basis === 'MONTHLY'
        ? (['MONTHLY_FLAT', 'MONTHLY_REDUCING', 'MONTHLY_INTEREST_ONLY'].includes(String(monthlyStyle || '').toUpperCase())
          ? String(monthlyStyle).toUpperCase()
          : 'MONTHLY_FLAT')
        : '';
      const resolvedMonthlyRate = basis === 'MONTHLY' ? Number(monthlyInterestRate ?? interestRate ?? 0) : 0;
      const resolvedInterestType = basis === 'MONTHLY'
        ? 'INTEREST_ONLY'
        : (isSchemeBased ? (interestType || scheme.interest_type) : (interestType || 'FLAT'));
      const resolvedInterestMethod = isSchemeBased ? (interestMethod || scheme.interest_method || 'POST') : (interestMethod || 'POST');
      const resolvedInterestRate = basis === 'MONTHLY'
        ? round2(resolvedMonthlyRate * 12)
        : Number(interestRate ?? scheme?.interest_rate ?? 0);
      const resolvedTenure = Number(tenure ?? scheme?.tenure ?? 12);
      const resolvedFreq = basis === 'MONTHLY' ? 'MONTHLY' : (installmentFrequency || scheme?.installment_frequency || 'WEEKLY');
      const resolvedProc = Number(processingFees ?? scheme?.processing_fees ?? 0);
      const resolvedIns = Number(insuranceFees ?? scheme?.insurance_fees ?? 0);
      const resolvedExtra = Number(extraFees ?? scheme?.extra_fees ?? 0);
      const resolvedSavOn = savingsEnabled !== undefined ? Boolean(savingsEnabled) : Boolean(scheme?.savings_enabled);
      const resolvedSavAmt = Number(savingsAmount ?? scheme?.savings_amount ?? 0);

      const calc = calculateLoanSchedule({
        principal: Number(loanAmount),
        interestType: resolvedInterestType,
        interestMethod: resolvedInterestMethod,
        interestRate: resolvedInterestRate,
        interestBasis: basis,
        monthlyRate: resolvedMonthlyRate,
        monthlyStyle: resolvedMStyle || 'MONTHLY_FLAT',
        tenure: resolvedTenure,
        frequency: resolvedFreq,
        loanDate,
        firstDueDate,
        processingFees: resolvedProc,
        insuranceFees: resolvedIns,
        extraFees: resolvedExtra,
        savingsEnabled: resolvedSavOn,
        savingsAmount: resolvedSavAmt
      });

      const isDisbursed = effectiveApproval === 'APPROVED';
      const resolvedStaffId = staffId ? Number(staffId) : req.user.id;
      const cleanClientLoanNo = String(clientLoanNo || '').trim();
      const loanNoTaken = cleanClientLoanNo && tx.prepare('SELECT 1 FROM loans WHERE loan_no = ?').get(cleanClientLoanNo);
      const loanNo = (cleanClientLoanNo && !loanNoTaken)
        ? cleanClientLoanNo
        : generatePrefixedCode(tx, 'individualLoan', 'loans', 'loan_no');

      const lRes = tx.prepare(`
        INSERT INTO loans
          (loan_no, loan_category, branch_id, location_id, customer_id, scheme_id, scheme_based, staff_id, loan_date, first_due_date,
           principal_amount, interest_type, interest_method, interest_rate, interest_basis, monthly_interest_rate, monthly_style,
           tenure, installment_frequency, installment_amount,
           processing_fee, insurance_fee, savings_per_term, net_disbursement, total_interest, total_savings, total_repayable,
           outstanding_principal, outstanding_interest, approval_status, disbursement_status, disbursement_mode,
           disbursement_date, disbursement_ref, loan_status, created_by, approved_by,
           parent_loan_id, is_addon_loan, customer_signature_data, customer_thumb_data, nominee_signature_data,
           gps_lat, gps_lng, gps_captured_at)
        VALUES (?, 'INDIVIDUAL', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        loanNo, branch.id, resolvedLocationId, cust.id, scheme ? scheme.id : null, isSchemeBased ? 1 : 0,
        resolvedStaffId, loanDate, calc.firstDueDate,
        calc.principal, resolvedInterestType, resolvedInterestMethod, resolvedInterestRate, basis, resolvedMonthlyRate, resolvedMStyle,
        resolvedTenure, resolvedFreq, calc.installmentAmount,
        calc.processingFees, calc.insuranceFees,
        resolvedSavOn ? resolvedSavAmt : 0,
        calc.netDisbursement, calc.totalInterest, calc.totalSavings, calc.totalRepayable,
        calc.principal, calc.totalInterest,
        effectiveApproval, isDisbursed ? 'DISBURSED' : 'PENDING', disbursementMode,
        isDisbursed ? (disbursementDate || loanDate) : '', disbursementRef,
        isDisbursed ? 'ACTIVE' : 'PENDING', req.user.id, isDisbursed ? req.user.id : null,
        parentLoanId ? Number(parentLoanId) : null,
        (isAddonLoan || parentLoanId) ? 1 : 0,
        sigPayload.signatureData || cust.signature_data || '',
        sigPayload.thumbData || cust.thumb_data || '',
        sigPayload.nomineeSignatureData || cust.nominee_signature_data || '',
        gpsLat !== null && gpsLat !== '' ? Number(gpsLat) : null,
        gpsLng !== null && gpsLng !== '' ? Number(gpsLng) : null,
        String(gpsCapturedAt || '')
      );

      const loanId = lRes.lastInsertRowid;
      tx.prepare('UPDATE loans SET penalty_amount = ? WHERE id = ?').run(
        Math.max(0, Number(penaltyAmount ?? scheme?.penalty_amount ?? 0)), loanId
      );
      tx.prepare('UPDATE loans SET extra_fee = ? WHERE id = ?').run(calc.extraFees, loanId);
      tx.prepare('UPDATE loans SET location_address = ? WHERE id = ?').run(String(locationAddress || ''), loanId);
      const insInst = tx.prepare(`
        INSERT INTO loan_installments (loan_id, installment_no, due_date, principal_due, interest_due, savings_due, total_due)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      for (const inst of calc.schedule) {
        insInst.run(loanId, inst.installmentNo, inst.dueDate, inst.principalDue, inst.interestDue, inst.savingsDue, inst.totalDue);
      }

      const insertedLoan = tx.prepare('SELECT * FROM loans WHERE id = ?').get(loanId);
      initLoanStagesAndDocsTx(tx, insertedLoan, cust, req.user, {
        isDisbursed,
        hasEnach: Boolean(enachMandate?.enabled)
      });
      if (enachMandate?.enabled) {
        registerEnachMandateTx(tx, enachMandate, insertedLoan);
      }
      if (isDisbursed) {
        disburseLoanVoucher(tx, insertedLoan, cust.full_name, req.user.id);
      }

      logAudit(tx, {
        actorId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role_code,
        branchId: branch.id,
        moduleKey: 'entry',
        actionType: 'CREATE',
        entityType: parentLoanId ? 'ADDON_LOAN' : 'INDIVIDUAL_LOAN',
        entityId: loanNo,
        summary: `Created ${parentLoanId ? 'Add-On ' : ''}${basis === 'MONTHLY' ? 'Monthly Interest ' : ''}loan ${loanNo} for ${cust.full_name}`
      });

      return insertedLoan;
    });

    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/loans/bulk-import', requireAuth, requirePerm('entry', 'create'), (req, res) => {
  try {
    const {
      loanCategory = 'INDIVIDUAL',
      defaultBranchId = null,
      defaultLocationId = null,
      defaultGroupId = null,
      defaultSchemeId = null,
      rows = []
    } = req.body || {};

    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ error: 'No loan rows provided for import' });
    }

    const cat = String(loanCategory || 'INDIVIDUAL').toUpperCase() === 'GROUP' ? 'GROUP' : 'INDIVIDUAL';
    const today = new Date().toISOString().slice(0, 10);
    const effectiveApproval = isSupervisor(req.user) ? 'APPROVED' : 'PENDING';
    const isDisbursed = effectiveApproval === 'APPROVED';

    const schemes = db.prepare('SELECT * FROM schemes').all();
    const groups = db.prepare('SELECT * FROM groups_master').all();
    const branches = db.prepare('SELECT * FROM branches').all();
    const locations = db.prepare('SELECT * FROM locations').all();

    const errors = [];
    const createdLoans = [];

    const summary = runInTransaction((tx) => {
      const insInst = tx.prepare(`
        INSERT INTO loan_installments (loan_id, installment_no, due_date, principal_due, interest_due, savings_due, total_due, paid_principal, paid_interest, paid_savings, paid_amount, status, paid_date)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      let batchId = null;
      let batchVoucherNo = '';
      if (cat === 'GROUP' && defaultGroupId) {
        const grpDef = groups.find((g) => Number(g.id) === Number(defaultGroupId));
        if (grpDef) {
          batchVoucherNo = generatePrefixedCode(tx, 'voucher', 'group_loan_batches', 'voucher_no');
          const bRes = tx.prepare(`
            INSERT INTO group_loan_batches (voucher_no, group_id, branch_id, scheme_id, loan_date, total_amount, member_count, created_by)
            VALUES (?, ?, ?, ?, ?, 0, 0, ?)
          `).run(batchVoucherNo, grpDef.id, grpDef.branch_id, Number(defaultSchemeId || schemes[0]?.id || 1), today, req.user.id);
          batchId = bRes.lastInsertRowid;
        }
      }

      rows.forEach((raw, idx) => {
        const rowNum = raw._rowNum || idx + 2;
        try {
          const customerCode = String(raw.customerCode || raw.customer_code || raw['Customer ID'] || '').trim().toUpperCase();
          const customerName = String(raw.customerName || raw.customer_name || raw['Customer Name'] || raw.fullName || raw['Full Name'] || '').trim();
          const mobile = String(raw.mobile || raw.Mobile || '').replace(/\D/g, '').slice(0, 10);
          const address = String(raw.address || raw.Address || '').trim();
          const aadhaarNo = String(raw.aadhaarNo || raw.aadhaar_no || raw['Aadhaar No'] || '').replace(/\D/g, '').slice(0, 12);
          const panNo = String(raw.panNo || raw.pan_no || raw['PAN No'] || '').trim().toUpperCase();
          const groupRef = String(raw.group || raw.groupCode || raw.groupName || raw['Group Code / Name'] || '').trim();
          const schemeRef = String(raw.scheme || raw.schemeCode || raw.schemeName || raw['Scheme Code / Name'] || '').trim();

          let resolvedCust = customerCode
            ? tx.prepare('SELECT * FROM customers WHERE UPPER(customer_code) = UPPER(?)').get(customerCode)
            : null;
          if (!resolvedCust && mobile) {
            resolvedCust = tx.prepare('SELECT * FROM customers WHERE mobile = ?').get(mobile);
          }

          let group = null;
          if (cat === 'GROUP') {
            group = groupRef
              ? groups.find((g) => g.group_code.toUpperCase() === groupRef.toUpperCase() || g.group_name.toLowerCase() === groupRef.toLowerCase() || String(g.id) === groupRef)
              : (defaultGroupId ? groups.find((g) => Number(g.id) === Number(defaultGroupId)) : null);
            if (!group) throw new Error('Valid Group is required for Group Loan');
            if (String(group.grt_stage || 'GRT_1').toUpperCase() !== 'GRT_DONE') {
              throw new Error(`Group ${group.group_code} GRT must be GRT_DONE`);
            }
          }

          const scheme = schemeRef
            ? schemes.find((s) => s.scheme_code.toUpperCase() === schemeRef.toUpperCase() || s.scheme_name.toLowerCase() === schemeRef.toLowerCase() || String(s.id) === schemeRef)
            : (defaultSchemeId ? schemes.find((s) => Number(s.id) === Number(defaultSchemeId)) : null);
          if (cat === 'GROUP' && !scheme) {
            throw new Error(`Valid Scheme required (${schemeRef || 'none specified'})`);
          }
          if (schemeRef && !scheme) {
            throw new Error(`Scheme "${schemeRef}" not found`);
          }

          const resolvedBranchId = group?.branch_id || resolvedCust?.branch_id || (defaultBranchId ? Number(defaultBranchId) : branches[0]?.id);
          const resolvedLocationId = group?.location_id || resolvedCust?.location_id || (defaultLocationId ? Number(defaultLocationId) : locations[0]?.id || null);

          if (!resolvedCust) {
            if (!customerName || !mobile || !address) {
              throw new Error('Existing Customer ID/Mobile or new Customer Name + Mobile + Address required');
            }
            if (aadhaarNo && !/^\d{12}$/.test(aadhaarNo)) {
              throw new Error('Aadhaar must be 12 numeric digits');
            }
            const newCid = createCustomerInsideTx(
              tx,
              { customerCode, fullName: customerName, mobile, address, aadhaarNo: '', panNo },
              cat,
              resolvedBranchId,
              resolvedLocationId,
              group?.id || null
            );
            if (aadhaarNo) {
              tx.prepare('UPDATE customers SET aadhaar_no = ?, id_proof_number = ? WHERE id = ?').run(aadhaarNo, aadhaarNo, newCid);
            }
            resolvedCust = tx.prepare('SELECT * FROM customers WHERE id = ?').get(newCid);
          } else if (group?.id) {
            tx.prepare("INSERT OR IGNORE INTO group_members (group_id, customer_id, member_role, status) VALUES (?, ?, 'MEMBER', 'ACTIVE')")
              .run(group.id, resolvedCust.id);
          }

          const principal = round2(raw.principal ?? raw.Principal ?? raw.loanAmount ?? scheme?.loan_amount ?? 0);
          if (principal <= 0) throw new Error('Principal must be greater than zero');

          const freqRaw = String(raw.frequency || raw.Frequency || scheme?.installment_frequency || 'WEEKLY').toUpperCase();
          const isMonthlyFlat = ['MONTHLY_REDUCING', 'MONTHLY_FLAT', 'MONTHLY_INTEREST'].includes(freqRaw);
          const basis = isMonthlyFlat ? 'MONTHLY' : 'ANNUAL';
          const freq = isMonthlyFlat ? 'MONTHLY' : (['DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY'].includes(freqRaw) ? freqRaw : 'WEEKLY');
          const tenure = Math.max(1, Math.round(Number(raw.tenure ?? raw.Tenure ?? scheme?.tenure ?? 12)));
          const rate = Number(raw.interestRate ?? raw['Interest Rate (%)'] ?? scheme?.interest_rate ?? 18);
          const interestType = isMonthlyFlat
            ? 'INTEREST_ONLY'
            : (['FLAT', 'IRR'].includes(String(raw.interestType || raw['Interest Type'] || '').toUpperCase())
              ? String(raw.interestType || raw['Interest Type']).toUpperCase()
              : (scheme?.interest_type || 'FLAT'));
          const loanDate = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.loanDate || raw['Loan Date'] || '').trim())
            ? String(raw.loanDate || raw['Loan Date']).trim()
            : today;
          const firstDueDate = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.firstDueDate || raw['First Due Date'] || '').trim())
            ? String(raw.firstDueDate || raw['First Due Date']).trim()
            : addInstallmentDate(loanDate, freq, 1);

          const calc = calculateLoanSchedule({
            principal,
            interestType,
            interestMethod: scheme?.interest_method || 'POST',
            interestRate: isMonthlyFlat ? round2(rate * 12) : rate,
            interestBasis: basis,
            monthlyRate: isMonthlyFlat ? rate : null,
            monthlyStyle: isMonthlyFlat ? 'MONTHLY_FLAT' : '',
            tenure,
            frequency: freq,
            loanDate,
            firstDueDate,
            processingFees: Number(scheme?.processing_fees || 0),
            insuranceFees: Number(scheme?.insurance_fees || 0),
            savingsEnabled: Boolean(scheme?.savings_enabled),
            savingsAmount: Number(scheme?.savings_amount || 0)
          });

          const rawPaidDue = Number(raw.paidDue ?? raw['Paid Due'] ?? raw.paid_due ?? 0);
          const paidTarget = isDisbursed
            ? round2(Math.min(calc.totalRepayable, Math.max(0, Number.isFinite(rawPaidDue) ? rawPaidDue : 0)))
            : 0;
          let remPaid = paidTarget;
          let paidPrinSum = 0;
          let paidIntSum = 0;
          let paidSavSum = 0;

          const clientLoanNo = String(raw.loanNo || raw['Loan No'] || raw.loan_no || '').trim().toUpperCase();
          const loanNoTaken = clientLoanNo && tx.prepare('SELECT 1 FROM loans WHERE loan_no = ?').get(clientLoanNo);
          const typeKey = cat === 'GROUP' ? 'groupLoan' : 'individualLoan';
          const loanNo = (clientLoanNo && !loanNoTaken)
            ? clientLoanNo
            : generatePrefixedCode(tx, typeKey, 'loans', 'loan_no');

          const instRowsToInsert = calc.schedule.map((inst) => {
            const apply = round2(Math.min(remPaid, inst.totalDue));
            const intPart = round2(Math.min(apply, inst.interestDue));
            const savPart = round2(Math.min(round2(apply - intPart), inst.savingsDue));
            const prinPart = round2(apply - intPart - savPart);
            remPaid = round2(remPaid - apply);
            paidPrinSum = round2(paidPrinSum + prinPart);
            paidIntSum = round2(paidIntSum + intPart);
            paidSavSum = round2(paidSavSum + savPart);
            const status = apply >= round2(inst.totalDue - 0.01) ? 'PAID' : (apply > 0 ? 'PARTIAL' : 'UNPAID');
            return { ...inst, paidPrin: prinPart, paidInt: intPart, paidSav: savPart, paidTotal: apply, status };
          });

          const outPrin = round2(Math.max(0, calc.principal - paidPrinSum));
          const outInt = round2(Math.max(0, calc.totalInterest - paidIntSum));
          const isClosed = round2(outPrin + outInt) <= 0.01 && paidTarget >= round2(calc.totalRepayable - 0.01);
          const disbMode = ['CASH', 'BANK', 'UPI'].includes(String(raw.disbursementMode || raw['Disbursement Mode'] || '').toUpperCase())
            ? String(raw.disbursementMode || raw['Disbursement Mode']).toUpperCase()
            : 'CASH';

          const lRes = tx.prepare(`
            INSERT INTO loans
              (loan_no, loan_category, batch_id, branch_id, location_id, group_id, customer_id, scheme_id, scheme_based, staff_id, loan_date, first_due_date,
               principal_amount, interest_type, interest_method, interest_rate, interest_basis, monthly_interest_rate, monthly_style,
               tenure, installment_frequency, installment_amount,
               processing_fee, insurance_fee, savings_per_term, net_disbursement, total_interest, total_savings, total_repayable,
               outstanding_principal, outstanding_interest, savings_balance, approval_status, disbursement_status, disbursement_mode,
               disbursement_date, disbursement_ref, loan_status, created_by, approved_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            loanNo, cat, batchId, resolvedBranchId, resolvedLocationId, group?.id || null, resolvedCust.id,
            scheme ? scheme.id : null, scheme ? 1 : 0, group?.staff_id || req.user.id,
            loanDate, calc.firstDueDate, calc.principal, interestType, scheme?.interest_method || 'POST',
            isMonthlyFlat ? round2(rate * 12) : rate, basis, isMonthlyFlat ? rate : 0, isMonthlyFlat ? 'MONTHLY_FLAT' : '',
            tenure, freq, calc.installmentAmount, calc.processingFees, calc.insuranceFees,
            scheme?.savings_enabled ? Number(scheme.savings_amount || 0) : 0,
            calc.netDisbursement, calc.totalInterest, calc.totalSavings, calc.totalRepayable,
            outPrin, outInt, paidSavSum,
            effectiveApproval, isDisbursed ? 'DISBURSED' : 'PENDING', disbMode,
            isDisbursed ? loanDate : '', 'BULK-IMPORT',
            isClosed ? 'CLOSED' : (isDisbursed ? 'ACTIVE' : 'PENDING'),
            req.user.id, isDisbursed ? req.user.id : null
          );

          const loanId = lRes.lastInsertRowid;
          for (const ir of instRowsToInsert) {
            insInst.run(
              loanId, ir.installmentNo, ir.dueDate, ir.principalDue, ir.interestDue, ir.savingsDue, ir.totalDue,
              ir.paidPrin, ir.paidInt, ir.paidSav, ir.paidTotal, ir.status, ir.paidTotal > 0 ? loanDate : ''
            );
          }

          if (paidTarget > 0) {
            const receiptNo = generatePrefixedCode(tx, 'receipt', 'collections', 'receipt_no');
            tx.prepare(`
              INSERT INTO collections
                (receipt_no, loan_id, customer_id, group_id, branch_id, collected_by, collection_date,
                 due_installment_no, paid_amount, principal_amount, interest_amount, savings_amount, penalty_amount,
                 balance_after, payment_mode, payment_ref, approval_status, approved_by, approved_at, remarks)
              VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 0, ?, ?, 'IMPORT', 'APPROVED', ?, ?, 'Imported Paid Due')
            `).run(
              receiptNo, loanId, resolvedCust.id, group?.id || null, resolvedBranchId, req.user.id, loanDate,
              paidTarget, paidPrinSum, paidIntSum, paidSavSum, round2(outPrin + outInt), disbMode, req.user.id,
              new Date().toISOString().slice(0, 19).replace('T', ' ')
            );
          }

          const insertedLoan = tx.prepare('SELECT * FROM loans WHERE id = ?').get(loanId);
          initLoanStagesAndDocsTx(tx, insertedLoan, resolvedCust, req.user, { isDisbursed, hasEnach: false });
          if (isDisbursed) {
            disburseLoanVoucher(tx, insertedLoan, resolvedCust.full_name, req.user.id);
          }
          createdLoans.push({
            ...insertedLoan,
            total_due: calc.totalRepayable,
            paid_due: paidTarget,
            non_paid_due: round2(calc.totalRepayable - paidTarget)
          });
        } catch (rowErr) {
          errors.push({ rowNumber: rowNum, message: rowErr.message });
        }
      });

      if (batchId && createdLoans.length > 0) {
        const sumBatch = createdLoans.reduce((s, l) => round2(s + Number(l.principal_amount || 0)), 0);
        tx.prepare('UPDATE group_loan_batches SET total_amount = ?, member_count = ? WHERE id = ?')
          .run(sumBatch, createdLoans.length, batchId);
      }

      logAudit(tx, {
        actorId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role_code,
        branchId: defaultBranchId ? Number(defaultBranchId) : null,
        moduleKey: 'entry',
        actionType: 'IMPORT',
        entityType: `${cat}_LOAN_BULK`,
        entityId: batchVoucherNo || `IMPORT-${createdLoans.length}`,
        summary: `Imported ${createdLoans.length} ${cat.toLowerCase()} loan(s), skipped ${errors.length}`
      });

      return {
        importedCount: createdLoans.length,
        skippedCount: errors.length,
        errors,
        createdLoans
      };
    });

    res.status(201).json(summary);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/billing/next-receipt-id', requireAuth, (req, res) => {
  const mode = String(req.query.type || 'EMI').toUpperCase();
  const typeKey = mode === 'SETTLEMENT' ? 'preclosureReceipt' : 'receipt';
  res.json({ receiptNo: generatePrefixedCode(db, typeKey, 'collections', 'receipt_no') });
});

router.put('/loans/:id', requireAuth, requirePerm('entry', 'edit'), (req, res) => {
  try {
    const { disbursementMode, disbursementRef, loanStatus, approvalStatus, staffId } = req.body || {};
    const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get(req.params.id);
    if (!loan) return res.status(404).json({ error: 'Loan not found' });

    db.prepare(`
      UPDATE loans
      SET disbursement_mode = ?, disbursement_ref = ?, loan_status = ?, approval_status = ?, staff_id = ?
      WHERE id = ?
    `).run(
      disbursementMode || loan.disbursement_mode,
      disbursementRef ?? loan.disbursement_ref,
      loanStatus || loan.loan_status,
      approvalStatus || loan.approval_status,
      staffId !== undefined ? (staffId ? Number(staffId) : null) : loan.staff_id,
      loan.id
    );
    res.json(db.prepare('SELECT * FROM loans WHERE id = ?').get(loan.id));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/loans/:id', requireAuth, requirePerm('entry', 'delete'), (req, res) => {
  try {
    runInTransaction((tx) => {
      const colCount = tx.prepare('SELECT COUNT(*) AS cnt FROM collections WHERE loan_id = ?').get(req.params.id).cnt;
      if (colCount > 0) {
        throw new Error('Loan already has EMI receipts and cannot be deleted');
      }
      const dbk = tx.prepare("SELECT id FROM day_book WHERE source_type = 'LOAN_DISBURSEMENT' AND source_id = ?").get(String(req.params.id));
      if (dbk) {
        // Reverse cash/bank impact cleanly before deleting journal
        const lines = tx.prepare('SELECT ledger_code, debit_amount, credit_amount FROM journal_lines WHERE day_book_id = ?').all(dbk.id);
        for (const l of lines) {
          if (l.ledger_code === '1001' || l.ledger_code === '1002') {
            tx.prepare('UPDATE cash_bank_accounts SET current_balance = ROUND(current_balance - ?, 2) WHERE ledger_code = ?')
              .run(round2(l.debit_amount - l.credit_amount), l.ledger_code);
          }
        }
        tx.prepare('DELETE FROM day_book WHERE id = ?').run(dbk.id);
      }
      tx.prepare('DELETE FROM loans WHERE id = ?').run(req.params.id);
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

function decideLoanApprovalTx(tx, loanId, reqUser, { decision = 'APPROVED', disbursementMode = 'CASH', disbursementDate, remarks = '' }) {
  const loan = tx.prepare('SELECT * FROM loans WHERE id = ?').get(loanId);
  if (!loan) throw new Error('Loan not found');
  if (loan.approval_status !== 'PENDING') throw new Error('Loan already processed');

  const normDecision = String(decision).toUpperCase() === 'REJECTED' ? 'REJECTED' : 'APPROVED';
  if (normDecision === 'REJECTED') {
    tx.prepare(`
      UPDATE loans
      SET approval_status = 'REJECTED', loan_status = 'REJECTED', approved_by = ?, approval_remarks = ?
      WHERE id = ?
    `).run(reqUser.id, remarks || '', loan.id);
    appendLoanStageTx(tx, loan.id, 'REJECTED', remarks || 'Loan rejected by supervisor', reqUser);
    return tx.prepare('SELECT * FROM loans WHERE id = ?').get(loan.id);
  }

  const dDate = disbursementDate || new Date().toISOString().slice(0, 10);
  const mode = disbursementMode || loan.disbursement_mode || 'CASH';
  tx.prepare(`
    UPDATE loans
    SET approval_status = 'APPROVED', disbursement_status = 'DISBURSED',
        disbursement_mode = ?, disbursement_date = ?, loan_status = 'ACTIVE', approved_by = ?, approval_remarks = ?
    WHERE id = ?
  `).run(mode, dDate, reqUser.id, remarks || '', loan.id);

  const refreshed = tx.prepare('SELECT * FROM loans WHERE id = ?').get(loan.id);
  const cust = tx.prepare('SELECT * FROM customers WHERE id = ?').get(loan.customer_id);
  disburseLoanVoucher(tx, refreshed, cust.full_name, reqUser.id);
  appendLoanStageTx(tx, loan.id, 'APPROVED', remarks || 'Sanctioned by supervisor', reqUser);
  appendLoanStageTx(tx, loan.id, 'DISBURSED', `Disbursed via ${mode} on ${dDate}`, reqUser);
  appendLoanStageTx(tx, loan.id, 'ACTIVE', 'Active repayment schedule started', reqUser);
  return refreshed;
}

router.post('/loans/:id/approve', requireAuth, (req, res) => {
  if (!isSupervisor(req.user)) {
    return res.status(403).json({ error: 'Only Super Admin and Manager roles can approve or reject loans' });
  }
  try {
    const updated = runInTransaction((tx) => decideLoanApprovalTx(tx, req.params.id, req.user, req.body || {}));
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// 1B. APPROVAL CENTER ROUTES (Strict RBAC: SUPER_ADMIN / MANAGER ONLY)
// ============================================================================
router.get('/approvals/summary', requireAuth, (req, res) => {
  const { branchId = '' } = req.query;
  const loanScope = buildScopeFilter(req.user, {
    branchCol: 'l.branch_id',
    ownerCols: ['l.staff_id', 'l.created_by'],
    requestedBranchId: branchId
  });
  const colScope = buildScopeFilter(req.user, {
    branchCol: 'col.branch_id',
    ownerCols: ['col.collected_by'],
    requestedBranchId: branchId
  });
  const wavScope = buildScopeFilter(req.user, {
    branchCol: 'pw.branch_id',
    ownerCols: ['pw.requested_by'],
    requestedBranchId: branchId
  });

  const pendingLoans = db.prepare(`
    SELECT l.*, c.full_name AS customer_name, c.mobile AS customer_mobile, c.customer_code,
           c.dob AS customer_dob, c.address AS customer_address, c.aadhaar_no, c.kyc_status,
           c.nominee_name, c.nominee_relation, c.nominee_age, c.nominee_dob, c.nominee_mobile,
           b.branch_name, loc.location_name, g.group_name, g.group_code,
           COALESCE(s.scheme_name, 'Direct / Custom Loan') AS scheme_name,
           st.full_name AS staff_name, st.employee_code AS staff_code,
           cb.full_name AS created_by_name
    FROM loans l
    JOIN customers c ON c.id = l.customer_id
    JOIN branches b ON b.id = l.branch_id
    LEFT JOIN locations loc ON loc.id = l.location_id
    LEFT JOIN groups_master g ON g.id = l.group_id
    LEFT JOIN schemes s ON s.id = l.scheme_id
    LEFT JOIN staff st ON st.id = l.staff_id
    LEFT JOIN staff cb ON cb.id = l.created_by
    WHERE l.approval_status = 'PENDING' ${loanScope.sql}
    ORDER BY l.id DESC
  `).all(...loanScope.params);

  const groupLoans = pendingLoans.filter((l) => l.loan_category === 'GROUP');
  const individualLoans = pendingLoans.filter((l) => l.loan_category === 'INDIVIDUAL');

  const collections = db.prepare(`
    SELECT col.*, l.loan_no, l.loan_category, l.outstanding_principal, l.outstanding_interest,
           c.full_name AS customer_name, c.mobile AS customer_mobile, c.customer_code,
           b.branch_name, g.group_name, s.full_name AS staff_name, s.employee_code AS staff_code
    FROM collections col
    JOIN loans l ON l.id = col.loan_id
    JOIN customers c ON c.id = col.customer_id
    JOIN branches b ON b.id = col.branch_id
    LEFT JOIN groups_master g ON g.id = col.group_id
    LEFT JOIN staff s ON s.id = col.collected_by
    WHERE col.approval_status = 'PENDING' ${colScope.sql}
    ORDER BY col.id DESC
  `).all(...colScope.params);

  const recentLoanDecisions = db.prepare(`
    SELECT l.id, l.loan_no, l.loan_category, l.principal_amount, l.approval_status, l.approval_remarks,
           c.full_name AS customer_name, b.branch_name, ap.full_name AS approved_by_name, l.loan_date
    FROM loans l
    JOIN customers c ON c.id = l.customer_id
    JOIN branches b ON b.id = l.branch_id
    LEFT JOIN staff ap ON ap.id = l.approved_by
    WHERE l.approval_status IN ('APPROVED', 'REJECTED') AND l.approved_by IS NOT NULL ${loanScope.sql}
    ORDER BY l.id DESC
    LIMIT 10
  `).all(...loanScope.params);

  const recentCollectionDecisions = db.prepare(`
    SELECT col.id, col.receipt_no, col.paid_amount, col.payment_mode, col.approval_status, col.approval_remarks,
           col.approved_at, l.loan_no, c.full_name AS customer_name, b.branch_name, ap.full_name AS approved_by_name
    FROM collections col
    JOIN loans l ON l.id = col.loan_id
    JOIN customers c ON c.id = col.customer_id
    JOIN branches b ON b.id = col.branch_id
    LEFT JOIN staff ap ON ap.id = col.approved_by
    WHERE col.approval_status IN ('APPROVED', 'REJECTED') AND col.approved_by IS NOT NULL ${colScope.sql}
    ORDER BY col.id DESC
    LIMIT 10
  `).all(...colScope.params);

  const waivers = db.prepare(`
    SELECT pw.*, l.loan_no, l.loan_category, c.full_name AS customer_name, c.mobile AS customer_mobile,
           c.customer_code, b.branch_name, li.installment_no, li.due_date, reqs.full_name AS requested_by_name
    FROM penalty_waivers pw
    JOIN loans l ON l.id = pw.loan_id
    JOIN customers c ON c.id = pw.customer_id
    JOIN branches b ON b.id = pw.branch_id
    LEFT JOIN loan_installments li ON li.id = pw.installment_id
    LEFT JOIN staff reqs ON reqs.id = pw.requested_by
    WHERE pw.status = 'PENDING' ${wavScope.sql}
    ORDER BY pw.id DESC
  `).all(...wavScope.params);

  res.json({
    canApprove: isSupervisor(req.user),
    counts: {
      groupLoans: groupLoans.length,
      individualLoans: individualLoans.length,
      collections: collections.length,
      waivers: waivers.length,
      total: groupLoans.length + individualLoans.length + collections.length + waivers.length
    },
    groupLoans,
    individualLoans,
    collections,
    waivers,
    recentLoanDecisions,
    recentCollectionDecisions
  });
});

router.post('/approvals/loans/:id/decision', requireAuth, (req, res) => {
  if (!isSupervisor(req.user)) {
    return res.status(403).json({ error: 'Only Super Admin and Manager roles can approve or reject requests' });
  }
  try {
    const updated = runInTransaction((tx) => decideLoanApprovalTx(tx, req.params.id, req.user, req.body || {}));
    res.json({ ok: true, loan: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

function handleCollectionApprovalDecision(req, res) {
  if (!isSupervisor(req.user)) {
    return res.status(403).json({ error: 'Only Super Admin and Manager roles can approve or reject requests' });
  }
  try {
    const { decision = 'APPROVED', remarks = '' } = req.body || {};
    const normDecision = String(decision).toUpperCase() === 'REJECTED' ? 'REJECTED' : 'APPROVED';
    const result = runInTransaction((tx) => {
      const col = tx.prepare('SELECT * FROM collections WHERE id = ?').get(req.params.id);
      if (!col) throw new Error('Collection receipt not found');
      if (col.approval_status !== 'PENDING') throw new Error('Collection already processed');

      if (normDecision === 'REJECTED') {
        const nowIso = new Date().toISOString().slice(0, 19).replace('T', ' ');
        tx.prepare(`
          UPDATE collections
          SET approval_status = 'REJECTED', approved_by = ?, approved_at = ?, approval_remarks = ?
          WHERE id = ?
        `).run(req.user.id, nowIso, remarks || '', col.id);
        return tx.prepare('SELECT * FROM collections WHERE id = ?').get(col.id);
      }

      return applyApprovedCollectionTx(tx, col, req.user.id, remarks || '');
    });

    res.json({ ok: true, collection: result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

router.post('/approvals/collections/:id/decision', requireAuth, handleCollectionApprovalDecision);
router.post('/collections/:id/approve', requireAuth, handleCollectionApprovalDecision);

// ============================================================================
// 2. BILLING MODULE (Group & Individual EMI Sheets, Batch Collect, Pre-Closure)
// ============================================================================
router.get('/billing/group-sheet/:groupId', requireAuth, requirePerm('billing', 'view'), (req, res) => {
  const today = req.query.date || new Date().toISOString().slice(0, 10);
  const calendar = getCollectionCalendar();
  const group = db.prepare(`
    SELECT g.*, b.branch_name, b.address AS branch_address, b.contact_number AS branch_contact, loc.location_name
    FROM groups_master g
    JOIN branches b ON b.id = g.branch_id
    JOIN locations loc ON loc.id = g.location_id
    WHERE g.id = ?
  `).get(req.params.groupId);
  if (!group) return res.status(404).json({ error: 'Group not found' });

  const scope = buildScopeFilter(req.user, {
    branchCol: 'l.branch_id',
    ownerCols: ['l.staff_id', 'l.created_by']
  });

  const loans = db.prepare(`
    SELECT l.*, c.full_name AS customer_name, c.mobile AS customer_mobile, c.customer_code
    FROM loans l
    JOIN customers c ON c.id = l.customer_id
    WHERE l.group_id = ? AND l.loan_status = 'ACTIVE' ${scope.sql}
    ORDER BY c.full_name ASC
  `).all(group.id, ...scope.params);

  const members = loans.map((loan) => {
    const unpaid = db.prepare("SELECT * FROM loan_installments WHERE loan_id = ? AND status != 'PAID' ORDER BY installment_no ASC").all(loan.id);
    const nextInst = unpaid[0] || null;
    const arrears = unpaid
      .filter((i) => i.due_date < today)
      .reduce((s, i) => round2(s + (i.total_due - i.paid_amount)), 0);
    const currentDue = nextInst ? round2(nextInst.total_due - nextInst.paid_amount) : 0;
    const scheduleDate = collectionDateInfo(nextInst?.due_date || today, calendar);

    return {
      loan_id: loan.id,
      loan_no: loan.loan_no,
      installment_frequency: loan.installment_frequency,
      interest_basis: loan.interest_basis || 'ANNUAL',
      customer_id: loan.customer_id,
      customer_code: loan.customer_code,
      customer_name: loan.customer_name,
      customer_mobile: loan.customer_mobile,
      installment_no: nextInst?.installment_no || loan.tenure,
      due_date: nextInst?.due_date || today,
      scheduled_collection_date: scheduleDate.collectionDate,
      collection_date_shifted: scheduleDate.shifted,
      collection_date_shift_reason: scheduleDate.reason,
      emi_due: nextInst ? round2((nextInst.principal_due - nextInst.paid_principal) + (nextInst.interest_due - nextInst.paid_interest)) : 0,
      savings_due: nextInst ? round2(Math.max(0, (nextInst.savings_due || 0) - (nextInst.paid_savings || 0))) : 0,
      arrears_due: arrears,
      penalty_due: getLoanPenaltyDue(loan.id, loan.penalty_amount, today),
      total_due_now: currentDue,
      outstanding_principal: round2(loan.outstanding_principal || 0),
      outstanding_balance: round2(loan.outstanding_principal + loan.outstanding_interest),
      unpaid_installments: unpaid.map((i) => ({
        installment_no: i.installment_no,
        due_date: i.due_date,
        total_due: round2(i.total_due),
        paid_amount: round2(i.paid_amount),
        unpaid_balance: round2(Math.max(0, Number(i.total_due || 0) - Number(i.paid_amount || 0))),
        status: i.status
      }))
    };
  });

  res.json({ group, members });
});

router.get('/billing/individual-sheet', requireAuth, requirePerm('billing', 'view'), (req, res) => {
  const { frequency = 'WEEKLY', q = '', branchId = '' } = req.query;
  const today = req.query.date || new Date().toISOString().slice(0, 10);
  const calendar = getCollectionCalendar();
  const upFreq = String(frequency || 'WEEKLY').toUpperCase();
  const scope = buildScopeFilter(req.user, {
    branchCol: 'l.branch_id',
    ownerCols: ['l.staff_id', 'l.created_by'],
    requestedBranchId: branchId
  });

  let sql = `
    SELECT l.*, c.full_name AS customer_name, c.mobile AS customer_mobile, c.customer_code, b.branch_name
    FROM loans l
    JOIN customers c ON c.id = l.customer_id
    JOIN branches b ON b.id = l.branch_id
    WHERE l.loan_category = 'INDIVIDUAL' AND l.loan_status = 'ACTIVE' ${scope.sql}
  `;
  const params = [...scope.params];
  if (upFreq === 'MONTHLY_FLAT' || upFreq === 'MONTHLY_REDUCING' || upFreq === 'MONTHLY_INTEREST') {
    sql += " AND l.interest_basis = 'MONTHLY'";
  } else if (upFreq === 'MONTHLY') {
    sql += " AND l.installment_frequency = 'MONTHLY' AND COALESCE(l.interest_basis, 'ANNUAL') != 'MONTHLY'";
  } else if (upFreq && upFreq !== 'ALL') {
    sql += ' AND l.installment_frequency = ?';
    params.push(upFreq);
  }
  if (q) {
    sql += ' AND (c.full_name LIKE ? OR c.mobile LIKE ? OR l.loan_no LIKE ? OR c.customer_code LIKE ?)';
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  sql += ' ORDER BY c.full_name ASC';

  const loans = db.prepare(sql).all(...params);
  const rows = loans.map((loan) => {
    const unpaid = db.prepare("SELECT * FROM loan_installments WHERE loan_id = ? AND status != 'PAID' ORDER BY installment_no ASC").all(loan.id);
    const nextInst = unpaid[0] || null;
    const isMonthlyInterest = String(loan.interest_basis || '').toUpperCase() === 'MONTHLY';
    const monthlyInterestDue = isMonthlyInterest
      ? (loan.outstanding_principal <= 0.01 ? 0 : round2((loan.principal_amount * Number(loan.monthly_interest_rate || 0)) / 100))
      : 0;
    const arrears = isMonthlyInterest
      ? 0
      : unpaid
          .filter((i) => i.due_date < today)
          .reduce((s, i) => round2(s + (i.total_due - i.paid_amount)), 0);
    const currentDue = isMonthlyInterest
      ? monthlyInterestDue
      : (nextInst ? round2(nextInst.total_due - nextInst.paid_amount) : 0);
    const scheduleDate = collectionDateInfo(nextInst?.due_date || today, calendar);

    return {
      loan_id: loan.id,
      loan_no: loan.loan_no,
      branch_name: loan.branch_name,
      installment_frequency: loan.installment_frequency,
      interest_basis: loan.interest_basis || 'ANNUAL',
      monthly_interest_rate: Number(loan.monthly_interest_rate || 0),
      monthly_style: loan.monthly_style || '',
      principal_amount: round2(loan.principal_amount),
      outstanding_principal: round2(loan.outstanding_principal),
      interest_due_now: monthlyInterestDue,
      customer_id: loan.customer_id,
      customer_code: loan.customer_code,
      customer_name: loan.customer_name,
      customer_mobile: loan.customer_mobile,
      installment_no: nextInst?.installment_no || loan.tenure,
      due_date: nextInst?.due_date || today,
      scheduled_collection_date: scheduleDate.collectionDate,
      collection_date_shifted: scheduleDate.shifted,
      collection_date_shift_reason: scheduleDate.reason,
      emi_due: isMonthlyInterest
        ? monthlyInterestDue
        : (nextInst ? round2((nextInst.principal_due - nextInst.paid_principal) + (nextInst.interest_due - nextInst.paid_interest)) : 0),
      savings_due: nextInst ? round2(Math.max(0, (nextInst.savings_due || 0) - (nextInst.paid_savings || 0))) : 0,
      arrears_due: arrears,
      penalty_due: getLoanPenaltyDue(loan.id, loan.penalty_amount, today),
      total_due_now: currentDue,
      due_status: arrears > 0 ? 'OVERDUE' : nextInst?.due_date === today ? 'DUE_TODAY' : 'UPCOMING',
      outstanding_balance: round2(loan.outstanding_principal + (isMonthlyInterest ? monthlyInterestDue : loan.outstanding_interest)),
      unpaid_installments: unpaid.map((i) => ({
        installment_no: i.installment_no,
        due_date: i.due_date,
        total_due: round2(i.total_due),
        paid_amount: round2(i.paid_amount),
        unpaid_balance: round2(Math.max(0, Number(i.total_due || 0) - Number(i.paid_amount || 0))),
        status: i.status
      }))
    };
  });

  res.json(rows);
});

router.post('/billing/collect-batch', requireAuth, requirePerm('billing', 'create'), (req, res) => {
  try {
    const {
      items = [], collectionDate, paymentMode = 'CASH', paymentRef = '', remarks = '',
      submitForApproval = false, gpsLat = null, gpsLng = null, gpsCapturedAt = ''
    } = req.body || {};
    const validItems = items.filter((it) => {
      const tot = Number(it.paidAmount || 0);
      const splitTot = Number(it.interestPaid || 0) + Number(it.principalPaid || 0);
      return tot > 0 || splitTot > 0;
    });
    if (validItems.length === 0) {
      return res.status(400).json({ error: 'Enter at least one positive collection amount' });
    }

    const approvalStatus = (submitForApproval || !isSupervisor(req.user)) ? 'PENDING' : 'APPROVED';
    const batchReceiptNo = validItems.length > 1 ? `GRP-RCP-${Date.now().toString().slice(-6)}` : '';
    const receipts = runInTransaction((tx) => {
      const list = validItems.map((it) => {
        const interestPaid = it.interestPaid !== undefined && it.interestPaid !== '' ? Number(it.interestPaid) : null;
        const principalPaid = it.principalPaid !== undefined && it.principalPaid !== '' ? Number(it.principalPaid) : null;
        const computedPaid = (interestPaid !== null || principalPaid !== null)
          ? round2((interestPaid || 0) + (principalPaid || 0))
          : Number(it.paidAmount);
        return recordCollectionTx(tx, {
          loanId: it.loanId,
          paidAmount: computedPaid > 0 ? computedPaid : Number(it.paidAmount),
          interestPaid,
          principalPaid,
          penaltyAmount: Number(it.penaltyAmount || 0),
          targetInstallmentNo: it.targetInstallmentNo ? Number(it.targetInstallmentNo) : null,
          paymentMode: it.paymentMode || paymentMode,
          paymentRef: it.paymentRef || paymentRef,
          collectionDate,
          requestId: it.requestId,
          remarks: it.remarks || remarks,
          batchReceiptNo,
          staffId: req.user.id,
          approvalStatus,
          gpsLat: it.gpsLat ?? gpsLat,
          gpsLng: it.gpsLng ?? gpsLng,
          gpsCapturedAt: it.gpsCapturedAt || gpsCapturedAt
        });
      });
      logAudit(tx, {
        actorId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role_code,
        branchId: list[0]?.branch_id || null,
        moduleKey: 'billing',
        actionType: 'CREATE',
        entityType: 'COLLECTION_BATCH',
        entityId: batchReceiptNo || list[0]?.receipt_no || '',
        summary: `Posted ${list.length} EMI receipt(s) (${approvalStatus})`
      });
      return list;
    });

    res.status(201).json({ batchReceiptNo, approvalStatus, receipts });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/collections', requireAuth, requirePerm('billing', 'create'), (req, res) => {
  try {
    const {
      loanId, paidAmount, interestPaid = null, principalPaid = null, penaltyAmount = 0, targetInstallmentNo = null,
      paymentMode = 'CASH', paymentRef = '', collectionDate, requestId, remarks = '',
      submitForApproval = false, gpsLat = null, gpsLng = null, gpsCapturedAt = ''
    } = req.body || {};

    const intVal = interestPaid !== null && interestPaid !== '' ? Number(interestPaid) : null;
    const prinVal = principalPaid !== null && principalPaid !== '' ? Number(principalPaid) : null;
    const totalAmt = (intVal !== null || prinVal !== null) ? round2((intVal || 0) + (prinVal || 0)) : Number(paidAmount);

    if (!loanId || totalAmt <= 0) {
      return res.status(400).json({ error: 'Loan and positive collection amount are required' });
    }

    const approvalStatus = (submitForApproval || !isSupervisor(req.user)) ? 'PENDING' : 'APPROVED';
    const receipt = runInTransaction((tx) => {
      const rec = recordCollectionTx(tx, {
        loanId, paidAmount: totalAmt, interestPaid: intVal, principalPaid: prinVal,
        penaltyAmount, targetInstallmentNo: targetInstallmentNo ? Number(targetInstallmentNo) : null,
        paymentMode, paymentRef, collectionDate, requestId, remarks, staffId: req.user.id, approvalStatus,
        gpsLat, gpsLng, gpsCapturedAt
      });
      logAudit(tx, {
        actorId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role_code,
        branchId: rec.branch_id,
        moduleKey: 'billing',
        actionType: 'CREATE',
        entityType: 'COLLECTION',
        entityId: rec.receipt_no,
        summary: `Collected ₹${rec.paid_amount} on ${rec.loan_no} (${approvalStatus})`
      });
      return rec;
    });
    res.status(201).json(receipt);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/billing/receipts', requireAuth, requirePerm('billing', 'view'), (req, res) => {
  const { q = '', type = '', branchId = '' } = req.query;
  const scope = buildScopeFilter(req.user, {
    branchCol: 'col.branch_id',
    ownerCols: ['col.collected_by', 'l.staff_id'],
    requestedBranchId: branchId
  });
  let sql = `
    SELECT col.*, l.loan_no, l.loan_category, l.installment_frequency, l.interest_basis,
           l.monthly_interest_rate, l.outstanding_principal, l.outstanding_interest,
           c.full_name AS customer_name, c.mobile AS customer_mobile, c.customer_code,
           b.branch_name, b.address AS branch_address, b.contact_number AS branch_contact,
           g.group_name, g.group_code, s.full_name AS staff_name
    FROM collections col
    JOIN loans l ON l.id = col.loan_id
    JOIN customers c ON c.id = col.customer_id
    JOIN branches b ON b.id = col.branch_id
    LEFT JOIN groups_master g ON g.id = col.group_id
    LEFT JOIN staff s ON s.id = col.collected_by
    WHERE 1=1 ${scope.sql}
  `;
  const params = [...scope.params];
  if (type === 'SETTLEMENT') sql += ' AND col.is_settlement = 1';
  if (type === 'REGULAR') sql += ' AND col.is_settlement = 0';
  if (q) {
    sql += ' AND (col.receipt_no LIKE ? OR l.loan_no LIKE ? OR c.full_name LIKE ? OR c.mobile LIKE ?)';
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  sql += ' ORDER BY col.collection_date DESC, col.id DESC';
  res.json(db.prepare(sql).all(...params));
});

router.post('/billing/receipts/:id/reprint', requireAuth, requirePerm('billing', 'view'), (req, res) => {
  try {
    const updated = runInTransaction((tx) => {
      const existing = tx.prepare('SELECT * FROM collections WHERE id = ?').get(Number(req.params.id));
      if (!existing) throw new Error('Receipt not found');
      tx.prepare('UPDATE collections SET reprint_count = COALESCE(reprint_count, 0) + 1 WHERE id = ?').run(existing.id);
      logAudit(tx, {
        actorId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role_code,
        branchId: existing.branch_id,
        moduleKey: 'billing',
        actionType: 'REPRINT',
        entityType: 'COLLECTION',
        entityId: existing.receipt_no,
        summary: `Reprinted receipt ${existing.receipt_no}`
      });
      return fetchEnrichedCollectionById(tx, existing.id);
    });
    res.json({ ...updated, isReprint: true });
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

router.get('/billing/settlements', requireAuth, requirePerm('billing', 'view'), (req, res) => {
  const { q = '', branchId = '' } = req.query;
  const scope = buildScopeFilter(req.user, {
    branchCol: 'l.branch_id',
    ownerCols: ['l.staff_id', 'st.settled_by'],
    requestedBranchId: branchId
  });
  let sql = `
    SELECT st.*, l.loan_no, l.loan_category, c.full_name AS customer_name, c.mobile AS customer_mobile,
           b.branch_name, g.group_name
    FROM settlements st
    JOIN loans l ON l.id = st.loan_id
    JOIN customers c ON c.id = l.customer_id
    JOIN branches b ON b.id = l.branch_id
    LEFT JOIN groups_master g ON g.id = l.group_id
    WHERE 1=1 ${scope.sql}
  `;
  const params = [...scope.params];
  if (q) {
    sql += ' AND (st.settlement_no LIKE ? OR st.receipt_no LIKE ? OR l.loan_no LIKE ? OR c.full_name LIKE ?)';
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  sql += ' ORDER BY st.id DESC';
  res.json(db.prepare(sql).all(...params));
});

router.get('/loans/:id/settlement-quote', requireAuth, (req, res) => {
  const loan = db.prepare(`
    SELECT l.*, c.full_name AS customer_name,
           COALESCE(s.late_penalty_pct, 2.0) AS late_penalty_pct,
           COALESCE(s.preclosure_charge_pct, 2.0) AS preclosure_charge_pct
    FROM loans l
    JOIN customers c ON c.id = l.customer_id
    LEFT JOIN schemes s ON s.id = l.scheme_id
    WHERE l.id = ?
  `).get(req.params.id);
  if (!loan) return res.status(404).json({ error: 'Loan not found' });

  const today = new Date().toISOString().slice(0, 10);
  const pendingInsts = db.prepare("SELECT * FROM loan_installments WHERE loan_id = ? AND status != 'PAID'").all(loan.id);
  const isMonthly = String(loan.interest_basis || '').toUpperCase() === 'MONTHLY';
  const effectiveOutInterest = isMonthly
    ? (loan.outstanding_principal > 0.01 ? round2((loan.principal_amount * Number(loan.monthly_interest_rate || 0)) / 100) : 0)
    : round2(loan.outstanding_interest);
  const penalty = calculateOverduePenalty(pendingInsts, loan.late_penalty_pct, today);
  const preclosureCharges = round2((loan.outstanding_principal * Number(loan.preclosure_charge_pct || 0)) / 100);
  const totalSettlementAmount = round2(loan.outstanding_principal + effectiveOutInterest + penalty + preclosureCharges);

  res.json({
    loan,
    pendingInstallments: pendingInsts.length,
    outstandingPrincipal: loan.outstanding_principal,
    outstandingInterest: effectiveOutInterest,
    penalty,
    preclosureCharges,
    totalSettlementAmount
  });
});

router.post('/loans/:id/settle', requireAuth, requirePerm('billing', 'create'), (req, res) => {
  try {
    const {
      settlementDate, penaltyAmount = 0, preclosureCharges = 0,
      interestAmount = null,
      paymentMode = 'CASH', paymentRef = ''
    } = req.body || {};

    const settled = runInTransaction((tx) => {
      const loan = tx.prepare('SELECT * FROM loans WHERE id = ?').get(req.params.id);
      if (!loan) throw new Error('Loan not found');
      if (loan.loan_status === 'CLOSED') throw new Error('Loan is already closed');
      if (loan.approval_status !== 'APPROVED') throw new Error(`Loan ${loan.loan_no} must be approved before settlement`);

      const cust = tx.prepare('SELECT * FROM customers WHERE id = ?').get(loan.customer_id);
      const sDate = normalizeIsoDateInput(settlementDate);
      const pendingInstCount = tx.prepare("SELECT COUNT(*) AS cnt FROM loan_installments WHERE loan_id = ? AND status != 'PAID'").get(loan.id).cnt;

      const isMonthly = String(loan.interest_basis || '').toUpperCase() === 'MONTHLY';
      const settlementInterest = interestAmount !== null && interestAmount !== ''
        ? round2(Math.max(0, Number(interestAmount)))
        : (isMonthly
          ? (loan.outstanding_principal > 0.01 ? round2((loan.principal_amount * Number(loan.monthly_interest_rate || 0)) / 100) : 0)
          : round2(loan.outstanding_interest));

      const totalSettlement = round2(
        loan.outstanding_principal + settlementInterest + Number(penaltyAmount) + Number(preclosureCharges)
      );

      tx.prepare(`
        UPDATE loan_installments
        SET paid_principal = principal_due, paid_interest = interest_due, paid_amount = total_due, status = 'PAID', paid_date = ?
        WHERE loan_id = ? AND status != 'PAID'
      `).run(sDate, loan.id);

      tx.prepare("UPDATE loans SET outstanding_principal = 0, outstanding_interest = 0, loan_status = 'CLOSED' WHERE id = ?").run(loan.id);

      const receiptNo = generatePrefixedCode(tx, 'preclosureReceipt', 'collections', 'receipt_no');
      const settlementNo = generatePrefixedCode(tx, 'preclosureReceipt', 'settlements', 'settlement_no', 'SET');
      appendLoanStageTx(tx, loan.id, 'CLOSED', `Pre-closed via settlement ${settlementNo}`, req.user);

      const colInsert = tx.prepare(`
        INSERT INTO collections
          (receipt_no, loan_id, customer_id, group_id, branch_id, collected_by, collection_date,
           due_installment_no, paid_amount, principal_amount, interest_amount, savings_amount, penalty_amount,
           balance_after, payment_mode, payment_ref, is_settlement, approval_status, approved_by, approved_at, remarks)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?, 1, 'APPROVED', ?, ?, 'Full Loan Pre-closure Settlement')
      `).run(
        receiptNo, loan.id, loan.customer_id, loan.group_id || null, loan.branch_id, req.user.id, sDate,
        loan.tenure, totalSettlement, loan.outstanding_principal, settlementInterest,
        round2(Number(penaltyAmount) + Number(preclosureCharges)), paymentMode, paymentRef,
        req.user.id, new Date().toISOString().slice(0, 19).replace('T', ' ')
      );

      tx.prepare(`
        INSERT INTO settlements
          (settlement_no, loan_id, receipt_no, settlement_date, outstanding_principal, outstanding_interest,
           pending_installments, penalty_amount, preclosure_charges, total_settlement_amount, payment_mode, settled_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        settlementNo, loan.id, receiptNo, sDate, loan.outstanding_principal, settlementInterest,
        pendingInstCount, round2(penaltyAmount), round2(preclosureCharges), totalSettlement, paymentMode, req.user.id
      );

      const payLedger = getPaymentLedgerCode(paymentMode);
      const lines = [{ ledgerCode: payLedger, debit: totalSettlement, credit: 0 }];
      if (loan.outstanding_principal > 0) lines.push({ ledgerCode: '1201', debit: 0, credit: loan.outstanding_principal });
      if (settlementInterest > 0) lines.push({ ledgerCode: '4001', debit: 0, credit: settlementInterest });
      const chg = round2(Number(penaltyAmount) + Number(preclosureCharges));
      if (chg > 0) lines.push({ ledgerCode: '4003', debit: 0, credit: chg });

      postJournalVoucher(tx, {
        voucherNo: `JV-${receiptNo}`,
        entryDate: sDate,
        branchId: loan.branch_id,
        sourceType: 'SETTLEMENT',
        sourceId: loan.id,
        narration: `Loan Settlement ${receiptNo} (${cust.full_name} · ${loan.loan_no})`,
        createdBy: req.user.id,
        lines
      });

      logAudit(tx, {
        actorId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role_code,
        branchId: loan.branch_id,
        moduleKey: 'billing',
        actionType: 'SETTLE',
        entityType: 'LOAN',
        entityId: loan.loan_no,
        summary: `Full Settlement ${settlementNo} (${receiptNo}) · ₹${totalSettlement}`
      });

      const receipt = fetchEnrichedCollectionById(tx, colInsert.lastInsertRowid);
      return { settlementNo, receiptNo, totalSettlement, receipt };
    });

    res.status(201).json(settled);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// 3. PENDING LIST MODULE
// ============================================================================
router.get('/pending', requireAuth, requirePerm('pending_list', 'view'), (req, res) => {
  const { scope = 'all', date = '', branchId = '', groupId = '', q = '', aging = '', loanType = '' } = req.query;
  const today = date || new Date().toISOString().slice(0, 10);
  const dataScope = buildScopeFilter(req.user, {
    branchCol: 'l.branch_id',
    ownerCols: ['l.staff_id', 'l.created_by'],
    requestedBranchId: branchId
  });

  let sql = `
    SELECT li.*, l.loan_no, l.loan_category, l.installment_frequency, l.penalty_amount AS loan_penalty_amount, l.branch_id, l.group_id, l.customer_id, l.installment_amount,
           c.full_name AS customer_name, c.mobile AS customer_mobile, c.customer_code,
           b.branch_name, g.group_name,
           ROUND(li.total_due - li.paid_amount, 2) AS pending_amount,
           li.due_date AS pending_since,
           CAST(MAX(0, julianday(?) - julianday(li.due_date)) AS INTEGER) AS days_past_due
    FROM loan_installments li
    JOIN loans l ON l.id = li.loan_id
    JOIN customers c ON c.id = l.customer_id
    JOIN branches b ON b.id = l.branch_id
    LEFT JOIN groups_master g ON g.id = l.group_id
    WHERE l.loan_status IN ('ACTIVE', 'OVERDUE') AND li.status != 'PAID' ${dataScope.sql}
  `;
  const params = [today, ...dataScope.params];

  if (scope === 'today') { sql += ' AND li.due_date = ?'; params.push(today); }
  else if (scope === 'overdue') { sql += ' AND li.due_date < ?'; params.push(today); }
  else if (scope === 'group' || loanType === 'GROUP') { sql += " AND l.loan_category = 'GROUP'"; }
  else if (scope === 'individual' || loanType === 'INDIVIDUAL') { sql += " AND l.loan_category = 'INDIVIDUAL'"; }

  const normAging = String(aging || '').toUpperCase();
  if (normAging === '1_30') {
    sql += ' AND CAST(julianday(?) - julianday(li.due_date) AS INTEGER) BETWEEN 1 AND 30';
    params.push(today);
  } else if (normAging === '31_60') {
    sql += ' AND CAST(julianday(?) - julianday(li.due_date) AS INTEGER) BETWEEN 31 AND 60';
    params.push(today);
  } else if (normAging === '61_90') {
    sql += ' AND CAST(julianday(?) - julianday(li.due_date) AS INTEGER) BETWEEN 61 AND 90';
    params.push(today);
  } else if (normAging === '90_PLUS') {
    sql += ' AND CAST(julianday(?) - julianday(li.due_date) AS INTEGER) > 90';
    params.push(today);
  }

  if (groupId) { sql += ' AND l.group_id = ?'; params.push(Number(groupId)); }
  if (q) {
    sql += ' AND (l.loan_no LIKE ? OR c.full_name LIKE ? OR c.mobile LIKE ? OR c.customer_code LIKE ?)';
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }

  sql += ' ORDER BY li.due_date ASC, li.installment_no ASC';
  const calendar = getCollectionCalendar();
  const rows = db.prepare(sql).all(...params).map((row) => {
    const dateInfo = row.loan_category === 'GROUP' ? collectionDateInfo(row.due_date, calendar) : null;
    const overdue = row.due_date < today && Number(row.pending_amount || 0) > 0;
    return {
      ...row,
      estimated_penalty: overdue ? round2(Math.max(0, Number(row.loan_penalty_amount || 0) - Number(row.paid_penalty || 0))) : 0,
      original_due_date: row.due_date,
      scheduled_collection_date: dateInfo?.collectionDate || row.due_date,
      collection_date_shifted: Boolean(dateInfo?.shifted),
      collection_date_shift_reason: dateInfo?.reason || ''
    };
  });
  res.json(rows);
});

// ============================================================================
// 4. REPORTS MODULE (Demand vs Collection, PAR, Ledger Statements, + Standard)
// ============================================================================
router.get('/reports/demand_vs_collection/:groupId/members', requireAuth, requirePerm('reports', 'view'), (req, res) => {
  const { from = '', to = '' } = req.query;
  const gId = Number(req.params.groupId);
  const scope = buildScopeFilter(req.user, {
    branchCol: 'l.branch_id',
    ownerCols: ['l.staff_id', 'l.created_by']
  });
  let sql = `
    SELECT l.id AS loan_id, l.loan_no, l.loan_status, l.installment_frequency, l.penalty_amount AS fixed_penalty_amount,
           c.id AS customer_id, c.customer_code, c.full_name AS customer_name, c.mobile AS customer_mobile,
           COUNT(li.id) AS installments_count,
           MIN(li.due_date) AS first_due_in_range,
           MAX(li.due_date) AS last_due_in_range,
           ROUND(COALESCE(SUM(li.principal_due), 0), 2) AS principal_demand,
           ROUND(COALESCE(SUM(li.interest_due), 0), 2) AS interest_demand,
           ROUND(COALESCE(SUM(li.savings_due), 0), 2) AS savings_demand,
           ROUND(COALESCE(SUM(li.total_due), 0), 2) AS total_demand,
           ROUND(COALESCE(SUM(li.paid_amount), 0), 2) AS collected_amount,
           ROUND(COALESCE(SUM(li.total_due - li.paid_amount), 0), 2) AS balance_due
    FROM loans l
    JOIN customers c ON c.id = l.customer_id
    JOIN loan_installments li ON li.loan_id = l.id
    WHERE l.group_id = ? AND l.disbursement_status = 'DISBURSED' ${scope.sql}
  `;
  const params = [gId, ...scope.params];
  if (from && to) {
    sql += ' AND li.due_date BETWEEN ? AND ?';
    params.push(from, to);
  }
  sql += ' GROUP BY l.id ORDER BY c.full_name ASC';
  const rows = db.prepare(sql).all(...params).map((row) => {
    const overdueRows = db.prepare(`
      SELECT due_date, paid_penalty, paid_date, status FROM loan_installments
      WHERE loan_id = ? AND due_date < ?
    `).all(row.loan_id, new Date().toISOString().slice(0, 10));
    const penaltyDemand = overdueRows.reduce((sum, inst) => {
      const paidOnTime = String(inst.status || '').toUpperCase() === 'PAID' && inst.paid_date && inst.paid_date <= inst.due_date;
      return sum + (paidOnTime ? 0 : Math.max(0, Number(row.fixed_penalty_amount || 0) - Number(inst.paid_penalty || 0)));
    }, 0);
    return { ...row, penalty_demand: round2(penaltyDemand) };
  });
  res.json(rows);
});

router.get('/reports/:type', requireAuth, requirePerm('reports', 'view'), (req, res) => {
  const { type } = req.params;
  const { from = '', to = '', branchId = '', groupId = '', locationId = '', frequency = '', nextCollectionDate = '', collectionDay = '', loanCategory = '' } = req.query;
  const today = new Date().toISOString().slice(0, 10);

  const loanScope = buildScopeFilter(req.user, {
    branchCol: 'l.branch_id',
    ownerCols: ['l.staff_id', 'l.created_by'],
    requestedBranchId: branchId
  });
  const colScope = buildScopeFilter(req.user, {
    branchCol: 'col.branch_id',
    ownerCols: ['col.collected_by', 'l.staff_id'],
    requestedBranchId: branchId
  });
  const grpScope = buildScopeFilter(req.user, {
    branchCol: 'g.branch_id',
    requestedBranchId: branchId,
    allowCustomOwnerSql: (u) => ({
      clause: 'g.staff_id = ? OR EXISTS (SELECT 1 FROM loans l_g WHERE l_g.group_id = g.id AND (l_g.staff_id = ? OR l_g.created_by = ?))',
      params: [Number(u.id), Number(u.id), Number(u.id)]
    })
  });

  if (type === 'demand_vs_collection') {
    const calendar = getCollectionCalendar();
    const dateCond = (from && to)
      ? ' AND li.due_date BETWEEN ? AND ?'
      : (nextCollectionDate ? ' AND li.due_date = ?' : '');
    const dateParams = (from && to) ? [from, to] : (nextCollectionDate ? [nextCollectionDate] : []);
    const arrearCutoff = nextCollectionDate || from || today;

    let sql = `
      SELECT g.id AS group_id, g.group_code, g.group_name, g.collection_type, g.collection_day,
             b.id AS branch_id, b.branch_code, b.branch_name, b.address AS branch_address,
             b.contact_number AS branch_contact, b.manager_name AS branch_manager,
             loc.location_name,
             COALESCE(st.full_name, '-') AS staff_name,
             COALESCE(st.employee_code, '') AS staff_code,
             COALESCE(
               (SELECT MIN(li_nx.due_date)
                FROM loans l_nx
                JOIN loan_installments li_nx ON li_nx.loan_id = l_nx.id
                WHERE l_nx.group_id = g.id AND l_nx.disbursement_status = 'DISBURSED' AND li_nx.status != 'PAID'),
               MIN(li.due_date),
               ''
             ) AS next_collection_date,
             COUNT(DISTINCT l.customer_id) AS total_members,
             COUNT(DISTINCT l.id) AS total_loans,
             ROUND(COALESCE(SUM(li.principal_due), 0), 2) AS principal_demand,
             ROUND(COALESCE(SUM(li.interest_due), 0), 2) AS interest_demand,
             ROUND(COALESCE(SUM(li.savings_due), 0), 2) AS savings_demand,
             ROUND(COALESCE(SUM(li.total_due), 0), 2) AS total_demand,
             ROUND(COALESCE(SUM(li.paid_amount), 0), 2) AS total_collected,
             ROUND(COALESCE(SUM(li.total_due - li.paid_amount), 0), 2) AS balance_due,
             CASE WHEN COALESCE(SUM(li.total_due), 0) > 0
                  THEN ROUND(COALESCE(SUM(li.paid_amount), 0) * 100.0 / SUM(li.total_due), 2)
                  ELSE 0 END AS collection_efficiency_pct
      FROM groups_master g
      JOIN branches b ON b.id = g.branch_id
      LEFT JOIN locations loc ON loc.id = g.location_id
      LEFT JOIN staff st ON st.id = g.staff_id
      LEFT JOIN loans l ON l.group_id = g.id AND l.disbursement_status = 'DISBURSED'
      LEFT JOIN loan_installments li ON li.loan_id = l.id ${dateCond}
      WHERE 1=1 ${grpScope.sql}
    `;
    const params = [...dateParams, ...grpScope.params];
    if (groupId) { sql += ' AND g.id = ?'; params.push(Number(groupId)); }
    if (collectionDay && collectionDay !== 'ALL') {
      sql += " AND UPPER(COALESCE(g.collection_day, '')) = UPPER(?)";
      params.push(String(collectionDay).trim());
    }
    sql += ' GROUP BY g.id ORDER BY g.group_name ASC';

    const groupsRows = db.prepare(sql).all(...params);

    const memberStmtSql = `
      SELECT l.id AS loan_id, l.loan_no, l.loan_status, l.installment_frequency, l.penalty_amount AS fixed_penalty_amount,
             c.id AS customer_id, c.customer_code, c.full_name AS customer_name, c.mobile AS customer_mobile,
             COUNT(li.id) AS installments_count,
             CASE
               WHEN MIN(li.installment_no) = MAX(li.installment_no) THEN CAST(MIN(li.installment_no) AS TEXT)
               ELSE CAST(MIN(li.installment_no) AS TEXT) || '-' || CAST(MAX(li.installment_no) AS TEXT)
             END AS inst_no,
             MIN(li.due_date) AS first_due_in_range,
             MAX(li.due_date) AS last_due_in_range,
             ROUND(COALESCE(SUM(li.principal_due), 0), 2) AS principal_demand,
             ROUND(COALESCE(SUM(li.interest_due), 0), 2) AS interest_demand,
             ROUND(COALESCE(SUM(li.savings_due), 0), 2) AS savings_demand,
             ROUND(COALESCE((
               SELECT SUM(CASE WHEN li_ar.total_due - li_ar.paid_amount > 0 THEN li_ar.total_due - li_ar.paid_amount ELSE 0 END)
               FROM loan_installments li_ar
               WHERE li_ar.loan_id = l.id AND li_ar.due_date < ? AND li_ar.status != 'PAID'
             ), 0), 2) AS arrears_due,
             ROUND(COALESCE(SUM(li.total_due), 0), 2) AS total_demand,
             ROUND(COALESCE(SUM(li.paid_amount), 0), 2) AS collected_amount,
             ROUND(COALESCE(SUM(li.total_due - li.paid_amount), 0), 2) AS balance_due
      FROM loans l
      JOIN customers c ON c.id = l.customer_id
      JOIN loan_installments li ON li.loan_id = l.id ${dateCond}
      WHERE l.group_id = ? AND l.disbursement_status = 'DISBURSED'
      GROUP BY l.id
      ORDER BY c.full_name ASC
    `;
    const memberStmt = db.prepare(memberStmtSql);
    const enriched = groupsRows.map((row) => {
      const members = memberStmt.all(arrearCutoff, ...dateParams, row.group_id).map((member) => {
        const overdueRows = db.prepare(`
          SELECT due_date, paid_penalty, paid_date, status FROM loan_installments
          WHERE loan_id = ? AND due_date < ?
        `).all(member.loan_id, today);
          const penaltyDemand = overdueRows.reduce((sum, inst) => {
            const paidOnTime = String(inst.status || '').toUpperCase() === 'PAID' && inst.paid_date && inst.paid_date <= inst.due_date;
            return sum + (paidOnTime ? 0 : Math.max(0, Number(member.fixed_penalty_amount || 0) - Number(inst.paid_penalty || 0)));
          }, 0);
        return { ...member, penalty_demand: round2(penaltyDemand) };
      });
      const arrearsDemand = round2(members.reduce((sum, m) => sum + Number(m.arrears_due || 0), 0));
      const penaltyDemand = round2(members.reduce((sum, m) => sum + Number(m.penalty_demand || 0), 0));
      const nextDate = collectionDateInfo(row.next_collection_date, calendar);
      return {
        ...row,
        scheduled_collection_date: nextDate.collectionDate,
        collection_date_shifted: nextDate.shifted,
        collection_date_shift_reason: nextDate.reason,
        arrears_demand: arrearsDemand,
        penalty_demand: penaltyDemand,
        members: members.map((member) => {
          const dueDate = collectionDateInfo(member.first_due_in_range, calendar);
          return {
            ...member,
            scheduled_collection_date: dueDate.collectionDate,
            collection_date_shifted: dueDate.shifted,
            collection_date_shift_reason: dueDate.reason
          };
        })
      };
    });

    return res.json(enriched);
  }

  if (type === 'par') {
    let sql = `
      SELECT l.loan_no, l.loan_category, c.full_name AS customer_name, c.mobile, b.branch_name,
             COALESCE(g.group_name, '-') AS group_name,
             l.outstanding_principal,
             MIN(li.due_date) AS oldest_due_date,
             CAST(julianday(?) - julianday(MIN(li.due_date)) AS INTEGER) AS dpd,
             CASE
               WHEN julianday(?) - julianday(MIN(li.due_date)) > 90 THEN 'PAR 90+'
               WHEN julianday(?) - julianday(MIN(li.due_date)) > 30 THEN 'PAR 31-90'
               ELSE 'PAR 1-30'
             END AS par_bucket,
             ROUND(SUM(li.total_due - li.paid_amount), 2) AS overdue_amount
      FROM loan_installments li
      JOIN loans l ON l.id = li.loan_id
      JOIN customers c ON c.id = l.customer_id
      JOIN branches b ON b.id = l.branch_id
      LEFT JOIN groups_master g ON g.id = l.group_id
      WHERE l.loan_status = 'ACTIVE' AND li.status != 'PAID' AND li.due_date < ? ${loanScope.sql}
    `;
    const params = [today, today, today, today, ...loanScope.params];
    sql += ' GROUP BY l.id ORDER BY dpd DESC';
    return res.json(db.prepare(sql).all(...params));
  }

  if (type === 'ledger_statements') {
    const dbkScope = buildScopeFilter(req.user, {
      branchCol: 'dbk.branch_id',
      ownerCols: ['dbk.created_by'],
      requestedBranchId: branchId
    });
    let sql = `
      SELECT dbk.entry_date, dbk.voucher_no, al.ledger_code, al.ledger_name, al.account_group,
             dbk.narration, jl.debit_amount, jl.credit_amount
      FROM journal_lines jl
      JOIN day_book dbk ON dbk.id = jl.day_book_id
      JOIN accounting_ledgers al ON al.ledger_code = jl.ledger_code
      WHERE 1=1 ${dbkScope.sql}
    `;
    const params = [...dbkScope.params];
    if (from && to) { sql += ' AND dbk.entry_date BETWEEN ? AND ?'; params.push(from, to); }
    sql += ' ORDER BY dbk.entry_date DESC, dbk.id DESC';
    return res.json(db.prepare(sql).all(...params));
  }

  if (type === 'loan' || type === 'group_wise' || type === 'individual_loan') {
    let sql = `
      SELECT l.id, l.loan_no, l.loan_category, l.loan_date, l.first_due_date, l.principal_amount, l.interest_type, l.interest_method,
             l.interest_rate, l.tenure,
             CASE WHEN l.interest_basis = 'MONTHLY' THEN 'Monthly Interest (Flat)' ELSE l.installment_frequency END AS installment_frequency,
             l.installment_amount, l.total_interest, l.total_repayable, l.net_disbursement,
             l.outstanding_principal, l.outstanding_interest, l.loan_status, l.approval_status,
             c.customer_code, c.full_name AS customer_name, c.mobile AS customer_mobile,
             b.branch_name, COALESCE(loc.location_name, '-') AS location_name,
             COALESCE(g.group_name, '-') AS group_name,
             COALESCE(st.full_name, '-') AS staff_name
      FROM loans l
      JOIN customers c ON c.id = l.customer_id
      JOIN branches b ON b.id = l.branch_id
      LEFT JOIN locations loc ON loc.id = l.location_id
      LEFT JOIN groups_master g ON g.id = l.group_id
      LEFT JOIN staff st ON st.id = l.staff_id
      WHERE 1=1 ${loanScope.sql}
    `;
    const params = [...loanScope.params];
    if (type === 'group_wise') sql += " AND l.loan_category = 'GROUP'";
    if (type === 'individual_loan') sql += " AND l.loan_category = 'INDIVIDUAL'";
    if (groupId) { sql += ' AND l.group_id = ?'; params.push(Number(groupId)); }
    if (locationId) { sql += ' AND l.location_id = ?'; params.push(Number(locationId)); }
    if (frequency && frequency !== 'ALL') {
      if (frequency === 'MONTHLY_FLAT' || frequency === 'MONTHLY_REDUCING') sql += " AND l.interest_basis = 'MONTHLY'";
      else { sql += ' AND l.installment_frequency = ?'; params.push(frequency); }
    }
    if (from && to) { sql += ' AND l.loan_date BETWEEN ? AND ?'; params.push(from, to); }
    sql += ' ORDER BY l.id DESC';
    const loanRows = db.prepare(sql).all(...params);
    const instStmt = db.prepare('SELECT installment_no, status FROM loan_installments WHERE loan_id = ? ORDER BY installment_no ASC');
    const enrichedLoans = loanRows.map((lr) => {
      const insts = instStmt.all(lr.id);
      const isPending = lr.approval_status === 'PENDING';
      const paidList = isPending ? [] : insts.filter((i) => i.status === 'PAID').map((i) => `#${i.installment_no}`);
      const unpaidList = (isPending ? insts : insts.filter((i) => i.status !== 'PAID')).map((i) => `#${i.installment_no}${!isPending && i.status === 'PARTIAL' ? '(P)' : ''}`);
      return {
        ...lr,
        due_count: `${insts.length || lr.tenure} / ${paidList.length}`,
        paid_terms: paidList.length > 0 ? paidList.join(', ') : 'None',
        unpaid_terms: unpaidList.length > 0 ? unpaidList.join(', ') : 'All Paid'
      };
    });
    return res.json(enrichedLoans);
  }

  if (type === 'collection') {
    let sql = `
      SELECT col.receipt_no, col.collection_date, l.loan_no, l.loan_category, c.full_name AS customer_name,
             b.branch_name, COALESCE(g.group_name, '-') AS group_name, s.full_name AS staff_name,
             col.payment_mode, col.principal_amount, col.interest_amount, col.savings_amount, col.penalty_amount, col.paid_amount,
             col.approval_status
      FROM collections col
      JOIN loans l ON l.id = col.loan_id
      JOIN customers c ON c.id = col.customer_id
      JOIN branches b ON b.id = col.branch_id
      LEFT JOIN groups_master g ON g.id = col.group_id
      LEFT JOIN staff s ON s.id = col.collected_by
      WHERE col.approval_status = 'APPROVED' ${colScope.sql}
    `;
    const params = [...colScope.params];
    if (from && to) { sql += ' AND col.collection_date BETWEEN ? AND ?'; params.push(from, to); }
    sql += ' ORDER BY col.id DESC';
    return res.json(db.prepare(sql).all(...params));
  }

  if (type === 'branch_wise') {
    const brScope = buildScopeFilter(req.user, {
      branchCol: 'b.id',
      ownerCols: [],
      requestedBranchId: branchId,
      allowCustomOwnerSql: () => null
    });
    return res.json(db.prepare(`
      SELECT b.branch_code, b.branch_name,
             COUNT(DISTINCT l.id) AS total_loans,
             COALESCE(SUM(l.principal_amount), 0) AS total_disbursed,
             COALESCE(SUM(l.outstanding_principal), 0) AS total_outstanding,
             COALESCE((SELECT SUM(c.paid_amount) FROM collections c WHERE c.branch_id = b.id AND c.approval_status = 'APPROVED'), 0) AS total_collected
      FROM branches b
      LEFT JOIN loans l ON l.branch_id = b.id AND l.approval_status = 'APPROVED'
      WHERE 1=1 ${brScope.sql}
      GROUP BY b.id
    `).all(...brScope.params));
  }

  if (type === 'staff_wise') {
    const stScope = buildScopeFilter(req.user, {
      branchCol: 's.branch_id',
      ownerCols: ['s.id'],
      requestedBranchId: branchId
    });
    return res.json(db.prepare(`
      SELECT s.employee_code, s.full_name, r.role_name,
             COUNT(c.id) AS receipts_count,
             COALESCE(SUM(c.paid_amount), 0) AS total_collected
      FROM staff s
      JOIN roles r ON r.id = s.role_id
      LEFT JOIN collections c ON c.collected_by = s.id AND c.approval_status = 'APPROVED'
      WHERE 1=1 ${stScope.sql}
      GROUP BY s.id
      ORDER BY total_collected DESC
    `).all(...stScope.params));
  }

  if (type === 'bill_reports') {
    let sql = `
      SELECT col.receipt_no, col.collection_date, col.loan_id, l.loan_no, l.loan_category,
             CASE WHEN l.interest_basis = 'MONTHLY' THEN 'Monthly Interest (Flat)' ELSE l.installment_frequency END AS collection_type,
             c.full_name AS customer_name, c.mobile AS customer_mobile,
             COALESCE(g.group_name, '-') AS group_name, b.branch_name,
             COALESCE(s.full_name, '-') AS staff_name,
             col.due_installment_no,
             COALESCE((
               SELECT ROUND(MAX(0, li.total_due - li.paid_amount), 2)
               FROM loan_installments li
               WHERE li.loan_id = col.loan_id AND li.installment_no = col.due_installment_no
             ), 0) AS due_part_unpaid,
             col.payment_mode, col.principal_amount, col.interest_amount,
             col.savings_amount, col.penalty_amount, col.paid_amount, col.balance_after
      FROM collections col
      JOIN loans l ON l.id = col.loan_id
      JOIN customers c ON c.id = col.customer_id
      JOIN branches b ON b.id = col.branch_id
      LEFT JOIN groups_master g ON g.id = col.group_id
      LEFT JOIN staff s ON s.id = col.collected_by
      WHERE col.approval_status = 'APPROVED' ${colScope.sql}
    `;
    const params = [...colScope.params];
    if (groupId) { sql += ' AND col.group_id = ?'; params.push(Number(groupId)); }
    if (frequency && frequency !== 'ALL') {
      if (frequency === 'MONTHLY_FLAT' || frequency === 'MONTHLY_REDUCING') sql += " AND l.interest_basis = 'MONTHLY'";
      else { sql += ' AND l.installment_frequency = ?'; params.push(frequency); }
    }
    if (from && to) { sql += ' AND col.collection_date BETWEEN ? AND ?'; params.push(from, to); }
    sql += ' ORDER BY col.collection_date DESC, col.id DESC';
    const instStmt = db.prepare('SELECT installment_no, status FROM loan_installments WHERE loan_id = ? ORDER BY installment_no ASC');
    const billRows = db.prepare(sql).all(...params).map((r) => {
      const insts = instStmt.all(r.loan_id);
      const unpaidNums = insts.filter((i) => i.status !== 'PAID').map((i) => `#${i.installment_no}`);
      return {
        ...r,
        term_label: `#${r.due_installment_no || 1}`,
        unpaid_terms: unpaidNums.length > 0 ? unpaidNums.join(', ') : 'All Paid'
      };
    });
    return res.json(billRows);
  }

  if (type === 'principal_outstanding') {
    let sql = `
      SELECT l.loan_no, l.loan_date, l.loan_category,
             CASE WHEN l.interest_basis = 'MONTHLY' THEN 'Monthly Interest (Flat)' ELSE l.installment_frequency END AS collection_type,
             c.full_name AS customer_name, c.mobile AS customer_mobile,
             COALESCE(g.group_name, '-') AS group_name, b.branch_name,
             ROUND(l.principal_amount, 2) AS principal_amount,
             ROUND(MAX(0, l.principal_amount - l.outstanding_principal), 2) AS recovered_principal,
             ROUND(l.outstanding_principal, 2) AS outstanding_principal,
             l.loan_status
      FROM loans l
      JOIN customers c ON c.id = l.customer_id
      JOIN branches b ON b.id = l.branch_id
      LEFT JOIN groups_master g ON g.id = l.group_id
      WHERE l.disbursement_status = 'DISBURSED' ${loanScope.sql}
    `;
    const params = [...loanScope.params];
    const normCat = String(loanCategory || '').toUpperCase();
    if (normCat === 'GROUP' || normCat === 'INDIVIDUAL') {
      sql += ' AND l.loan_category = ?';
      params.push(normCat);
    }
    if (groupId) { sql += ' AND l.group_id = ?'; params.push(Number(groupId)); }
    if (frequency && frequency !== 'ALL') {
      if (frequency === 'MONTHLY_FLAT' || frequency === 'MONTHLY_REDUCING') sql += " AND l.interest_basis = 'MONTHLY'";
      else { sql += ' AND l.installment_frequency = ?'; params.push(frequency); }
    }
    if (from && to) { sql += ' AND l.loan_date BETWEEN ? AND ?'; params.push(from, to); }
    sql += ' ORDER BY l.outstanding_principal DESC, l.id DESC';
    return res.json(db.prepare(sql).all(...params));
  }

  if (type === 'interest_outstanding') {
    let sql = `
      SELECT l.loan_no, l.loan_category,
             CASE WHEN l.interest_basis = 'MONTHLY' THEN 'Monthly Interest (Flat)' ELSE l.installment_frequency END AS collection_type,
             c.full_name AS customer_name, c.mobile AS customer_mobile,
             COALESCE(g.group_name, '-') AS group_name, b.branch_name,
             ROUND(l.outstanding_principal, 2) AS outstanding_principal,
             CASE WHEN l.interest_basis = 'MONTHLY' THEN (l.monthly_interest_rate || '% / mo (Flat)') ELSE (l.interest_rate || '% p.a.') END AS interest_rate_label,
             ROUND(COALESCE((SELECT SUM(col.interest_amount) FROM collections col WHERE col.loan_id = l.id AND col.approval_status = 'APPROVED'), 0), 2) AS collected_interest,
             ROUND(CASE WHEN l.interest_basis = 'MONTHLY'
                  THEN (CASE WHEN l.outstanding_principal > 0.01 THEN (l.principal_amount * COALESCE(l.monthly_interest_rate, 0) / 100.0) ELSE 0 END)
                  ELSE l.outstanding_interest END, 2) AS accrued_interest_due,
             ROUND(l.outstanding_interest, 2) AS total_interest_outstanding,
             l.loan_status
      FROM loans l
      JOIN customers c ON c.id = l.customer_id
      JOIN branches b ON b.id = l.branch_id
      LEFT JOIN groups_master g ON g.id = l.group_id
      WHERE l.disbursement_status = 'DISBURSED' AND l.loan_status IN ('ACTIVE', 'OVERDUE') ${loanScope.sql}
    `;
    const params = [...loanScope.params];
    const normCat = String(loanCategory || '').toUpperCase();
    if (normCat === 'GROUP' || normCat === 'INDIVIDUAL') {
      sql += ' AND l.loan_category = ?';
      params.push(normCat);
    }
    if (groupId) { sql += ' AND l.group_id = ?'; params.push(Number(groupId)); }
    if (frequency && frequency !== 'ALL') {
      if (frequency === 'MONTHLY_FLAT' || frequency === 'MONTHLY_REDUCING') sql += " AND l.interest_basis = 'MONTHLY'";
      else { sql += ' AND l.installment_frequency = ?'; params.push(frequency); }
    }
    if (from && to) { sql += ' AND l.loan_date BETWEEN ? AND ?'; params.push(from, to); }
    sql += ' ORDER BY accrued_interest_due DESC, l.id DESC';
    return res.json(db.prepare(sql).all(...params));
  }

  if (type === 'total_amount_reports') {
    const colDateCond = (from && to) ? ' AND col.collection_date BETWEEN ? AND ?' : '';
    const colDateParams = (from && to) ? [from, to] : [];
    const segExpr = (alias) => `(CASE WHEN ${alias}.loan_category = 'GROUP' THEN 'Group Loans' WHEN ${alias}.interest_basis = 'MONTHLY' THEN 'Monthly Interest (Flat)' ELSE 'Individual EMI Loans' END)`;
    const colOwnerCond = loanScope.effectiveScope === 'OWN' ? ' AND (col.collected_by = ? OR l2.staff_id = ? OR l2.created_by = ?)' : '';
    const colOwnerParams = loanScope.effectiveScope === 'OWN' ? [Number(req.user.id), Number(req.user.id), Number(req.user.id)] : [];

    let sql = `
      SELECT b.branch_name,
             ${segExpr('l')} AS portfolio_segment,
             COUNT(DISTINCT l.id) AS loans_count,
             ROUND(COALESCE(SUM(l.principal_amount), 0), 2) AS principal_disbursed,
             ROUND(COALESCE(SUM(CASE WHEN l.interest_method != 'PRE' THEN MAX(0, l.principal_amount - COALESCE(NULLIF(l.net_disbursement, 0), l.principal_amount)) ELSE (COALESCE(l.processing_fee, 0) + COALESCE(l.insurance_fee, 0)) END), 0), 2) AS fees_collected,
             ROUND(COALESCE(SUM(CASE WHEN COALESCE(l.net_disbursement, 0) > 0 THEN l.net_disbursement ELSE l.principal_amount END), 0), 2) AS net_disbursed,
             ROUND(COALESCE(SUM(l.outstanding_principal), 0), 2) AS principal_outstanding,
             ROUND(COALESCE(SUM(CASE WHEN l.interest_basis = 'MONTHLY'
               THEN (CASE WHEN l.outstanding_principal > 0.01 THEN (l.principal_amount * COALESCE(l.monthly_interest_rate, 0) / 100.0) ELSE 0 END)
               ELSE l.outstanding_interest END), 0), 2) AS interest_outstanding,
             ROUND(COALESCE((
               SELECT SUM(col.principal_amount) FROM collections col
               JOIN loans l2 ON l2.id = col.loan_id
               WHERE col.approval_status = 'APPROVED' AND col.branch_id = b.id
                 AND ${segExpr('l2')} = ${segExpr('l')}
                 ${colDateCond} ${colOwnerCond}
             ), 0), 2) AS principal_collected,
             ROUND(COALESCE((
               SELECT SUM(col.interest_amount) FROM collections col
               JOIN loans l2 ON l2.id = col.loan_id
               WHERE col.approval_status = 'APPROVED' AND col.branch_id = b.id
                 AND ${segExpr('l2')} = ${segExpr('l')}
                 ${colDateCond} ${colOwnerCond}
             ), 0), 2) AS interest_collected,
             ROUND(COALESCE((
               SELECT SUM(col.savings_amount) FROM collections col
               JOIN loans l2 ON l2.id = col.loan_id
               WHERE col.approval_status = 'APPROVED' AND col.branch_id = b.id
                 AND ${segExpr('l2')} = ${segExpr('l')}
                 ${colDateCond} ${colOwnerCond}
             ), 0), 2) AS savings_collected,
             ROUND(COALESCE((
               SELECT SUM(col.penalty_amount) FROM collections col
               JOIN loans l2 ON l2.id = col.loan_id
               WHERE col.approval_status = 'APPROVED' AND col.branch_id = b.id
                 AND ${segExpr('l2')} = ${segExpr('l')}
                 ${colDateCond} ${colOwnerCond}
             ), 0), 2) AS penalty_collected
      FROM loans l
      JOIN branches b ON b.id = l.branch_id
      WHERE l.disbursement_status = 'DISBURSED' ${loanScope.sql}
    `;
    const subParams = [...colDateParams, ...colOwnerParams];
    const params = [...subParams, ...subParams, ...subParams, ...subParams, ...loanScope.params];
    sql += ' GROUP BY b.id, portfolio_segment ORDER BY b.branch_name ASC, portfolio_segment ASC';

    const summaryRows = db.prepare(sql).all(...params).map((r) => ({
      ...r,
      total_collected: round2(Number(r.principal_collected || 0) + Number(r.interest_collected || 0) + Number(r.savings_collected || 0) + Number(r.penalty_collected || 0)),
      total_outstanding: round2(Number(r.principal_outstanding || 0) + Number(r.interest_outstanding || 0))
    }));
    return res.json(summaryRows);
  }

  if (type === 'doc_reports') {
    let sql = `
      SELECT l.loan_no, l.loan_date, l.loan_category,
             CASE WHEN l.interest_basis = 'MONTHLY' THEN 'Monthly Interest (Flat)' ELSE l.installment_frequency END AS collection_type,
             c.full_name AS customer_name, c.customer_code,
             COALESCE(g.group_name, '-') AS group_name, b.branch_name,
             COALESCE(s.scheme_name, 'Direct / Custom Loan') AS scheme_name,
             ROUND(l.principal_amount, 2) AS principal_amount,
             ROUND(CASE WHEN COALESCE(l.net_disbursement, 0) > 0 THEN l.net_disbursement ELSE l.principal_amount END, 2) AS net_disbursement,
             ROUND(COALESCE(l.processing_fee, 0), 2) AS processing_fee,
             ROUND(COALESCE(l.insurance_fee, 0), 2) AS insurance_fee,
             ROUND(MAX(0, (CASE WHEN l.interest_method != 'PRE' THEN MAX(0, l.principal_amount - COALESCE(NULLIF(l.net_disbursement, 0), l.principal_amount)) ELSE (COALESCE(l.processing_fee, 0) + COALESCE(l.insurance_fee, 0)) END) - COALESCE(l.processing_fee, 0) - COALESCE(l.insurance_fee, 0)), 2) AS extra_doc_fee,
             ROUND(CASE WHEN l.interest_method != 'PRE' THEN MAX(0, l.principal_amount - COALESCE(NULLIF(l.net_disbursement, 0), l.principal_amount)) ELSE (COALESCE(l.processing_fee, 0) + COALESCE(l.insurance_fee, 0)) END, 2) AS total_fees_collected,
             l.loan_status
      FROM loans l
      JOIN customers c ON c.id = l.customer_id
      JOIN branches b ON b.id = l.branch_id
      LEFT JOIN groups_master g ON g.id = l.group_id
      LEFT JOIN schemes s ON s.id = l.scheme_id
      WHERE l.disbursement_status = 'DISBURSED' ${loanScope.sql}
    `;
    const params = [...loanScope.params];
    const normCat = String(loanCategory || '').toUpperCase();
    if (normCat === 'GROUP' || normCat === 'INDIVIDUAL') {
      sql += ' AND l.loan_category = ?';
      params.push(normCat);
    }
    if (groupId) { sql += ' AND l.group_id = ?'; params.push(Number(groupId)); }
    if (frequency && frequency !== 'ALL') {
      if (frequency === 'MONTHLY_FLAT' || frequency === 'MONTHLY_REDUCING') sql += " AND l.interest_basis = 'MONTHLY'";
      else { sql += ' AND l.installment_frequency = ?'; params.push(frequency); }
    }
    if (from && to) { sql += ' AND l.loan_date BETWEEN ? AND ?'; params.push(from, to); }
    sql += ' ORDER BY l.loan_date DESC, l.id DESC';
    return res.json(db.prepare(sql).all(...params));
  }

  res.status(404).json({ error: 'Unknown report type' });
});

// ============================================================================
// 5. ACCOUNTS MODULE (Ledger Create, Voucher, Day/Cash/Bank Book, TB, P&L, BS)
// ============================================================================
function computeNextLedgerCodesMap(dbConn) {
  const existing = dbConn.prepare('SELECT ledger_code, account_group FROM accounting_ledgers').all();
  const usedSet = new Set(existing.map((r) => String(r.ledger_code).trim().toUpperCase()));
  const baseByGroup = {
    ASSET: 1003,
    BANK_ACCOUNT: 1021,
    LIABILITY: 2102,
    EQUITY: 3002,
    CAPITAL_ACCOUNT: 3101,
    INCOME: 4006,
    EXPENSE: 5003
  };
  const nextCodes = {};
  for (const [grp, startNum] of Object.entries(baseByGroup)) {
    let candidate = startNum;
    const numsInGrp = existing
      .filter((r) => r.account_group === grp && /^\d+$/.test(String(r.ledger_code).trim()))
      .map((r) => Number(r.ledger_code));
    if (numsInGrp.length > 0) {
      const maxInRange = Math.max(...numsInGrp.filter((n) => n >= startNum && n < startNum + 800), startNum - 1);
      candidate = Math.max(startNum, maxInRange + 1);
    }
    while (usedSet.has(String(candidate))) {
      candidate += 1;
    }
    nextCodes[grp] = String(candidate);
  }
  return nextCodes;
}

function computeSystemCashBalance(branchId = '') {
  if (branchId && String(branchId).toLowerCase() !== 'all') {
    const mv = db.prepare(`
      SELECT COALESCE(SUM(jl.debit_amount - jl.credit_amount), 0) AS net
      FROM journal_lines jl
      JOIN day_book dbk ON dbk.id = jl.day_book_id
      WHERE jl.ledger_code = '1001' AND dbk.branch_id = ?
    `).get(Number(branchId));
    return round2(mv?.net || 0);
  }
  const row = db.prepare(`
    SELECT al.opening_balance + COALESCE(SUM(jl.debit_amount - jl.credit_amount), 0) AS bal
    FROM accounting_ledgers al
    LEFT JOIN journal_lines jl ON jl.ledger_code = al.ledger_code
    WHERE al.ledger_code = '1001'
    GROUP BY al.ledger_code
  `).get();
  return round2(row?.bal || 0);
}

router.get('/accounts/overview', requireAuth, requirePerm('accounts', 'view'), (req, res) => {
  const { from = '', to = '', branchId = '' } = req.query;
  const interestBranchClause = branchId && String(branchId).toLowerCase() !== 'all' ? ' AND l.branch_id = ?' : '';
  const interestParams = [new Date().toISOString().slice(0, 10)];
  if (interestBranchClause) interestParams.push(Number(branchId));
  const accruedInterest = round2(Number(db.prepare(`
    SELECT COALESCE(SUM(MAX(0, li.interest_due - li.paid_interest)), 0) AS amount
    FROM loan_installments li
    JOIN loans l ON l.id = li.loan_id
    WHERE li.due_date <= ? AND l.approval_status = 'APPROVED' AND l.disbursement_status = 'DISBURSED' ${interestBranchClause}
  `).get(...interestParams)?.amount || 0));
  const dbkScope = buildScopeFilter(req.user, {
    branchCol: 'dbk.branch_id',
    ownerCols: ['dbk.created_by'],
    requestedBranchId: branchId
  });
  const vchScope = buildScopeFilter(req.user, {
    branchCol: 'v.branch_id',
    ownerCols: ['v.created_by'],
    requestedBranchId: branchId
  });

  const cashBank = db.prepare(`
    SELECT cba.*, al.ledger_name
    FROM cash_bank_accounts cba
    JOIN accounting_ledgers al ON al.ledger_code = cba.ledger_code
  `).all();

  const isDebitGroup = (grp) => grp === 'ASSET' || grp === 'BANK_ACCOUNT' || grp === 'EXPENSE';
  const isCreditGroup = (grp) => grp === 'LIABILITY' || grp === 'EQUITY' || grp === 'CAPITAL_ACCOUNT' || grp === 'INCOME';

  const ledgers = db.prepare(`
    SELECT al.*,
           COALESCE(SUM(jl.debit_amount), 0) AS total_debit,
           COALESCE(SUM(jl.credit_amount), 0) AS total_credit
    FROM accounting_ledgers al
    LEFT JOIN journal_lines jl ON jl.ledger_code = al.ledger_code
    GROUP BY al.ledger_code
    ORDER BY al.ledger_code ASC
  `).all().map((l) => {
    if (l.ledger_code === '1202') l.total_debit = round2(Number(l.total_debit || 0) + accruedInterest);
    if (l.ledger_code === '4001') l.total_credit = round2(Number(l.total_credit || 0) + accruedInterest);
    const closing = isDebitGroup(l.account_group)
      ? round2(l.opening_balance + l.total_debit - l.total_credit)
      : round2(l.opening_balance + l.total_credit - l.total_debit);
    return { ...l, closing_balance: closing };
  });

  let dbSql = `
    SELECT dbk.*, b.branch_name,
      COALESCE((SELECT SUM(j1.debit_amount) FROM journal_lines j1 WHERE j1.day_book_id = dbk.id AND j1.ledger_code = '1201'), 0) AS sanctioned_amount,
      COALESCE((SELECT SUM(j2.credit_amount) FROM journal_lines j2 WHERE j2.day_book_id = dbk.id AND j2.ledger_code IN ('1001', '1002', '1003')), 0) AS net_cash_out,
      COALESCE((SELECT SUM(j3.credit_amount) FROM journal_lines j3 WHERE j3.day_book_id = dbk.id AND j3.ledger_code IN ('4002', '4005')), 0) AS scheme_deduction_amount
    FROM day_book dbk
    LEFT JOIN branches b ON b.id = dbk.branch_id
    WHERE 1=1 ${dbkScope.sql}
  `;
  const dbParams = [...dbkScope.params];
  if (from && to) { dbSql += ' AND dbk.entry_date BETWEEN ? AND ?'; dbParams.push(from, to); }
  dbSql += ' ORDER BY dbk.entry_date DESC, dbk.id DESC LIMIT 250';
  const dayBook = db.prepare(dbSql).all(...dbParams);

  const journalLines = db.prepare(`
    SELECT jl.*, al.ledger_name, al.account_group, dbk.entry_date, dbk.voucher_no, dbk.narration, dbk.source_type, dbk.branch_id,
      COALESCE((SELECT SUM(j1.debit_amount) FROM journal_lines j1 WHERE j1.day_book_id = dbk.id AND j1.ledger_code = '1201'), 0) AS sanctioned_amount,
      COALESCE((SELECT SUM(j2.credit_amount) FROM journal_lines j2 WHERE j2.day_book_id = dbk.id AND j2.ledger_code IN ('1001', '1002', '1003')), 0) AS net_cash_out,
      COALESCE((SELECT SUM(j3.credit_amount) FROM journal_lines j3 WHERE j3.day_book_id = dbk.id AND j3.ledger_code IN ('4002', '4005')), 0) AS scheme_deduction_amount
    FROM journal_lines jl
    JOIN day_book dbk ON dbk.id = jl.day_book_id
    JOIN accounting_ledgers al ON al.ledger_code = jl.ledger_code
    WHERE 1=1 ${dbkScope.sql}
    ORDER BY dbk.entry_date DESC, jl.id DESC
  `).all(...dbkScope.params);

  const vouchers = db.prepare(`
    SELECT v.*, dl.ledger_name AS debit_ledger_name, cl.ledger_name AS credit_ledger_name, b.branch_name
    FROM vouchers v
    JOIN accounting_ledgers dl ON dl.ledger_code = v.debit_ledger_code
    JOIN accounting_ledgers cl ON cl.ledger_code = v.credit_ledger_code
    LEFT JOIN branches b ON b.id = v.branch_id
    WHERE 1=1 ${vchScope.sql}
    ORDER BY v.id DESC
  `).all(...vchScope.params);

  const cashBook = journalLines.filter((l) => l.ledger_code === '1001' || l.ledger_code === '1003');
  const bankBook = journalLines.filter((l) => l.ledger_code === '1002' || l.account_group === 'BANK_ACCOUNT');

  const trialBalance = ledgers.map((l) => {
    const netDr = round2(l.opening_balance + l.total_debit - l.total_credit);
    return {
      ledger_code: l.ledger_code,
      ledger_name: l.ledger_name,
      account_group: l.account_group,
      debit_balance: isDebitGroup(l.account_group) && netDr > 0
        ? netDr
        : (l.total_debit > l.total_credit && !isCreditGroup(l.account_group) ? round2(l.total_debit - l.total_credit) : 0),
      credit_balance: netDr < 0 || isCreditGroup(l.account_group)
        ? round2(Math.max(0, l.opening_balance + l.total_credit - l.total_debit))
        : 0,
      total_debit: round2(l.total_debit),
      total_credit: round2(l.total_credit)
    };
  });

  const incomeRows = ledgers.filter((l) => l.account_group === 'INCOME');
  const expenseRows = ledgers.filter((l) => l.account_group === 'EXPENSE');
  const totalIncome = round2(incomeRows.reduce((s, r) => s + r.closing_balance, 0));
  const totalExpense = round2(expenseRows.reduce((s, r) => s + r.closing_balance, 0));
  const netProfit = round2(totalIncome - totalExpense);

  const assetRows = ledgers.filter((l) => l.account_group === 'ASSET' || l.account_group === 'BANK_ACCOUNT');
  const liabilityRows = ledgers.filter((l) => l.account_group === 'LIABILITY');
  const equityRows = ledgers.filter((l) => l.account_group === 'EQUITY' || l.account_group === 'CAPITAL_ACCOUNT');
  const trialBalanceDebit = round2(trialBalance.reduce((sum, row) => sum + Number(row.debit_balance || 0), 0));
  const trialBalanceCredit = round2(trialBalance.reduce((sum, row) => sum + Number(row.credit_balance || 0), 0));
  const totalAssets = round2(assetRows.reduce((s, r) => s + r.closing_balance, 0));
  const totalLiabilitiesAndEquity = round2(
    liabilityRows.reduce((s, r) => s + r.closing_balance, 0) +
    equityRows.reduce((s, r) => s + r.closing_balance, 0) +
    netProfit
  );

  res.json({
    cashBank,
    ledgers,
    nextLedgerCodes: computeNextLedgerCodesMap(db),
    nextVoucherNo: generatePrefixedCode(db, 'voucher', 'vouchers', 'voucher_no'),
    nextTransferNo: generatePrefixedCode(db, 'cashTransfer', 'cash_transfers', 'transfer_no'),
    vouchers,
    dayBook,
    journalLines,
    cashBook,
    bankBook,
    trialBalance,
    accountingChecks: {
      trialBalanceDebit,
      trialBalanceCredit,
      trialBalanceDifference: round2(trialBalanceDebit - trialBalanceCredit),
      trialBalanceBalanced: Math.abs(trialBalanceDebit - trialBalanceCredit) < 0.01,
      totalAssets,
      totalLiabilitiesAndEquity,
      balanceSheetDifference: round2(totalAssets - totalLiabilitiesAndEquity),
      balanceSheetBalanced: Math.abs(totalAssets - totalLiabilitiesAndEquity) < 0.01
    },
    profitLoss: { incomeRows, expenseRows, totalIncome, totalExpense, netProfit },
    balanceSheet: {
      assetRows,
      liabilityRows,
      equityRows,
      netProfit,
      totalAssets,
      totalLiabilitiesAndEquity
    }
  });
});

router.post('/accounts/ledgers', requireAuth, requirePerm('accounts', 'create'), (req, res) => {
  try {
    const { ledgerCode, ledgerName, accountGroup, openingBalance = 0 } = req.body || {};
    const validGroups = ['ASSET', 'BANK_ACCOUNT', 'LIABILITY', 'EQUITY', 'CAPITAL_ACCOUNT', 'INCOME', 'EXPENSE'];
    const resolvedGroup = String(accountGroup || '').trim().toUpperCase();
    if (!ledgerName || !validGroups.includes(resolvedGroup)) {
      return res.status(400).json({ error: 'Valid account group and ledger name are required' });
    }
    const nextMap = computeNextLedgerCodesMap(db);
    const resolvedCode = String(ledgerCode || nextMap[resolvedGroup] || '').trim().toUpperCase();
    if (!resolvedCode) {
      return res.status(400).json({ error: 'Ledger code is required' });
    }
    const openBal = round2(openingBalance);
    const ins = db.prepare(`
      INSERT INTO accounting_ledgers (ledger_code, ledger_name, account_group, opening_balance, is_system)
      VALUES (?, ?, ?, ?, 0)
    `).run(resolvedCode, ledgerName.trim(), resolvedGroup, openBal);

    if (resolvedGroup === 'BANK_ACCOUNT') {
      db.prepare(`
        INSERT OR IGNORE INTO cash_bank_accounts (account_code, account_name, account_type, ledger_code, current_balance)
        VALUES (?, ?, 'BANK', ?, ?)
      `).run(`BANK-${resolvedCode}`, ledgerName.trim(), resolvedCode, openBal);
    }

    res.status(201).json(db.prepare('SELECT * FROM accounting_ledgers WHERE id = ?').get(ins.lastInsertRowid));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/accounts/ledgers/:id', requireAuth, requirePerm('accounts', 'delete'), (req, res) => {
  try {
    const row = db.prepare('SELECT * FROM accounting_ledgers WHERE id = ?').get(req.params.id);
    if (!row) return res.status(404).json({ error: 'Ledger not found' });
    if (row.is_system) return res.status(400).json({ error: 'System chart-of-accounts ledgers cannot be deleted' });
    db.prepare('DELETE FROM accounting_ledgers WHERE id = ?').run(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: 'Ledger has posted journal lines and cannot be deleted' });
  }
});

router.get('/accounts/vouchers/next-id', requireAuth, (_req, res) => {
  res.json({ voucherNo: generatePrefixedCode(db, 'voucher', 'vouchers', 'voucher_no') });
});

router.get('/accounts/savings/members', requireAuth, requirePerm('accounts', 'view'), (req, res) => {
  const q = String(req.query.q || '').trim();
  const scope = buildScopeFilter(req.user, {
    branchCol: 'c.branch_id',
    ownerCols: ['l.staff_id', 'l.created_by'],
    requestedBranchId: req.query.branchId || ''
  });
  let sql = `
    SELECT c.id AS customer_id, c.customer_code, c.full_name AS customer_name, c.mobile,
           c.branch_id, b.branch_name, c.group_id, g.group_name,
           ROUND(MAX(0,
             COALESCE((SELECT SUM(col.savings_amount) FROM collections col JOIN loans sl ON sl.id = col.loan_id
               WHERE sl.customer_id = c.id AND col.approval_status = 'APPROVED'), 0)
             - COALESCE((SELECT SUM(sr.amount) FROM savings_refunds sr WHERE sr.customer_id = c.id), 0)
           ), 2) AS savings_balance
    FROM customers c
    JOIN loans l ON l.customer_id = c.id
    LEFT JOIN branches b ON b.id = c.branch_id
    LEFT JOIN groups_master g ON g.id = c.group_id
    WHERE 1=1 ${scope.sql}
  `;
  const params = [...scope.params];
  if (q) {
    sql += ' AND (c.full_name LIKE ? OR c.customer_code LIKE ? OR c.mobile LIKE ?)';
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  sql += ' GROUP BY c.id HAVING savings_balance > 0 ORDER BY c.full_name ASC LIMIT 150';
  res.json(db.prepare(sql).all(...params));
});

router.post('/accounts/savings/refunds', requireAuth, requirePerm('accounts', 'create'), (req, res) => {
  try {
    const { customerId, amount, paymentMode = 'CASH', entryDate, remarks = '' } = req.body || {};
    const refundAmount = round2(Number(amount || 0));
    const mode = String(paymentMode || 'CASH').toUpperCase();
    if (!Number(customerId) || refundAmount <= 0 || !['CASH', 'BANK', 'UPI'].includes(mode)) {
      return res.status(400).json({ error: 'Select a member, positive refund amount, and valid payout mode.' });
    }
    const result = runInTransaction((tx) => {
      const customer = tx.prepare('SELECT * FROM customers WHERE id = ?').get(Number(customerId));
      if (!customer) throw new Error('Customer not found.');
      const deposits = tx.prepare(`
        SELECT COALESCE(SUM(col.savings_amount), 0) AS amount
        FROM collections col JOIN loans l ON l.id = col.loan_id
        WHERE l.customer_id = ? AND col.approval_status = 'APPROVED'
      `).get(customer.id);
      const refunds = tx.prepare('SELECT COALESCE(SUM(amount), 0) AS amount FROM savings_refunds WHERE customer_id = ?').get(customer.id);
      const available = round2(Math.max(0, Number(deposits.amount || 0) - Number(refunds.amount || 0)));
      if (refundAmount > available + 0.009) throw new Error(`Refund exceeds available member savings (₹${available.toFixed(2)}).`);

      const maxId = Number(tx.prepare('SELECT COALESCE(MAX(id), 0) AS max_id FROM savings_refunds').get().max_id || 0);
      const receiptNo = `SR-${String(maxId + 1).padStart(7, '0')}`;
      const payLedger = mode === 'CASH' ? '1001' : '1002';
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(entryDate || '')) ? entryDate : new Date().toISOString().slice(0, 10);
      const ins = tx.prepare(`
        INSERT INTO savings_refunds (receipt_no, customer_id, group_id, branch_id, entry_date, amount, payment_mode, payment_ledger_code, remarks, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(receiptNo, customer.id, customer.group_id || null, customer.branch_id || null, date, refundAmount, mode, payLedger, String(remarks || '').trim(), req.user.id);
      postJournalVoucher(tx, {
        voucherNo: receiptNo,
        entryDate: date,
        branchId: customer.branch_id,
        sourceType: 'SAVINGS_REFUND',
        sourceId: ins.lastInsertRowid,
        narration: `Member savings refund ${receiptNo} to ${customer.full_name}`,
        createdBy: req.user.id,
        lines: [
          { ledgerCode: '2101', debit: refundAmount, credit: 0 },
          { ledgerCode: payLedger, debit: 0, credit: refundAmount }
        ]
      });
      logAudit(tx, {
        actorId: req.user.id, actorName: req.user.full_name, actorRole: req.user.role_code,
        branchId: customer.branch_id, moduleKey: 'accounts', actionType: 'CREATE',
        entityType: 'SAVINGS_REFUND', entityId: receiptNo,
        summary: `Refunded ₹${refundAmount.toFixed(2)} member savings to ${customer.full_name}`
      });
      return { ...tx.prepare('SELECT * FROM savings_refunds WHERE id = ?').get(ins.lastInsertRowid), customer_name: customer.full_name, customer_code: customer.customer_code, savings_balance_after: round2(available - refundAmount) };
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/accounts/vouchers', requireAuth, requirePerm('accounts', 'create'), (req, res) => {
  try {
    const {
      voucherNo: clientVoucherNo = '',
      voucherType = 'JOURNAL', voucherDate, branchId = null,
      debitLedgerCode, creditLedgerCode, amount, narration
    } = req.body || {};

    if (!debitLedgerCode || !creditLedgerCode || debitLedgerCode === creditLedgerCode || Number(amount) <= 0 || !narration) {
      return res.status(400).json({ error: 'Distinct Debit & Credit ledgers, positive amount, and narration are required' });
    }

    const normalizedType = String(voucherType || 'JOURNAL').toUpperCase();
    if (!['PAYMENT', 'RECEIPT', 'CONTRA', 'JOURNAL'].includes(normalizedType)) {
      return res.status(400).json({ error: 'Unsupported voucher type.' });
    }
    let postedDebitCode = String(debitLedgerCode);
    let postedCreditCode = String(creditLedgerCode);
    const isCashBank = (code) => {
      if (['1001', '1002', '1003'].includes(String(code))) return true;
      const ledger = db.prepare('SELECT account_group FROM accounting_ledgers WHERE ledger_code = ?').get(code);
      return ledger?.account_group === 'BANK_ACCOUNT';
    };
    const debitIsCashBank = isCashBank(postedDebitCode);
    const creditIsCashBank = isCashBank(postedCreditCode);
    if (normalizedType === 'RECEIPT') {
      if (!debitIsCashBank && creditIsCashBank) [postedDebitCode, postedCreditCode] = [postedCreditCode, postedDebitCode];
      else if (!debitIsCashBank || creditIsCashBank) return res.status(400).json({ error: 'Receipt must debit Cash/Bank and credit the selected income, capital, or party ledger.' });
    } else if (normalizedType === 'PAYMENT') {
      if (debitIsCashBank && !creditIsCashBank) [postedDebitCode, postedCreditCode] = [postedCreditCode, postedDebitCode];
      else if (debitIsCashBank || !creditIsCashBank) return res.status(400).json({ error: 'Payment must debit the expense/payable ledger and credit Cash/Bank.' });
    } else if (normalizedType === 'CONTRA' && (!debitIsCashBank || !creditIsCashBank)) {
      return res.status(400).json({ error: 'Contra vouchers must use Cash/Bank ledgers on both sides.' });
    }

    const vDate = voucherDate || new Date().toISOString().slice(0, 10);
    const createdId = runInTransaction((tx) => {
      const cleanVch = String(clientVoucherNo || '').trim().toUpperCase();
      const taken = cleanVch && tx.prepare('SELECT 1 FROM vouchers WHERE voucher_no = ?').get(cleanVch);
      const voucherNo = (cleanVch && !taken)
        ? cleanVch
        : generatePrefixedCode(tx, 'voucher', 'vouchers', 'voucher_no');
      const amt = round2(amount);
      const ins = tx.prepare(`
        INSERT INTO vouchers (voucher_no, voucher_type, voucher_date, branch_id, debit_ledger_code, credit_ledger_code, amount, narration, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(voucherNo, normalizedType, vDate, branchId ? Number(branchId) : null, postedDebitCode, postedCreditCode, amt, narration.trim(), req.user.id);

      postJournalVoucher(tx, {
        voucherNo,
        entryDate: vDate,
        branchId,
        sourceType: `VOUCHER_${normalizedType}`,
        sourceId: ins.lastInsertRowid,
        narration: `[${voucherType}] ${narration.trim()}`,
        createdBy: req.user.id,
        lines: [
          { ledgerCode: postedDebitCode, debit: amt, credit: 0 },
          { ledgerCode: postedCreditCode, debit: 0, credit: amt }
        ]
      });

      return ins.lastInsertRowid;
    });

    res.status(201).json({ id: createdId });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// 5A. BRANCH CASH TRANSFER / VAULT & EOD CASH DENOMINATION TALLY
// ============================================================================
router.get('/accounts/cash-transfers', requireAuth, requirePerm('accounts', 'view'), (req, res) => {
  const { branchId = '' } = req.query;
  const effScope = resolveEffectiveScope(req.user);
  const reqBr = effScope === 'ALL_BRANCHES' ? branchId : (req.user.branch_id ? String(req.user.branch_id) : '');
  let sql = `
    SELECT ct.*, fb.branch_name AS from_branch_name, tb.branch_name AS to_branch_name,
           cb.full_name AS created_by_name, ap.full_name AS approved_by_name
    FROM cash_transfers ct
    LEFT JOIN branches fb ON fb.id = ct.from_branch_id
    LEFT JOIN branches tb ON tb.id = ct.to_branch_id
    LEFT JOIN staff cb ON cb.id = ct.created_by
    LEFT JOIN staff ap ON ap.id = ct.approved_by
    WHERE 1=1
  `;
  const params = [];
  if (reqBr && reqBr.toLowerCase() !== 'all') {
    sql += ' AND (ct.from_branch_id = ? OR ct.to_branch_id = ?)';
    params.push(Number(reqBr), Number(reqBr));
  }
  if (effScope === 'OWN') {
    sql += ' AND ct.created_by = ?';
    params.push(Number(req.user.id));
  }
  sql += ' ORDER BY ct.id DESC';
  res.json(db.prepare(sql).all(...params));
});

router.get('/accounts/cash-transfers/next-id', requireAuth, (_req, res) => {
  res.json({ transferNo: generatePrefixedCode(db, 'cashTransfer', 'cash_transfers', 'transfer_no') });
});

router.post('/accounts/cash-transfers', requireAuth, requirePerm('accounts', 'create'), (req, res) => {
  try {
    const {
      transferNo: clientTransferNo = '',
      transferDate,
      transferType = 'VAULT_TO_CASHIER',
      fromBranchId,
      toBranchId,
      amount,
      remarks = '',
      autoApprove = false
    } = req.body || {};

    const amt = round2(amount);
    const normType = ['VAULT_TO_CASHIER', 'CASHIER_TO_VAULT', 'BRANCH_TRANSFER'].includes(String(transferType || '').toUpperCase())
      ? String(transferType).toUpperCase()
      : 'VAULT_TO_CASHIER';

    const resolvedFrom = fromBranchId ? Number(fromBranchId) : (req.user.branch_id ? Number(req.user.branch_id) : null);
    const resolvedTo = toBranchId ? Number(toBranchId) : resolvedFrom;

    if (!resolvedFrom || !resolvedTo || amt <= 0) {
      return res.status(400).json({ error: 'Valid source branch, destination branch, and positive transfer amount are required' });
    }
    if (normType === 'BRANCH_TRANSFER' && resolvedFrom === resolvedTo) {
      return res.status(400).json({ error: 'Select distinct sender and receiver branches for a Branch-to-Branch transfer' });
    }

    const tDate = transferDate || new Date().toISOString().slice(0, 10);
    const approveNow = isSupervisor(req.user) && Boolean(autoApprove);

    const created = runInTransaction((tx) => {
      const cleanTrf = String(clientTransferNo || '').trim().toUpperCase();
      const taken = cleanTrf && tx.prepare('SELECT 1 FROM cash_transfers WHERE transfer_no = ?').get(cleanTrf);
      const trfNo = (cleanTrf && !taken)
        ? cleanTrf
        : generatePrefixedCode(tx, 'cashTransfer', 'cash_transfers', 'transfer_no');
      const nowTs = new Date().toISOString().slice(0, 19).replace('T', ' ');

      const ins = tx.prepare(`
        INSERT INTO cash_transfers
          (transfer_no, transfer_date, transfer_type, from_branch_id, to_branch_id, amount, remarks,
           approval_status, approved_by, approved_at, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        trfNo, tDate, normType, resolvedFrom, resolvedTo, amt, String(remarks || '').trim(),
        approveNow ? 'APPROVED' : 'PENDING',
        approveNow ? req.user.id : null,
        approveNow ? nowTs : '',
        req.user.id
      );

      if (approveNow) {
        postCashTransferJournalTx(tx, {
          id: ins.lastInsertRowid,
          transfer_no: trfNo,
          transfer_date: tDate,
          transfer_type: normType,
          from_branch_id: resolvedFrom,
          to_branch_id: resolvedTo,
          amount: amt,
          remarks: String(remarks || '').trim()
        }, req.user.id);
      }

      logAudit(tx, {
        actorId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role_code,
        branchId: resolvedFrom,
        moduleKey: 'accounts',
        actionType: 'CREATE',
        entityType: 'CASH_TRANSFER',
        entityId: trfNo,
        summary: `Created ${normType} of ₹${amt} (${approveNow ? 'APPROVED' : 'PENDING'})`
      });

      return tx.prepare('SELECT * FROM cash_transfers WHERE id = ?').get(ins.lastInsertRowid);
    });

    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/loans/bulk-import', requireAuth, requirePerm('entry', 'create'), (req, res) => {
  try {
    const {
      loanCategory = 'INDIVIDUAL',
      defaultBranchId = null,
      defaultLocationId = null,
      defaultGroupId = null,
      defaultSchemeId = null,
      rows = []
    } = req.body || {};

    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ error: 'No loan rows provided for import' });
    }

    const cat = String(loanCategory || 'INDIVIDUAL').toUpperCase() === 'GROUP' ? 'GROUP' : 'INDIVIDUAL';
    const today = new Date().toISOString().slice(0, 10);
    const effectiveApproval = isSupervisor(req.user) ? 'APPROVED' : 'PENDING';
    const isDisbursed = effectiveApproval === 'APPROVED';

    const schemes = db.prepare('SELECT * FROM schemes').all();
    const groups = db.prepare('SELECT * FROM groups_master').all();
    const branches = db.prepare('SELECT * FROM branches').all();
    const locations = db.prepare('SELECT * FROM locations').all();

    const errors = [];
    const createdLoans = [];

    const summary = runInTransaction((tx) => {
      const insInst = tx.prepare(`
        INSERT INTO loan_installments (loan_id, installment_no, due_date, principal_due, interest_due, savings_due, total_due, paid_principal, paid_interest, paid_savings, paid_amount, status, paid_date)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      let batchId = null;
      let batchVoucherNo = '';
      if (cat === 'GROUP' && defaultGroupId) {
        const grpDef = groups.find((g) => Number(g.id) === Number(defaultGroupId));
        if (grpDef) {
          batchVoucherNo = generatePrefixedCode(tx, 'voucher', 'group_loan_batches', 'voucher_no');
          const bRes = tx.prepare(`
            INSERT INTO group_loan_batches (voucher_no, group_id, branch_id, scheme_id, loan_date, total_amount, member_count, created_by)
            VALUES (?, ?, ?, ?, ?, 0, 0, ?)
          `).run(batchVoucherNo, grpDef.id, grpDef.branch_id, Number(defaultSchemeId || schemes[0]?.id || 1), today, req.user.id);
          batchId = bRes.lastInsertRowid;
        }
      }

      rows.forEach((raw, idx) => {
        const rowNum = raw._rowNum || idx + 2;
        try {
          const customerCode = String(raw.customerCode || raw.customer_code || raw['Customer ID'] || '').trim().toUpperCase();
          const customerName = String(raw.customerName || raw.customer_name || raw['Customer Name'] || raw.fullName || raw['Full Name'] || '').trim();
          const mobile = String(raw.mobile || raw.Mobile || '').replace(/\D/g, '').slice(0, 10);
          const address = String(raw.address || raw.Address || '').trim();
          const aadhaarNo = String(raw.aadhaarNo || raw.aadhaar_no || raw['Aadhaar No'] || '').replace(/\D/g, '').slice(0, 12);
          const panNo = String(raw.panNo || raw.pan_no || raw['PAN No'] || '').trim().toUpperCase();
          const groupRef = String(raw.group || raw.groupCode || raw.groupName || raw['Group Code / Name'] || '').trim();
          const schemeRef = String(raw.scheme || raw.schemeCode || raw.schemeName || raw['Scheme Code / Name'] || '').trim();

          let resolvedCust = customerCode
            ? tx.prepare('SELECT * FROM customers WHERE UPPER(customer_code) = UPPER(?)').get(customerCode)
            : null;
          if (!resolvedCust && mobile) {
            resolvedCust = tx.prepare('SELECT * FROM customers WHERE mobile = ?').get(mobile);
          }

          let group = null;
          if (cat === 'GROUP') {
            group = groupRef
              ? groups.find((g) => g.group_code.toUpperCase() === groupRef.toUpperCase() || g.group_name.toLowerCase() === groupRef.toLowerCase() || String(g.id) === groupRef)
              : (defaultGroupId ? groups.find((g) => Number(g.id) === Number(defaultGroupId)) : null);
            if (!group) throw new Error('Valid Group is required for Group Loan');
            if (String(group.grt_stage || 'GRT_1').toUpperCase() !== 'GRT_DONE') {
              throw new Error(`Group ${group.group_code} GRT must be GRT_DONE`);
            }
          }

          const scheme = schemeRef
            ? schemes.find((s) => s.scheme_code.toUpperCase() === schemeRef.toUpperCase() || s.scheme_name.toLowerCase() === schemeRef.toLowerCase() || String(s.id) === schemeRef)
            : (defaultSchemeId ? schemes.find((s) => Number(s.id) === Number(defaultSchemeId)) : null);
          if (cat === 'GROUP' && !scheme) {
            throw new Error(`Valid Scheme required (${schemeRef || 'none specified'})`);
          }
          if (schemeRef && !scheme) {
            throw new Error(`Scheme "${schemeRef}" not found`);
          }

          const resolvedBranchId = group?.branch_id || resolvedCust?.branch_id || (defaultBranchId ? Number(defaultBranchId) : branches[0]?.id);
          const resolvedLocationId = group?.location_id || resolvedCust?.location_id || (defaultLocationId ? Number(defaultLocationId) : locations[0]?.id || null);

          if (!resolvedCust) {
            if (!customerName || !mobile || !address) {
              throw new Error('Existing Customer ID/Mobile or new Customer Name + Mobile + Address required');
            }
            if (aadhaarNo && !/^\d{12}$/.test(aadhaarNo)) {
              throw new Error('Aadhaar must be 12 numeric digits');
            }
            const newCid = createCustomerInsideTx(
              tx,
              { customerCode, fullName: customerName, mobile, address, aadhaarNo: '', panNo },
              cat,
              resolvedBranchId,
              resolvedLocationId,
              group?.id || null
            );
            if (aadhaarNo) {
              tx.prepare('UPDATE customers SET aadhaar_no = ?, id_proof_number = ? WHERE id = ?').run(aadhaarNo, aadhaarNo, newCid);
            }
            resolvedCust = tx.prepare('SELECT * FROM customers WHERE id = ?').get(newCid);
          } else if (group?.id) {
            tx.prepare("INSERT OR IGNORE INTO group_members (group_id, customer_id, member_role, status) VALUES (?, ?, 'MEMBER', 'ACTIVE')")
              .run(group.id, resolvedCust.id);
          }

          const principal = round2(raw.principal ?? raw.Principal ?? raw.loanAmount ?? scheme?.loan_amount ?? 0);
          if (principal <= 0) throw new Error('Principal must be greater than zero');

          const freqRaw = String(raw.frequency || raw.Frequency || scheme?.installment_frequency || 'WEEKLY').toUpperCase();
          const isMonthlyFlat = ['MONTHLY_REDUCING', 'MONTHLY_FLAT', 'MONTHLY_INTEREST'].includes(freqRaw);
          const basis = isMonthlyFlat ? 'MONTHLY' : 'ANNUAL';
          const freq = isMonthlyFlat ? 'MONTHLY' : (['DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY'].includes(freqRaw) ? freqRaw : 'WEEKLY');
          const tenure = Math.max(1, Math.round(Number(raw.tenure ?? raw.Tenure ?? scheme?.tenure ?? 12)));
          const rate = Number(raw.interestRate ?? raw['Interest Rate (%)'] ?? scheme?.interest_rate ?? 18);
          const interestType = isMonthlyFlat
            ? 'INTEREST_ONLY'
            : (['FLAT', 'IRR'].includes(String(raw.interestType || raw['Interest Type'] || '').toUpperCase())
              ? String(raw.interestType || raw['Interest Type']).toUpperCase()
              : (scheme?.interest_type || 'FLAT'));
          const loanDate = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.loanDate || raw['Loan Date'] || '').trim())
            ? String(raw.loanDate || raw['Loan Date']).trim()
            : today;
          const firstDueDate = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.firstDueDate || raw['First Due Date'] || '').trim())
            ? String(raw.firstDueDate || raw['First Due Date']).trim()
            : addInstallmentDate(loanDate, freq, 1);

          const calc = calculateLoanSchedule({
            principal,
            interestType,
            interestMethod: scheme?.interest_method || 'POST',
            interestRate: isMonthlyFlat ? round2(rate * 12) : rate,
            interestBasis: basis,
            monthlyRate: isMonthlyFlat ? rate : null,
            monthlyStyle: isMonthlyFlat ? 'MONTHLY_FLAT' : '',
            tenure,
            frequency: freq,
            loanDate,
            firstDueDate,
            processingFees: Number(scheme?.processing_fees || 0),
            insuranceFees: Number(scheme?.insurance_fees || 0),
            savingsEnabled: Boolean(scheme?.savings_enabled),
            savingsAmount: Number(scheme?.savings_amount || 0)
          });

          const rawPaidDue = Number(raw.paidDue ?? raw['Paid Due'] ?? raw.paid_due ?? 0);
          const paidTarget = isDisbursed
            ? round2(Math.min(calc.totalRepayable, Math.max(0, Number.isFinite(rawPaidDue) ? rawPaidDue : 0)))
            : 0;
          let remPaid = paidTarget;
          let paidPrinSum = 0;
          let paidIntSum = 0;
          let paidSavSum = 0;

          const clientLoanNo = String(raw.loanNo || raw['Loan No'] || raw.loan_no || '').trim().toUpperCase();
          const loanNoTaken = clientLoanNo && tx.prepare('SELECT 1 FROM loans WHERE loan_no = ?').get(clientLoanNo);
          const typeKey = cat === 'GROUP' ? 'groupLoan' : 'individualLoan';
          const loanNo = (clientLoanNo && !loanNoTaken)
            ? clientLoanNo
            : generatePrefixedCode(tx, typeKey, 'loans', 'loan_no');

          const instRowsToInsert = calc.schedule.map((inst) => {
            const apply = round2(Math.min(remPaid, inst.totalDue));
            const intPart = round2(Math.min(apply, inst.interestDue));
            const savPart = round2(Math.min(round2(apply - intPart), inst.savingsDue));
            const prinPart = round2(apply - intPart - savPart);
            remPaid = round2(remPaid - apply);
            paidPrinSum = round2(paidPrinSum + prinPart);
            paidIntSum = round2(paidIntSum + intPart);
            paidSavSum = round2(paidSavSum + savPart);
            const status = apply >= round2(inst.totalDue - 0.01) ? 'PAID' : (apply > 0 ? 'PARTIAL' : 'UNPAID');
            return { ...inst, paidPrin: prinPart, paidInt: intPart, paidSav: savPart, paidTotal: apply, status };
          });

          const outPrin = round2(Math.max(0, calc.principal - paidPrinSum));
          const outInt = round2(Math.max(0, calc.totalInterest - paidIntSum));
          const isClosed = round2(outPrin + outInt) <= 0.01 && paidTarget >= round2(calc.totalRepayable - 0.01);
          const disbMode = ['CASH', 'BANK', 'UPI'].includes(String(raw.disbursementMode || raw['Disbursement Mode'] || '').toUpperCase())
            ? String(raw.disbursementMode || raw['Disbursement Mode']).toUpperCase()
            : 'CASH';

          const lRes = tx.prepare(`
            INSERT INTO loans
              (loan_no, loan_category, batch_id, branch_id, location_id, group_id, customer_id, scheme_id, scheme_based, staff_id, loan_date, first_due_date,
               principal_amount, interest_type, interest_method, interest_rate, interest_basis, monthly_interest_rate, monthly_style,
               tenure, installment_frequency, installment_amount,
               processing_fee, insurance_fee, savings_per_term, net_disbursement, total_interest, total_savings, total_repayable,
               outstanding_principal, outstanding_interest, savings_balance, approval_status, disbursement_status, disbursement_mode,
               disbursement_date, disbursement_ref, loan_status, created_by, approved_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            loanNo, cat, batchId, resolvedBranchId, resolvedLocationId, group?.id || null, resolvedCust.id,
            scheme ? scheme.id : null, scheme ? 1 : 0, group?.staff_id || req.user.id,
            loanDate, calc.firstDueDate, calc.principal, interestType, scheme?.interest_method || 'POST',
            isMonthlyFlat ? round2(rate * 12) : rate, basis, isMonthlyFlat ? rate : 0, isMonthlyFlat ? 'MONTHLY_FLAT' : '',
            tenure, freq, calc.installmentAmount, calc.processingFees, calc.insuranceFees,
            scheme?.savings_enabled ? Number(scheme.savings_amount || 0) : 0,
            calc.netDisbursement, calc.totalInterest, calc.totalSavings, calc.totalRepayable,
            outPrin, outInt, paidSavSum,
            effectiveApproval, isDisbursed ? 'DISBURSED' : 'PENDING', disbMode,
            isDisbursed ? loanDate : '', 'BULK-IMPORT',
            isClosed ? 'CLOSED' : (isDisbursed ? 'ACTIVE' : 'PENDING'),
            req.user.id, isDisbursed ? req.user.id : null
          );

          const loanId = lRes.lastInsertRowid;
          for (const ir of instRowsToInsert) {
            insInst.run(
              loanId, ir.installmentNo, ir.dueDate, ir.principalDue, ir.interestDue, ir.savingsDue, ir.totalDue,
              ir.paidPrin, ir.paidInt, ir.paidSav, ir.paidTotal, ir.status, ir.paidTotal > 0 ? loanDate : ''
            );
          }

          if (paidTarget > 0) {
            const receiptNo = generatePrefixedCode(tx, 'receipt', 'collections', 'receipt_no');
            tx.prepare(`
              INSERT INTO collections
                (receipt_no, loan_id, customer_id, group_id, branch_id, collected_by, collection_date,
                 due_installment_no, paid_amount, principal_amount, interest_amount, savings_amount, penalty_amount,
                 balance_after, payment_mode, payment_ref, approval_status, approved_by, approved_at, remarks)
              VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 0, ?, ?, 'IMPORT', 'APPROVED', ?, ?, 'Imported Paid Due')
            `).run(
              receiptNo, loanId, resolvedCust.id, group?.id || null, resolvedBranchId, req.user.id, loanDate,
              paidTarget, paidPrinSum, paidIntSum, paidSavSum, round2(outPrin + outInt), disbMode, req.user.id,
              new Date().toISOString().slice(0, 19).replace('T', ' ')
            );
          }

          const insertedLoan = tx.prepare('SELECT * FROM loans WHERE id = ?').get(loanId);
          initLoanStagesAndDocsTx(tx, insertedLoan, resolvedCust, req.user, { isDisbursed, hasEnach: false });
          if (isDisbursed) {
            disburseLoanVoucher(tx, insertedLoan, resolvedCust.full_name, req.user.id);
          }
          createdLoans.push({
            ...insertedLoan,
            total_due: calc.totalRepayable,
            paid_due: paidTarget,
            non_paid_due: round2(calc.totalRepayable - paidTarget)
          });
        } catch (rowErr) {
          errors.push({ rowNumber: rowNum, message: rowErr.message });
        }
      });

      if (batchId && createdLoans.length > 0) {
        const sumBatch = createdLoans.reduce((s, l) => round2(s + Number(l.principal_amount || 0)), 0);
        tx.prepare('UPDATE group_loan_batches SET total_amount = ?, member_count = ? WHERE id = ?')
          .run(sumBatch, createdLoans.length, batchId);
      }

      logAudit(tx, {
        actorId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role_code,
        branchId: defaultBranchId ? Number(defaultBranchId) : null,
        moduleKey: 'entry',
        actionType: 'IMPORT',
        entityType: `${cat}_LOAN_BULK`,
        entityId: batchVoucherNo || `IMPORT-${createdLoans.length}`,
        summary: `Imported ${createdLoans.length} ${cat.toLowerCase()} loan(s), skipped ${errors.length}`
      });

      return {
        importedCount: createdLoans.length,
        skippedCount: errors.length,
        errors,
        createdLoans
      };
    });

    res.status(201).json(summary);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/billing/next-receipt-id', requireAuth, (req, res) => {
  const mode = String(req.query.type || 'EMI').toUpperCase();
  const typeKey = mode === 'SETTLEMENT' ? 'preclosureReceipt' : 'receipt';
  res.json({ receiptNo: generatePrefixedCode(db, typeKey, 'collections', 'receipt_no') });
});

function postCashTransferJournalTx(tx, trf, actorId) {
  if (trf.transfer_type === 'VAULT_TO_CASHIER') {
    postJournalVoucher(tx, {
      voucherNo: `JV-${trf.transfer_no}`,
      entryDate: trf.transfer_date,
      branchId: trf.to_branch_id || trf.from_branch_id,
      sourceType: 'CASH_TRANSFER',
      sourceId: trf.id,
      narration: `Vault to Cashier Cash Float (${trf.transfer_no})${trf.remarks ? ` · ${trf.remarks}` : ''}`,
      createdBy: actorId,
      lines: [
        { ledgerCode: '1001', debit: trf.amount, credit: 0 },
        { ledgerCode: '1003', debit: 0, credit: trf.amount }
      ]
    });
  } else if (trf.transfer_type === 'CASHIER_TO_VAULT') {
    postJournalVoucher(tx, {
      voucherNo: `JV-${trf.transfer_no}`,
      entryDate: trf.transfer_date,
      branchId: trf.from_branch_id || trf.to_branch_id,
      sourceType: 'CASH_TRANSFER',
      sourceId: trf.id,
      narration: `Cashier to Branch Vault Deposit (${trf.transfer_no})${trf.remarks ? ` · ${trf.remarks}` : ''}`,
      createdBy: actorId,
      lines: [
        { ledgerCode: '1003', debit: trf.amount, credit: 0 },
        { ledgerCode: '1001', debit: 0, credit: trf.amount }
      ]
    });
  } else {
    // Inter-branch transfer: credit sending branch Cash/Vault (1003), debit receiving branch Cash Drawer (1001)
    postJournalVoucher(tx, {
      voucherNo: `JV-${trf.transfer_no}-OUT`,
      entryDate: trf.transfer_date,
      branchId: trf.from_branch_id,
      sourceType: 'CASH_TRANSFER_OUT',
      sourceId: trf.id,
      narration: `Inter-Branch Cash Outward (${trf.transfer_no})`,
      createdBy: actorId,
      lines: [
        { ledgerCode: '1003', debit: trf.amount, credit: 0 },
        { ledgerCode: '1001', debit: 0, credit: trf.amount }
      ]
    });
    postJournalVoucher(tx, {
      voucherNo: `JV-${trf.transfer_no}-IN`,
      entryDate: trf.transfer_date,
      branchId: trf.to_branch_id,
      sourceType: 'CASH_TRANSFER_IN',
      sourceId: trf.id,
      narration: `Inter-Branch Cash Inward (${trf.transfer_no})`,
      createdBy: actorId,
      lines: [
        { ledgerCode: '1001', debit: trf.amount, credit: 0 },
        { ledgerCode: '1003', debit: 0, credit: trf.amount }
      ]
    });
  }
}

function handleCashTransferApproval(req, res) {
  if (!isSupervisor(req.user)) {
    return res.status(403).json({ error: 'Only Super Admin and Manager roles can approve or reject cash transfers' });
  }
  try {
    const { decision = 'APPROVED', remarks = '' } = req.body || {};
    const norm = String(decision).toUpperCase() === 'REJECTED' ? 'REJECTED' : 'APPROVED';
    const nowTs = new Date().toISOString().slice(0, 19).replace('T', ' ');

    const updated = runInTransaction((tx) => {
      const trf = tx.prepare('SELECT * FROM cash_transfers WHERE id = ?').get(req.params.id);
      if (!trf) throw new Error('Cash transfer request not found');
      if (trf.approval_status !== 'PENDING') throw new Error('Cash transfer has already been processed');

      tx.prepare(`
        UPDATE cash_transfers
        SET approval_status = ?, approved_by = ?, approved_at = ?,
            remarks = CASE WHEN ? != '' THEN (? || ' · ' || remarks) ELSE remarks END
        WHERE id = ?
      `).run(norm, req.user.id, nowTs, String(remarks || ''), String(remarks || ''), trf.id);

      if (norm === 'APPROVED') {
        postCashTransferJournalTx(tx, trf, req.user.id);
      }

      logAudit(tx, {
        actorId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role_code,
        branchId: trf.from_branch_id,
        moduleKey: 'accounts',
        actionType: norm === 'APPROVED' ? 'APPROVE' : 'REJECT',
        entityType: 'CASH_TRANSFER',
        entityId: trf.transfer_no,
        summary: `${norm} cash transfer ${trf.transfer_no} (₹${trf.amount})`
      });

      return tx.prepare('SELECT * FROM cash_transfers WHERE id = ?').get(trf.id);
    });
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

router.post('/accounts/cash-transfers/:id/approve', requireAuth, handleCashTransferApproval);
router.post('/accounts/cash-transfers/:id/decision', requireAuth, handleCashTransferApproval);

router.get('/accounts/cash-denominations', requireAuth, (req, res) => {
  const { branchId = '' } = req.query;
  const effScope = resolveEffectiveScope(req.user);
  const reqBranch = effScope === 'ALL_BRANCHES' ? branchId : (req.user.branch_id ? String(req.user.branch_id) : '');
  const systemCashBalance = computeSystemCashBalance(reqBranch);

  const scope = buildScopeFilter(req.user, {
    branchCol: 'cd.branch_id',
    ownerCols: ['cd.staff_id'],
    requestedBranchId: branchId
  });
  const history = db.prepare(`
    SELECT cd.*, b.branch_name, s.full_name AS staff_name
    FROM cash_denominations cd
    LEFT JOIN branches b ON b.id = cd.branch_id
    LEFT JOIN staff s ON s.id = cd.staff_id
    WHERE 1=1 ${scope.sql}
    ORDER BY cd.tally_date DESC, cd.id DESC
    LIMIT 30
  `).all(...scope.params);

  res.json({
    systemCashBalance,
    branchId: reqBranch || 'ALL',
    history
  });
});

router.post('/accounts/cash-denominations', requireAuth, (req, res) => {
  try {
    const {
      tallyDate,
      branchId,
      d500 = 0, d200 = 0, d100 = 0, d50 = 0, d20 = 0, d10 = 0, coins = 0,
      remarks = ''
    } = req.body || {};

    const effScope = resolveEffectiveScope(req.user);
    const resolvedBranchId = effScope === 'ALL_BRANCHES'
      ? Number(branchId || req.user.branch_id || db.prepare('SELECT id FROM branches ORDER BY id ASC LIMIT 1').get()?.id)
      : Number(req.user.branch_id || branchId || db.prepare('SELECT id FROM branches ORDER BY id ASC LIMIT 1').get()?.id);

    if (!resolvedBranchId) return res.status(400).json({ error: 'Branch is required for cash tally' });

    const n500 = Math.max(0, Math.floor(Number(d500 || 0)));
    const n200 = Math.max(0, Math.floor(Number(d200 || 0)));
    const n100 = Math.max(0, Math.floor(Number(d100 || 0)));
    const n50 = Math.max(0, Math.floor(Number(d50 || 0)));
    const n20 = Math.max(0, Math.floor(Number(d20 || 0)));
    const n10 = Math.max(0, Math.floor(Number(d10 || 0)));
    const nCoins = round2(Math.max(0, Number(coins || 0)));

    const physicalTotal = round2(n500 * 500 + n200 * 200 + n100 * 100 + n50 * 50 + n20 * 20 + n10 * 10 + nCoins);
    const sysBal = computeSystemCashBalance(effScope === 'ALL_BRANCHES' && !branchId ? '' : String(resolvedBranchId));
    const variance = round2(physicalTotal - sysBal);
    const status = Math.abs(variance) < 0.01 ? 'MATCHED' : (variance > 0 ? 'EXCESS' : 'SHORTAGE');
    const tDate = tallyDate || new Date().toISOString().slice(0, 10);

    const ins = db.prepare(`
      INSERT INTO cash_denominations
        (tally_date, branch_id, staff_id, d500, d200, d100, d50, d20, d10, coins,
         physical_total, system_cash_balance, variance_amount, status, remarks)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      tDate, resolvedBranchId, req.user.id,
      n500, n200, n100, n50, n20, n10, nCoins,
      physicalTotal, sysBal, variance, status, String(remarks || '').trim()
    );

    logAudit(db, {
      actorId: req.user.id,
      actorName: req.user.full_name,
      actorRole: req.user.role_code,
      branchId: resolvedBranchId,
      moduleKey: 'accounts',
      actionType: 'CREATE',
      entityType: 'EOD_CASH_TALLY',
      entityId: tDate,
      summary: `Saved EOD cash tally (${status}: Physical ₹${physicalTotal} vs System ₹${sysBal})`
    });

    const saved = db.prepare(`
      SELECT cd.*, b.branch_name, s.full_name AS staff_name
      FROM cash_denominations cd
      LEFT JOIN branches b ON b.id = cd.branch_id
      LEFT JOIN staff s ON s.id = cd.staff_id
      WHERE cd.id = ?
    `).get(ins.lastInsertRowid);
    res.status(201).json(saved);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ============================================================================
// 6. DASHBOARD LIVE METRICS, AI RISK ALERTS, BRANCH & AGENT SUMMARIES
// ============================================================================
router.get('/dashboard', requireAuth, (req, res) => {
  const { branchId = '' } = req.query;
  const today = new Date().toISOString().slice(0, 10);
  const effScope = resolveEffectiveScope(req.user);
  const effBranchId = effScope === 'ALL_BRANCHES' ? branchId : (req.user.branch_id ? String(req.user.branch_id) : '');

  const custScope = buildScopeFilter(req.user, {
    branchCol: 'branch_id',
    requestedBranchId: effBranchId,
    allowCustomOwnerSql: (u) => ({
      clause: `EXISTS (SELECT 1 FROM loans l_own WHERE l_own.customer_id = customers.id AND (l_own.staff_id = ? OR l_own.created_by = ?))
               OR EXISTS (SELECT 1 FROM groups_master g_own WHERE g_own.id = customers.group_id AND g_own.staff_id = ?)`,
      params: [Number(u.id), Number(u.id), Number(u.id)]
    })
  });
  const grpScope = buildScopeFilter(req.user, {
    branchCol: 'branch_id',
    requestedBranchId: effBranchId,
    allowCustomOwnerSql: (u) => ({
      clause: 'staff_id = ? OR EXISTS (SELECT 1 FROM loans l_g WHERE l_g.group_id = groups_master.id AND (l_g.staff_id = ? OR l_g.created_by = ?))',
      params: [Number(u.id), Number(u.id), Number(u.id)]
    })
  });
  const loanScope = buildScopeFilter(req.user, {
    branchCol: 'branch_id',
    ownerCols: ['staff_id', 'created_by'],
    requestedBranchId: effBranchId
  });
  const loanJoinScope = buildScopeFilter(req.user, {
    branchCol: 'l.branch_id',
    ownerCols: ['l.staff_id', 'l.created_by'],
    requestedBranchId: effBranchId
  });
  const colScope = buildScopeFilter(req.user, {
    branchCol: 'branch_id',
    ownerCols: ['collected_by'],
    requestedBranchId: effBranchId
  });
  const colJoinScope = buildScopeFilter(req.user, {
    branchCol: 'c.branch_id',
    ownerCols: ['c.collected_by', 'l.staff_id'],
    requestedBranchId: effBranchId
  });

  const totalCustomers = db.prepare(`SELECT COUNT(*) AS cnt FROM customers WHERE status = 'ACTIVE' ${custScope.sql}`).get(...custScope.params).cnt;
  const totalGroupMembers = db.prepare(`SELECT COUNT(*) AS cnt FROM customers WHERE status = 'ACTIVE' AND loan_type = 'GROUP' ${custScope.sql}`).get(...custScope.params).cnt;
  const totalIndividualCustomers = db.prepare(`SELECT COUNT(*) AS cnt FROM customers WHERE status = 'ACTIVE' AND loan_type = 'INDIVIDUAL' ${custScope.sql}`).get(...custScope.params).cnt;

  const totalGroups = db.prepare(`SELECT COUNT(*) AS cnt FROM groups_master WHERE 1=1 ${grpScope.sql}`).get(...grpScope.params).cnt;
  const activeGroups = db.prepare(`SELECT COUNT(*) AS cnt FROM groups_master WHERE status = 'ACTIVE' ${grpScope.sql}`).get(...grpScope.params).cnt;
  const activeGroupLoans = db.prepare(`SELECT COUNT(*) AS cnt FROM loans WHERE loan_category = 'GROUP' AND loan_status = 'ACTIVE' ${loanScope.sql}`).get(...loanScope.params).cnt;
  const activeIndividualLoans = db.prepare(`SELECT COUNT(*) AS cnt FROM loans WHERE loan_category = 'INDIVIDUAL' AND loan_status = 'ACTIVE' ${loanScope.sql}`).get(...loanScope.params).cnt;

  const totalDisbursed = db.prepare(`SELECT COALESCE(SUM(principal_amount), 0) AS val FROM loans WHERE disbursement_status = 'DISBURSED' ${loanScope.sql}`).get(...loanScope.params).val;
  const totalOutstanding = db.prepare(`SELECT COALESCE(SUM(outstanding_principal + outstanding_interest), 0) AS val FROM loans WHERE loan_status = 'ACTIVE' ${loanScope.sql}`).get(...loanScope.params).val;
  const totalCollection = db.prepare(`SELECT COALESCE(SUM(paid_amount), 0) AS val FROM collections WHERE approval_status = 'APPROVED' ${colScope.sql}`).get(...colScope.params).val;
  const todayCollection = db.prepare(`SELECT COALESCE(SUM(paid_amount), 0) AS val FROM collections WHERE approval_status = 'APPROVED' AND collection_date = ? ${colScope.sql}`).get(today, ...colScope.params).val;

  const pendingAmount = db.prepare(`
    SELECT COALESCE(SUM(li.total_due - li.paid_amount), 0) AS val
    FROM loan_installments li
    JOIN loans l ON l.id = li.loan_id
    WHERE l.loan_status = 'ACTIVE' AND li.status != 'PAID' ${loanJoinScope.sql}
  `).get(...loanJoinScope.params).val;

  const overdueAmount = db.prepare(`
    SELECT COALESCE(SUM(li.total_due - li.paid_amount), 0) AS val
    FROM loan_installments li
    JOIN loans l ON l.id = li.loan_id
    WHERE l.loan_status = 'ACTIVE' AND li.status != 'PAID' AND li.due_date < ? ${loanJoinScope.sql}
  `).get(today, ...loanJoinScope.params).val;

  function getLedgerBalance(code) {
    if (effBranchId) {
      const mv = db.prepare(`
        SELECT COALESCE(SUM(jl.debit_amount - jl.credit_amount), 0) AS net
        FROM journal_lines jl
        JOIN day_book dbk ON dbk.id = jl.day_book_id
        WHERE jl.ledger_code = ? AND dbk.branch_id = ?
      `).get(code, Number(effBranchId));
      return round2(mv?.net || 0);
    }
    const row = db.prepare(`
      SELECT al.opening_balance + COALESCE(SUM(jl.debit_amount - jl.credit_amount), 0) AS bal
      FROM accounting_ledgers al
      LEFT JOIN journal_lines jl ON jl.ledger_code = al.ledger_code
      WHERE al.ledger_code = ?
      GROUP BY al.ledger_code
    `).get(code);
    return round2(row?.bal || 0);
  }
  const cashBalance = getLedgerBalance('1001');
  const bankBalance = getLedgerBalance('1002');

  // Group Loan Dashboard Metrics
  const grpActiveRow = db.prepare(`
    SELECT COUNT(*) AS cnt,
           COALESCE(SUM(principal_amount), 0) AS principal,
           COALESCE(SUM(outstanding_principal), 0) AS out_prin,
           COALESCE(SUM(outstanding_interest), 0) AS out_int
    FROM loans
    WHERE loan_category = 'GROUP' AND loan_status = 'ACTIVE' ${loanScope.sql}
  `).get(...loanScope.params);
  const grpClosedCount = db.prepare(`SELECT COUNT(*) AS cnt FROM loans WHERE loan_category = 'GROUP' AND loan_status = 'CLOSED' ${loanScope.sql}`).get(...loanScope.params).cnt;
  const grpTodayCol = db.prepare(`
    SELECT COALESCE(SUM(c.paid_amount), 0) AS total,
           COALESCE(SUM(CASE WHEN UPPER(c.payment_mode) = 'CASH' THEN c.paid_amount ELSE 0 END), 0) AS cash_total,
           COALESCE(SUM(CASE WHEN UPPER(c.payment_mode) != 'CASH' THEN c.paid_amount ELSE 0 END), 0) AS bank_total
    FROM collections c
    JOIN loans l ON l.id = c.loan_id
    WHERE l.loan_category = 'GROUP' AND c.approval_status = 'APPROVED' AND c.collection_date = ? ${colJoinScope.sql}
  `).get(today, ...colJoinScope.params);

  // Individual Loan Dashboard Metrics
  const indActiveRow = db.prepare(`
    SELECT COUNT(*) AS cnt,
           COALESCE(SUM(principal_amount), 0) AS principal,
           COALESCE(SUM(outstanding_principal), 0) AS out_prin,
           COALESCE(SUM(outstanding_interest), 0) AS out_int
    FROM loans
    WHERE loan_category = 'INDIVIDUAL' AND loan_status = 'ACTIVE' ${loanScope.sql}
  `).get(...loanScope.params);
  const indClosedCount = db.prepare(`SELECT COUNT(*) AS cnt FROM loans WHERE loan_category = 'INDIVIDUAL' AND loan_status = 'CLOSED' ${loanScope.sql}`).get(...loanScope.params).cnt;

  const freqBuckets = db.prepare(`
    SELECT installment_frequency AS freq, loan_status, COUNT(*) AS cnt
    FROM loans
    WHERE loan_category = 'INDIVIDUAL' AND loan_status IN ('ACTIVE', 'CLOSED') ${loanScope.sql}
    GROUP BY installment_frequency, loan_status
  `).all(...loanScope.params);

  const activeByFreq = { DAILY: 0, WEEKLY: 0, BIWEEKLY: 0, MONTHLY: 0 };
  const closedByFreq = { DAILY: 0, WEEKLY: 0, BIWEEKLY: 0, MONTHLY: 0 };
  for (const row of freqBuckets) {
    const key = String(row.freq || '').toUpperCase();
    if (row.loan_status === 'ACTIVE' && Object.prototype.hasOwnProperty.call(activeByFreq, key)) {
      activeByFreq[key] = row.cnt;
    }
    if (row.loan_status === 'CLOSED' && Object.prototype.hasOwnProperty.call(closedByFreq, key)) {
      closedByFreq[key] = row.cnt;
    }
  }

  const indTodayCol = db.prepare(`
    SELECT COALESCE(SUM(c.paid_amount), 0) AS total,
           COALESCE(SUM(CASE WHEN UPPER(c.payment_mode) = 'CASH' THEN c.paid_amount ELSE 0 END), 0) AS cash_total,
           COALESCE(SUM(CASE WHEN UPPER(c.payment_mode) != 'CASH' THEN c.paid_amount ELSE 0 END), 0) AS bank_total
    FROM collections c
    JOIN loans l ON l.id = c.loan_id
    WHERE l.loan_category = 'INDIVIDUAL' AND c.approval_status = 'APPROVED' AND c.collection_date = ? ${colJoinScope.sql}
  `).get(today, ...colJoinScope.params);

  // Flat Monthly Interest on Original Sanctioned Principal
  const miRow = db.prepare(`
    SELECT COUNT(*) AS active_count,
           COALESCE(SUM(outstanding_principal), 0) AS remaining_principal,
           COALESCE(SUM(CASE WHEN outstanding_principal > 0.01 THEN ROUND(principal_amount * COALESCE(monthly_interest_rate, 0) / 100.0, 2) ELSE 0 END), 0) AS monthly_interest_due
    FROM loans
    WHERE loan_category = 'INDIVIDUAL' AND interest_basis = 'MONTHLY' AND loan_status IN ('ACTIVE', 'OVERDUE') ${loanScope.sql}
  `).get(...loanScope.params);

  // Per-Collection-Type Breakdown for Individual Main Dashboard
  const IND_TYPES = ['DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY', 'MONTHLY_REDUCING'];
  const emptyBucket = () => ({
    totalLoanCount: 0,
    totalLoanAmount: 0,
    todayLoanCount: 0,
    todayLoanAmount: 0,
    totalCollected: 0,
    todayCollected: 0,
    totalCash: 0,
    totalBank: 0,
    todayCash: 0,
    todayBank: 0,
    totalPrincipalCollected: 0,
    todayPrincipalCollected: 0,
    totalInterestCollected: 0,
    todayInterestCollected: 0,
    customerCount: 0
  });
  const byType = { ALL: emptyBucket() };
  for (const k of IND_TYPES) byType[k] = emptyBucket();

  const indLoanTypeRows = db.prepare(`
    SELECT CASE WHEN UPPER(COALESCE(interest_basis, 'ANNUAL')) = 'MONTHLY' THEN 'MONTHLY_REDUCING'
                ELSE UPPER(COALESCE(installment_frequency, 'WEEKLY')) END AS c_type,
           COUNT(*) AS total_loans,
           ROUND(COALESCE(SUM(principal_amount), 0), 2) AS total_amount,
           COALESCE(SUM(CASE WHEN loan_date = ? THEN 1 ELSE 0 END), 0) AS today_loans,
           ROUND(COALESCE(SUM(CASE WHEN loan_date = ? THEN principal_amount ELSE 0 END), 0), 2) AS today_amount,
           COUNT(DISTINCT customer_id) AS cust_count
    FROM loans
    WHERE loan_category = 'INDIVIDUAL' AND loan_status != 'REJECTED' ${loanScope.sql}
    GROUP BY c_type
  `).all(today, today, ...loanScope.params);

  const indColTypeRows = db.prepare(`
    SELECT CASE WHEN UPPER(COALESCE(l.interest_basis, 'ANNUAL')) = 'MONTHLY' THEN 'MONTHLY_REDUCING'
                ELSE UPPER(COALESCE(l.installment_frequency, 'WEEKLY')) END AS c_type,
           ROUND(COALESCE(SUM(c.paid_amount), 0), 2) AS total_collected,
           ROUND(COALESCE(SUM(CASE WHEN c.collection_date = ? THEN c.paid_amount ELSE 0 END), 0), 2) AS today_collected,
           ROUND(COALESCE(SUM(CASE WHEN UPPER(c.payment_mode) = 'CASH' THEN c.paid_amount ELSE 0 END), 0), 2) AS total_cash,
           ROUND(COALESCE(SUM(CASE WHEN UPPER(c.payment_mode) != 'CASH' THEN c.paid_amount ELSE 0 END), 0), 2) AS total_bank,
           ROUND(COALESCE(SUM(CASE WHEN c.collection_date = ? AND UPPER(c.payment_mode) = 'CASH' THEN c.paid_amount ELSE 0 END), 0), 2) AS today_cash,
           ROUND(COALESCE(SUM(CASE WHEN c.collection_date = ? AND UPPER(c.payment_mode) != 'CASH' THEN c.paid_amount ELSE 0 END), 0), 2) AS today_bank,
           ROUND(COALESCE(SUM(c.principal_amount), 0), 2) AS total_prin,
           ROUND(COALESCE(SUM(CASE WHEN c.collection_date = ? THEN c.principal_amount ELSE 0 END), 0), 2) AS today_prin,
           ROUND(COALESCE(SUM(c.interest_amount), 0), 2) AS total_int,
           ROUND(COALESCE(SUM(CASE WHEN c.collection_date = ? THEN c.interest_amount ELSE 0 END), 0), 2) AS today_int
    FROM collections c
    JOIN loans l ON l.id = c.loan_id
    WHERE l.loan_category = 'INDIVIDUAL' AND c.approval_status = 'APPROVED' ${colJoinScope.sql}
    GROUP BY c_type
  `).all(today, today, today, today, today, ...colJoinScope.params);

  for (const r of indLoanTypeRows) {
    const key = IND_TYPES.includes(r.c_type) ? r.c_type : 'WEEKLY';
    byType[key].totalLoanCount += Number(r.total_loans || 0);
    byType[key].totalLoanAmount = round2(byType[key].totalLoanAmount + Number(r.total_amount || 0));
    byType[key].todayLoanCount += Number(r.today_loans || 0);
    byType[key].todayLoanAmount = round2(byType[key].todayLoanAmount + Number(r.today_amount || 0));
    byType[key].customerCount += Number(r.cust_count || 0);

    byType.ALL.totalLoanCount += Number(r.total_loans || 0);
    byType.ALL.totalLoanAmount = round2(byType.ALL.totalLoanAmount + Number(r.total_amount || 0));
    byType.ALL.todayLoanCount += Number(r.today_loans || 0);
    byType.ALL.todayLoanAmount = round2(byType.ALL.todayLoanAmount + Number(r.today_amount || 0));
  }

  const indDistinctCustAll = db.prepare(`
    SELECT COUNT(DISTINCT customer_id) AS cnt
    FROM loans
    WHERE loan_category = 'INDIVIDUAL' AND loan_status != 'REJECTED' ${loanScope.sql}
  `).get(...loanScope.params).cnt;
  byType.ALL.customerCount = Number(indDistinctCustAll || 0);

  for (const r of indColTypeRows) {
    const key = IND_TYPES.includes(r.c_type) ? r.c_type : 'WEEKLY';
    byType[key].totalCollected = round2(byType[key].totalCollected + Number(r.total_collected || 0));
    byType[key].todayCollected = round2(byType[key].todayCollected + Number(r.today_collected || 0));
    byType[key].totalCash = round2(byType[key].totalCash + Number(r.total_cash || 0));
    byType[key].totalBank = round2(byType[key].totalBank + Number(r.total_bank || 0));
    byType[key].todayCash = round2(byType[key].todayCash + Number(r.today_cash || 0));
    byType[key].todayBank = round2(byType[key].todayBank + Number(r.today_bank || 0));
    byType[key].totalPrincipalCollected = round2(byType[key].totalPrincipalCollected + Number(r.total_prin || 0));
    byType[key].todayPrincipalCollected = round2(byType[key].todayPrincipalCollected + Number(r.today_prin || 0));
    byType[key].totalInterestCollected = round2(byType[key].totalInterestCollected + Number(r.total_int || 0));
    byType[key].todayInterestCollected = round2(byType[key].todayInterestCollected + Number(r.today_int || 0));

    byType.ALL.totalCollected = round2(byType.ALL.totalCollected + Number(r.total_collected || 0));
    byType.ALL.todayCollected = round2(byType.ALL.todayCollected + Number(r.today_collected || 0));
    byType.ALL.totalCash = round2(byType.ALL.totalCash + Number(r.total_cash || 0));
    byType.ALL.totalBank = round2(byType.ALL.totalBank + Number(r.total_bank || 0));
    byType.ALL.todayCash = round2(byType.ALL.todayCash + Number(r.today_cash || 0));
    byType.ALL.todayBank = round2(byType.ALL.todayBank + Number(r.today_bank || 0));
    byType.ALL.totalPrincipalCollected = round2(byType.ALL.totalPrincipalCollected + Number(r.total_prin || 0));
    byType.ALL.todayPrincipalCollected = round2(byType.ALL.todayPrincipalCollected + Number(r.today_prin || 0));
    byType.ALL.totalInterestCollected = round2(byType.ALL.totalInterestCollected + Number(r.total_int || 0));
    byType.ALL.todayInterestCollected = round2(byType.ALL.todayInterestCollected + Number(r.today_int || 0));
  }

  const demandRow = db.prepare(`
    SELECT COALESCE(SUM(li.total_due), 0) AS due_so_far,
           COALESCE(SUM(li.paid_amount), 0) AS paid_so_far
    FROM loan_installments li
    JOIN loans l ON l.id = li.loan_id
    WHERE l.disbursement_status = 'DISBURSED' AND li.due_date <= ? ${loanJoinScope.sql}
  `).get(today, ...loanJoinScope.params);

  const overdueCounts = db.prepare(`
    SELECT COUNT(DISTINCT CASE WHEN l.loan_category = 'GROUP' THEN l.id END) AS grp_overdue,
           COUNT(DISTINCT CASE WHEN l.loan_category = 'INDIVIDUAL' THEN l.id END) AS ind_overdue
    FROM loan_installments li
    JOIN loans l ON l.id = li.loan_id
    WHERE l.loan_status = 'ACTIVE' AND li.status != 'PAID' AND li.due_date < ? ${loanJoinScope.sql}
  `).get(today, ...loanJoinScope.params);

  const dueTodayCount = db.prepare(`
    SELECT COUNT(*) AS cnt
    FROM loan_installments li
    JOIN loans l ON l.id = li.loan_id
    WHERE l.loan_status = 'ACTIVE' AND li.status != 'PAID' AND li.due_date = ? ${loanJoinScope.sql}
  `).get(today, ...loanJoinScope.params).cnt;

  const riskAlerts = db.prepare(`
    SELECT l.id AS loan_id, l.loan_no, l.loan_category, c.full_name AS customer_name, c.mobile,
           b.branch_name, COALESCE(g.group_name, 'Individual') AS group_name,
           ROUND(SUM(li.total_due - li.paid_amount), 2) AS overdue_amount,
           MAX(CAST(julianday(?) - julianday(li.due_date) AS INTEGER)) AS max_dpd
    FROM loan_installments li
    JOIN loans l ON l.id = li.loan_id
    JOIN customers c ON c.id = l.customer_id
    JOIN branches b ON b.id = l.branch_id
    LEFT JOIN groups_master g ON g.id = l.group_id
    WHERE l.loan_status = 'ACTIVE' AND li.status != 'PAID' AND li.due_date < ? ${loanJoinScope.sql}
    GROUP BY l.id
    ORDER BY max_dpd DESC, overdue_amount DESC
    LIMIT 6
  `).all(today, today, ...loanJoinScope.params);

  const brScope = buildScopeFilter(req.user, {
    branchCol: 'b.id',
    ownerCols: [],
    requestedBranchId: effBranchId,
    allowCustomOwnerSql: () => null
  });
  const branchPerformance = db.prepare(`
    SELECT b.id, b.branch_name,
           COUNT(DISTINCT l.id) AS active_loans,
           COALESCE((SELECT SUM(l2.principal_amount) FROM loans l2 WHERE l2.branch_id = b.id AND l2.disbursement_status = 'DISBURSED'), 0) AS disbursed,
           COALESCE((SELECT SUM(c.paid_amount) FROM collections c WHERE c.branch_id = b.id AND c.approval_status = 'APPROVED'), 0) AS collected
    FROM branches b
    LEFT JOIN loans l ON l.branch_id = b.id AND l.loan_status = 'ACTIVE'
    WHERE 1=1 ${brScope.sql}
    GROUP BY b.id
    ORDER BY b.id ASC
  `).all(...brScope.params);

  const stScope = buildScopeFilter(req.user, {
    branchCol: 's.branch_id',
    ownerCols: ['s.id'],
    requestedBranchId: effBranchId
  });
  const agentSummary = db.prepare(`
    SELECT s.id, s.employee_code, s.full_name, r.role_name,
           COUNT(c.id) AS receipts_today,
           COALESCE(SUM(CASE WHEN c.collection_date = ? THEN c.paid_amount ELSE 0 END), 0) AS today_collected,
           COALESCE(SUM(c.paid_amount), 0) AS total_collected
    FROM staff s
    JOIN roles r ON r.id = s.role_id
    LEFT JOIN collections c ON c.collected_by = s.id AND c.approval_status = 'APPROVED'
    WHERE s.status = 'ACTIVE' ${stScope.sql}
    GROUP BY s.id
    ORDER BY today_collected DESC, total_collected DESC
    LIMIT 6
  `).all(today, ...stScope.params);

  const dashboardPayload = {
    dataScope: effScope,
    kpis: {
      totalCustomers,
      activeGroups,
      activeGroupLoans,
      activeIndividualLoans,
      totalDisbursed: round2(totalDisbursed),
      totalCollection: round2(totalCollection),
      todayCollection: round2(todayCollection),
      pendingAmount: round2(pendingAmount),
      overdueAmount: round2(overdueAmount),
      totalOutstanding: round2(totalOutstanding),
      parPct: totalOutstanding > 0 ? round2((overdueAmount / totalOutstanding) * 100) : 0
    },
    balances: {
      cashBalance,
      bankBalance
    },
    group: {
      activeLoans: grpActiveRow.cnt || 0,
      activePrincipal: round2(grpActiveRow.principal || 0),
      closedLoans: grpClosedCount || 0,
      totalMembers: totalGroupMembers || 0,
      totalGroups: totalGroups || 0,
      activeGroups: activeGroups || 0,
      todayCollectionTotal: round2(grpTodayCol.total || 0),
      todayCashCollection: round2(grpTodayCol.cash_total || 0),
      todayBankCollection: round2(grpTodayCol.bank_total || 0),
      outstandingPrincipal: round2(grpActiveRow.out_prin || 0),
      outstandingInterest: round2(grpActiveRow.out_int || 0)
    },
    individual: {
      activeByFreq,
      activeLoans: indActiveRow.cnt || 0,
      activePrincipal: round2(indActiveRow.principal || 0),
      closedByFreq,
      closedLoans: indClosedCount || 0,
      totalCustomers: totalIndividualCustomers || 0,
      allActiveCustomers: totalCustomers || 0,
      todayCollectionTotal: round2(indTodayCol.total || 0),
      todayCashCollection: round2(indTodayCol.cash_total || 0),
      todayBankCollection: round2(indTodayCol.bank_total || 0),
      outstandingPrincipal: round2(indActiveRow.out_prin || 0),
      outstandingInterest: round2(indActiveRow.out_int || 0),
      monthlyInterest: {
        activeCount: Number(miRow?.active_count || 0),
        remainingPrincipal: round2(miRow?.remaining_principal || 0),
        monthlyInterestDue: round2(miRow?.monthly_interest_due || 0)
      },
      byType
    },
    insights: {
      collectionEfficiencyPct: demandRow.due_so_far > 0 ? round2(Math.min(100, (demandRow.paid_so_far / demandRow.due_so_far) * 100)) : 100,
      overdueLoansCount: (overdueCounts.grp_overdue || 0) + (overdueCounts.ind_overdue || 0),
      groupOverdueCount: overdueCounts.grp_overdue || 0,
      individualOverdueCount: overdueCounts.ind_overdue || 0,
      dueTodayCount: dueTodayCount || 0
    },
    riskAlerts,
    branchPerformance,
    agentSummary
  };

  const hasScreenPermissionRows = Object.keys(req.screenPermissions || {}).length > 0;
  const dashboardScreenAllowed = req.user.role_code === 'SUPER_ADMIN'
    || (hasScreenPermissionRows ? Boolean(req.screenPermissions?.dashboard?.access) : Boolean(req.permissions?.dashboard?.view));
  const canViewWidget = (key) => dashboardScreenAllowed && req.dashboardPermissions?.[key] !== false;
  if (!canViewWidget('group_active_loans')) dashboardPayload.group.activeLoans = dashboardPayload.kpis.activeGroupLoans = 0;
  if (!canViewWidget('group_active_loans')) dashboardPayload.group.activePrincipal = 0;
  if (!canViewWidget('group_closed_loans')) dashboardPayload.group.closedLoans = 0;
  if (!canViewWidget('group_total_members')) dashboardPayload.group.totalMembers = 0;
  if (!canViewWidget('group_total_groups')) dashboardPayload.group.totalGroups = 0;
  if (!canViewWidget('group_active_groups')) dashboardPayload.group.activeGroups = dashboardPayload.kpis.activeGroups = 0;
  if (!canViewWidget('group_today_collection')) {
    dashboardPayload.group.todayCollectionTotal = 0;
    dashboardPayload.group.todayCashCollection = 0;
    dashboardPayload.group.todayBankCollection = 0;
  }
  if (!canViewWidget('group_outstanding')) {
    dashboardPayload.group.outstandingPrincipal = 0;
    dashboardPayload.group.outstandingInterest = 0;
  }
  if (!canViewWidget('individual_active_loans')) {
    dashboardPayload.individual.activeLoans = 0;
    dashboardPayload.individual.activePrincipal = 0;
    dashboardPayload.individual.activeByFreq = { DAILY: 0, WEEKLY: 0, BIWEEKLY: 0, MONTHLY: 0 };
    dashboardPayload.kpis.activeIndividualLoans = 0;
  }
  if (!canViewWidget('individual_closed_loans')) {
    dashboardPayload.individual.closedLoans = 0;
    dashboardPayload.individual.closedByFreq = { DAILY: 0, WEEKLY: 0, BIWEEKLY: 0, MONTHLY: 0 };
  }
  if (!canViewWidget('individual_total_customers')) {
    dashboardPayload.individual.totalCustomers = 0;
    dashboardPayload.individual.allActiveCustomers = 0;
    dashboardPayload.kpis.totalCustomers = 0;
  }
  if (!canViewWidget('individual_today_collection')) {
    dashboardPayload.individual.todayCollectionTotal = 0;
    dashboardPayload.individual.todayCashCollection = 0;
    dashboardPayload.individual.todayBankCollection = 0;
  }
  if (!canViewWidget('individual_monthly_interest')) {
    dashboardPayload.individual.monthlyInterest = { activeCount: 0, remainingPrincipal: 0, monthlyInterestDue: 0 };
  }
  if (!canViewWidget('individual_outstanding')) {
    dashboardPayload.individual.outstandingPrincipal = 0;
    dashboardPayload.individual.outstandingInterest = 0;
  }
  if (!canViewWidget('cash_balance')) dashboardPayload.balances.cashBalance = 0;
  if (!canViewWidget('bank_balance')) dashboardPayload.balances.bankBalance = 0;
  if (!canViewWidget('portfolio_intelligence')) {
    dashboardPayload.insights = { collectionEfficiencyPct: null, overdueLoansCount: 0, groupOverdueCount: 0, individualOverdueCount: 0, dueTodayCount: 0 };
    dashboardPayload.kpis.parPct = 0;
    dashboardPayload.kpis.pendingAmount = 0;
    dashboardPayload.kpis.overdueAmount = 0;
  }
  if (!canViewWidget('risk_alerts')) dashboardPayload.riskAlerts = [];
  if (!canViewWidget('agent_summary')) dashboardPayload.agentSummary = [];
  if (!canViewWidget('branch_performance')) dashboardPayload.branchPerformance = [];
  dashboardPayload.kpis.todayCollection = round2(
    Number(dashboardPayload.group.todayCollectionTotal || 0) + Number(dashboardPayload.individual.todayCollectionTotal || 0)
  );
  dashboardPayload.kpis.totalOutstanding = round2(
    Number(dashboardPayload.group.outstandingPrincipal || 0) + Number(dashboardPayload.group.outstandingInterest || 0) +
    Number(dashboardPayload.individual.outstandingPrincipal || 0) + Number(dashboardPayload.individual.outstandingInterest || 0)
  );
  if (!canViewWidget('group_active_loans') || !canViewWidget('individual_active_loans')) dashboardPayload.kpis.totalDisbursed = 0;
  if (!canViewWidget('portfolio_intelligence')) dashboardPayload.kpis.totalCollection = 0;
  dashboardPayload.dashboardPermissions = req.dashboardPermissions || {};
  dashboardPayload.dashboardAccess = dashboardScreenAllowed;
  res.json(dashboardPayload);
});

router.get('/global-search', requireAuth, (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) {
    return res.json({ customers: [], loans: [], groups: [], receipts: [] });
  }
  const like = `%${q}%`;

  const custScope = buildScopeFilter(req.user, {
    branchCol: 'branch_id',
    allowCustomOwnerSql: (u) => ({
      clause: `EXISTS (SELECT 1 FROM loans l_own WHERE l_own.customer_id = customers.id AND (l_own.staff_id = ? OR l_own.created_by = ?))
               OR EXISTS (SELECT 1 FROM groups_master g_own WHERE g_own.id = customers.group_id AND g_own.staff_id = ?)`,
      params: [Number(u.id), Number(u.id), Number(u.id)]
    })
  });
  const loanScope = buildScopeFilter(req.user, { branchCol: 'l.branch_id', ownerCols: ['l.staff_id', 'l.created_by'] });
  const grpScope = buildScopeFilter(req.user, {
    branchCol: 'branch_id',
    allowCustomOwnerSql: (u) => ({ clause: 'staff_id = ?', params: [Number(u.id)] })
  });
  const colScope = buildScopeFilter(req.user, { branchCol: 'col.branch_id', ownerCols: ['col.collected_by', 'l.staff_id'] });

  const customers = db.prepare(`
    SELECT id, customer_code, full_name, mobile, loan_type
    FROM customers
    WHERE (customer_code LIKE ? OR full_name LIKE ? OR mobile LIKE ?) ${custScope.sql}
    ORDER BY id DESC LIMIT 5
  `).all(like, like, like, ...custScope.params);

  const loans = db.prepare(`
    SELECT l.id, l.loan_no, l.loan_category, l.loan_status, l.installment_frequency,
           l.principal_amount, c.full_name AS customer_name
    FROM loans l
    JOIN customers c ON c.id = l.customer_id
    WHERE (l.loan_no LIKE ? OR c.full_name LIKE ? OR c.mobile LIKE ?) ${loanScope.sql}
    ORDER BY l.id DESC LIMIT 5
  `).all(like, like, like, ...loanScope.params);

  const groups = db.prepare(`
    SELECT id, group_code, group_name, collection_type, status
    FROM groups_master
    WHERE (group_code LIKE ? OR group_name LIKE ?) ${grpScope.sql}
    ORDER BY id DESC LIMIT 5
  `).all(like, like, ...grpScope.params);

  const receipts = db.prepare(`
    SELECT col.id, col.receipt_no, col.collection_date, col.paid_amount, col.payment_mode,
           l.loan_no, c.full_name AS customer_name
    FROM collections col
    JOIN loans l ON l.id = col.loan_id
    JOIN customers c ON c.id = col.customer_id
    WHERE (col.receipt_no LIKE ? OR l.loan_no LIKE ? OR c.full_name LIKE ?) ${colScope.sql}
    ORDER BY col.id DESC LIMIT 5
  `).all(like, like, like, ...colScope.params);

  res.json({ customers, loans, groups, receipts });
});

// ============================================================================
// 7. ADD-ON LOAN ELIGIBILITY ENGINE, e-NACH MANDATES, PENALTY WAIVERS & NOTIFICATIONS
// ============================================================================
router.get('/loans/:id/addon-eligibility', requireAuth, (req, res) => {
  const loan = db.prepare(`
    SELECT l.*, c.full_name AS customer_name, c.customer_code, c.mobile AS customer_mobile,
           b.branch_name, g.group_name, g.group_code, s.scheme_name
    FROM loans l
    JOIN customers c ON c.id = l.customer_id
    JOIN branches b ON b.id = l.branch_id
    LEFT JOIN groups_master g ON g.id = l.group_id
    LEFT JOIN schemes s ON s.id = l.scheme_id
    WHERE l.id = ?
  `).get(req.params.id);

  if (!loan) return res.status(404).json({ error: 'Base loan not found' });

  const today = new Date().toISOString().slice(0, 10);
  const insts = db.prepare('SELECT * FROM loan_installments WHERE loan_id = ? ORDER BY installment_no ASC').all(loan.id);
  const dueSoFar = insts.filter((i) => i.due_date <= today);
  const paidCount = insts.filter((i) => i.status === 'PAID').length;
  const overdueInsts = insts.filter((i) => i.status !== 'PAID' && i.due_date < today);

  let maxDpd = 0;
  for (const oi of overdueInsts) {
    const diff = Math.floor((Date.parse(today) - Date.parse(oi.due_date)) / 86400000);
    if (diff > maxDpd) maxDpd = diff;
  }

  let onTimeCount = 0;
  for (const i of insts) {
    if (i.status === 'PAID' && i.paid_date && i.paid_date <= i.due_date) {
      onTimeCount += 1;
    }
  }

  const totalDueSoFar = round2(dueSoFar.reduce((s, i) => s + Number(i.total_due || 0), 0));
  const totalPaid = round2(insts.reduce((s, i) => s + Number(i.paid_amount || 0), 0));
  const consistencyPct = dueSoFar.length > 0
    ? round2(Math.min(100, (onTimeCount / dueSoFar.length) * 100))
    : (paidCount > 0 ? 100 : 0);

  const activeExposureRow = db.prepare(`
    SELECT COALESCE(SUM(outstanding_principal), 0) AS exposure, COUNT(*) AS active_count
    FROM loans
    WHERE customer_id = ? AND loan_status IN ('ACTIVE', 'PENDING')
  `).get(loan.customer_id);

  const approvedAndRunning = ['APPROVED'].includes(String(loan.approval_status)) && ['ACTIVE', 'CLOSED'].includes(String(loan.loan_status));
  const minPaidNeeded = Math.max(1, Math.ceil((insts.length || 1) * 0.25));
  const reasons = [];

  if (!approvedAndRunning) {
    reasons.push('Base loan must be Approved / Disbursed first.');
  }
  if (paidCount < minPaidNeeded && loan.loan_status !== 'CLOSED') {
    reasons.push(`Minimum ${minPaidNeeded} installment(s) must be paid on base loan (${paidCount} paid so far).`);
  }
  if (overdueInsts.length > 0) {
    reasons.push(`${overdueInsts.length} overdue installment(s) pending clearance (Max DPD: ${maxDpd}d).`);
  }
  if (consistencyPct < 75 && dueSoFar.length > 0) {
    reasons.push(`On-time repayment consistency (${consistencyPct}%) is below the 75% Add-On threshold.`);
  }

  const eligible = reasons.length === 0;
  const recommendedLimit = eligible
    ? round2(Math.max(5000, Math.min(Number(loan.principal_amount) * 1.25, 100000)))
    : 0;

  res.json({
    loan,
    eligible,
    statusLabel: eligible ? 'ELIGIBLE FOR ADD-ON LOAN' : 'NOT ELIGIBLE',
    reasons,
    metrics: {
      totalInstallments: insts.length,
      paidInstallments: paidCount,
      minPaidRequired: minPaidNeeded,
      dueInstallmentsSoFar: dueSoFar.length,
      onTimeInstallments: onTimeCount,
      overdueInstallments: overdueInsts.length,
      maxDpd,
      consistencyPct,
      totalDueSoFar,
      totalPaid,
      activeExposure: round2(activeExposureRow?.exposure || 0),
      activeLoansCount: Number(activeExposureRow?.active_count || 0),
      recommendedLimit
    }
  });
});

// e-NACH Mandates & Presentation Batches
router.get('/enach/mandates', requireAuth, (req, res) => {
  const { status = '', branchId = '' } = req.query;
  const scope = buildScopeFilter(req.user, {
    branchCol: 'm.branch_id',
    ownerCols: ['l.staff_id', 'l.created_by'],
    requestedBranchId: branchId
  });
  let sql = `
    SELECT m.*, l.loan_no, l.loan_category, l.installment_amount, l.loan_status,
           c.full_name AS customer_name, c.mobile AS customer_mobile, c.customer_code,
           b.branch_name
    FROM enach_mandates m
    JOIN loans l ON l.id = m.loan_id
    JOIN customers c ON c.id = m.customer_id
    LEFT JOIN branches b ON b.id = m.branch_id
    WHERE 1=1 ${scope.sql}
  `;
  const params = [...scope.params];
  if (status) { sql += ' AND m.mandate_status = ?'; params.push(String(status).toUpperCase()); }
  sql += ' ORDER BY m.id DESC';
  res.json(db.prepare(sql).all(...params));
});

router.post('/enach/mandates', requireAuth, requirePerm('entry', 'create'), (req, res) => {
  try {
    const {
      loanId, bankName, accountNo, ifscCode, accountType = 'SAVINGS',
      maxDebitLimit = 0, frequency = 'WEEKLY', umrn = '', mandateStatus = 'ACTIVE'
    } = req.body || {};
    if (!loanId || !bankName || !accountNo || !ifscCode) {
      return res.status(400).json({ error: 'Loan, Bank Name, Account No, and IFSC Code are required' });
    }
    const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get(Number(loanId));
    if (!loan) return res.status(404).json({ error: 'Loan not found' });

    const created = runInTransaction((tx) => {
      const mId = registerEnachMandateTx(tx, {
        enabled: true, bankName, accountNo, ifscCode, accountType,
        maxDebitLimit, frequency, umrn, mandateStatus
      }, loan);
      logAudit(tx, {
        actorId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role_code,
        branchId: loan.branch_id,
        moduleKey: 'billing',
        actionType: 'CREATE',
        entityType: 'ENACH_MANDATE',
        entityId: loan.loan_no,
        summary: `Registered e-NACH mandate for ${loan.loan_no}`
      });
      return tx.prepare('SELECT * FROM enach_mandates WHERE id = ?').get(mId);
    });
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/loans/bulk-import', requireAuth, requirePerm('entry', 'create'), (req, res) => {
  try {
    const {
      loanCategory = 'INDIVIDUAL',
      defaultBranchId = null,
      defaultLocationId = null,
      defaultGroupId = null,
      defaultSchemeId = null,
      rows = []
    } = req.body || {};

    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ error: 'No loan rows provided for import' });
    }

    const cat = String(loanCategory || 'INDIVIDUAL').toUpperCase() === 'GROUP' ? 'GROUP' : 'INDIVIDUAL';
    const today = new Date().toISOString().slice(0, 10);
    const effectiveApproval = isSupervisor(req.user) ? 'APPROVED' : 'PENDING';
    const isDisbursed = effectiveApproval === 'APPROVED';

    const schemes = db.prepare('SELECT * FROM schemes').all();
    const groups = db.prepare('SELECT * FROM groups_master').all();
    const branches = db.prepare('SELECT * FROM branches').all();
    const locations = db.prepare('SELECT * FROM locations').all();

    const errors = [];
    const createdLoans = [];

    const summary = runInTransaction((tx) => {
      const insInst = tx.prepare(`
        INSERT INTO loan_installments (loan_id, installment_no, due_date, principal_due, interest_due, savings_due, total_due, paid_principal, paid_interest, paid_savings, paid_amount, status, paid_date)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      let batchId = null;
      let batchVoucherNo = '';
      if (cat === 'GROUP' && defaultGroupId) {
        const grpDef = groups.find((g) => Number(g.id) === Number(defaultGroupId));
        if (grpDef) {
          batchVoucherNo = generatePrefixedCode(tx, 'voucher', 'group_loan_batches', 'voucher_no');
          const bRes = tx.prepare(`
            INSERT INTO group_loan_batches (voucher_no, group_id, branch_id, scheme_id, loan_date, total_amount, member_count, created_by)
            VALUES (?, ?, ?, ?, ?, 0, 0, ?)
          `).run(batchVoucherNo, grpDef.id, grpDef.branch_id, Number(defaultSchemeId || schemes[0]?.id || 1), today, req.user.id);
          batchId = bRes.lastInsertRowid;
        }
      }

      rows.forEach((raw, idx) => {
        const rowNum = raw._rowNum || idx + 2;
        try {
          const customerCode = String(raw.customerCode || raw.customer_code || raw['Customer ID'] || '').trim().toUpperCase();
          const customerName = String(raw.customerName || raw.customer_name || raw['Customer Name'] || raw.fullName || raw['Full Name'] || '').trim();
          const mobile = String(raw.mobile || raw.Mobile || '').replace(/\D/g, '').slice(0, 10);
          const address = String(raw.address || raw.Address || '').trim();
          const aadhaarNo = String(raw.aadhaarNo || raw.aadhaar_no || raw['Aadhaar No'] || '').replace(/\D/g, '').slice(0, 12);
          const panNo = String(raw.panNo || raw.pan_no || raw['PAN No'] || '').trim().toUpperCase();
          const groupRef = String(raw.group || raw.groupCode || raw.groupName || raw['Group Code / Name'] || '').trim();
          const schemeRef = String(raw.scheme || raw.schemeCode || raw.schemeName || raw['Scheme Code / Name'] || '').trim();

          let resolvedCust = customerCode
            ? tx.prepare('SELECT * FROM customers WHERE UPPER(customer_code) = UPPER(?)').get(customerCode)
            : null;
          if (!resolvedCust && mobile) {
            resolvedCust = tx.prepare('SELECT * FROM customers WHERE mobile = ?').get(mobile);
          }

          let group = null;
          if (cat === 'GROUP') {
            group = groupRef
              ? groups.find((g) => g.group_code.toUpperCase() === groupRef.toUpperCase() || g.group_name.toLowerCase() === groupRef.toLowerCase() || String(g.id) === groupRef)
              : (defaultGroupId ? groups.find((g) => Number(g.id) === Number(defaultGroupId)) : null);
            if (!group) throw new Error('Valid Group is required for Group Loan');
            if (String(group.grt_stage || 'GRT_1').toUpperCase() !== 'GRT_DONE') {
              throw new Error(`Group ${group.group_code} GRT must be GRT_DONE`);
            }
          }

          const scheme = schemeRef
            ? schemes.find((s) => s.scheme_code.toUpperCase() === schemeRef.toUpperCase() || s.scheme_name.toLowerCase() === schemeRef.toLowerCase() || String(s.id) === schemeRef)
            : (defaultSchemeId ? schemes.find((s) => Number(s.id) === Number(defaultSchemeId)) : null);
          if (cat === 'GROUP' && !scheme) {
            throw new Error(`Valid Scheme required (${schemeRef || 'none specified'})`);
          }
          if (schemeRef && !scheme) {
            throw new Error(`Scheme "${schemeRef}" not found`);
          }

          const resolvedBranchId = group?.branch_id || resolvedCust?.branch_id || (defaultBranchId ? Number(defaultBranchId) : branches[0]?.id);
          const resolvedLocationId = group?.location_id || resolvedCust?.location_id || (defaultLocationId ? Number(defaultLocationId) : locations[0]?.id || null);

          if (!resolvedCust) {
            if (!customerName || !mobile || !address) {
              throw new Error('Existing Customer ID/Mobile or new Customer Name + Mobile + Address required');
            }
            if (aadhaarNo && !/^\d{12}$/.test(aadhaarNo)) {
              throw new Error('Aadhaar must be 12 numeric digits');
            }
            const newCid = createCustomerInsideTx(
              tx,
              { customerCode, fullName: customerName, mobile, address, aadhaarNo: '', panNo },
              cat,
              resolvedBranchId,
              resolvedLocationId,
              group?.id || null
            );
            if (aadhaarNo) {
              tx.prepare('UPDATE customers SET aadhaar_no = ?, id_proof_number = ? WHERE id = ?').run(aadhaarNo, aadhaarNo, newCid);
            }
            resolvedCust = tx.prepare('SELECT * FROM customers WHERE id = ?').get(newCid);
          } else if (group?.id) {
            tx.prepare("INSERT OR IGNORE INTO group_members (group_id, customer_id, member_role, status) VALUES (?, ?, 'MEMBER', 'ACTIVE')")
              .run(group.id, resolvedCust.id);
          }

          const principal = round2(raw.principal ?? raw.Principal ?? raw.loanAmount ?? scheme?.loan_amount ?? 0);
          if (principal <= 0) throw new Error('Principal must be greater than zero');

          const freqRaw = String(raw.frequency || raw.Frequency || scheme?.installment_frequency || 'WEEKLY').toUpperCase();
          const isMonthlyFlat = ['MONTHLY_REDUCING', 'MONTHLY_FLAT', 'MONTHLY_INTEREST'].includes(freqRaw);
          const basis = isMonthlyFlat ? 'MONTHLY' : 'ANNUAL';
          const freq = isMonthlyFlat ? 'MONTHLY' : (['DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY'].includes(freqRaw) ? freqRaw : 'WEEKLY');
          const tenure = Math.max(1, Math.round(Number(raw.tenure ?? raw.Tenure ?? scheme?.tenure ?? 12)));
          const rate = Number(raw.interestRate ?? raw['Interest Rate (%)'] ?? scheme?.interest_rate ?? 18);
          const interestType = isMonthlyFlat
            ? 'INTEREST_ONLY'
            : (['FLAT', 'IRR'].includes(String(raw.interestType || raw['Interest Type'] || '').toUpperCase())
              ? String(raw.interestType || raw['Interest Type']).toUpperCase()
              : (scheme?.interest_type || 'FLAT'));
          const loanDate = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.loanDate || raw['Loan Date'] || '').trim())
            ? String(raw.loanDate || raw['Loan Date']).trim()
            : today;
          const firstDueDate = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.firstDueDate || raw['First Due Date'] || '').trim())
            ? String(raw.firstDueDate || raw['First Due Date']).trim()
            : addInstallmentDate(loanDate, freq, 1);

          const calc = calculateLoanSchedule({
            principal,
            interestType,
            interestMethod: scheme?.interest_method || 'POST',
            interestRate: isMonthlyFlat ? round2(rate * 12) : rate,
            interestBasis: basis,
            monthlyRate: isMonthlyFlat ? rate : null,
            monthlyStyle: isMonthlyFlat ? 'MONTHLY_FLAT' : '',
            tenure,
            frequency: freq,
            loanDate,
            firstDueDate,
            processingFees: Number(scheme?.processing_fees || 0),
            insuranceFees: Number(scheme?.insurance_fees || 0),
            savingsEnabled: Boolean(scheme?.savings_enabled),
            savingsAmount: Number(scheme?.savings_amount || 0)
          });

          const rawPaidDue = Number(raw.paidDue ?? raw['Paid Due'] ?? raw.paid_due ?? 0);
          const paidTarget = isDisbursed
            ? round2(Math.min(calc.totalRepayable, Math.max(0, Number.isFinite(rawPaidDue) ? rawPaidDue : 0)))
            : 0;
          let remPaid = paidTarget;
          let paidPrinSum = 0;
          let paidIntSum = 0;
          let paidSavSum = 0;

          const clientLoanNo = String(raw.loanNo || raw['Loan No'] || raw.loan_no || '').trim().toUpperCase();
          const loanNoTaken = clientLoanNo && tx.prepare('SELECT 1 FROM loans WHERE loan_no = ?').get(clientLoanNo);
          const typeKey = cat === 'GROUP' ? 'groupLoan' : 'individualLoan';
          const loanNo = (clientLoanNo && !loanNoTaken)
            ? clientLoanNo
            : generatePrefixedCode(tx, typeKey, 'loans', 'loan_no');

          const instRowsToInsert = calc.schedule.map((inst) => {
            const apply = round2(Math.min(remPaid, inst.totalDue));
            const intPart = round2(Math.min(apply, inst.interestDue));
            const savPart = round2(Math.min(round2(apply - intPart), inst.savingsDue));
            const prinPart = round2(apply - intPart - savPart);
            remPaid = round2(remPaid - apply);
            paidPrinSum = round2(paidPrinSum + prinPart);
            paidIntSum = round2(paidIntSum + intPart);
            paidSavSum = round2(paidSavSum + savPart);
            const status = apply >= round2(inst.totalDue - 0.01) ? 'PAID' : (apply > 0 ? 'PARTIAL' : 'UNPAID');
            return { ...inst, paidPrin: prinPart, paidInt: intPart, paidSav: savPart, paidTotal: apply, status };
          });

          const outPrin = round2(Math.max(0, calc.principal - paidPrinSum));
          const outInt = round2(Math.max(0, calc.totalInterest - paidIntSum));
          const isClosed = round2(outPrin + outInt) <= 0.01 && paidTarget >= round2(calc.totalRepayable - 0.01);
          const disbMode = ['CASH', 'BANK', 'UPI'].includes(String(raw.disbursementMode || raw['Disbursement Mode'] || '').toUpperCase())
            ? String(raw.disbursementMode || raw['Disbursement Mode']).toUpperCase()
            : 'CASH';

          const lRes = tx.prepare(`
            INSERT INTO loans
              (loan_no, loan_category, batch_id, branch_id, location_id, group_id, customer_id, scheme_id, scheme_based, staff_id, loan_date, first_due_date,
               principal_amount, interest_type, interest_method, interest_rate, interest_basis, monthly_interest_rate, monthly_style,
               tenure, installment_frequency, installment_amount,
               processing_fee, insurance_fee, savings_per_term, net_disbursement, total_interest, total_savings, total_repayable,
               outstanding_principal, outstanding_interest, savings_balance, approval_status, disbursement_status, disbursement_mode,
               disbursement_date, disbursement_ref, loan_status, created_by, approved_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            loanNo, cat, batchId, resolvedBranchId, resolvedLocationId, group?.id || null, resolvedCust.id,
            scheme ? scheme.id : null, scheme ? 1 : 0, group?.staff_id || req.user.id,
            loanDate, calc.firstDueDate, calc.principal, interestType, scheme?.interest_method || 'POST',
            isMonthlyFlat ? round2(rate * 12) : rate, basis, isMonthlyFlat ? rate : 0, isMonthlyFlat ? 'MONTHLY_FLAT' : '',
            tenure, freq, calc.installmentAmount, calc.processingFees, calc.insuranceFees,
            scheme?.savings_enabled ? Number(scheme.savings_amount || 0) : 0,
            calc.netDisbursement, calc.totalInterest, calc.totalSavings, calc.totalRepayable,
            outPrin, outInt, paidSavSum,
            effectiveApproval, isDisbursed ? 'DISBURSED' : 'PENDING', disbMode,
            isDisbursed ? loanDate : '', 'BULK-IMPORT',
            isClosed ? 'CLOSED' : (isDisbursed ? 'ACTIVE' : 'PENDING'),
            req.user.id, isDisbursed ? req.user.id : null
          );

          const loanId = lRes.lastInsertRowid;
          for (const ir of instRowsToInsert) {
            insInst.run(
              loanId, ir.installmentNo, ir.dueDate, ir.principalDue, ir.interestDue, ir.savingsDue, ir.totalDue,
              ir.paidPrin, ir.paidInt, ir.paidSav, ir.paidTotal, ir.status, ir.paidTotal > 0 ? loanDate : ''
            );
          }

          if (paidTarget > 0) {
            const receiptNo = generatePrefixedCode(tx, 'receipt', 'collections', 'receipt_no');
            tx.prepare(`
              INSERT INTO collections
                (receipt_no, loan_id, customer_id, group_id, branch_id, collected_by, collection_date,
                 due_installment_no, paid_amount, principal_amount, interest_amount, savings_amount, penalty_amount,
                 balance_after, payment_mode, payment_ref, approval_status, approved_by, approved_at, remarks)
              VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 0, ?, ?, 'IMPORT', 'APPROVED', ?, ?, 'Imported Paid Due')
            `).run(
              receiptNo, loanId, resolvedCust.id, group?.id || null, resolvedBranchId, req.user.id, loanDate,
              paidTarget, paidPrinSum, paidIntSum, paidSavSum, round2(outPrin + outInt), disbMode, req.user.id,
              new Date().toISOString().slice(0, 19).replace('T', ' ')
            );
          }

          const insertedLoan = tx.prepare('SELECT * FROM loans WHERE id = ?').get(loanId);
          initLoanStagesAndDocsTx(tx, insertedLoan, resolvedCust, req.user, { isDisbursed, hasEnach: false });
          if (isDisbursed) {
            disburseLoanVoucher(tx, insertedLoan, resolvedCust.full_name, req.user.id);
          }
          createdLoans.push({
            ...insertedLoan,
            total_due: calc.totalRepayable,
            paid_due: paidTarget,
            non_paid_due: round2(calc.totalRepayable - paidTarget)
          });
        } catch (rowErr) {
          errors.push({ rowNumber: rowNum, message: rowErr.message });
        }
      });

      if (batchId && createdLoans.length > 0) {
        const sumBatch = createdLoans.reduce((s, l) => round2(s + Number(l.principal_amount || 0)), 0);
        tx.prepare('UPDATE group_loan_batches SET total_amount = ?, member_count = ? WHERE id = ?')
          .run(sumBatch, createdLoans.length, batchId);
      }

      logAudit(tx, {
        actorId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role_code,
        branchId: defaultBranchId ? Number(defaultBranchId) : null,
        moduleKey: 'entry',
        actionType: 'IMPORT',
        entityType: `${cat}_LOAN_BULK`,
        entityId: batchVoucherNo || `IMPORT-${createdLoans.length}`,
        summary: `Imported ${createdLoans.length} ${cat.toLowerCase()} loan(s), skipped ${errors.length}`
      });

      return {
        importedCount: createdLoans.length,
        skippedCount: errors.length,
        errors,
        createdLoans
      };
    });

    res.status(201).json(summary);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/billing/next-receipt-id', requireAuth, (req, res) => {
  const mode = String(req.query.type || 'EMI').toUpperCase();
  const typeKey = mode === 'SETTLEMENT' ? 'preclosureReceipt' : 'receipt';
  res.json({ receiptNo: generatePrefixedCode(db, typeKey, 'collections', 'receipt_no') });
});

router.put('/enach/mandates/:id', requireAuth, (req, res) => {
  const { mandateStatus } = req.body || {};
  const allowed = ['PENDING', 'ACTIVE', 'PAUSED', 'REVOKED'];
  const nextStatus = String(mandateStatus || '').toUpperCase();
  if (!allowed.includes(nextStatus)) {
    return res.status(400).json({ error: 'Invalid mandate status' });
  }
  db.prepare('UPDATE enach_mandates SET mandate_status = ? WHERE id = ?').run(nextStatus, req.params.id);
  res.json(db.prepare('SELECT * FROM enach_mandates WHERE id = ?').get(req.params.id));
});

router.get('/enach/batches', requireAuth, (req, res) => {
  const { branchId = '' } = req.query;
  const scope = buildScopeFilter(req.user, {
    branchCol: 'd.branch_id',
    ownerCols: ['l.staff_id', 'l.created_by'],
    requestedBranchId: branchId
  });
  let sql = `
    SELECT d.*, m.mandate_code, m.bank_name, m.account_no, m.ifsc_code, m.umrn,
           l.loan_no, l.loan_category, c.full_name AS customer_name, c.mobile AS customer_mobile,
           b.branch_name
    FROM enach_debits d
    JOIN enach_mandates m ON m.id = d.mandate_id
    JOIN loans l ON l.id = d.loan_id
    JOIN customers c ON c.id = d.customer_id
    LEFT JOIN branches b ON b.id = d.branch_id
    WHERE 1=1 ${scope.sql}
  `;
  sql += ' ORDER BY d.id DESC LIMIT 100';
  res.json(db.prepare(sql).all(...scope.params));
});

router.post('/enach/batches/generate', requireAuth, requirePerm('billing', 'create'), (req, res) => {
  try {
    const scheduledDate = req.body?.scheduledDate || new Date().toISOString().slice(0, 10);
    const branchId = req.body?.branchId ? Number(req.body.branchId) : null;
    const batchCode = `NACH-${scheduledDate.replace(/-/g, '')}-${Date.now().toString().slice(-4)}`;

    const generated = runInTransaction((tx) => {
      let sql = `
        SELECT m.*, l.installment_amount, l.branch_id AS loan_branch_id
        FROM enach_mandates m
        JOIN loans l ON l.id = m.loan_id
        WHERE m.mandate_status = 'ACTIVE' AND l.loan_status = 'ACTIVE'
      `;
      const params = [];
      if (branchId) { sql += ' AND l.branch_id = ?'; params.push(branchId); }
      const mandates = tx.prepare(sql).all(...params);

      const createdRows = [];
      const ins = tx.prepare(`
        INSERT INTO enach_debits (batch_code, mandate_id, loan_id, customer_id, branch_id, scheduled_date, debit_amount, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'SCHEDULED')
      `);

      for (const m of mandates) {
        const nextInst = tx.prepare("SELECT * FROM loan_installments WHERE loan_id = ? AND status != 'PAID' ORDER BY installment_no ASC LIMIT 1").get(m.loan_id);
        if (!nextInst) continue;
        const alreadyScheduled = tx.prepare(`
          SELECT 1 FROM enach_debits WHERE mandate_id = ? AND scheduled_date = ? AND status = 'SCHEDULED'
        `).get(m.id, scheduledDate);
        if (alreadyScheduled) continue;

        const dueAmt = round2(Math.min(Number(m.max_debit_limit || nextInst.total_due), round2(nextInst.total_due - nextInst.paid_amount)));
        if (dueAmt <= 0) continue;

        const r = ins.run(batchCode, m.id, m.loan_id, m.customer_id, m.loan_branch_id, scheduledDate, dueAmt);
        createdRows.push(tx.prepare('SELECT * FROM enach_debits WHERE id = ?').get(r.lastInsertRowid));
      }

      logAudit(tx, {
        actorId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role_code,
        branchId,
        moduleKey: 'billing',
        actionType: 'CREATE',
        entityType: 'ENACH_BATCH',
        entityId: batchCode,
        summary: `Generated e-NACH presentation batch ${batchCode} with ${createdRows.length} debit(s)`
      });
      return createdRows;
    });

    res.status(201).json({ batchCode, count: generated.length, debits: generated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/enach/debits/:id/settle', requireAuth, requirePerm('billing', 'create'), (req, res) => {
  try {
    const { decision = 'CLEARED', bounceReason = '' } = req.body || {};
    const norm = String(decision).toUpperCase() === 'BOUNCED' ? 'BOUNCED' : 'CLEARED';
    const nowIso = new Date().toISOString().slice(0, 19).replace('T', ' ');

    const updated = runInTransaction((tx) => {
      const debit = tx.prepare('SELECT * FROM enach_debits WHERE id = ?').get(req.params.id);
      if (!debit) throw new Error('e-NACH debit item not found');
      if (debit.status !== 'SCHEDULED') throw new Error('This debit item is already settled');

      if (norm === 'BOUNCED') {
        tx.prepare(`
          UPDATE enach_debits
          SET status = 'BOUNCED', bounce_reason = ?, processed_by = ?, processed_at = ?
          WHERE id = ?
        `).run(String(bounceReason || 'Insufficient Funds (R01)'), req.user.id, nowIso, debit.id);
        return tx.prepare('SELECT * FROM enach_debits WHERE id = ?').get(debit.id);
      }

      const approvalStatus = isSupervisor(req.user) ? 'APPROVED' : 'PENDING';
      const rec = recordCollectionTx(tx, {
        loanId: debit.loan_id,
        paidAmount: debit.debit_amount,
        penaltyAmount: 0,
        paymentMode: 'NACH',
        paymentRef: debit.batch_code,
        collectionDate: debit.scheduled_date,
        requestId: `NACH-${debit.id}`,
        remarks: `e-NACH Auto-Debit Cleared (${debit.batch_code})`,
        staffId: req.user.id,
        approvalStatus
      });

      tx.prepare(`
        UPDATE enach_debits
        SET status = 'CLEARED', collection_id = ?, processed_by = ?, processed_at = ?
        WHERE id = ?
      `).run(rec.id, req.user.id, nowIso, debit.id);

      logAudit(tx, {
        actorId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role_code,
        branchId: debit.branch_id,
        moduleKey: 'billing',
        actionType: 'UPDATE',
        entityType: 'ENACH_DEBIT',
        entityId: debit.batch_code,
        summary: `Marked e-NACH debit #${debit.id} CLEARED (Receipt ${rec.receipt_no})`
      });

      return tx.prepare('SELECT * FROM enach_debits WHERE id = ?').get(debit.id);
    });

    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Penalty Waivers & Manager Approval
router.get('/penalty-waivers', requireAuth, (req, res) => {
  const { status = '', branchId = '' } = req.query;
  const scope = buildScopeFilter(req.user, {
    branchCol: 'pw.branch_id',
    ownerCols: ['pw.requested_by', 'l.staff_id'],
    requestedBranchId: branchId
  });
  let sql = `
    SELECT pw.*, l.loan_no, l.loan_category, c.full_name AS customer_name, c.mobile AS customer_mobile,
           c.customer_code, b.branch_name, li.installment_no, li.due_date,
           reqs.full_name AS requested_by_name, aps.full_name AS approved_by_name
    FROM penalty_waivers pw
    JOIN loans l ON l.id = pw.loan_id
    JOIN customers c ON c.id = pw.customer_id
    JOIN branches b ON b.id = pw.branch_id
    LEFT JOIN loan_installments li ON li.id = pw.installment_id
    LEFT JOIN staff reqs ON reqs.id = pw.requested_by
    LEFT JOIN staff aps ON aps.id = pw.approved_by
    WHERE 1=1 ${scope.sql}
  `;
  const params = [...scope.params];
  if (status) { sql += ' AND pw.status = ?'; params.push(String(status).toUpperCase()); }
  sql += ' ORDER BY pw.id DESC';
  res.json(db.prepare(sql).all(...params));
});

router.post('/penalty-waivers', requireAuth, (req, res) => {
  try {
    const { loanId, installmentId = null, overdueAmount = 0, penaltyAmount = 0, waiverAmount = 0, reason = '' } = req.body || {};
    if (!loanId || Number(waiverAmount) <= 0 || !String(reason || '').trim()) {
      return res.status(400).json({ error: 'Loan, positive waiver amount, and reason are required' });
    }
    const loan = db.prepare('SELECT * FROM loans WHERE id = ?').get(Number(loanId));
    if (!loan) return res.status(404).json({ error: 'Loan not found' });

    const created = runInTransaction((tx) => {
      const m = tx.prepare('SELECT COALESCE(MAX(id), 0) AS cnt FROM penalty_waivers').get().cnt + 1;
      const code = `WAV-${String(m).padStart(4, '0')}`;
      const ins = tx.prepare(`
        INSERT INTO penalty_waivers
          (waiver_code, loan_id, installment_id, customer_id, branch_id, overdue_amount, penalty_amount, waiver_amount, reason, status, requested_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)
      `).run(
        code, loan.id, installmentId ? Number(installmentId) : null, loan.customer_id, loan.branch_id,
        round2(overdueAmount), round2(penaltyAmount), round2(waiverAmount), String(reason).trim(), req.user.id
      );
      logAudit(tx, {
        actorId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role_code,
        branchId: loan.branch_id,
        moduleKey: 'pending_list',
        actionType: 'CREATE',
        entityType: 'PENALTY_WAIVER',
        entityId: code,
        summary: `Requested ₹${round2(waiverAmount)} penalty waiver on ${loan.loan_no}`
      });
      return tx.prepare('SELECT * FROM penalty_waivers WHERE id = ?').get(ins.lastInsertRowid);
    });
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/loans/bulk-import', requireAuth, requirePerm('entry', 'create'), (req, res) => {
  try {
    const {
      loanCategory = 'INDIVIDUAL',
      defaultBranchId = null,
      defaultLocationId = null,
      defaultGroupId = null,
      defaultSchemeId = null,
      rows = []
    } = req.body || {};

    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ error: 'No loan rows provided for import' });
    }

    const cat = String(loanCategory || 'INDIVIDUAL').toUpperCase() === 'GROUP' ? 'GROUP' : 'INDIVIDUAL';
    const today = new Date().toISOString().slice(0, 10);
    const effectiveApproval = isSupervisor(req.user) ? 'APPROVED' : 'PENDING';
    const isDisbursed = effectiveApproval === 'APPROVED';

    const schemes = db.prepare('SELECT * FROM schemes').all();
    const groups = db.prepare('SELECT * FROM groups_master').all();
    const branches = db.prepare('SELECT * FROM branches').all();
    const locations = db.prepare('SELECT * FROM locations').all();

    const errors = [];
    const createdLoans = [];

    const summary = runInTransaction((tx) => {
      const insInst = tx.prepare(`
        INSERT INTO loan_installments (loan_id, installment_no, due_date, principal_due, interest_due, savings_due, total_due, paid_principal, paid_interest, paid_savings, paid_amount, status, paid_date)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      let batchId = null;
      let batchVoucherNo = '';
      if (cat === 'GROUP' && defaultGroupId) {
        const grpDef = groups.find((g) => Number(g.id) === Number(defaultGroupId));
        if (grpDef) {
          batchVoucherNo = generatePrefixedCode(tx, 'voucher', 'group_loan_batches', 'voucher_no');
          const bRes = tx.prepare(`
            INSERT INTO group_loan_batches (voucher_no, group_id, branch_id, scheme_id, loan_date, total_amount, member_count, created_by)
            VALUES (?, ?, ?, ?, ?, 0, 0, ?)
          `).run(batchVoucherNo, grpDef.id, grpDef.branch_id, Number(defaultSchemeId || schemes[0]?.id || 1), today, req.user.id);
          batchId = bRes.lastInsertRowid;
        }
      }

      rows.forEach((raw, idx) => {
        const rowNum = raw._rowNum || idx + 2;
        try {
          const customerCode = String(raw.customerCode || raw.customer_code || raw['Customer ID'] || '').trim().toUpperCase();
          const customerName = String(raw.customerName || raw.customer_name || raw['Customer Name'] || raw.fullName || raw['Full Name'] || '').trim();
          const mobile = String(raw.mobile || raw.Mobile || '').replace(/\D/g, '').slice(0, 10);
          const address = String(raw.address || raw.Address || '').trim();
          const aadhaarNo = String(raw.aadhaarNo || raw.aadhaar_no || raw['Aadhaar No'] || '').replace(/\D/g, '').slice(0, 12);
          const panNo = String(raw.panNo || raw.pan_no || raw['PAN No'] || '').trim().toUpperCase();
          const groupRef = String(raw.group || raw.groupCode || raw.groupName || raw['Group Code / Name'] || '').trim();
          const schemeRef = String(raw.scheme || raw.schemeCode || raw.schemeName || raw['Scheme Code / Name'] || '').trim();

          let resolvedCust = customerCode
            ? tx.prepare('SELECT * FROM customers WHERE UPPER(customer_code) = UPPER(?)').get(customerCode)
            : null;
          if (!resolvedCust && mobile) {
            resolvedCust = tx.prepare('SELECT * FROM customers WHERE mobile = ?').get(mobile);
          }

          let group = null;
          if (cat === 'GROUP') {
            group = groupRef
              ? groups.find((g) => g.group_code.toUpperCase() === groupRef.toUpperCase() || g.group_name.toLowerCase() === groupRef.toLowerCase() || String(g.id) === groupRef)
              : (defaultGroupId ? groups.find((g) => Number(g.id) === Number(defaultGroupId)) : null);
            if (!group) throw new Error('Valid Group is required for Group Loan');
            if (String(group.grt_stage || 'GRT_1').toUpperCase() !== 'GRT_DONE') {
              throw new Error(`Group ${group.group_code} GRT must be GRT_DONE`);
            }
          }

          const scheme = schemeRef
            ? schemes.find((s) => s.scheme_code.toUpperCase() === schemeRef.toUpperCase() || s.scheme_name.toLowerCase() === schemeRef.toLowerCase() || String(s.id) === schemeRef)
            : (defaultSchemeId ? schemes.find((s) => Number(s.id) === Number(defaultSchemeId)) : null);
          if (cat === 'GROUP' && !scheme) {
            throw new Error(`Valid Scheme required (${schemeRef || 'none specified'})`);
          }
          if (schemeRef && !scheme) {
            throw new Error(`Scheme "${schemeRef}" not found`);
          }

          const resolvedBranchId = group?.branch_id || resolvedCust?.branch_id || (defaultBranchId ? Number(defaultBranchId) : branches[0]?.id);
          const resolvedLocationId = group?.location_id || resolvedCust?.location_id || (defaultLocationId ? Number(defaultLocationId) : locations[0]?.id || null);

          if (!resolvedCust) {
            if (!customerName || !mobile || !address) {
              throw new Error('Existing Customer ID/Mobile or new Customer Name + Mobile + Address required');
            }
            if (aadhaarNo && !/^\d{12}$/.test(aadhaarNo)) {
              throw new Error('Aadhaar must be 12 numeric digits');
            }
            const newCid = createCustomerInsideTx(
              tx,
              { customerCode, fullName: customerName, mobile, address, aadhaarNo: '', panNo },
              cat,
              resolvedBranchId,
              resolvedLocationId,
              group?.id || null
            );
            if (aadhaarNo) {
              tx.prepare('UPDATE customers SET aadhaar_no = ?, id_proof_number = ? WHERE id = ?').run(aadhaarNo, aadhaarNo, newCid);
            }
            resolvedCust = tx.prepare('SELECT * FROM customers WHERE id = ?').get(newCid);
          } else if (group?.id) {
            tx.prepare("INSERT OR IGNORE INTO group_members (group_id, customer_id, member_role, status) VALUES (?, ?, 'MEMBER', 'ACTIVE')")
              .run(group.id, resolvedCust.id);
          }

          const principal = round2(raw.principal ?? raw.Principal ?? raw.loanAmount ?? scheme?.loan_amount ?? 0);
          if (principal <= 0) throw new Error('Principal must be greater than zero');

          const freqRaw = String(raw.frequency || raw.Frequency || scheme?.installment_frequency || 'WEEKLY').toUpperCase();
          const isMonthlyFlat = ['MONTHLY_REDUCING', 'MONTHLY_FLAT', 'MONTHLY_INTEREST'].includes(freqRaw);
          const basis = isMonthlyFlat ? 'MONTHLY' : 'ANNUAL';
          const freq = isMonthlyFlat ? 'MONTHLY' : (['DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY'].includes(freqRaw) ? freqRaw : 'WEEKLY');
          const tenure = Math.max(1, Math.round(Number(raw.tenure ?? raw.Tenure ?? scheme?.tenure ?? 12)));
          const rate = Number(raw.interestRate ?? raw['Interest Rate (%)'] ?? scheme?.interest_rate ?? 18);
          const interestType = isMonthlyFlat
            ? 'INTEREST_ONLY'
            : (['FLAT', 'IRR'].includes(String(raw.interestType || raw['Interest Type'] || '').toUpperCase())
              ? String(raw.interestType || raw['Interest Type']).toUpperCase()
              : (scheme?.interest_type || 'FLAT'));
          const loanDate = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.loanDate || raw['Loan Date'] || '').trim())
            ? String(raw.loanDate || raw['Loan Date']).trim()
            : today;
          const firstDueDate = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.firstDueDate || raw['First Due Date'] || '').trim())
            ? String(raw.firstDueDate || raw['First Due Date']).trim()
            : addInstallmentDate(loanDate, freq, 1);

          const calc = calculateLoanSchedule({
            principal,
            interestType,
            interestMethod: scheme?.interest_method || 'POST',
            interestRate: isMonthlyFlat ? round2(rate * 12) : rate,
            interestBasis: basis,
            monthlyRate: isMonthlyFlat ? rate : null,
            monthlyStyle: isMonthlyFlat ? 'MONTHLY_FLAT' : '',
            tenure,
            frequency: freq,
            loanDate,
            firstDueDate,
            processingFees: Number(scheme?.processing_fees || 0),
            insuranceFees: Number(scheme?.insurance_fees || 0),
            savingsEnabled: Boolean(scheme?.savings_enabled),
            savingsAmount: Number(scheme?.savings_amount || 0)
          });

          const rawPaidDue = Number(raw.paidDue ?? raw['Paid Due'] ?? raw.paid_due ?? 0);
          const paidTarget = isDisbursed
            ? round2(Math.min(calc.totalRepayable, Math.max(0, Number.isFinite(rawPaidDue) ? rawPaidDue : 0)))
            : 0;
          let remPaid = paidTarget;
          let paidPrinSum = 0;
          let paidIntSum = 0;
          let paidSavSum = 0;

          const clientLoanNo = String(raw.loanNo || raw['Loan No'] || raw.loan_no || '').trim().toUpperCase();
          const loanNoTaken = clientLoanNo && tx.prepare('SELECT 1 FROM loans WHERE loan_no = ?').get(clientLoanNo);
          const typeKey = cat === 'GROUP' ? 'groupLoan' : 'individualLoan';
          const loanNo = (clientLoanNo && !loanNoTaken)
            ? clientLoanNo
            : generatePrefixedCode(tx, typeKey, 'loans', 'loan_no');

          const instRowsToInsert = calc.schedule.map((inst) => {
            const apply = round2(Math.min(remPaid, inst.totalDue));
            const intPart = round2(Math.min(apply, inst.interestDue));
            const savPart = round2(Math.min(round2(apply - intPart), inst.savingsDue));
            const prinPart = round2(apply - intPart - savPart);
            remPaid = round2(remPaid - apply);
            paidPrinSum = round2(paidPrinSum + prinPart);
            paidIntSum = round2(paidIntSum + intPart);
            paidSavSum = round2(paidSavSum + savPart);
            const status = apply >= round2(inst.totalDue - 0.01) ? 'PAID' : (apply > 0 ? 'PARTIAL' : 'UNPAID');
            return { ...inst, paidPrin: prinPart, paidInt: intPart, paidSav: savPart, paidTotal: apply, status };
          });

          const outPrin = round2(Math.max(0, calc.principal - paidPrinSum));
          const outInt = round2(Math.max(0, calc.totalInterest - paidIntSum));
          const isClosed = round2(outPrin + outInt) <= 0.01 && paidTarget >= round2(calc.totalRepayable - 0.01);
          const disbMode = ['CASH', 'BANK', 'UPI'].includes(String(raw.disbursementMode || raw['Disbursement Mode'] || '').toUpperCase())
            ? String(raw.disbursementMode || raw['Disbursement Mode']).toUpperCase()
            : 'CASH';

          const lRes = tx.prepare(`
            INSERT INTO loans
              (loan_no, loan_category, batch_id, branch_id, location_id, group_id, customer_id, scheme_id, scheme_based, staff_id, loan_date, first_due_date,
               principal_amount, interest_type, interest_method, interest_rate, interest_basis, monthly_interest_rate, monthly_style,
               tenure, installment_frequency, installment_amount,
               processing_fee, insurance_fee, savings_per_term, net_disbursement, total_interest, total_savings, total_repayable,
               outstanding_principal, outstanding_interest, savings_balance, approval_status, disbursement_status, disbursement_mode,
               disbursement_date, disbursement_ref, loan_status, created_by, approved_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            loanNo, cat, batchId, resolvedBranchId, resolvedLocationId, group?.id || null, resolvedCust.id,
            scheme ? scheme.id : null, scheme ? 1 : 0, group?.staff_id || req.user.id,
            loanDate, calc.firstDueDate, calc.principal, interestType, scheme?.interest_method || 'POST',
            isMonthlyFlat ? round2(rate * 12) : rate, basis, isMonthlyFlat ? rate : 0, isMonthlyFlat ? 'MONTHLY_FLAT' : '',
            tenure, freq, calc.installmentAmount, calc.processingFees, calc.insuranceFees,
            scheme?.savings_enabled ? Number(scheme.savings_amount || 0) : 0,
            calc.netDisbursement, calc.totalInterest, calc.totalSavings, calc.totalRepayable,
            outPrin, outInt, paidSavSum,
            effectiveApproval, isDisbursed ? 'DISBURSED' : 'PENDING', disbMode,
            isDisbursed ? loanDate : '', 'BULK-IMPORT',
            isClosed ? 'CLOSED' : (isDisbursed ? 'ACTIVE' : 'PENDING'),
            req.user.id, isDisbursed ? req.user.id : null
          );

          const loanId = lRes.lastInsertRowid;
          for (const ir of instRowsToInsert) {
            insInst.run(
              loanId, ir.installmentNo, ir.dueDate, ir.principalDue, ir.interestDue, ir.savingsDue, ir.totalDue,
              ir.paidPrin, ir.paidInt, ir.paidSav, ir.paidTotal, ir.status, ir.paidTotal > 0 ? loanDate : ''
            );
          }

          if (paidTarget > 0) {
            const receiptNo = generatePrefixedCode(tx, 'receipt', 'collections', 'receipt_no');
            tx.prepare(`
              INSERT INTO collections
                (receipt_no, loan_id, customer_id, group_id, branch_id, collected_by, collection_date,
                 due_installment_no, paid_amount, principal_amount, interest_amount, savings_amount, penalty_amount,
                 balance_after, payment_mode, payment_ref, approval_status, approved_by, approved_at, remarks)
              VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 0, ?, ?, 'IMPORT', 'APPROVED', ?, ?, 'Imported Paid Due')
            `).run(
              receiptNo, loanId, resolvedCust.id, group?.id || null, resolvedBranchId, req.user.id, loanDate,
              paidTarget, paidPrinSum, paidIntSum, paidSavSum, round2(outPrin + outInt), disbMode, req.user.id,
              new Date().toISOString().slice(0, 19).replace('T', ' ')
            );
          }

          const insertedLoan = tx.prepare('SELECT * FROM loans WHERE id = ?').get(loanId);
          initLoanStagesAndDocsTx(tx, insertedLoan, resolvedCust, req.user, { isDisbursed, hasEnach: false });
          if (isDisbursed) {
            disburseLoanVoucher(tx, insertedLoan, resolvedCust.full_name, req.user.id);
          }
          createdLoans.push({
            ...insertedLoan,
            total_due: calc.totalRepayable,
            paid_due: paidTarget,
            non_paid_due: round2(calc.totalRepayable - paidTarget)
          });
        } catch (rowErr) {
          errors.push({ rowNumber: rowNum, message: rowErr.message });
        }
      });

      if (batchId && createdLoans.length > 0) {
        const sumBatch = createdLoans.reduce((s, l) => round2(s + Number(l.principal_amount || 0)), 0);
        tx.prepare('UPDATE group_loan_batches SET total_amount = ?, member_count = ? WHERE id = ?')
          .run(sumBatch, createdLoans.length, batchId);
      }

      logAudit(tx, {
        actorId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role_code,
        branchId: defaultBranchId ? Number(defaultBranchId) : null,
        moduleKey: 'entry',
        actionType: 'IMPORT',
        entityType: `${cat}_LOAN_BULK`,
        entityId: batchVoucherNo || `IMPORT-${createdLoans.length}`,
        summary: `Imported ${createdLoans.length} ${cat.toLowerCase()} loan(s), skipped ${errors.length}`
      });

      return {
        importedCount: createdLoans.length,
        skippedCount: errors.length,
        errors,
        createdLoans
      };
    });

    res.status(201).json(summary);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get('/billing/next-receipt-id', requireAuth, (req, res) => {
  const mode = String(req.query.type || 'EMI').toUpperCase();
  const typeKey = mode === 'SETTLEMENT' ? 'preclosureReceipt' : 'receipt';
  res.json({ receiptNo: generatePrefixedCode(db, typeKey, 'collections', 'receipt_no') });
});

router.post('/approvals/waivers/:id/decision', requireAuth, (req, res) => {
  if (!isSupervisor(req.user)) {
    return res.status(403).json({ error: 'Only Super Admin and Manager roles can approve or reject penalty waivers' });
  }
  try {
    const { decision = 'APPROVED', remarks = '' } = req.body || {};
    const norm = String(decision).toUpperCase() === 'REJECTED' ? 'REJECTED' : 'APPROVED';
    const nowIso = new Date().toISOString().slice(0, 19).replace('T', ' ');

    const updated = runInTransaction((tx) => {
      const pw = tx.prepare('SELECT * FROM penalty_waivers WHERE id = ?').get(req.params.id);
      if (!pw) throw new Error('Waiver request not found');
      if (pw.status !== 'PENDING') throw new Error('Waiver request already processed');

      tx.prepare(`
        UPDATE penalty_waivers
        SET status = ?, approved_by = ?, decision_remarks = ?, decided_at = ?
        WHERE id = ?
      `).run(norm, req.user.id, String(remarks || ''), nowIso, pw.id);

      if (norm === 'APPROVED') {
        tx.prepare('UPDATE loans SET penalty_balance = MAX(0, ROUND(penalty_balance - ?, 2)) WHERE id = ?')
          .run(round2(pw.waiver_amount), pw.loan_id);
        const loan = tx.prepare('SELECT penalty_amount FROM loans WHERE id = ?').get(pw.loan_id);
        let waiverRemaining = round2(Math.max(0, Number(pw.waiver_amount || 0)));
        const targetInstallments = pw.installment_id
          ? tx.prepare('SELECT id, paid_penalty FROM loan_installments WHERE id = ? AND loan_id = ?').all(pw.installment_id, pw.loan_id)
          : tx.prepare(`SELECT id, paid_penalty FROM loan_installments WHERE loan_id = ? AND due_date < ? ORDER BY due_date ASC, installment_no ASC`)
            .all(pw.loan_id, new Date().toISOString().slice(0, 10));
        for (const installment of targetInstallments) {
          if (waiverRemaining <= 0.009) break;
          const outstandingPenalty = Math.max(0, Number(loan?.penalty_amount || 0) - Number(installment.paid_penalty || 0));
          const waived = round2(Math.min(waiverRemaining, outstandingPenalty));
          if (waived <= 0) continue;
          tx.prepare('UPDATE loan_installments SET paid_penalty = ? WHERE id = ?')
            .run(round2(Number(installment.paid_penalty || 0) + waived), installment.id);
          waiverRemaining = round2(waiverRemaining - waived);
        }
      }

      logAudit(tx, {
        actorId: req.user.id,
        actorName: req.user.full_name,
        actorRole: req.user.role_code,
        branchId: pw.branch_id,
        moduleKey: 'approvals',
        actionType: norm === 'APPROVED' ? 'APPROVE' : 'REJECT',
        entityType: 'PENALTY_WAIVER',
        entityId: pw.waiver_code,
        summary: `${norm} penalty waiver ${pw.waiver_code} (₹${pw.waiver_amount})`
      });

      return tx.prepare('SELECT * FROM penalty_waivers WHERE id = ?').get(pw.id);
    });
    res.json({ ok: true, waiver: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Notification Logs (WhatsApp / SMS triggers)
router.get('/notifications/logs', requireAuth, (_req, res) => {
  res.json(db.prepare(`
    SELECT nl.*, s.full_name AS sent_by_name
    FROM notification_logs nl
    LEFT JOIN staff s ON s.id = nl.sent_by
    ORDER BY nl.id DESC
    LIMIT 100
  `).all());
});

router.post('/notifications/log', requireAuth, (req, res) => {
  const { channel = 'WHATSAPP', recipientMobile, recipientName = '', loanNo = '', message } = req.body || {};
  if (!recipientMobile || !message) {
    return res.status(400).json({ error: 'Recipient mobile and message are required' });
  }
  const ins = db.prepare(`
    INSERT INTO notification_logs (channel, recipient_mobile, recipient_name, loan_no, message, status, sent_by)
    VALUES (?, ?, ?, ?, ?, 'SENT', ?)
  `).run(String(channel).toUpperCase(), String(recipientMobile), String(recipientName), String(loanNo), String(message), req.user.id);
  res.status(201).json(db.prepare('SELECT * FROM notification_logs WHERE id = ?').get(ins.lastInsertRowid));
});

export default router;
