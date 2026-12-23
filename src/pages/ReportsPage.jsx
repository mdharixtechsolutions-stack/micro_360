import React, { useEffect, useMemo, useState } from 'react';
import {
  FileSpreadsheet, FileText, Printer, BarChart3, ChevronDown, ChevronRight, Users, Download, Search
} from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { formatINR, round2 } from '../utils/finance.js';
import { getEnabledIndividualCollectionTypes, getFinanceType } from '../domain/settingsConfig.js';
import { exportToCsv, exportToExcel, exportToPdf } from '../utils/exportUtils.js';
import { printElement, printElements } from '../utils/printUtils.js';
import { AlertBanner, Pagination, StatusBadge } from '../components/UiPrimitives.jsx';
import OfficialDemandSheetModal, { OfficialDemandSheetDocument } from '../components/OfficialDemandSheet.jsx';

const REPORT_DEFS = {
  demand_vs_collection: {
    label: 'Demand Report (Group & Person-Wise)',
    description: 'Group-wise demand summary; click any group to inspect or print Person-Wise (Member-Wise) demand details.',
    columns: [
      { key: 'group_code', label: 'Group Code' },
      { key: 'group_name', label: 'Group Name' },
      { key: 'collection_type', label: 'Type' },
      { key: 'branch_name', label: 'Branch' },
      { key: 'staff_name', label: 'Staff' },
      { key: 'total_members', label: 'Members' },
      { key: 'principal_demand', label: 'Principal Demand', money: true },
      { key: 'interest_demand', label: 'Interest Demand', money: true },
      { key: 'savings_demand', label: 'Savings Demand', money: true },
      { key: 'total_demand', label: 'Total Demand', money: true },
      { key: 'total_collected', label: 'Collected', money: true },
      { key: 'balance_due', label: 'Balance Due', money: true },
      { key: 'collection_efficiency_pct', label: 'Efficiency %' }
    ]
  },
  par: {
    label: 'Portfolio at Risk (PAR)',
    description: 'Delinquent loan accounts categorized by Days Past Due (DPD) and overdue exposure.',
    columns: [
      { key: 'loan_no', label: 'Loan No' },
      { key: 'customer_name', label: 'Customer' },
      { key: 'branch_name', label: 'Branch' },
      { key: 'par_bucket', label: 'PAR Bucket' },
      { key: 'dpd', label: 'DPD' },
      { key: 'outstanding_principal', label: 'Out. Principal', money: true },
      { key: 'overdue_amount', label: 'Overdue', money: true }
    ]
  },
  ledger_statements: {
    label: 'Ledger Statements',
    description: 'Double-entry general ledger audit trail with voucher references and debit/credit postings.',
    columns: [
      { key: 'entry_date', label: 'Date' },
      { key: 'voucher_no', label: 'Voucher #' },
      { key: 'ledger_code', label: 'Code' },
      { key: 'ledger_name', label: 'Ledger' },
      { key: 'narration', label: 'Narration' },
      { key: 'debit_amount', label: 'Debit', money: true },
      { key: 'credit_amount', label: 'Credit', money: true }
    ]
  },
  loan: {
    label: 'Loan Portfolio Report',
    description: 'Consolidated active and closed loan portfolio across Group and Individual categories.',
    columns: [
      { key: 'loan_no', label: 'Loan No' },
      { key: 'loan_category', label: 'Category' },
      { key: 'customer_name', label: 'Customer' },
      { key: 'branch_name', label: 'Branch' },
      { key: 'principal_amount', label: 'Principal', money: true },
      { key: 'outstanding_principal', label: 'Outstanding', money: true },
      { key: 'due_count', label: 'Due Count' },
      { key: 'paid_terms', label: 'Paid Dues' },
      { key: 'unpaid_terms', label: 'Unpaid Dues' },
      { key: 'loan_status', label: 'Status' }
    ]
  },
  group_wise: {
    label: 'Group-wise Loan Portfolio',
    description: 'JLG / SHG group lending exposure broken down by group and member borrower.',
    columns: [
      { key: 'loan_no', label: 'Loan No' },
      { key: 'group_name', label: 'Group' },
      { key: 'customer_name', label: 'Member' },
      { key: 'branch_name', label: 'Branch' },
      { key: 'principal_amount', label: 'Principal', money: true },
      { key: 'outstanding_principal', label: 'Out. Principal', money: true },
      { key: 'due_count', label: 'Due Count' },
      { key: 'unpaid_terms', label: 'Unpaid Dues' },
      { key: 'loan_status', label: 'Status' }
    ]
  },
  individual_loan: {
    label: 'Individual Loan Report',
    description: 'Individual micro-enterprise loan accounts segmented by Collection Type (Daily / Weekly / Bi-Weekly / Monthly) and Area.',
    columns: [
      { key: 'loan_no', label: 'Loan No' },
      { key: 'loan_date', label: 'Loan Date' },
      { key: 'customer_name', label: 'Customer' },
      { key: 'customer_mobile', label: 'Mobile' },
      { key: 'installment_frequency', label: 'Collection Type' },
      { key: 'location_name', label: 'Area / Location' },
      { key: 'branch_name', label: 'Branch' },
      { key: 'principal_amount', label: 'Principal', money: true },
      { key: 'installment_amount', label: 'EMI', money: true },
      { key: 'outstanding_principal', label: 'Out. Principal', money: true },
      { key: 'due_count', label: 'Due Count' },
      { key: 'paid_terms', label: 'Paid Dues' },
      { key: 'unpaid_terms', label: 'Unpaid Dues' },
      { key: 'loan_status', label: 'Status' }
    ]
  },
  collection: {
    label: 'Collection Register',
    description: 'Receipt-wise EMI collection log detailing Principal, Interest, Savings, and payment mode.',
    columns: [
      { key: 'receipt_no', label: 'Receipt #' },
      { key: 'collection_date', label: 'Date' },
      { key: 'loan_no', label: 'Loan #' },
      { key: 'customer_name', label: 'Customer' },
      { key: 'payment_mode', label: 'Mode' },
      { key: 'principal_amount', label: 'Principal', money: true },
      { key: 'interest_amount', label: 'Interest', money: true },
      { key: 'savings_amount', label: 'Savings', money: true },
      { key: 'paid_amount', label: 'Total Paid', money: true }
    ]
  },
  bill_reports: {
    label: 'Bill Reports',
    description: 'All approved EMI & Monthly Interest (Flat) receipts with Principal/Interest split, term # paid, and unpaid part balance.',
    columns: [
      { key: 'receipt_no', label: 'Receipt #' },
      { key: 'collection_date', label: 'Date' },
      { key: 'loan_no', label: 'Loan #' },
      { key: 'term_label', label: 'Term #' },
      { key: 'collection_type', label: 'Type' },
      { key: 'customer_name', label: 'Customer' },
      { key: 'branch_name', label: 'Branch' },
      { key: 'payment_mode', label: 'Mode' },
      { key: 'principal_amount', label: 'Principal Paid', money: true },
      { key: 'interest_amount', label: 'Interest Paid', money: true },
      { key: 'savings_amount', label: 'Savings', money: true },
      { key: 'paid_amount', label: 'Total Paid', money: true },
      { key: 'due_part_unpaid', label: 'Due Part Unpaid', money: true },
      { key: 'unpaid_terms', label: 'Unpaid Dues' },
      { key: 'balance_after', label: 'Balance After', money: true }
    ]
  },
  principal_outstanding: {
    label: 'Principal Outstanding',
    description: 'Loan-wise, group-wise, and branch-wise remaining principal balance across disbursed accounts.',
    columns: [
      { key: 'loan_no', label: 'Loan #' },
      { key: 'loan_date', label: 'Loan Date' },
      { key: 'collection_type', label: 'Type' },
      { key: 'customer_name', label: 'Customer' },
      { key: 'group_name', label: 'Group' },
      { key: 'branch_name', label: 'Branch' },
      { key: 'principal_amount', label: 'Disbursed Principal', money: true },
      { key: 'recovered_principal', label: 'Recovered Principal', money: true },
      { key: 'outstanding_principal', label: 'Remaining Principal', money: true },
      { key: 'loan_status', label: 'Status' }
    ]
  },
  interest_outstanding: {
    label: 'Interest Outstanding',
    description: 'Accrued & pending interest receivable across Group, Individual, and Monthly Interest (Flat) loans.',
    columns: [
      { key: 'loan_no', label: 'Loan #' },
      { key: 'collection_type', label: 'Type' },
      { key: 'customer_name', label: 'Customer' },
      { key: 'group_name', label: 'Group' },
      { key: 'branch_name', label: 'Branch' },
      { key: 'outstanding_principal', label: 'Rem. Principal', money: true },
      { key: 'interest_rate_label', label: 'Rate' },
      { key: 'collected_interest', label: 'Collected Int.', money: true },
      { key: 'accrued_interest_due', label: 'Current Int. Due', money: true },
      { key: 'total_interest_outstanding', label: 'Total Int. Outstanding', money: true },
      { key: 'loan_status', label: 'Status' }
    ]
  },
  total_amount_reports: {
    label: 'Total Amount Reports',
    description: 'Consolidated Branch & Portfolio Segment totals across Sanctioned, Fees Deducted, Net Disbursed, Collected, and Outstanding.',
    columns: [
      { key: 'branch_name', label: 'Branch' },
      { key: 'portfolio_segment', label: 'Portfolio Segment' },
      { key: 'loans_count', label: 'Loans' },
      { key: 'principal_disbursed', label: 'Sanctioned Principal', money: true },
      { key: 'fees_collected', label: 'Fees Deducted', money: true },
      { key: 'net_disbursed', label: 'Net Disbursed', money: true },
      { key: 'principal_collected', label: 'Prin. Collected', money: true },
      { key: 'interest_collected', label: 'Int. Collected', money: true },
      { key: 'savings_collected', label: 'Savings', money: true },
      { key: 'penalty_collected', label: 'Penalty', money: true },
      { key: 'total_collected', label: 'Total Collected', money: true },
      { key: 'principal_outstanding', label: 'Prin. Out.', money: true },
      { key: 'interest_outstanding', label: 'Int. Out.', money: true },
      { key: 'total_outstanding', label: 'Total Outstanding', money: true }
    ]
  },
  doc_reports: {
    label: 'Doc Reports',
    description: 'Group & Individual Loan Document, Processing, Insurance & Charge Deductions reconciling Sanctioned Principal to Net Disbursed.',
    columns: [
      { key: 'loan_no', label: 'Loan #' },
      { key: 'loan_category', label: 'Loan Type' },
      { key: 'loan_date', label: 'Loan Date' },
      { key: 'customer_name', label: 'Customer' },
      { key: 'group_name', label: 'Group' },
      { key: 'branch_name', label: 'Branch' },
      { key: 'scheme_name', label: 'Scheme' },
      { key: 'principal_amount', label: 'Sanctioned Amount', money: true },
      { key: 'processing_fee', label: 'Proc. Fee', money: true },
      { key: 'insurance_fee', label: 'Ins. Fee', money: true },
      { key: 'extra_doc_fee', label: 'Extra Doc Charges', money: true },
      { key: 'total_fees_collected', label: 'Total Fees', money: true },
      { key: 'net_disbursement', label: 'Net Disbursed', money: true },
      { key: 'loan_status', label: 'Status' }
    ]
  },
  branch_wise: {
    label: 'Branch-wise Summary',
    description: 'Branch-level disbursement volume, outstanding book, and cumulative recoveries.',
    columns: [
      { key: 'branch_code', label: 'Code' },
      { key: 'branch_name', label: 'Branch' },
      { key: 'total_loans', label: 'Loans' },
      { key: 'total_disbursed', label: 'Disbursed', money: true },
      { key: 'total_outstanding', label: 'Outstanding', money: true },
      { key: 'total_collected', label: 'Collected', money: true }
    ]
  },
  staff_wise: {
    label: 'Staff-wise Collection',
    description: 'Field officer and collection agent recovery performance by receipt count and amount.',
    columns: [
      { key: 'employee_code', label: 'Emp Code' },
      { key: 'full_name', label: 'Staff Name' },
      { key: 'role_name', label: 'Role' },
      { key: 'receipts_count', label: 'Receipts' },
      { key: 'total_collected', label: 'Total Collected', money: true }
    ]
  }
};

