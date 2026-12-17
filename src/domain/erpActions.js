/**
 * Single-Source-of-Truth ERP Action Handlers (Plain JS)
 * All payments, full settlements, receipt reprints, and approvals flow through here
 * so UI components stay decoupled from backend transport & cross-screen refresh logic.
 */
import { apiFetch } from '../utils/api.js';
import { computeSettlementTotals, round2 } from './loanMath.js';

function makeRequestId(prefix = 'REQ') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Collects a single payment (Due EMI, Monthly Interest + Part-Principal, or Backdated Payment).
 */
export async function recordPayment({
  loanId,
  paidAmount,
  interestPaid = null,
  principalPaid = null,
  penaltyAmount = 0,
  targetInstallmentNo = null,
  paymentMode = 'CASH',
  paymentRef = '',
  collectionDate,
  remarks = '',
  submitForApproval = false,
  gps = null,
  onDataChanged
}) {
  const payload = {
    loanId: Number(loanId),
    paidAmount: paidAmount !== undefined && paidAmount !== null && paidAmount !== '' ? round2(paidAmount) : undefined,
    interestPaid: interestPaid !== null && interestPaid !== '' ? round2(interestPaid) : null,
    principalPaid: principalPaid !== null && principalPaid !== '' ? round2(principalPaid) : null,
    penaltyAmount: round2(penaltyAmount || 0),
    targetInstallmentNo: targetInstallmentNo ? Number(targetInstallmentNo) : null,
    paymentMode: paymentMode || 'CASH',
    paymentRef: paymentRef || '',
    collectionDate: collectionDate || new Date().toISOString().slice(0, 10),
    requestId: makeRequestId('PAY'),
    remarks: remarks || '',
    submitForApproval: Boolean(submitForApproval),
    ...(gps || {})
  };

  const receipt = await apiFetch('/collections', {
    method: 'POST',
    body: JSON.stringify(payload)
  });

  if (typeof onDataChanged === 'function') {
    await onDataChanged({ type: 'PAYMENT_RECORDED', loanId, receipt });
  }
  return receipt;
}

/**
 * Collects a Group-wise or Individual batch of payments in one atomic transaction.
 */
export async function recordBatchPayments({
  items = [],
  collectionDate,
  paymentMode = 'CASH',
  paymentRef = '',
  remarks = '',
  submitForApproval = false,
  gps = null,
  onDataChanged
}) {
  const normalizedItems = items.map((it) => ({
    ...it,
    loanId: Number(it.loanId),
    targetInstallmentNo: it.targetInstallmentNo ? Number(it.targetInstallmentNo) : null,
    requestId: it.requestId || makeRequestId('BATCH')
  }));

  const res = await apiFetch('/billing/collect-batch', {
    method: 'POST',
    body: JSON.stringify({
      items: normalizedItems,
      collectionDate: collectionDate || new Date().toISOString().slice(0, 10),
      paymentMode: paymentMode || 'CASH',
      paymentRef: paymentRef || '',
      remarks: remarks || '',
      submitForApproval: Boolean(submitForApproval),
      ...(gps || {})
    })
  });

  if (typeof onDataChanged === 'function') {
    await onDataChanged({ type: 'BATCH_PAYMENT_RECORDED', result: res });
  }
  return res;
}

/**
 * Retrieves a live foreclosure / settlement quote for an active loan.
 */
export async function fetchSettlementQuote(loanId) {
  return apiFetch(`/loans/${Number(loanId)}/settlement-quote`);
}

/**
 * Settles a loan in full (Principal + Interest + Penalty + Pre-closure charges),
 * marks loan CLOSED, posts double-entry voucher, and returns the settlement receipt.
 */
