/**
 * Pure Domain Loan Math & Repayment Schedule Engine (Plain JS)
 * Single source of truth for schedule previews, due-amount splits, and settlement quotes.
 */

export function round2(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

export function formatINR(value) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(Number(value || 0));
}

export function getPeriodsPerYear(frequency) {
  const f = String(frequency || 'WEEKLY').toUpperCase();
  if (f === 'DAILY') return 365;
  if (f === 'WEEKLY') return 52;
  if (f === 'BIWEEKLY') return 26;
  return 12;
}

export function addInstallmentDate(loanDate, frequency, step) {
  const base = new Date(`${loanDate || new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return new Date().toISOString().slice(0, 10);
  const f = String(frequency || 'WEEKLY').toUpperCase();
  if (f === 'DAILY') {
    base.setUTCDate(base.getUTCDate() + step);
  } else if (f === 'WEEKLY') {
    base.setUTCDate(base.getUTCDate() + step * 7);
  } else if (f === 'BIWEEKLY') {
    base.setUTCDate(base.getUTCDate() + step * 14);
  } else {
    base.setUTCMonth(base.getUTCMonth() + step);
  }
  return base.toISOString().slice(0, 10);
}

export function computeDefaultFirstDueDate(loanDate, frequency) {
  return addInstallmentDate(loanDate, frequency, 1);
}

export function calculateAgeFromDob(dobStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dobStr || ''))) return '';
  const dob = new Date(`${dobStr}T00:00:00Z`);
  if (Number.isNaN(dob.getTime()) || dob.toISOString().slice(0, 10) !== dobStr) return '';
  const today = new Date();
  let age = today.getUTCFullYear() - dob.getUTCFullYear();
  const m = today.getUTCMonth() - dob.getUTCMonth();
  if (m < 0 || (m === 0 && today.getUTCDate() < dob.getUTCDate())) age -= 1;
  return age >= 0 && age <= 120 ? String(age) : '';
}

export function isMonthlyInterestLoan(loan) {
  return String(loan?.interest_basis || '').toUpperCase() === 'MONTHLY';
}

export function computeMonthlyFlatInterestDue(loan) {
  if (!loan) return 0;
  const outPrin = round2(loan.outstanding_principal || 0);
  if (outPrin <= 0.01) return 0;
  return round2((Number(loan.principal_amount || 0) * Number(loan.monthly_interest_rate || 0)) / 100);
}

/**
 * Computes the due collection breakdown for either:
 *  - Monthly Interest (Flat) loans: monthly flat interest + optional part-principal
 *  - Standard EMI loans: next unpaid installment(s) + overdue arrears
 */
export function computeDueCollectionBreakdown(loan, installments = []) {
  if (!loan) {
    return {
      isMonthlyInterest: false,
      installmentNo: 1,
      dueDate: new Date().toISOString().slice(0, 10),
      interestDue: 0,
      principalDue: 0,
      savingsDue: 0,
      currentDueTotal: 0,
      outstandingPrincipal: 0,
      outstandingTotal: 0
    };
  }

  const isMonthly = isMonthlyInterestLoan(loan);
  const unpaid = (installments || []).filter((i) => i.status !== 'PAID');
  const nextInst = unpaid[0] || null;
  const outPrin = round2(loan.outstanding_principal || 0);

  if (isMonthly) {
    const monthlyInterest = computeMonthlyFlatInterestDue(loan);
    return {
      isMonthlyInterest: true,
      installmentNo: nextInst?.installment_no || 1,
      dueDate: nextInst?.due_date || loan.first_due_date || new Date().toISOString().slice(0, 10),
      interestDue: monthlyInterest,
      principalDue: 0,
      savingsDue: 0,
      currentDueTotal: monthlyInterest,
      outstandingPrincipal: outPrin,
      outstandingTotal: round2(outPrin + monthlyInterest)
    };
  }

  const prinDue = nextInst ? round2(Math.max(0, Number(nextInst.principal_due || 0) - Number(nextInst.paid_principal || 0))) : 0;
  const intDue = nextInst ? round2(Math.max(0, Number(nextInst.interest_due || 0) - Number(nextInst.paid_interest || 0))) : 0;
  const savDue = nextInst ? round2(Math.max(0, Number(nextInst.savings_due || 0) - Number(nextInst.paid_savings || 0))) : 0;
  const currentDueTotal = nextInst
    ? round2(Math.max(0, Number(nextInst.total_due || 0) - Number(nextInst.paid_amount || 0)))
    : round2(loan.installment_amount || 0);

  return {
    isMonthlyInterest: false,
    installmentNo: nextInst?.installment_no || Number(loan.tenure || 1),
    dueDate: nextInst?.due_date || new Date().toISOString().slice(0, 10),
    interestDue: intDue,
    principalDue: prinDue,
    savingsDue: savDue,
    currentDueTotal,
    outstandingPrincipal: outPrin,
    outstandingTotal: round2(outPrin + Number(loan.outstanding_interest || 0))
  };
}

export function computeSettlementTotals({
  outstandingPrincipal = 0,
  outstandingInterest = 0,
  penaltyAmount = 0,
  preclosureCharges = 0
} = {}) {
  const prin = round2(Math.max(0, Number(outstandingPrincipal || 0)));
  const intr = round2(Math.max(0, Number(outstandingInterest || 0)));
  const pen = round2(Math.max(0, Number(penaltyAmount || 0)));
  const chg = round2(Math.max(0, Number(preclosureCharges || 0)));
  return {
    outstandingPrincipal: prin,
    outstandingInterest: intr,
    penaltyAmount: pen,
    preclosureCharges: chg,
    totalSettlementAmount: round2(prin + intr + pen + chg)
  };
}

export function calculateLoanSchedule({
  principal,
  interestType = 'FLAT',
  interestMethod = 'POST',
  interestRate = 0,
  interestBasis = 'ANNUAL',
  monthlyRate = null,
  monthlyStyle = 'MONTHLY_FLAT',
  tenure = 12,
  frequency = 'WEEKLY',
  loanDate,
  firstDueDate = '',
  processingFees = 0,
  insuranceFees = 0,
  extraFees = 0,
  savingsEnabled = false,
  savingsAmount = 0
}) {
  const P = round2(principal);
  const basis = String(interestBasis || 'ANNUAL').toUpperCase() === 'MONTHLY' ? 'MONTHLY' : 'ANNUAL';
  const mStyle = ['MONTHLY_FLAT', 'MONTHLY_REDUCING', 'MONTHLY_INTEREST_ONLY', 'AMORTIZED_FLAT'].includes(String(monthlyStyle || '').toUpperCase())
    ? String(monthlyStyle).toUpperCase()
    : 'MONTHLY_FLAT';
  const rawMonthlyPct = Number(monthlyRate ?? interestRate ?? 0);
  const annualRate = basis === 'MONTHLY'
    ? (rawMonthlyPct * 12) / 100
    : Number(interestRate || 0) / 100;
  const mRateDec = rawMonthlyPct / 100;
  const n = Math.max(1, Math.floor(Number(tenure || 1)));
  const periodsPerYear = getPeriodsPerYear(frequency);
  const periodRate = basis === 'MONTHLY' && String(frequency || 'MONTHLY').toUpperCase() === 'MONTHLY'
    ? mRateDec
    : annualRate / periodsPerYear;
  const procFee = round2(processingFees);
  const insFee = round2(insuranceFees);
  const otherFee = round2(extraFees);
  const savPerTerm = savingsEnabled ? round2(savingsAmount) : 0;
  const iType = basis === 'MONTHLY'
    ? (mStyle === 'AMORTIZED_FLAT' ? 'FLAT' : 'INTEREST_ONLY')
    : (String(interestType || 'FLAT').toUpperCase() === 'IRR' ? 'IRR' : 'FLAT');
  const iMethod = String(interestMethod || 'POST').toUpperCase() === 'PRE' ? 'PRE' : 'POST';

  const startDate = loanDate || new Date().toISOString().slice(0, 10);
  const anchorFirstDue = (firstDueDate && /^\d{4}-\d{2}-\d{2}$/.test(String(firstDueDate).trim()))
    ? String(firstDueDate).trim()
    : computeDefaultFirstDueDate(startDate, frequency);
  const dueDateForTerm = (termIndex1Based) => (
    termIndex1Based <= 1
      ? anchorFirstDue
      : addInstallmentDate(anchorFirstDue, frequency, termIndex1Based - 1)
  );

  const schedule = [];
  let totalInterest = 0;

  if (iType === 'INTEREST_ONLY') {
    const perPeriodInterest = basis === 'MONTHLY' && String(frequency || 'MONTHLY').toUpperCase() === 'MONTHLY'
      ? round2(P * mRateDec)
      : round2(P * periodRate);
    totalInterest = round2(perPeriodInterest * n);
    let runningBalance = P;

    for (let i = 1; i <= n; i++) {
      const pDue = i === n ? P : 0;
      const iDue = iMethod === 'PRE' ? 0 : perPeriodInterest;
      runningBalance = round2(Math.max(0, runningBalance - pDue));
      const totalEmi = round2(pDue + iDue + savPerTerm);
      schedule.push({
        termNo: i,
        dueDate: dueDateForTerm(i),
        principal: pDue,
        interest: iDue,
        savings: savPerTerm,
        totalEmi,
        balance: runningBalance
      });
    }
  } else if (iType === 'FLAT') {
    if (basis === 'MONTHLY' && String(frequency || 'MONTHLY').toUpperCase() === 'MONTHLY') {
      totalInterest = round2(P * mRateDec * n);
    } else {
      const years = n / periodsPerYear;
      totalInterest = round2(P * annualRate * years);
    }
    const pPer = round2(P / n);
    const iPer = iMethod === 'PRE' ? 0 : round2(totalInterest / n);
    let remP = P;
    let remI = iMethod === 'PRE' ? 0 : totalInterest;
    let runningBalance = P;

    for (let i = 1; i <= n; i++) {
      const pDue = i === n ? round2(remP) : pPer;
      const iDue = i === n ? round2(remI) : iPer;
      remP = round2(remP - pDue);
      remI = round2(remI - iDue);
      runningBalance = round2(Math.max(0, runningBalance - pDue));
      const totalEmi = round2(pDue + iDue + savPerTerm);
      schedule.push({
        termNo: i,
        dueDate: dueDateForTerm(i),
        principal: pDue,
        interest: iDue,
        savings: savPerTerm,
        totalEmi,
        balance: runningBalance
      });
    }
  } else {
    let emiBase = 0;
    if (periodRate === 0) {
      emiBase = round2(P / n);
    } else {
      const factor = Math.pow(1 + periodRate, n);
      emiBase = round2((P * periodRate * factor) / (factor - 1));
    }
    let bal = P;
    const rawRows = [];
    for (let i = 1; i <= n; i++) {
      const iDue = round2(bal * periodRate);
      let pDue = round2(emiBase - iDue);
      if (i === n || pDue > bal) pDue = round2(bal);
      bal = round2(Math.max(0, bal - pDue));
      totalInterest = round2(totalInterest + iDue);
      rawRows.push({ termNo: i, pDue, iDue, bal });
    }
    let runBal = P;
    for (const r of rawRows) {
      const pDue = r.pDue;
      const iDue = iMethod === 'PRE' ? 0 : r.iDue;
      runBal = round2(Math.max(0, runBal - pDue));
      const totalEmi = round2(pDue + iDue + savPerTerm);
      schedule.push({
        termNo: r.termNo,
        dueDate: dueDateForTerm(r.termNo),
        principal: pDue,
        interest: iDue,
        savings: savPerTerm,
        totalEmi,
        balance: runBal
      });
    }
  }

  const totalSavings = round2(savPerTerm * n);
  const upfrontInterest = iMethod === 'PRE' ? totalInterest : 0;
  const scheduleInterest = iMethod === 'PRE' ? 0 : totalInterest;
  const netDisbursement = round2(Math.max(0, P - procFee - insFee - otherFee - upfrontInterest));
  const totalRepayable = round2(P + scheduleInterest + totalSavings);
  const installmentAmount = schedule[0]?.totalEmi || 0;
  const monthlyInterestAmount = basis === 'MONTHLY'
    ? round2(P * mRateDec)
    : round2(P * (annualRate / 12));

  return {
    principal: P,
    processingFees: procFee,
    insuranceFees: insFee,
    extraFees: otherFee,
    upfrontInterest,
    totalInterest: scheduleInterest,
    computedTotalInterest: totalInterest,
    totalSavings,
    netDisbursement,
    totalRepayable,
    installmentAmount,
    monthlyInterestAmount,
    interestBasis: basis,
    monthlyStyle: basis === 'MONTHLY' ? mStyle : '',
    firstDueDate: anchorFirstDue,
    schedule
  };
}

export function recalculateEditedSchedule(rows, principal) {
  let runBal = round2(principal);
  return rows.map((row, idx) => {
    const p = round2(row.principal ?? 0);
    const i = round2(row.interest ?? 0);
    const s = round2(row.savings ?? 0);
    runBal = round2(Math.max(0, runBal - p));
    const totalEmi = round2(p + i + s);
    return {
      termNo: Number(row.termNo || idx + 1),
      dueDate: row.dueDate || new Date().toISOString().slice(0, 10),
      principal: p,
      interest: i,
      savings: s,
      totalEmi,
      balance: runBal
    };
  });
}

export const recalculateScheduleRows = recalculateEditedSchedule;

/**
 * Computes scheme-based due totals for any Loan row or schedule preview:
 *   - totalDue: Total scheduled / accrued repayable due amount
 *   - paidDue: Amount collected so far
 *   - nonPaidDue: Remaining unpaid balance due
 */
export function computeInstallmentDueCounts(loan, installments = []) {
  if (!loan) return { totalCount: 0, paidCount: 0 };
  const instRows = Array.isArray(installments) ? installments : [];
  const isPendingApproval = String(loan.approval_status || '').toUpperCase() === 'PENDING';

  if (instRows.length > 0) {
    const totalCount = instRows.length;
    const paidCount = isPendingApproval
      ? 0
      : instRows.filter((i) => {
          const st = String(i.status || '').toUpperCase();
          if (st === 'PAID') return true;
          const tot = Number(i.total_due || 0);
          const paid = Number(i.paid_amount || 0);
          return tot > 0 && round2(paid) >= round2(tot - 0.01);
        }).length;
    return { totalCount, paidCount };
  }

  const totalCount = Number(loan.due_count_total ?? (loan.tenure || 0));
  const rawPaidCount = Number(loan.due_count_paid ?? 0);
  const paidCount = isPendingApproval ? 0 : Math.max(0, Number.isFinite(rawPaidCount) ? rawPaidCount : 0);
  return { totalCount, paidCount };
}

export function computeSchemeDueSummary(loan, installments = []) {
  if (!loan) {
    return { totalDue: 0, paidDue: 0, nonPaidDue: 0, totalCount: 0, paidCount: 0, feesDeducted: 0 };
  }

  const instRows = Array.isArray(installments) ? installments : [];
  const approvalStatus = String(loan.approval_status || '').toUpperCase();
  const isPendingApproval = approvalStatus === 'PENDING';
  const isClosedOrRejected = ['CLOSED', 'REJECTED'].includes(String(loan.loan_status || '').toUpperCase());

  const { totalCount, paidCount } = computeInstallmentDueCounts(loan, instRows);

  let paidDue = isPendingApproval
    ? 0
    : (loan.paid_due !== undefined && loan.paid_due !== null && loan.paid_due !== '' ? Number(loan.paid_due) : NaN);
  if (!isPendingApproval && !Number.isFinite(paidDue)) {
    paidDue = instRows.length > 0
      ? instRows.reduce((s, i) => s + Number(i.paid_amount || 0), 0)
      : 0;
  }
  paidDue = isPendingApproval ? 0 : round2(Math.max(0, paidDue));

  let totalDue = Number(loan.total_due);
  if (!Number.isFinite(totalDue) || totalDue <= 0) {
    if (isMonthlyInterestLoan(loan)) {
      const rem = instRows.length > 0
        ? instRows.reduce((s, i) => s + Math.max(0, Number(i.total_due || 0) - Number(i.paid_amount || 0)), 0)
        : Number(loan.outstanding_principal || 0) + Number(loan.outstanding_interest || 0);
      totalDue = round2(paidDue + (isClosedOrRejected ? 0 : rem));
    } else if (instRows.length > 0) {
      totalDue = round2(instRows.reduce((s, i) => s + Number(i.total_due || 0), 0));
    } else {
      totalDue = round2(Number(loan.total_repayable || 0));
    }
  }

  let nonPaidDue = Number(loan.non_paid_due);
  if (!Number.isFinite(nonPaidDue)) {
    if (isClosedOrRejected) {
      nonPaidDue = 0;
    } else if (isPendingApproval) {
      nonPaidDue = totalDue;
    } else if (isMonthlyInterestLoan(loan)) {
      nonPaidDue = instRows.length > 0
        ? instRows.reduce((s, i) => s + Math.max(0, Number(i.total_due || 0) - Number(i.paid_amount || 0)), 0)
        : Number(loan.outstanding_principal || 0) + Number(loan.outstanding_interest || 0);
    } else if (instRows.length > 0) {
      nonPaidDue = round2(Math.max(0, instRows.reduce((s, i) => s + Number(i.total_due || 0), 0) - paidDue));
    } else {
      nonPaidDue = round2(Math.max(0, totalDue - paidDue));
    }
  }
  nonPaidDue = isClosedOrRejected ? 0 : round2(Math.max(0, nonPaidDue));

  if (isPendingApproval) {
    nonPaidDue = totalDue;
  } else if (!isClosedOrRejected) {
    totalDue = round2(Math.max(totalDue, paidDue + nonPaidDue));
  }

  const feesDeducted = round2(
    Math.max(0, Number(loan.principal_amount || 0) - Number(loan.net_disbursement ?? loan.principal_amount ?? 0))
  );

  return { totalDue, paidDue, nonPaidDue, totalCount, paidCount, feesDeducted };
}

export function resolveIndividualDashboardStats(data = null, selectedType = 'ALL', enabledTypeKeys = null) {
  const ind = data?.individual || {};
  const balances = data?.balances || {};
  const byType = ind?.byType || {};
  const typeKey = String(selectedType || 'ALL').toUpperCase();
  const allowedKeys = Array.isArray(enabledTypeKeys) && enabledTypeKeys.length > 0
    ? enabledTypeKeys
    : ['DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY', 'MONTHLY_REDUCING'];

  const bucket = (typeKey === 'ALL' ? byType.ALL : byType[typeKey]) || null;

  if (bucket) {
    return {
      selectedType: typeKey,
      totalLoanCount: Number(bucket.totalLoanCount ?? 0),
      totalLoanAmount: round2(bucket.totalLoanAmount ?? 0),
      todayLoanCount: Number(bucket.todayLoanCount ?? 0),
      todayLoanAmount: round2(bucket.todayLoanAmount ?? 0),
      totalCollected: round2(bucket.totalCollected ?? 0),
      todayCollected: round2(bucket.todayCollected ?? 0),
      totalCash: round2(bucket.totalCash ?? 0),
      totalBank: round2(bucket.totalBank ?? 0),
      todayCash: round2(bucket.todayCash ?? 0),
      todayBank: round2(bucket.todayBank ?? 0),
      cashBalance: round2(balances.cashBalance ?? 0),
      bankBalance: round2(balances.bankBalance ?? 0),
      totalPrincipalCollected: round2(bucket.totalPrincipalCollected ?? 0),
      todayPrincipalCollected: round2(bucket.todayPrincipalCollected ?? 0),
      totalInterestCollected: round2(bucket.totalInterestCollected ?? 0),
      todayInterestCollected: round2(bucket.todayInterestCollected ?? 0),
      customerCount: Number(bucket.customerCount ?? 0),
      customersByType: allowedKeys.map((k) => ({
        key: k,
        count: Number(byType?.[k]?.customerCount ?? 0),
        loanCount: Number(byType?.[k]?.totalLoanCount ?? 0)
      }))
    };
  }

  return {
    selectedType: typeKey,
    totalLoanCount: Number(ind.activeLoans ?? 0) + Number(ind.closedLoans ?? 0),
    totalLoanAmount: round2(ind.activePrincipal ?? 0),
    todayLoanCount: 0,
    todayLoanAmount: 0,
    totalCollected: round2(ind.todayCollectionTotal ?? 0),
    todayCollected: round2(ind.todayCollectionTotal ?? 0),
    totalCash: round2(ind.todayCashCollection ?? 0),
    totalBank: round2(ind.todayBankCollection ?? 0),
    todayCash: round2(ind.todayCashCollection ?? 0),
    todayBank: round2(ind.todayBankCollection ?? 0),
    cashBalance: round2(balances.cashBalance ?? 0),
    bankBalance: round2(balances.bankBalance ?? 0),
    totalPrincipalCollected: 0,
    todayPrincipalCollected: 0,
    totalInterestCollected: 0,
    todayInterestCollected: 0,
    customerCount: Number(ind.totalCustomers ?? 0),
    customersByType: allowedKeys.map((k) => ({
      key: k,
      count: Number(ind?.activeByFreq?.[k] ?? 0),
      loanCount: Number(ind?.activeByFreq?.[k] ?? 0)
    }))
  };
}
