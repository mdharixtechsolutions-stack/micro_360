import { calculateLoanSchedule } from '../utils/finance.js';

export const MODULES = [
  { key: 'dashboard', label: 'Dashboard' },
  { key: 'master', label: 'Master' },
  { key: 'billing', label: 'Billing' },
  { key: 'customer', label: 'Customer' },
  { key: 'entry', label: 'Entry' },
  { key: 'pending_list', label: 'Pending List' },
  { key: 'reports', label: 'Reports' },
  { key: 'accounts', label: 'Accounts' },
  { key: 'staff_role', label: 'Staff & Role' },
  { key: 'settings', label: 'Settings' }
];

const today = new Date().toISOString().slice(0, 10);

function seedLoan({
  id,
  loanNo,
  branchId,
  centerId,
  groupId,
  customerId,
  schemeId,
  loanCategory,
  principal,
  interestType,
  interestRatePa,
  tenure,
  frequency,
  processingFeePct,
  insurancePct,
  disbursementDate,
  status,
  paidInstallments = 0
}) {
  const calc = calculateLoanSchedule({
    principal,
    interestRatePa,
    interestType,
    tenure,
    frequency,
    disbursementDate,
    processingFeePct,
    insurancePct
  });

  let outstandingPrincipal = calc.principal;
  let outstandingInterest = calc.totalInterest;

  const schedule = calc.schedule.map((inst, idx) => {
    if (idx < paidInstallments) {
      outstandingPrincipal = Math.max(0, Number((outstandingPrincipal - inst.principalDue).toFixed(2)));
      outstandingInterest = Math.max(0, Number((outstandingInterest - inst.interestDue).toFixed(2)));
      return { ...inst, paidAmount: inst.totalDue, status: 'PAID' };
    }
    if (status === 'OVERDUE' && idx === paidInstallments) {
      return { ...inst, status: 'OVERDUE' };
    }
    return inst;
  });

  return {
    id,
    loanNo,
    branchId,
    centerId,
    groupId,
    customerId,
    schemeId,
    loanCategory,
    principalAmount: calc.principal,
    interestType,
    interestRatePa,
    tenure,
    repaymentFrequency: frequency,
    processingFee: calc.processingFee,
    insuranceFee: calc.insuranceFee,
    netDisbursement: calc.netDisbursement,
    totalInterest: calc.totalInterest,
    totalPayable: calc.totalPayable,
    emiAmount: calc.emiAmount,
    outstandingPrincipal,
    outstandingInterest,
    status,
    disbursementDate,
    schedule
  };
}

