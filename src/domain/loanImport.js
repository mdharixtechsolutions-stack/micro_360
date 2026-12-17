/**
 * Pure Domain Loan Import Parser, Scheme Resolver & Due Preview Engine (Plain JS)
 * Validates CSV/Excel loan rows for both Group Loans and Individual Loans
 * and computes scheme-based Total Due, Paid Due, and Non-Paid Due.
 */

import { calculateLoanSchedule, computeDefaultFirstDueDate, round2 } from './loanMath.js';
import { cleanAadhaar, cleanMobile, isValidMobile, isValidPan } from '../utils/validators.js';

function pickField(raw, keys) {
  for (const k of keys) {
    if (raw[k] !== undefined && raw[k] !== null && String(raw[k]).trim() !== '') {
      return String(raw[k]).trim();
    }
  }
  return '';
}

function parseIsoDateOrFallback(val, fallback) {
  const s = String(val || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  return fallback;
}

export function getLoanImportTemplateSpec(loanCategory = 'INDIVIDUAL') {
  const isGroup = String(loanCategory).toUpperCase() === 'GROUP';
  const today = new Date().toISOString().slice(0, 10);
  const columns = isGroup
    ? [
        { key: 'loanNo', label: 'Loan No' },
        { key: 'group', label: 'Group Code / Name' },
        { key: 'customerCode', label: 'Customer ID' },
        { key: 'customerName', label: 'Customer Name' },
        { key: 'mobile', label: 'Mobile' },
        { key: 'address', label: 'Address' },
        { key: 'aadhaarNo', label: 'Aadhaar No' },
        { key: 'panNo', label: 'PAN No' },
        { key: 'scheme', label: 'Scheme Code / Name' },
        { key: 'principal', label: 'Principal' },
        { key: 'tenure', label: 'Tenure' },
        { key: 'interestRate', label: 'Interest Rate (%)' },
        { key: 'interestType', label: 'Interest Type' },
        { key: 'frequency', label: 'Frequency' },
        { key: 'loanDate', label: 'Loan Date' },
        { key: 'firstDueDate', label: 'First Due Date' },
        { key: 'paidDue', label: 'Paid Due' },
        { key: 'disbursementMode', label: 'Disbursement Mode' }
      ]
    : [
        { key: 'loanNo', label: 'Loan No' },
        { key: 'customerCode', label: 'Customer ID' },
        { key: 'customerName', label: 'Customer Name' },
        { key: 'mobile', label: 'Mobile' },
        { key: 'address', label: 'Address' },
        { key: 'aadhaarNo', label: 'Aadhaar No' },
        { key: 'panNo', label: 'PAN No' },
        { key: 'scheme', label: 'Scheme Code / Name' },
        { key: 'principal', label: 'Principal' },
        { key: 'tenure', label: 'Tenure' },
        { key: 'interestRate', label: 'Interest Rate (%)' },
        { key: 'interestType', label: 'Interest Type' },
        { key: 'frequency', label: 'Frequency' },
        { key: 'loanDate', label: 'Loan Date' },
        { key: 'firstDueDate', label: 'First Due Date' },
        { key: 'paidDue', label: 'Paid Due' },
        { key: 'disbursementMode', label: 'Disbursement Mode' }
      ];

  const rows = isGroup
    ? [
        {
          loanNo: '',
          group: 'GRP-0001',
          customerCode: 'CUS-0001',
          customerName: 'Lakshmi Sundaram',
          mobile: '9840200101',
          address: '14 Mambalam High Rd, Chennai',
          aadhaarNo: '452189012342',
          panNo: 'ABCPL1234F',
          scheme: 'SCH-0001',
          principal: 20000,
          tenure: 12,
          interestRate: 18,
          interestType: 'FLAT',
          frequency: 'WEEKLY',
          loanDate: today,
          firstDueDate: computeDefaultFirstDueDate(today, 'WEEKLY'),
          paidDue: 3730,
          disbursementMode: 'CASH'
        }
      ]
    : [
        {
          loanNo: '',
          customerCode: '',
          customerName: 'Radha Krishnamurthy',
          mobile: '9840551122',
          address: '18 Anna Salai, T. Nagar, Chennai',
          aadhaarNo: '452189012342',
          panNo: 'ABCDE1234F',
          scheme: 'SCH-0003',
          principal: 25000,
          tenure: 12,
          interestRate: 18,
          interestType: 'FLAT',
          frequency: 'WEEKLY',
          loanDate: today,
          firstDueDate: computeDefaultFirstDueDate(today, 'WEEKLY'),
          paidDue: 4654,
          disbursementMode: 'BANK'
        }
      ];

  return { columns, rows };
}

export function validateAndPreviewLoanImportRow(
  raw,
  {
    loanCategory = 'INDIVIDUAL',
    schemes = [],
    groups = [],
    customers = [],
    defaultGroupId = '',
    defaultSchemeId = ''
  } = {}
) {
  const cat = String(loanCategory || 'INDIVIDUAL').toUpperCase();
  const today = new Date().toISOString().slice(0, 10);
  const errors = [];

  const loanNo = pickField(raw, ['loanNo', 'loan_no', 'Loan No', 'Loan ID']).toUpperCase();
  const customerCode = pickField(raw, ['customerCode', 'customer_code', 'Customer ID', 'Customer Code']).toUpperCase();
  const customerName = pickField(raw, ['customerName', 'customer_name', 'Customer Name', 'fullName', 'full_name', 'Full Name']);
  const mobile = cleanMobile(pickField(raw, ['mobile', 'Mobile', 'customerMobile', 'Customer Mobile']));
  const address = pickField(raw, ['address', 'Address', 'customerAddress']);
  const aadhaarNo = cleanAadhaar(pickField(raw, ['aadhaarNo', 'aadhaar_no', 'Aadhaar No', 'Aadhaar']));
  const panNo = pickField(raw, ['panNo', 'pan_no', 'PAN No', 'PAN']).toUpperCase();
  const groupRef = pickField(raw, ['group', 'groupCode', 'group_code', 'groupName', 'group_name', 'Group Code / Name', 'Group']);
  const schemeRef = pickField(raw, ['scheme', 'schemeCode', 'scheme_code', 'schemeName', 'scheme_name', 'Scheme Code / Name', 'Scheme']);

  const matchedCustomer = customers.find(
    (c) =>
      (customerCode && String(c.customer_code || '').toUpperCase() === customerCode) ||
      (mobile && String(c.mobile || '') === mobile)
  ) || null;

  if (!matchedCustomer) {
    if (!customerName) errors.push('Customer ID or Customer Name required');
    if (!mobile || !isValidMobile(mobile)) errors.push('Mobile must be 10 digits (6-9)');
    if (!address) errors.push('Address required for new customer');
  }
  if (aadhaarNo && !/^\d{12}$/.test(aadhaarNo)) errors.push('Aadhaar must be 12 numeric digits');
  if (panNo && !isValidPan(panNo, true)) errors.push('PAN must match AAAAA9999A');

  let matchedGroup = null;
  if (cat === 'GROUP') {
    if (groupRef) {
      matchedGroup = groups.find(
        (g) =>
          String(g.group_code || '').toUpperCase() === groupRef.toUpperCase() ||
          String(g.group_name || '').toLowerCase() === groupRef.toLowerCase() ||
          String(g.id) === groupRef
      ) || null;
    } else if (defaultGroupId) {
      matchedGroup = groups.find((g) => String(g.id) === String(defaultGroupId)) || null;
    }
    if (!matchedGroup) {
      errors.push('Valid Group Code/Name required for Group Loan');
    } else if (String(matchedGroup.grt_stage || '').toUpperCase() !== 'GRT_DONE') {
      errors.push(`Group ${matchedGroup.group_code} GRT is ${matchedGroup.grt_stage || 'GRT_1'} (must be GRT_DONE)`);
    }
  }

  let matchedScheme = null;
  if (schemeRef) {
    matchedScheme = schemes.find(
      (s) =>
        String(s.scheme_code || '').toUpperCase() === schemeRef.toUpperCase() ||
        String(s.scheme_name || '').toLowerCase() === schemeRef.toLowerCase() ||
        String(s.id) === schemeRef
    ) || null;
    if (!matchedScheme) {
      errors.push(`Scheme "${schemeRef}" not found`);
    }
  } else if (defaultSchemeId) {
    matchedScheme = schemes.find((s) => String(s.id) === String(defaultSchemeId)) || null;
  }

  if (cat === 'GROUP' && !matchedScheme) {
    errors.push('Scheme is required for Group Loan import');
  }

  const principalRaw = Number(pickField(raw, ['principal', 'Principal', 'loanAmount', 'loan_amount', 'Loan Amount']) || matchedScheme?.loan_amount || 0);
  const principal = round2(principalRaw);
  if (!Number.isFinite(principal) || principal <= 0) {
    errors.push('Principal must be > 0');
  }

  const freqRaw = pickField(raw, ['frequency', 'Frequency', 'installmentFrequency', 'installment_frequency']).toUpperCase();
  const isMonthlyFlat = ['MONTHLY_REDUCING', 'MONTHLY_FLAT', 'MONTHLY_INTEREST'].includes(freqRaw);
  const frequency = isMonthlyFlat
    ? 'MONTHLY'
    : (['DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY'].includes(freqRaw)
      ? freqRaw
      : (matchedScheme?.installment_frequency || 'WEEKLY'));

  const tenureRaw = Number(pickField(raw, ['tenure', 'Tenure', 'Installments', 'totalTerms']) || matchedScheme?.tenure || 12);
  const tenure = Math.max(1, Math.round(tenureRaw || 12));

  const interestRateRaw = pickField(raw, ['interestRate', 'Interest Rate (%)', 'interest_rate', 'Rate']);
  const interestRate = Number(interestRateRaw !== '' ? interestRateRaw : (matchedScheme?.interest_rate ?? 18));

  const interestTypeRaw = pickField(raw, ['interestType', 'Interest Type', 'interest_type']).toUpperCase();
  const interestType = isMonthlyFlat
    ? 'INTEREST_ONLY'
    : (['FLAT', 'IRR'].includes(interestTypeRaw) ? interestTypeRaw : (matchedScheme?.interest_type || 'FLAT'));

  const loanDate = parseIsoDateOrFallback(pickField(raw, ['loanDate', 'Loan Date', 'loan_date']), today);
  const firstDueDate = parseIsoDateOrFallback(
    pickField(raw, ['firstDueDate', 'First Due Date', 'first_due_date']),
    computeDefaultFirstDueDate(loanDate, frequency)
  );

  const calc = calculateLoanSchedule({
    principal: Math.max(0, principal),
    interestType,
    interestMethod: matchedScheme?.interest_method || 'POST',
    interestRate: isMonthlyFlat ? round2(interestRate * 12) : interestRate,
    interestBasis: isMonthlyFlat ? 'MONTHLY' : 'ANNUAL',
    monthlyRate: isMonthlyFlat ? interestRate : null,
    monthlyStyle: isMonthlyFlat ? 'MONTHLY_FLAT' : '',
    tenure,
    frequency,
    loanDate,
    firstDueDate,
    processingFees: Number(matchedScheme?.processing_fees || 0),
    insuranceFees: Number(matchedScheme?.insurance_fees || 0),
    savingsEnabled: Boolean(matchedScheme?.savings_enabled),
    savingsAmount: Number(matchedScheme?.savings_amount || 0)
  });

  const totalDue = round2(calc.totalRepayable);
  const paidDueRaw = pickField(raw, ['paidDue', 'Paid Due', 'paid_due', 'Paid Amount', 'paidAmount']);
  const paidTermsRaw = pickField(raw, ['paidTerms', 'Paid Terms', 'paid_installments']);
  const rawPaid = paidDueRaw !== ''
    ? Number(paidDueRaw)
    : (paidTermsRaw !== '' ? round2(Number(paidTermsRaw) * calc.installmentAmount) : 0);
  const paidDue = round2(Math.max(0, Number.isFinite(rawPaid) ? rawPaid : 0));

  if (paidDue > round2(totalDue + 0.01)) {
    errors.push(`Paid Due (${paidDue}) exceeds Scheme Total Due (${totalDue})`);
  }

  const nonPaidDue = round2(Math.max(0, totalDue - Math.min(totalDue, paidDue)));
  const disbursementModeRaw = pickField(raw, ['disbursementMode', 'Disbursement Mode', 'disbursement_mode']).toUpperCase();
  const disbursementMode = ['CASH', 'BANK', 'UPI'].includes(disbursementModeRaw) ? disbursementModeRaw : 'CASH';

  return {
    rowNumber: raw._rowNum,
    loanNo,
    customerId: matchedCustomer?.id || null,
    customerCode: matchedCustomer?.customer_code || customerCode,
    customerName: matchedCustomer?.full_name || customerName || customerCode || `Row ${raw._rowNum}`,
    mobile: matchedCustomer?.mobile || mobile,
    address: matchedCustomer?.address || address,
    aadhaarNo,
    panNo,
    groupId: matchedGroup?.id || null,
    groupLabel: matchedGroup ? `${matchedGroup.group_code} · ${matchedGroup.group_name}` : '',
    schemeId: matchedScheme?.id || null,
    schemeLabel: matchedScheme ? `${matchedScheme.scheme_code} · ${matchedScheme.scheme_name}` : (isMonthlyFlat ? 'Monthly Interest (Flat)' : 'Direct / Custom'),
    principal,
    tenure,
    interestRate,
    interestType,
    frequency: isMonthlyFlat ? 'MONTHLY_REDUCING' : frequency,
    loanDate,
    firstDueDate,
    installmentAmount: calc.installmentAmount,
    totalDue,
    paidDue: Math.min(totalDue, paidDue),
    nonPaidDue,
    disbursementMode,
    errors,
    valid: errors.length === 0
  };
}
