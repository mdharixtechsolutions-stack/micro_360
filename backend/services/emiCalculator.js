/**
 * Micro360 EMI & Repayment Schedule Engine
 * Supports Flat & Reducing Balance across DAILY, WEEKLY, and MONTHLY frequencies.
 */

function addPeriod(startDate, frequency, step) {
  const date = new Date(startDate);
  if (frequency === 'DAILY') {
    date.setDate(date.getDate() + step);
  } else if (frequency === 'WEEKLY') {
    date.setDate(date.getDate() + step * 7);
  } else {
    date.setMonth(date.getMonth() + step);
  }
  return date.toISOString().slice(0, 10);
}

function getPeriodsPerYear(frequency) {
  if (frequency === 'DAILY') return 365;
  if (frequency === 'WEEKLY') return 52;
  return 12;
}

function round2(num) {
  return Math.round((Number(num) + Number.EPSILON) * 100) / 100;
}

function calculateLoanSchedule({
  principal,
  interestRatePa,
  interestType,
  tenure,
  frequency,
  disbursementDate,
  processingFeePct = 0,
  insurancePct = 0
}) {
  const P = Number(principal);
  const annualRate = Number(interestRatePa) / 100;
  const n = Number(tenure);
  const periodsPerYear = getPeriodsPerYear(frequency);
  const periodRate = annualRate / periodsPerYear;

  const processingFee = round2((P * Number(processingFeePct)) / 100);
  const insuranceFee = round2((P * Number(insurancePct)) / 100);
  const netDisbursement = round2(P - processingFee - insuranceFee);

  const schedule = [];
  let totalInterest = 0;
  let emiAmount = 0;

  if (interestType === 'FLAT') {
    const durationYears = n / periodsPerYear;
    totalInterest = round2(P * annualRate * durationYears);
    const totalPayable = round2(P + totalInterest);
    emiAmount = round2(totalPayable / n);

    const principalPerInst = round2(P / n);
    const interestPerInst = round2(totalInterest / n);
    let remainingP = P;
    let remainingI = totalInterest;

    for (let i = 1; i <= n; i++) {
      const pDue = i === n ? round2(remainingP) : principalPerInst;
      const iDue = i === n ? round2(remainingI) : interestPerInst;
      remainingP = round2(remainingP - pDue);
      remainingI = round2(remainingI - iDue);

      schedule.push({
        installment_no: i,
        due_date: addPeriod(disbursementDate, frequency, i),
        principal_due: pDue,
        interest_due: iDue,
        total_due: round2(pDue + iDue)
      });
    }
  } else {
    // Reducing Balance EMI
    if (periodRate === 0) {
      emiAmount = round2(P / n);
    } else {
      const factor = Math.pow(1 + periodRate, n);
      emiAmount = round2((P * periodRate * factor) / (factor - 1));
    }

    let balance = P;
    for (let i = 1; i <= n; i++) {
      const interestDue = round2(balance * periodRate);
      let principalDue = round2(emiAmount - interestDue);
      if (i === n || principalDue > balance) {
        principalDue = round2(balance);
      }
      balance = round2(balance - principalDue);
      totalInterest = round2(totalInterest + interestDue);

      schedule.push({
        installment_no: i,
        due_date: addPeriod(disbursementDate, frequency, i),
        principal_due: principalDue,
        interest_due: interestDue,
        total_due: round2(principalDue + interestDue)
      });
    }
  }

  return {
    principal: P,
    processingFee,
    insuranceFee,
    netDisbursement,
    totalInterest,
    totalPayable: round2(P + totalInterest),
    emiAmount,
    schedule
  };
}

module.exports = { calculateLoanSchedule, round2 };