export function createInitialStore() {
  const branches = [
    { id: 1, code: 'BR-MDU', name: 'Madurai Central', city: 'Madurai', phone: '+91-452-2401100', receiptPrefix: 'MDU' },
    { id: 2, code: 'BR-CBE', name: 'Coimbatore North', city: 'Coimbatore', phone: '+91-422-2548800', receiptPrefix: 'CBE' },
    { id: 3, code: 'BR-TRY', name: 'Trichy Main', city: 'Tiruchirappalli', phone: '+91-431-2703300', receiptPrefix: 'TRY' }
  ];

  const centers = [
    { id: 1, branchId: 1, code: 'CTR-MDU-01', name: 'Thirupparankundram Hub', village: 'Thirupparankundram', meetingDay: 'MON', meetingTime: '09:00' },
    { id: 2, branchId: 1, code: 'CTR-MDU-02', name: 'Melur South Center', village: 'Melur', meetingDay: 'WED', meetingTime: '10:30' },
    { id: 3, branchId: 2, code: 'CTR-CBE-01', name: 'Pollachi East Center', village: 'Pollachi', meetingDay: 'TUE', meetingTime: '09:30' },
    { id: 4, branchId: 3, code: 'CTR-TRY-01', name: 'Srirangam Riverfront', village: 'Srirangam', meetingDay: 'FRI', meetingTime: '09:00' }
  ];

  const groups = [
    { id: 1, branchId: 1, centerId: 1, code: 'JLG-101', name: 'Kaveri Mahila JLG', type: 'JLG', formedDate: '2025-08-14' },
    { id: 2, branchId: 1, centerId: 2, code: 'SHG-102', name: 'Vaigai Women SHG', type: 'SHG', formedDate: '2025-10-02' },
    { id: 3, branchId: 2, centerId: 3, code: 'JLG-201', name: 'Noyyal Star JLG', type: 'JLG', formedDate: '2026-01-12' }
  ];

  const customers = [
    { id: 1, branchId: 1, centerId: 1, groupId: 1, memberRole: 'LEADER', code: 'CUS-1001', fullName: 'Meenakshi Sundaram', mobile: '9842112201', aadhaarLast4: '4821', kycStatus: 'VERIFIED', occupation: 'Tailoring Unit', monthlyIncome: 18500, guarantorName: 'Sundaram R', guarantorMobile: '9842112299', guarantorRelation: 'Spouse' },
    { id: 2, branchId: 1, centerId: 1, groupId: 1, memberRole: 'MEMBER', code: 'CUS-1002', fullName: 'Kavitha Murugan', mobile: '9842112202', aadhaarLast4: '9104', kycStatus: 'VERIFIED', occupation: 'Flower Vendor', monthlyIncome: 15000, guarantorName: 'Murugan P', guarantorMobile: '9842112298', guarantorRelation: 'Spouse' },
    { id: 3, branchId: 1, centerId: 1, groupId: 1, memberRole: 'MEMBER', code: 'CUS-1003', fullName: 'Selvi Natarajan', mobile: '9842112203', aadhaarLast4: '3372', kycStatus: 'VERIFIED', occupation: 'Dairy & Milk', monthlyIncome: 21000, guarantorName: 'Natarajan K', guarantorMobile: '9842112297', guarantorRelation: 'Spouse' },
    { id: 4, branchId: 1, centerId: 1, groupId: 1, memberRole: 'MEMBER', code: 'CUS-1004', fullName: 'Lakshmi Arumugam', mobile: '9842112204', aadhaarLast4: '7741', kycStatus: 'VERIFIED', occupation: 'Grocery Kiosk', monthlyIncome: 22500, guarantorName: 'Arumugam V', guarantorMobile: '9842112296', guarantorRelation: 'Spouse' },
    { id: 5, branchId: 1, centerId: 2, groupId: 2, memberRole: 'LEADER', code: 'CUS-1005', fullName: 'Anitha Rajendran', mobile: '9842112205', aadhaarLast4: '5510', kycStatus: 'VERIFIED', occupation: 'Handloom Weaving', monthlyIncome: 19000, guarantorName: 'Rajendran M', guarantorMobile: '9842112295', guarantorRelation: 'Spouse' },
    { id: 6, branchId: 1, centerId: 2, groupId: 2, memberRole: 'MEMBER', code: 'CUS-1006', fullName: 'Padma Karthik', mobile: '9842112206', aadhaarLast4: '6629', kycStatus: 'VERIFIED', occupation: 'Snack Catering', monthlyIncome: 17500, guarantorName: 'Karthik S', guarantorMobile: '9842112294', guarantorRelation: 'Spouse' },
    { id: 7, branchId: 1, centerId: 1, groupId: null, memberRole: null, code: 'CUS-1007', fullName: 'Ramesh Babu', mobile: '9842112207', aadhaarLast4: '1189', kycStatus: 'VERIFIED', occupation: 'Two-Wheeler Workshop', monthlyIncome: 34000, guarantorName: 'Prakash Babu', guarantorMobile: '9842112293', guarantorRelation: 'Brother' },
    { id: 8, branchId: 1, centerId: 2, groupId: null, memberRole: null, code: 'CUS-1008', fullName: 'Senthil Kumar', mobile: '9842112208', aadhaarLast4: '8420', kycStatus: 'PENDING', occupation: 'Vegetable Wholesale', monthlyIncome: 29000, guarantorName: 'Valli S', guarantorMobile: '9842112292', guarantorRelation: 'Spouse' },
    { id: 9, branchId: 2, centerId: 3, groupId: 3, memberRole: 'LEADER', code: 'CUS-2001', fullName: 'Deepa Balasubramanian', mobile: '9843011201', aadhaarLast4: '2918', kycStatus: 'VERIFIED', occupation: 'Coir Products', monthlyIncome: 20500, guarantorName: 'Balasubramanian', guarantorMobile: '9843011291', guarantorRelation: 'Spouse' },
    { id: 10, branchId: 2, centerId: 3, groupId: 3, memberRole: 'MEMBER', code: 'CUS-2002', fullName: 'Revathi Krishnan', mobile: '9843011202', aadhaarLast4: '4490', kycStatus: 'VERIFIED', occupation: 'Apparel Stitching', monthlyIncome: 16800, guarantorName: 'Krishnan R', guarantorMobile: '9843011292', guarantorRelation: 'Spouse' }
  ];

  const schemes = [
    { id: 1, code: 'JLG-WK-50', name: 'Mahila Shakti JLG Weekly', category: 'GROUP', interestType: 'REDUCING', interestRatePa: 22, frequency: 'WEEKLY', tenure: 50, minAmount: 15000, maxAmount: 60000, processingFeePct: 1.5, insurancePct: 1.0 },
    { id: 2, code: 'SHG-MO-24', name: 'Gramin Pragati SHG Monthly', category: 'GROUP', interestType: 'REDUCING', interestRatePa: 18, frequency: 'MONTHLY', tenure: 24, minAmount: 25000, maxAmount: 100000, processingFeePct: 1.25, insurancePct: 1.0 },
    { id: 3, code: 'IND-DL-100', name: 'Vyapar Daily Micro Enterprise', category: 'INDIVIDUAL', interestType: 'FLAT', interestRatePa: 20, frequency: 'DAILY', tenure: 100, minAmount: 10000, maxAmount: 75000, processingFeePct: 2.0, insurancePct: 1.0 },
    { id: 4, code: 'IND-MO-18', name: 'Individual Business Growth', category: 'INDIVIDUAL', interestType: 'REDUCING', interestRatePa: 24, frequency: 'MONTHLY', tenure: 18, minAmount: 25000, maxAmount: 150000, processingFeePct: 2.0, insurancePct: 1.25 }
  ];

  const loans = [
    seedLoan({ id: 101, loanNo: 'GRP-MDU-801', branchId: 1, centerId: 1, groupId: 1, customerId: 1, schemeId: 1, loanCategory: 'GROUP', principal: 30000, interestType: 'REDUCING', interestRatePa: 22, tenure: 50, frequency: 'WEEKLY', processingFeePct: 1.5, insurancePct: 1.0, disbursementDate: '2026-10-01', status: 'ACTIVE', paidInstallments: 8 }),
    seedLoan({ id: 102, loanNo: 'GRP-MDU-802', branchId: 1, centerId: 1, groupId: 1, customerId: 2, schemeId: 1, loanCategory: 'GROUP', principal: 25000, interestType: 'REDUCING', interestRatePa: 22, tenure: 50, frequency: 'WEEKLY', processingFeePct: 1.5, insurancePct: 1.0, disbursementDate: '2026-10-01', status: 'ACTIVE', paidInstallments: 8 }),
    seedLoan({ id: 103, loanNo: 'GRP-MDU-803', branchId: 1, centerId: 1, groupId: 1, customerId: 3, schemeId: 1, loanCategory: 'GROUP', principal: 35000, interestType: 'REDUCING', interestRatePa: 22, tenure: 50, frequency: 'WEEKLY', processingFeePct: 1.5, insurancePct: 1.0, disbursementDate: '2026-10-01', status: 'OVERDUE', paidInstallments: 6 }),
    seedLoan({ id: 104, loanNo: 'IND-MDU-501', branchId: 1, centerId: 1, groupId: null, customerId: 7, schemeId: 4, loanCategory: 'INDIVIDUAL', principal: 75000, interestType: 'REDUCING', interestRatePa: 24, tenure: 18, frequency: 'MONTHLY', processingFeePct: 2.0, insurancePct: 1.25, disbursementDate: '2026-09-15', status: 'ACTIVE', paidInstallments: 2 }),
    seedLoan({ id: 105, loanNo: 'IND-MDU-502', branchId: 1, centerId: 2, groupId: null, customerId: 5, schemeId: 4, loanCategory: 'INDIVIDUAL', principal: 50000, interestType: 'REDUCING', interestRatePa: 24, tenure: 18, frequency: 'MONTHLY', processingFeePct: 2.0, insurancePct: 1.25, disbursementDate: today, status: 'PENDING_APPROVAL', paidInstallments: 0 }),
    seedLoan({ id: 106, loanNo: 'GRP-CBE-901', branchId: 2, centerId: 3, groupId: 3, customerId: 9, schemeId: 1, loanCategory: 'GROUP', principal: 40000, interestType: 'REDUCING', interestRatePa: 22, tenure: 50, frequency: 'WEEKLY', processingFeePct: 1.5, insurancePct: 1.0, disbursementDate: '2026-11-01', status: 'ACTIVE', paidInstallments: 5 })
  ];

  const receipts = [
    { id: 1, receiptNo: 'RCP-MDU-10421', branchId: 1, loanId: 101, loanNo: 'GRP-MDU-801', customerName: 'Meenakshi Sundaram', collectedByName: 'Arjun R (Agent)', paymentMode: 'CASH', transactionRef: '', amountPaid: 668.40, principalComponent: 556.00, interestComponent: 112.40, isPreclosure: false, collectedAt: `${today} 09:32` },
    { id: 2, receiptNo: 'RCP-MDU-10422', branchId: 1, loanId: 102, loanNo: 'GRP-MDU-802', customerName: 'Kavitha Murugan', collectedByName: 'Arjun R (Agent)', paymentMode: 'UPI', transactionRef: 'UPI442019283', amountPaid: 557.00, principalComponent: 463.20, interestComponent: 93.80, isPreclosure: false, collectedAt: `${today} 09:38` },
    { id: 3, receiptNo: 'RCP-MDU-10423', branchId: 1, loanId: 104, loanNo: 'IND-MDU-501', customerName: 'Ramesh Babu', collectedByName: 'Priya S (Cashier)', paymentMode: 'BANK', transactionRef: 'NEFT8821004', amountPaid: 5002.66, principalComponent: 3630.10, interestComponent: 1372.56, isPreclosure: false, collectedAt: `${today} 11:05` }
  ];

  const staff = [
    { id: 1, employeeCode: 'EMP-001', fullName: 'Karthikeyan V', mobile: '9940010001', branchId: 1, roleCode: 'SUPER_ADMIN', mappedCenterIds: [1, 2, 3, 4], active: true },
    { id: 2, employeeCode: 'EMP-002', fullName: 'Priya Subramanian', mobile: '9940010002', branchId: 1, roleCode: 'BRANCH_MANAGER', mappedCenterIds: [1, 2], active: true },
    { id: 3, employeeCode: 'EMP-003', fullName: 'Arjun Raj', mobile: '9940010003', branchId: 1, roleCode: 'COLLECTION_AGENT', mappedCenterIds: [1, 2], active: true },
    { id: 4, employeeCode: 'EMP-004', fullName: 'Latha Venkat', mobile: '9940010004', branchId: 1, roleCode: 'ACCOUNTANT', mappedCenterIds: [], active: true }
  ];

  const rolePermissions = {
    SUPER_ADMIN: Object.fromEntries(MODULES.map((m) => [m.key, { view: true, create: true, edit: true, approve: true, export: true }])),
    BRANCH_MANAGER: {
      dashboard: { view: true, create: false, edit: false, approve: false, export: true },
      master: { view: true, create: true, edit: true, approve: false, export: true },
      billing: { view: true, create: true, edit: false, approve: false, export: true },
      customer: { view: true, create: true, edit: true, approve: true, export: true },
      entry: { view: true, create: true, edit: false, approve: true, export: true },
      pending_list: { view: true, create: false, edit: false, approve: true, export: true },
      reports: { view: true, create: false, edit: false, approve: false, export: true },
      accounts: { view: true, create: false, edit: false, approve: false, export: true },
      staff_role: { view: true, create: false, edit: true, approve: true, export: false },
      settings: { view: true, create: false, edit: false, approve: false, export: false }
    },
    COLLECTION_AGENT: {
      dashboard: { view: true, create: false, edit: false, approve: false, export: false },
      master: { view: false, create: false, edit: false, approve: false, export: false },
      billing: { view: true, create: true, edit: false, approve: false, export: false },
      customer: { view: true, create: true, edit: false, approve: false, export: false },
      entry: { view: false, create: false, edit: false, approve: false, export: false },
      pending_list: { view: true, create: false, edit: false, approve: false, export: false },
      reports: { view: false, create: false, edit: false, approve: false, export: false },
      accounts: { view: false, create: false, edit: false, approve: false, export: false },
      staff_role: { view: false, create: false, edit: false, approve: false, export: false },
      settings: { view: false, create: false, edit: false, approve: false, export: false }
    },
    ACCOUNTANT: {
      dashboard: { view: true, create: false, edit: false, approve: false, export: true },
      master: { view: false, create: false, edit: false, approve: false, export: false },
      billing: { view: true, create: false, edit: false, approve: false, export: true },
      customer: { view: false, create: false, edit: false, approve: false, export: false },
      entry: { view: false, create: false, edit: false, approve: false, export: false },
      pending_list: { view: false, create: false, edit: false, approve: false, export: false },
      reports: { view: true, create: false, edit: false, approve: false, export: true },
      accounts: { view: true, create: true, edit: true, approve: false, export: true },
      staff_role: { view: false, create: false, edit: false, approve: false, export: false },
      settings: { view: false, create: false, edit: false, approve: false, export: false }
    }
  };

  const cashHandovers = [
    { id: 1, handoverNo: 'HO-EMP003-881', branchId: 1, agentId: 3, agentName: 'Arjun Raj', date: today, systemCashTotal: 668.40, handedOverAmount: 668.40, status: 'SUBMITTED' }
  ];

  const ledgers = [
    { code: '1001', name: 'Cash in Hand', group: 'ASSET', openingBalance: 425000 },
    { code: '1002', name: 'Operating Bank Account', group: 'ASSET', openingBalance: 1250000 },
    { code: '1201', name: 'Microfinance Loan Portfolio', group: 'ASSET', openingBalance: 0 },
    { code: '2101', name: 'Credit Life Insurance Payable', group: 'LIABILITY', openingBalance: 0 },
    { code: '3001', name: 'Share Capital & Reserves', group: 'EQUITY', openingBalance: 1675000 },
    { code: '4001', name: 'Interest Income on Loans', group: 'INCOME', openingBalance: 0 },
    { code: '4002', name: 'Loan Processing Fee Income', group: 'INCOME', openingBalance: 0 },
    { code: '5001', name: 'Branch Operating Expenses', group: 'EXPENSE', openingBalance: 18500 }
  ];

  const journalEntries = [
    {
      id: 1,
      voucherNo: 'JE-GDV-MDU-1001',
      branchId: 1,
      date: '2026-10-01',
      sourceType: 'DISBURSEMENT',
      narration: 'Group Disbursement Kaveri Mahila JLG (3 members)',
      lines: [
        { ledgerCode: '1201', ledgerName: 'Microfinance Loan Portfolio', debit: 90000, credit: 0 },
        { ledgerCode: '1001', ledgerName: 'Cash in Hand', debit: 0, credit: 87750 },
        { ledgerCode: '4002', ledgerName: 'Loan Processing Fee Income', debit: 0, credit: 1350 },
        { ledgerCode: '2101', ledgerName: 'Credit Life Insurance Payable', debit: 0, credit: 900 }
      ]
    },
    {
      id: 2,
      voucherNo: 'JE-IND-MDU-501',
      branchId: 1,
      date: '2026-09-15',
      sourceType: 'DISBURSEMENT',
      narration: 'Individual Loan Disbursement IND-MDU-501 (Ramesh Babu)',
      lines: [
        { ledgerCode: '1201', ledgerName: 'Microfinance Loan Portfolio', debit: 75000, credit: 0 },
        { ledgerCode: '1002', ledgerName: 'Operating Bank Account', debit: 0, credit: 72562.5 },
        { ledgerCode: '4002', ledgerName: 'Loan Processing Fee Income', debit: 0, credit: 1500 },
        { ledgerCode: '2101', ledgerName: 'Credit Life Insurance Payable', debit: 0, credit: 937.5 }
      ]
    },
    {
      id: 3,
      voucherNo: 'JE-RCP-MDU-10421',
      branchId: 1,
      date: today,
      sourceType: 'EMI_COLLECTION',
      narration: 'EMI Receipt RCP-MDU-10421 (Meenakshi Sundaram)',
      lines: [
        { ledgerCode: '1001', ledgerName: 'Cash in Hand', debit: 668.40, credit: 0 },
        { ledgerCode: '1201', ledgerName: 'Microfinance Loan Portfolio', debit: 0, credit: 556.00 },
        { ledgerCode: '4001', ledgerName: 'Interest Income on Loans', debit: 0, credit: 112.40 }
      ]
    }
  ];

  const groupVouchers = [
    {
      voucherNo: 'GDV-MDU-1001',
      branchId: 1,
      centerId: 1,
      groupId: 1,
      date: '2026-10-01',
      memberCount: 3,
      totalSanctioned: 90000,
      totalFees: 2250,
      totalNetDisbursed: 87750
    }
  ];

  return {
    branches,
    centers,
    groups,
    customers,
    schemes,
    loans,
    receipts,
    staff,
    rolePermissions,
    cashHandovers,
    ledgers,
    journalEntries,
    groupVouchers,
    settings: {
      organizationName: 'Micro360 FinServe Pvt. Ltd.',
      whatsappFooter: 'Thank you for banking with Micro360.',
      apiBaseUrl: 'http://localhost:4000/api/v1'
    }
  };
}
