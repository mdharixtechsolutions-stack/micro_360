/**
 * Compatibility facade re-exporting pure loan math from src/domain/loanMath.js
 */
export {
  round2,
  formatINR,
  getPeriodsPerYear,
  addInstallmentDate,
  computeDefaultFirstDueDate,
  calculateAgeFromDob,
  isMonthlyInterestLoan,
  computeMonthlyFlatInterestDue,
  computeDueCollectionBreakdown,
  computeSettlementTotals,
  calculateLoanSchedule,
  recalculateEditedSchedule,
  recalculateScheduleRows
} from '../domain/loanMath.js';
