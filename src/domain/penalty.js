import { round2 } from './loanMath.js';

export function countOverdueInstallments(installments = [], asOfDate = new Date().toISOString().slice(0, 10)) {
  return installments.filter((row) => {
    const penaltyOutstanding = Math.max(0, Number(row.penalty_amount || 0) - Number(row.paid_penalty || 0));
    const paidOnTime = String(row.status || '').toUpperCase() === 'PAID' && row.paid_date && row.paid_date <= row.due_date;
    return row.due_date < asOfDate && !paidOnTime && penaltyOutstanding > 0.009;
  }).length;
}

export function calculateFixedOverduePenalty(installments, penaltyPerDue, asOfDate) {
  const fixedAmount = Math.max(0, Number(penaltyPerDue || 0));
  return round2((installments || []).reduce((total, row) => {
    if (row.due_date >= asOfDate) return total;
    const paidOnTime = String(row.status || '').toUpperCase() === 'PAID' && row.paid_date && row.paid_date <= row.due_date;
    if (paidOnTime) return total;
    const accrued = Number(row.penalty_amount || fixedAmount);
    return total + Math.max(0, accrued - Number(row.paid_penalty || 0));
  }, 0));
}