const FREQ_TABS = [
  { key: 'ALL', label: 'All Types' },
  { key: 'DAILY', label: 'Daily' },
  { key: 'WEEKLY', label: 'Weekly' },
  { key: 'BIWEEKLY', label: 'Bi-Weekly' },
  { key: 'MONTHLY', label: 'Monthly' },
  { key: 'MONTHLY_REDUCING', label: 'Monthly Interest (Flat)' }
];

export default function ReportsPage({ subView = 'demand_vs_collection', settings, navContext, syncTick = 0 }) {
  const financeType = getFinanceType(settings);
  const enabledIndTypes = useMemo(() => getEnabledIndividualCollectionTypes(settings), [settings]);
  const freqTabs = useMemo(() => {
    const allowedSet = new Set(enabledIndTypes.map((t) => t.key));
    return FREQ_TABS.filter((ft) => ft.key === 'ALL' || financeType === 'GROUP' || allowedSet.has(ft.key));
  }, [enabledIndTypes, financeType]);

  const activeKey = (navContext?.reportType && REPORT_DEFS[navContext.reportType])
    ? navContext.reportType
    : (REPORT_DEFS[subView] ? subView : 'demand_vs_collection');

  const [branches, setBranches] = useState([]);
  const [groups, setGroups] = useState([]);
  const [locations, setLocations] = useState([]);
  const [companyProfile, setCompanyProfile] = useState({});

  const [branchId, setBranchId] = useState('');
  const [groupId, setGroupId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [loanCategory, setLoanCategory] = useState(
    financeType === 'GROUP' ? 'GROUP' : financeType === 'INDIVIDUAL' ? 'INDIVIDUAL' : ''
  );
  const [frequency, setFrequency] = useState('ALL');
  const [collectionDay, setCollectionDay] = useState('');
  const [nextCollectionDate, setNextCollectionDate] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [q, setQ] = useState('');

  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [expandedGroupIds, setExpandedGroupIds] = useState({});
  const [demandSheetOpen, setDemandSheetOpen] = useState(false);
  const [demandSheetGroupId, setDemandSheetGroupId] = useState('');
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([
      apiFetch('/master/branches'),
      apiFetch('/master/groups'),
      apiFetch('/master/locations'),
      apiFetch('/settings')
    ])
      .then(([brs, grps, locs, settings]) => {
        setBranches(Array.isArray(brs) ? brs : []);
        setGroups(Array.isArray(grps) ? grps : []);
        setLocations(Array.isArray(locs) ? locs : []);
        if (settings?.company_profile) {
          setCompanyProfile(settings.company_profile);
        }
      })
      .catch(() => {});
  }, []);

  async function loadReport(targetType = activeKey, overrideParams = {}) {
    setLoading(true);
    try {
      setError('');
      const effCat = overrideParams.loanCategory ?? (financeType === 'GROUP' ? 'GROUP' : financeType === 'INDIVIDUAL' ? 'INDIVIDUAL' : loanCategory);
      const params = new URLSearchParams({
        branchId: overrideParams.branchId ?? branchId,
        groupId: overrideParams.groupId ?? groupId,
        locationId: overrideParams.locationId ?? locationId,
        loanCategory: effCat,
        frequency: overrideParams.frequency ?? frequency,
        collectionDay: overrideParams.collectionDay ?? collectionDay,
        nextCollectionDate: overrideParams.nextCollectionDate ?? nextCollectionDate,
        from: overrideParams.from ?? from,
        to: overrideParams.to ?? to
      });
      const data = await apiFetch(`/reports/${targetType}?${params.toString()}`);
      setRows(Array.isArray(data) ? data : []);
      setPage(1);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setRows([]);
    setExpandedGroupIds({});
    loadReport(activeKey);
  }, [activeKey, branchId, groupId, locationId, loanCategory, frequency, collectionDay, nextCollectionDate, financeType, syncTick]);

  useEffect(() => {
    const onChanged = () => loadReport(activeKey);
    window.addEventListener('micro360:data-changed', onChanged);
    return () => window.removeEventListener('micro360:data-changed', onChanged);
  }, [activeKey, branchId, groupId, locationId, loanCategory, frequency, collectionDay, nextCollectionDate, financeType]);

  const def = REPORT_DEFS[activeKey] || REPORT_DEFS.demand_vs_collection;

  const filteredRows = useMemo(() => {
    const kw = q.trim().toLowerCase();
    return (Array.isArray(rows) ? rows : []).filter((r) => {
      if (financeType === 'GROUP' && r.loan_category === 'INDIVIDUAL') return false;
      if (financeType === 'INDIVIDUAL' && r.loan_category === 'GROUP') return false;
      if (!kw) return true;
      const topMatch = Object.values(r || {}).some((val) => {
        if (val === null || val === undefined || typeof val === 'object') return false;
        return String(val).toLowerCase().includes(kw);
      });
      if (topMatch) return true;
      if (Array.isArray(r.members)) {
        return r.members.some((m) =>
          [m.customer_code, m.customer_name, m.loan_no, m.customer_mobile]
            .some((v) => String(v || '').toLowerCase().includes(kw))
        );
      }
      return false;
    });
  }, [rows, q, financeType]);

  const paged = filteredRows.slice((page - 1) * 12, page * 12);

  const visibleGroups = useMemo(
    () => (branchId ? groups.filter((g) => String(g.branch_id) === String(branchId)) : groups),
    [groups, branchId]
  );

  const visibleLocations = useMemo(
    () => (branchId ? locations.filter((l) => String(l.branch_id) === String(branchId)) : locations),
    [locations, branchId]
  );

  const showFreqTabs = ['individual_loan', 'bill_reports', 'principal_outstanding', 'interest_outstanding', 'doc_reports'].includes(activeKey);
  const showGroupFilter = ['demand_vs_collection', 'bill_reports', 'principal_outstanding', 'interest_outstanding', 'doc_reports'].includes(activeKey);

  const demandTotals = useMemo(() => {
    if (activeKey !== 'demand_vs_collection') return null;
    return filteredRows.reduce(
      (acc, r) => ({
        members: acc.members + Number(r.total_members || 0),
        principal: round2(acc.principal + Number(r.principal_demand || 0)),
        interest: round2(acc.interest + Number(r.interest_demand || 0)),
        savings: round2(acc.savings + Number(r.savings_demand || 0)),
        demand: round2(acc.demand + Number(r.total_demand || 0)),
        penalty: round2(acc.penalty + Number(r.penalty_demand || 0)),
        collected: round2(acc.collected + Number(r.total_collected || 0)),
        balance: round2(acc.balance + Number(r.balance_due || 0))
      }),
      { members: 0, principal: 0, interest: 0, savings: 0, demand: 0, penalty: 0, collected: 0, balance: 0 }
    );
  }, [activeKey, filteredRows]);

  const tableTotals = useMemo(() => {
    if (activeKey === 'demand_vs_collection' || filteredRows.length === 0) return null;
    const sums = {};
    def.columns.forEach((col) => {
      if (col.money) {
        sums[col.key] = round2(filteredRows.reduce((acc, r) => acc + Number(r[col.key] || 0), 0));
      }
    });
    return Object.keys(sums).length > 0 ? sums : null;
  }, [activeKey, def.columns, filteredRows]);

  function toggleGroupExpand(gId) {
    setExpandedGroupIds((prev) => ({ ...prev, [gId]: !prev[gId] }));
  }

  function expandAllGroups() {
    const next = {};
    rows.forEach((r) => {
      if (r.group_id) next[r.group_id] = true;
    });
    setExpandedGroupIds(next);
  }

  function handlePrintDemandSheet(targetGroupId = '') {
    setDemandSheetGroupId(targetGroupId ? String(targetGroupId) : '');
    setDemandSheetOpen(true);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-sm shadow-blue-600/20 shrink-0">
            <BarChart3 className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">{def.label}</h1>
            <p className="text-sm text-slate-500">{def.description}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {activeKey === 'demand_vs_collection' && (
            <button
              type="button"
              onClick={() => handlePrintDemandSheet(groupId || '')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-xl hover:bg-indigo-700 shadow-xs transition-colors"
            >
              <Printer className="w-4 h-4" /> Print Demand Sheet
            </button>
          )}
          <button
            type="button"
            onClick={() => exportToCsv(`Micro360_${activeKey}`, def.columns, filteredRows)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 transition-colors"
          >
            <Download className="w-4 h-4" /> CSV
          </button>
          <button
            type="button"
            onClick={() => exportToExcel(`Micro360_${activeKey}`, def.label, def.columns, filteredRows)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl hover:bg-emerald-100 transition-colors"
          >
            <FileSpreadsheet className="w-4 h-4" /> Excel
          </button>
          <button
            type="button"
            onClick={() => exportToPdf(`Micro360_${activeKey}`, def.label, def.columns, filteredRows)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-xl hover:bg-blue-100 transition-colors"
          >
            <FileText className="w-4 h-4" /> PDF
          </button>
          <button
            type="button"
            onClick={() => {
              if (activeKey === 'demand_vs_collection') {
                if (demandSheetOpen) printElements(document.querySelectorAll('.a4-demand-page'), { pageSize: 'A4 landscape', title: 'Demand Report' });
                else handlePrintDemandSheet(groupId || '');
              } else {
                printElement('.reports-table-print', { title: def.label });
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 transition-colors"
          >
            <Printer className="w-4 h-4" /> Print
          </button>
        </div>
      </div>

      {/* Collection Type Tabs */}
      {showFreqTabs && (
        <div className="flex flex-wrap items-center gap-2 no-print">
          {freqTabs.map((ft) => (
            <button
              key={ft.key}
              type="button"
              onClick={() => setFrequency(ft.key)}
              className={`px-4 py-2 text-sm font-semibold rounded-xl border transition-all ${
                frequency === ft.key
                  ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white border-transparent shadow-sm'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {ft.label}
            </button>
          ))}
        </div>
      )}

      <AlertBanner type="error" message={error} onDismiss={() => setError('')} />

      <div className={`reports-table-print bg-white border border-slate-200/90 rounded-2xl shadow-xs overflow-hidden ${activeKey === 'demand_vs_collection' ? 'no-print' : ''}`}>
        {/* Filters Bar */}
        <div className="p-4 border-b border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end no-print bg-slate-50/40">
          <div className="lg:col-span-2">
            <label className="block text-xs font-semibold text-slate-600 mb-1">Instant Search</label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={q}
                onChange={(e) => { setQ(e.target.value); setPage(1); }}
                placeholder="Search loan #, customer, group, branch, receipt..."
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Branch Filter</label>
            <select
              value={branchId}
              onChange={(e) => {
                setBranchId(e.target.value);
                setGroupId('');
                setLocationId('');
              }}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              <option value="">All Branches</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.branch_name}</option>)}
            </select>
          </div>

          {['doc_reports', 'bill_reports', 'loan', 'total_amount_reports'].includes(activeKey) && financeType === 'BOTH' && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Loan Type</label>
              <select
                value={loanCategory}
                onChange={(e) => setLoanCategory(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              >
                <option value="">All (Group &amp; Individual)</option>
                <option value="GROUP">Group Loan</option>
                <option value="INDIVIDUAL">Individual Loan</option>
              </select>
            </div>
          )}

          {showGroupFilter && financeType !== 'INDIVIDUAL' && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Group Filter</label>
              <select
                value={groupId}
                onChange={(e) => setGroupId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              >
                <option value="">All Groups</option>
                {visibleGroups.map((g) => (
                  <option key={g.id} value={g.id}>{g.group_name} ({g.group_code})</option>
                ))}
              </select>
            </div>
          )}

          {activeKey === 'individual_loan' && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Area / Location Filter</label>
              <select
                value={locationId}
                onChange={(e) => setLocationId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              >
                <option value="">All Areas / Locations</option>
                {visibleLocations.map((loc) => (
                  <option key={loc.id} value={loc.id}>{loc.location_name}</option>
                ))}
              </select>
            </div>
          )}

          {activeKey === 'demand_vs_collection' && (
            <>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Collection Day</label>
                <select
                  value={collectionDay}
                  onChange={(e) => setCollectionDay(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                >
                  <option value="">All Days</option>
                  {['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'Every Day'].map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Next Collection Date</label>
                <input
                  type="date"
                  value={nextCollectionDate}
                  onChange={(e) => setNextCollectionDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white font-mono-num focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
            </>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">From Date</label>
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white font-mono-num focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">To Date</label>
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white font-mono-num focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => loadReport(activeKey)}
              className="flex-1 px-4 py-2 text-sm font-semibold text-white bg-gradient-to-r from-blue-600 to-indigo-600 rounded-xl hover:from-blue-700 hover:to-indigo-700 shadow-xs transition-all"
            >
              Apply Filters
            </button>
            <span className="text-xs font-medium text-slate-500 whitespace-nowrap font-mono-num">
              {filteredRows.length} row(s)
            </span>
          </div>
        </div>

        {/* Demand Report: Group-Wise Summary + Clickable Person-Wise Member Breakdown */}
        {activeKey === 'demand_vs_collection' ? (
          <div className="overflow-x-auto">
            <div className="px-4 py-2.5 bg-blue-50/60 border-b border-blue-100 flex flex-wrap items-center justify-between gap-2 text-xs text-blue-800 no-print">
              <span className="flex items-center gap-1.5 font-medium">
                <Users className="w-4 h-4 text-blue-600" />
                Click any Group row below to expand its Person-Wise (Member-Wise) Demand Details.
              </span>
              <button
                type="button"
                onClick={() => {
                  const anyExpanded = Object.values(expandedGroupIds).some(Boolean);
                  if (anyExpanded) setExpandedGroupIds({});
                  else expandAllGroups();
                }}
                className="font-semibold text-blue-700 hover:underline"
              >
                {Object.values(expandedGroupIds).some(Boolean) ? 'Collapse All Groups' : 'Expand All Members'}
              </button>
            </div>

            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-xs">
                <tr>
                  <th className="py-3 px-3 w-8"></th>
                  <th className="py-3 px-3 font-semibold">Group & Center</th>
                  <th className="py-3 px-3 font-semibold">Schedule</th>
                  <th className="py-3 px-3 font-semibold">Branch / Staff</th>
                  <th className="py-3 px-3 font-semibold text-right">Members</th>
                  <th className="py-3 px-3 font-semibold text-right">Principal</th>
                  <th className="py-3 px-3 font-semibold text-right">Interest</th>
                  <th className="py-3 px-3 font-semibold text-right">Savings</th>
                  <th className="py-3 px-3 font-semibold text-right">Total Demand</th>
                  <th className="py-3 px-3 font-semibold text-right">Penalty</th>
                  <th className="py-3 px-3 font-semibold text-right">Collected</th>
                  <th className="py-3 px-3 font-semibold text-right">Balance Due</th>
                  <th className="py-3 px-3 font-semibold text-right">Eff %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading && paged.length === 0 ? (
                  <tr>
                    <td colSpan={13} className="py-10 text-center text-slate-500">
                      Loading group demand records...
                    </td>
                  </tr>
                ) : paged.length === 0 ? (
                  <tr>
                    <td colSpan={13} className="py-10 text-center text-slate-400">
                      No group demand records found for the selected filters.
                    </td>
                  </tr>
                ) : (
                  paged.map((row, idx) => {
                    const rowKey = row.group_id ?? row.group_code ?? idx;
                    const isExpanded = Boolean(row.group_id && expandedGroupIds[row.group_id]);
                    const members = row.members || [];
                    return (
                      <React.Fragment key={`demand-grp-${rowKey}-${idx}`}>
                        <tr
                          onClick={() => row.group_id && toggleGroupExpand(row.group_id)}
                          className={`cursor-pointer transition-colors ${
                            isExpanded ? 'bg-indigo-50/60' : 'hover:bg-blue-50/40'
                          }`}
                        >
                          <td className="py-3 px-3 text-slate-500">
                            {isExpanded ? <ChevronDown className="w-4 h-4 text-indigo-600" /> : <ChevronRight className="w-4 h-4" />}
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-bold text-slate-900">{row.group_name}</div>
                            <div className="text-xs text-slate-500 font-mono-num">{row.group_code} · {row.location_name || '-'}</div>
                          </td>
                          <td className="py-3 px-3 text-xs">
                            <div className="font-semibold text-slate-700">{row.collection_type}</div>
                            <div className="text-slate-500">{row.collection_day}</div>
                            {(row.next_collection_date || nextCollectionDate) && (
                              <div className="text-[11px] font-mono-num font-semibold text-indigo-700 mt-0.5">
                                {row.collection_date_shifted ? `Collect ${row.scheduled_collection_date} · Original due ${row.next_collection_date}` : `Next Due: ${nextCollectionDate || row.next_collection_date}`}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 text-xs">
                            <div className="font-medium text-slate-800">{row.branch_name}</div>
                            <div className="text-slate-500">{row.staff_name}</div>
                          </td>
                          <td className="py-3 px-3 text-right font-mono-num font-semibold text-slate-800">{row.total_members}</td>
                          <td className="py-3 px-3 text-right font-mono-num text-slate-700">{formatINR(row.principal_demand)}</td>
                          <td className="py-3 px-3 text-right font-mono-num text-slate-700">{formatINR(row.interest_demand)}</td>
                          <td className="py-3 px-3 text-right font-mono-num text-slate-700">{formatINR(row.savings_demand)}</td>
                          <td className="py-3 px-3 text-right font-mono-num font-bold text-slate-900">{formatINR(row.total_demand)}</td>
                          <td className="py-3 px-3 text-right font-mono-num font-semibold text-amber-700">{formatINR(row.penalty_demand || 0)}</td>
                          <td className="py-3 px-3 text-right font-mono-num font-bold text-emerald-700">{formatINR(row.total_collected)}</td>
                          <td className="py-3 px-3 text-right font-mono-num font-bold text-rose-600">{formatINR(row.balance_due)}</td>
                          <td className="py-3 px-3 text-right font-mono-num font-bold text-indigo-700">{row.collection_efficiency_pct}%</td>
                        </tr>

                        {isExpanded && (
                          <tr>
                            <td colSpan={13} className="bg-slate-50/80 px-6 py-4 border-y border-indigo-100">
                              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                                <div className="px-4 py-2.5 bg-indigo-50/70 border-b border-indigo-100 flex flex-wrap items-center justify-between gap-2">
                                  <div className="text-xs font-bold text-indigo-900">
                                    Person-Wise Demand Details — {row.group_name} ({row.group_code})
                                  </div>
                                  <div className="flex items-center gap-3">
                                    <span className="text-xs text-indigo-700 font-mono-num">
                                      {members.length} Active Disbursed Loan(s)
                                    </span>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handlePrintDemandSheet(row.group_id);
                                      }}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 bg-white border border-indigo-200 rounded-lg hover:bg-indigo-100"
                                    >
                                      <Printer className="w-3.5 h-3.5" /> Official Demand Sheet
                                    </button>
                                  </div>
                                </div>
                                {members.length === 0 ? (
                                  <div className="p-4 text-center text-xs text-slate-400">
                                    No member loans with installments in the selected date range.
                                  </div>
                                ) : (
                                  <table className="w-full text-left text-xs">
                                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                                      <tr>
                                        <th className="py-2 px-3">Member</th>
                                        <th className="py-2 px-3">Loan #</th>
                                        <th className="py-2 px-3">Due Window</th>
                                        <th className="py-2 px-3 text-right">Inst.</th>
                                        <th className="py-2 px-3 text-right">Principal</th>
                                        <th className="py-2 px-3 text-right">Interest</th>
                                        <th className="py-2 px-3 text-right">Savings</th>
                                        <th className="py-2 px-3 text-right">Total Demand</th>
                                          <th className="py-2 px-3 text-right">Penalty</th>
                                        <th className="py-2 px-3 text-right">Collected</th>
                                        <th className="py-2 px-3 text-right">Balance Due</th>
                                        <th className="py-2 px-3">Status</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {members.map((m, mIdx) => (
                                        <tr key={`member-${m.loan_id ?? m.loan_no ?? 'row'}-${mIdx}`} className="hover:bg-slate-50">
                                          <td className="py-2 px-3">
                                            <div className="font-semibold text-slate-900">{m.customer_name}</div>
                                            <div className="text-[11px] font-mono-num text-slate-500">{m.customer_code} · {m.customer_mobile}</div>
                                          </td>
                                          <td className="py-2 px-3 font-mono-num font-semibold text-indigo-700">{m.loan_no}</td>
                                          <td className="py-2 px-3 font-mono-num text-slate-600">
                                            {m.collection_date_shifted ? `Collect ${m.scheduled_collection_date} · Original due ${m.first_due_in_range}` : `${m.first_due_in_range} → ${m.last_due_in_range}`}
                                          </td>
                                          <td className="py-2 px-3 text-right font-mono-num">{m.installments_count}</td>
                                          <td className="py-2 px-3 text-right font-mono-num">{formatINR(m.principal_demand)}</td>
                                          <td className="py-2 px-3 text-right font-mono-num">{formatINR(m.interest_demand)}</td>
                                          <td className="py-2 px-3 text-right font-mono-num">{formatINR(m.savings_demand)}</td>
                                          <td className="py-2 px-3 text-right font-mono-num font-bold text-slate-900">{formatINR(m.total_demand)}</td>
                                          <td className="py-2 px-3 text-right font-mono-num font-semibold text-amber-700">{formatINR(m.penalty_demand || 0)}</td>
                                          <td className="py-2 px-3 text-right font-mono-num font-bold text-emerald-700">{formatINR(m.collected_amount)}</td>
                                          <td className="py-2 px-3 text-right font-mono-num font-bold text-rose-600">{formatINR(m.balance_due)}</td>
                                          <td className="py-2 px-3"><StatusBadge status={m.loan_status} /></td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
              {demandTotals && rows.length > 0 && (
                <tfoot className="bg-slate-100/90 border-t-2 border-slate-300 font-bold text-slate-900">
                  <tr>
                    <td colSpan={4} className="py-3 px-3 text-right uppercase text-xs tracking-wider text-slate-600">
                      Grand Total ({rows.length} Groups)
                    </td>
                    <td className="py-3 px-3 text-right font-mono-num">{demandTotals.members}</td>
                    <td className="py-3 px-3 text-right font-mono-num">{formatINR(demandTotals.principal)}</td>
                    <td className="py-3 px-3 text-right font-mono-num">{formatINR(demandTotals.interest)}</td>
                    <td className="py-3 px-3 text-right font-mono-num">{formatINR(demandTotals.savings)}</td>
                    <td className="py-3 px-3 text-right font-mono-num">{formatINR(demandTotals.demand)}</td>
                    <td className="py-3 px-3 text-right font-mono-num font-semibold text-amber-700">{formatINR(demandTotals.penalty)}</td>
                    <td className="py-3 px-3 text-right font-mono-num text-emerald-700">{formatINR(demandTotals.collected)}</td>
                    <td className="py-3 px-3 text-right font-mono-num text-rose-600">{formatINR(demandTotals.balance)}</td>
                    <td className="py-3 px-3 text-right font-mono-num text-indigo-700">
                      {demandTotals.demand > 0 ? `${round2((demandTotals.collected * 100) / demandTotals.demand)}%` : '0%'}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-xs">
                <tr>
                  {def.columns.map((c) => (
                    <th key={c.key} className={`py-3.5 px-4 font-semibold ${c.money ? 'text-right' : ''}`}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading && paged.length === 0 ? (
                  <tr>
                    <td colSpan={def.columns.length} className="py-10 text-center text-slate-500">
                      Loading "{def.label}"...
                    </td>
                  </tr>
                ) : paged.length === 0 ? (
                  <tr>
                    <td colSpan={def.columns.length} className="py-10 text-center text-slate-400">
                      No records available for "{def.label}".
                    </td>
                  </tr>
                ) : (
                  paged.map((row, idx) => (
                    <tr key={`${activeKey}-${row.id ?? row.receipt_no ?? row.voucher_no ?? row.loan_id ?? row.loan_no ?? row.branch_code ?? row.employee_code ?? 'row'}-${idx}`} className="hover:bg-blue-50/30 transition-colors">
                      {def.columns.map((c) => (
                        <td key={c.key} className={`py-3 px-4 ${c.money ? 'text-right font-mono-num font-semibold text-slate-900' : 'text-slate-700'}`}>
                          {c.money
                            ? formatINR(row[c.key])
                            : (c.key === 'loan_status' || c.key === 'installment_frequency')
                            ? <StatusBadge status={row[c.key]} />
                            : String(row[c.key] ?? '-')}
                        </td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
              {tableTotals && rows.length > 0 && (
                <tfoot className="bg-slate-100/90 border-t-2 border-slate-300 font-bold text-slate-900">
                  <tr>
                    {def.columns.map((c, cIdx) => (
                      <td key={c.key} className={`py-3 px-4 font-mono-num ${c.money ? 'text-right' : 'text-left text-xs uppercase tracking-wider text-slate-600'}`}>
                        {c.money
                          ? formatINR(tableTotals[c.key])
                          : cIdx === 0
                          ? `Total (${rows.length})`
                          : ''}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
        <Pagination page={page} pageSize={12} total={filteredRows.length} onPageChange={setPage} />
      </div>

      {/* Print-only Official Demand Sheet fallback when triggered via regular Print / Ctrl+P */}
      {activeKey === 'demand_vs_collection' && !demandSheetOpen && (
        <div className="hidden print-only">
          <OfficialDemandSheetDocument
            groups={filteredRows}
            company={companyProfile}
            design={settings?.demand_sheet_design}
            fromDate={from}
            toDate={to}
            nextCollectionDate={nextCollectionDate}
            collectionDay={collectionDay}
          />
        </div>
      )}

      {/* Interactive A4 Preview + Print Modal for Official Demand Sheet */}
      {activeKey === 'demand_vs_collection' && (
        <OfficialDemandSheetModal
          key={`demand-modal-${demandSheetGroupId || 'all'}-${demandSheetOpen ? '1' : '0'}`}
          open={demandSheetOpen}
          onClose={() => setDemandSheetOpen(false)}
          groups={filteredRows}
          initialGroupId={demandSheetGroupId}
          company={companyProfile}
          design={settings?.demand_sheet_design}
          fromDate={from}
          toDate={to}
          nextCollectionDate={nextCollectionDate}
          collectionDay={collectionDay}
        />
      )}
    </div>
  );
}