export async function settleFullLoan({
  loanId,
  settlementDate,
  penaltyAmount = 0,
  preclosureCharges = 0,
  paymentMode = 'CASH',
  paymentRef = '',
  onDataChanged
}) {
  const res = await apiFetch(`/loans/${Number(loanId)}/settle`, {
    method: 'POST',
    body: JSON.stringify({
      settlementDate: settlementDate || new Date().toISOString().slice(0, 10),
      penaltyAmount: round2(penaltyAmount || 0),
      preclosureCharges: round2(preclosureCharges || 0),
      paymentMode: paymentMode || 'CASH',
      paymentRef: paymentRef || ''
    })
  });

  let receipt = res.receipt || null;
  if (!receipt && res.receiptNo) {
    const found = await apiFetch(`/billing/receipts?q=${encodeURIComponent(res.receiptNo)}`).catch(() => []);
    receipt = found[0] || null;
  }

  if (typeof onDataChanged === 'function') {
    await onDataChanged({ type: 'LOAN_SETTLED', loanId, result: res, receipt });
  }
  return { ...res, receipt };
}

/**
 * Records a receipt reprint audit & increments reprint counter on the server,
 * returning the enriched receipt marked `isReprint: true`.
 */
export async function reprintReceipt({ receipt, receiptNo, onDataChanged }) {
  let target = receipt || null;
  if (!target && receiptNo) {
    const rows = await apiFetch(`/billing/receipts?q=${encodeURIComponent(receiptNo)}`);
    target = rows[0] || null;
  }
  if (!target) {
    throw new Error('Receipt record not found for reprint');
  }

  if (target.id) {
    try {
      const updated = await apiFetch(`/billing/receipts/${Number(target.id)}/reprint`, {
        method: 'POST',
        body: JSON.stringify({})
      });
      if (typeof onDataChanged === 'function') {
        await onDataChanged({ type: 'RECEIPT_REPRINTED', receipt: updated });
      }
      return { ...updated, isReprint: true, _openedAsReprint: true };
    } catch (_) {
      // Fallback to client reprint flag if receipt object has no persistent id
    }
  }

  return {
    ...target,
    reprint_count: Number(target.reprint_count || 0) + 1,
    isReprint: true,
    _openedAsReprint: true
  };
}

/**
 * Single approval / rejection handler for Loans, Collections, Penalty Waivers, and Cash Transfers.
 */
export async function approveItem({
  kind,
  itemId,
  decision = 'APPROVED',
  disbursementMode = 'CASH',
  disbursementDate,
  remarks = '',
  onDataChanged
}) {
  const normKind = String(kind || '').toUpperCase();
  const normDecision = String(decision).toUpperCase() === 'REJECTED' ? 'REJECTED' : 'APPROVED';
  let result;

  if (normKind === 'LOAN') {
    result = await apiFetch(`/approvals/loans/${Number(itemId)}/decision`, {
      method: 'POST',
      body: JSON.stringify({
        decision: normDecision,
        disbursementMode: disbursementMode || 'CASH',
        disbursementDate: disbursementDate || new Date().toISOString().slice(0, 10),
        remarks: remarks || ''
      })
    });
  } else if (normKind === 'WAIVER') {
    result = await apiFetch(`/approvals/waivers/${Number(itemId)}/decision`, {
      method: 'POST',
      body: JSON.stringify({ decision: normDecision, remarks: remarks || '' })
    });
  } else if (normKind === 'CASH_TRANSFER') {
    result = await apiFetch(`/accounts/cash-transfers/${Number(itemId)}/approve`, {
      method: 'POST',
      body: JSON.stringify({ decision: normDecision, remarks: remarks || '' })
    });
  } else {
    result = await apiFetch(`/approvals/collections/${Number(itemId)}/decision`, {
      method: 'POST',
      body: JSON.stringify({ decision: normDecision, remarks: remarks || '' })
    });
  }

  if (typeof onDataChanged === 'function') {
    await onDataChanged({ type: 'ITEM_DECIDED', kind: normKind, itemId, decision: normDecision, result });
  }
  return result;
}

export { computeSettlementTotals };
