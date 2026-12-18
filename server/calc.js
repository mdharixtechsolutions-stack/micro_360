/**
 * Micro360 Loan Calculation & Interactive Schedule Engine
 * Supports:
 *  - Frequencies: DAILY (365), WEEKLY (52), BIWEEKLY (26), MONTHLY (12)
 *  - Interest Types: FLAT & IRR (Reducing Equal-EMI)
 *  - Interest Methods: POST (repaid per installment) & PRE (upfront interest deducted at disbursement)
 *  - Savings per term & upfront Processing/Insurance fees
 */

export function round2(value) {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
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
        installmentNo: i,
        dueDate: dueDateForTerm(i),
        principal: pDue,
        principalDue: pDue,
        interest: iDue,
        interestDue: iDue,
        savings: savPerTerm,
        savingsDue: savPerTerm,
        totalEmi,
        totalDue: totalEmi,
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
        installmentNo: i,
        dueDate: dueDateForTerm(i),
        principal: pDue,
        principalDue: pDue,
        interest: iDue,
        interestDue: iDue,
        savings: savPerTerm,
        savingsDue: savPerTerm,
        totalEmi,
        totalDue: totalEmi,
        balance: runningBalance
      });
    }
  } else {
    // IRR / Reducing Balance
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
        installmentNo: r.termNo,
        dueDate: dueDateForTerm(r.termNo),
        principal: pDue,
        principalDue: pDue,
        interest: iDue,
        interestDue: iDue,
        savings: savPerTerm,
        savingsDue: savPerTerm,
        totalEmi,
        totalDue: totalEmi,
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
    const p = round2(row.principal ?? row.principalDue ?? 0);
    const i = round2(row.interest ?? row.interestDue ?? 0);
    const s = round2(row.savings ?? row.savingsDue ?? 0);
    runBal = round2(Math.max(0, runBal - p));
    const totalEmi = round2(p + i + s);
    return {
      termNo: Number(row.termNo || idx + 1),
      installmentNo: Number(row.termNo || idx + 1),
      dueDate: row.dueDate || new Date().toISOString().slice(0, 10),
      principal: p,
      principalDue: p,
      interest: i,
      interestDue: i,
      savings: s,
      savingsDue: s,
      totalEmi,
      totalDue: totalEmi,
      balance: runBal
    };
  });
}

export function calculateOverduePenalty(installments, latePenaltyPct, todayStr) {
  let penalty = 0;
  for (const inst of installments) {
    if (inst.status !== 'PAID' && inst.due_date < todayStr) {
      const unpaid = round2(inst.total_due - inst.paid_amount);
      if (unpaid > 0) {
        penalty = round2(penalty + (unpaid * Number(latePenaltyPct || 0)) / 100);
      }
    }
  }
  return penalty;
}
