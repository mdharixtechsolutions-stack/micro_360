import React, { useEffect, useState } from 'react';
import {
  CheckSquare, CheckCircle2, XCircle, Eye, UsersRound, UserCheck, Coins,
  ShieldAlert, RefreshCw
} from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { formatINR } from '../domain/loanMath.js';
import { approveItem } from '../domain/erpActions.js';
import { getFinanceType } from '../domain/settingsConfig.js';
import { useLanguage } from '../utils/i18n.js';
import { AlertBanner, Modal, StatusBadge } from '../components/UiPrimitives.jsx';

const TABS = [
  { key: 'group_loan', labelKey: 'menu.approvals.group_loan', fallback: 'Group Loan Approval', icon: UsersRound },
  { key: 'individual_loan', labelKey: 'menu.approvals.individual_loan', fallback: 'Individual Loan Approval', icon: UserCheck },
  { key: 'collections', labelKey: 'menu.approvals.collections', fallback: 'Collections Approval', icon: Coins },
  { key: 'waivers', labelKey: 'menu.approvals.waivers', fallback: 'Penalty Waiver Approval', icon: ShieldAlert }
];

export default function ApprovalPage({
  subView = 'group_loan',
  user,
  settings,
  activeBranchId = '',
  onApprovalAction
}) {
  const { t } = useLanguage();
  const financeType = getFinanceType(settings);
  const visibleTabs = TABS.filter((tab) => {
    if (financeType === 'GROUP' && tab.key === 'individual_loan') return false;
    if (financeType === 'INDIVIDUAL' && tab.key === 'group_loan') return false;
    return true;
  });
  const [activeTab, setActiveTab] = useState(
    visibleTabs.some((tb) => tb.key === subView) ? subView : (visibleTabs[0]?.key || 'collections')
  );
  const [summary, setSummary] = useState({
    canApprove: false,
    counts: { groupLoans: 0, individualLoans: 0, collections: 0, waivers: 0, total: 0 },
    groupLoans: [],
    individualLoans: [],
    collections: [],
    waivers: [],
    recentLoanDecisions: [],
    recentCollectionDecisions: []
  });
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState({ type: 'error', message: '' });

  // View Details Modal
  const [viewingLoan, setViewingLoan] = useState(null);
  const [viewInstallments, setViewInstallments] = useState([]);
  const [viewingCollection, setViewingCollection] = useState(null);

  // Decision Modal (Approve / Reject)
  const [decisionTarget, setDecisionTarget] = useState(null); // { kind: 'LOAN'|'COLLECTION', decision: 'APPROVED'|'REJECTED', item }
  const [decisionRemarks, setDecisionRemarks] = useState('');
  const [disbursementMode, setDisbursementMode] = useState('CASH');
  const [disbursementDate, setDisbursementDate] = useState(new Date().toISOString().slice(0, 10));
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (subView && visibleTabs.some((tab) => tab.key === subView)) {
      setActiveTab(subView);
    } else if (!visibleTabs.some((tab) => tab.key === activeTab) && visibleTabs.length > 0) {
      setActiveTab(visibleTabs[0].key);
    }
  }, [subView, financeType]);

  async function loadSummary() {
    setLoading(true);
    try {
      const qs = activeBranchId ? `?branchId=${encodeURIComponent(activeBranchId)}` : '';
      const data = await apiFetch(`/approvals/summary${qs}`);
      setSummary(data);
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadSummary();
  }, [activeBranchId]);

  const roleCode = String(user?.role_code || '').toUpperCase();
  const canApprove = Boolean(summary?.canApprove ?? ['SUPER_ADMIN', 'MANAGER'].includes(roleCode));

  async function openViewLoan(loan) {
    setViewingLoan(loan);
    setViewInstallments([]);
    try {
      const inst = await apiFetch(`/loans/${loan.id}/installments`);
      setViewInstallments(inst);
    } catch (_) {
      setViewInstallments([]);
    }
  }

  function openDecisionModal(kind, decision, item) {
    setDecisionTarget({ kind, decision, item });
    setDecisionRemarks('');
    setDisbursementMode(item.disbursement_mode || 'CASH');
    setDisbursementDate(new Date().toISOString().slice(0, 10));
  }

  async function submitDecision(e) {
    e.preventDefault();
    if (!decisionTarget || !canApprove) return;
    setSubmitting(true);
    try {
      const { kind, decision, item } = decisionTarget;
      await approveItem({
        kind,
        itemId: item.id,
        decision,
        disbursementMode,
        disbursementDate,
        remarks: decisionRemarks,
        onDataChanged: async () => {
          await loadSummary();
          onApprovalAction?.();
        }
      });

      const itemCode = kind === 'LOAN' ? item.loan_no : kind === 'WAIVER' ? item.waiver_code : item.receipt_no;
      setBanner({
        type: 'success',
        message: `${itemCode} has been ${decision === 'APPROVED' ? 'approved' : 'rejected'} successfully.`
      });
      setDecisionTarget(null);
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSubmitting(false);
    }
  }

  const loanRows = activeTab === 'group_loan' ? (summary.groupLoans || []) : (summary.individualLoans || []);
  const collectionRows = (summary.collections || []).filter((c) => {
    if (financeType === 'GROUP') return c.loan_category === 'GROUP';
    if (financeType === 'INDIVIDUAL') return c.loan_category === 'INDIVIDUAL';
    return true;
  });
  const waiverRows = (summary.waivers || []).filter((w) => {
    if (financeType === 'GROUP') return w.loan_category === 'GROUP';
    if (financeType === 'INDIVIDUAL') return w.loan_category === 'INDIVIDUAL';
    return true;
  });

  const getTabCount = (key) => {
    if (key === 'group_loan') return summary.counts?.groupLoans || 0;
    if (key === 'individual_loan') return summary.counts?.individualLoans || 0;
    if (key === 'waivers') return waiverRows.length;
    return collectionRows.length;
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white flex items-center justify-center shadow-sm shadow-indigo-600/20 shrink-0">
            <CheckSquare className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">{t('menu.approvals', 'Approval Center')}</h1>
            <p className="text-sm text-slate-500">
              Review, verify, and authorize pending Group Loans, Individual Loans, and EMI Collections.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={loadSummary}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 transition-colors"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {/* RBAC Guard Banner for Non-Supervisors */}
      {!canApprove && (
        <div className="px-4 py-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-3 text-sm">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold">Read-Only View — Supervisor Authorization Required</div>
            <div className="text-xs text-amber-800 mt-0.5">
              Your current role ({user?.role_name || roleCode}) can inspect pending submissions, but only <strong>Super Admin</strong> and <strong>Manager</strong> roles can Approve or Reject loans and collections.
            </div>
          </div>
        </div>
      )}

      <AlertBanner type={banner.type} message={banner.message} onDismiss={() => setBanner({ type: 'error', message: '' })} />

      {/* Category Tabs */}
      <div className="flex flex-wrap gap-2">
        {visibleTabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          const cnt = getTabCount(tab.key);
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-xl border transition-all ${
                active
                  ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white border-transparent shadow-sm shadow-blue-600/20'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{t(tab.labelKey, tab.fallback)}</span>
              <span
                className={`px-2 py-0.5 text-xs font-bold rounded-md font-mono-num ${
                  active ? 'bg-white/20 text-white' : cnt > 0 ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {cnt}
              </span>
            </button>
          );
        })}
      </div>

      {/* Pending Queue Table */}
      <div className="bg-white border border-slate-200/90 rounded-2xl shadow-xs overflow-hidden">
        {(activeTab === 'group_loan' || activeTab === 'individual_loan') ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-xs">
                <tr>
                  <th className="py-3.5 px-4 font-semibold">Loan No & Date</th>
                  <th className="py-3.5 px-4 font-semibold">Borrower</th>
                  <th className="py-3.5 px-4 font-semibold">{activeTab === 'group_loan' ? 'Group & Branch' : 'Location & Branch'}</th>
                  <th className="py-3.5 px-4 font-semibold">Scheme & Terms</th>
                  <th className="py-3.5 px-4 font-semibold text-right">Principal</th>
                  <th className="py-3.5 px-4 font-semibold text-right">EMI</th>
                  <th className="py-3.5 px-4 font-semibold">Submitted By</th>
                  <th className="py-3.5 px-4 font-semibold">Status</th>
                  <th className="py-3.5 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loanRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-12 text-center text-slate-400">
                      No pending {activeTab === 'group_loan' ? 'Group Loan' : 'Individual Loan'} requests awaiting approval.
                    </td>
                  </tr>
                ) : (
                  loanRows.map((row) => (
                    <tr key={row.id} className="hover:bg-blue-50/30 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="font-mono-num font-bold text-indigo-700">{row.loan_no}</div>
                        <div className="text-xs text-slate-500 font-mono-num">{row.loan_date}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900">{row.customer_name}</div>
                        <div className="text-xs text-slate-500 font-mono-num">{row.customer_code} · {row.customer_mobile}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-medium text-slate-800">
                          {activeTab === 'group_loan' ? (row.group_name || '-') : (row.location_name || '-')}
                        </div>
                        <div className="text-xs text-slate-500">{row.branch_name}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-medium text-slate-800">{row.scheme_name}</div>
                        <div className="text-xs text-slate-500 font-mono-num">
                          {row.interest_rate}% {row.interest_type} · {row.tenure} {row.installment_frequency}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="font-mono-num font-bold text-slate-900">{formatINR(row.principal_amount)}</div>
                        <div className="text-xs text-slate-500 font-mono-num">Net: {formatINR(row.net_disbursement)}</div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num font-semibold text-blue-700">
                        {formatINR(row.installment_amount)}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="text-slate-800 font-medium">{row.created_by_name || row.staff_name || '-'}</div>
                        {row.staff_name && row.staff_name !== row.created_by_name && (
                          <div className="text-xs text-slate-500">Agent: {row.staff_name}</div>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusBadge status={row.approval_status} />
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openViewLoan(row)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                            title="View Application Details"
                          >
                            <Eye className="w-3.5 h-3.5" /> View
                          </button>
                          {canApprove && (
                            <>
                              <button
                                type="button"
                                onClick={() => openDecisionModal('LOAN', 'APPROVED', row)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => openDecisionModal('LOAN', 'REJECTED', row)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg transition-colors"
                              >
                                <XCircle className="w-3.5 h-3.5" /> Reject
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : activeTab === 'collections' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-xs">
                <tr>
                  <th className="py-3.5 px-4 font-semibold">Receipt No & Date</th>
                  <th className="py-3.5 px-4 font-semibold">Customer</th>
                  <th className="py-3.5 px-4 font-semibold">Loan No & Group</th>
                  <th className="py-3.5 px-4 font-semibold">Mode</th>
                  <th className="py-3.5 px-4 font-semibold text-right">Principal / Int / Sav</th>
                  <th className="py-3.5 px-4 font-semibold text-right">Paid Amount</th>
                  <th className="py-3.5 px-4 font-semibold">Collected By</th>
                  <th className="py-3.5 px-4 font-semibold">Status</th>
                  <th className="py-3.5 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {collectionRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-12 text-center text-slate-400">
                      No pending collection receipts awaiting supervisor approval.
                    </td>
                  </tr>
                ) : (
                  collectionRows.map((row) => (
                    <tr key={row.id} className="hover:bg-blue-50/30 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="font-mono-num font-bold text-indigo-700">{row.receipt_no}</div>
                        <div className="text-xs text-slate-500 font-mono-num">{row.collection_date}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900">{row.customer_name}</div>
                        <div className="text-xs text-slate-500 font-mono-num">{row.customer_code} · {row.customer_mobile}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-mono-num font-semibold text-slate-800">{row.loan_no}</div>
                        <div className="text-xs text-slate-500">{row.group_name || row.loan_category} · {row.branch_name}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusBadge status={row.payment_mode} />
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num text-xs text-slate-700">
                        <div>P: {formatINR(row.principal_amount)}</div>
                        <div>I: {formatINR(row.interest_amount)} {Number(row.savings_amount) > 0 ? `· S: ${formatINR(row.savings_amount)}` : ''}</div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num font-bold text-emerald-700 text-base">
                        {formatINR(row.paid_amount)}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-medium text-slate-800">{row.staff_name || '-'}</div>
                        <div className="text-xs text-slate-500 font-mono-num">{row.staff_code || ''}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusBadge status={row.approval_status} />
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setViewingCollection(row)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                          >
                            <Eye className="w-3.5 h-3.5" /> View
                          </button>
                          {canApprove && (
                            <>
                              <button
                                type="button"
                                onClick={() => openDecisionModal('COLLECTION', 'APPROVED', row)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => openDecisionModal('COLLECTION', 'REJECTED', row)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg transition-colors"
                              >
                                <XCircle className="w-3.5 h-3.5" /> Reject
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-xs">
                <tr>
                  <th className="py-3.5 px-4 font-semibold">Waiver Code</th>
                  <th className="py-3.5 px-4 font-semibold">Customer & Loan</th>
                  <th className="py-3.5 px-4 font-semibold">Installment / Branch</th>
                  <th className="py-3.5 px-4 font-semibold text-right">Overdue / Penalty</th>
                  <th className="py-3.5 px-4 font-semibold text-right">Waiver Req</th>
                  <th className="py-3.5 px-4 font-semibold">Reason & Requested By</th>
                  <th className="py-3.5 px-4 font-semibold">Status</th>
                  <th className="py-3.5 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {waiverRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-slate-400">
                      No pending penalty waiver requests awaiting supervisor decision.
                    </td>
                  </tr>
                ) : (
                  waiverRows.map((row) => (
                    <tr key={row.id} className="hover:bg-blue-50/30 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="font-mono-num font-bold text-indigo-700">{row.waiver_code}</div>
                        <div className="text-xs text-slate-500 font-mono-num">{row.created_at?.slice(0, 10) || '-'}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900">{row.customer_name}</div>
                        <div className="text-xs text-slate-500 font-mono-num">{row.loan_no} · {row.customer_mobile}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-medium text-slate-800">
                          {row.installment_no ? `EMI #${row.installment_no}` : 'Loan Overdue'} · {row.due_date || '-'}
                        </div>
                        <div className="text-xs text-slate-500">{row.branch_name}</div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num text-xs text-slate-700">
                        <div>Overdue: {formatINR(row.overdue_amount)}</div>
                        <div className="text-rose-600 font-semibold">Penalty: {formatINR(row.penalty_amount)}</div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num font-bold text-amber-700 text-base">
                        {formatINR(row.waiver_amount)}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="text-slate-800 text-xs max-w-xs">{row.reason}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">By: {row.requested_by_name || '-'}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusBadge status={row.status} />
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        {canApprove ? (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openDecisionModal('WAIVER', 'APPROVED', row)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => openDecisionModal('WAIVER', 'REJECTED', row)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg transition-colors"
                            >
                              <XCircle className="w-3.5 h-3.5" /> Reject
                            </button>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">Supervisor Only</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Recent Approval Decisions Audit Trail */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200/90 rounded-2xl shadow-xs overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-800">Recent Loan Decisions</h2>
            <span className="text-xs text-slate-500 font-mono-num">{(summary.recentLoanDecisions || []).length}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-100 text-slate-500">
                <tr>
                  <th className="py-2.5 px-3">Loan #</th>
                  <th className="py-2.5 px-3">Customer</th>
                  <th className="py-2.5 px-3 text-right">Amount</th>
                  <th className="py-2.5 px-3">Decision</th>
                  <th className="py-2.5 px-3">By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(summary.recentLoanDecisions || []).length === 0 ? (
                  <tr><td colSpan={5} className="py-6 text-center text-slate-400">No loan decisions recorded yet.</td></tr>
                ) : (
                  summary.recentLoanDecisions.map((d) => (
                    <tr key={d.id}>
                      <td className="py-2.5 px-3 font-mono-num font-semibold text-indigo-700">{d.loan_no}</td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-800">{d.customer_name}</div>
                        {d.approval_remarks && <div className="text-[11px] text-slate-500 truncate max-w-[160px]">{d.approval_remarks}</div>}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num font-semibold">{formatINR(d.principal_amount)}</td>
                      <td className="py-2.5 px-3"><StatusBadge status={d.approval_status} /></td>
                      <td className="py-2.5 px-3 text-slate-600">{d.approved_by_name || '-'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border border-slate-200/90 rounded-2xl shadow-xs overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-800">Recent Collection Decisions</h2>
            <span className="text-xs text-slate-500 font-mono-num">{(summary.recentCollectionDecisions || []).length}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-100 text-slate-500">
                <tr>
                  <th className="py-2.5 px-3">Receipt #</th>
                  <th className="py-2.5 px-3">Customer / Loan</th>
                  <th className="py-2.5 px-3 text-right">Paid</th>
                  <th className="py-2.5 px-3">Decision</th>
                  <th className="py-2.5 px-3">By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(summary.recentCollectionDecisions || []).length === 0 ? (
                  <tr><td colSpan={5} className="py-6 text-center text-slate-400">No collection decisions recorded yet.</td></tr>
                ) : (
                  summary.recentCollectionDecisions.map((d) => (
                    <tr key={d.id}>
                      <td className="py-2.5 px-3 font-mono-num font-semibold text-indigo-700">{d.receipt_no}</td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-800">{d.customer_name}</div>
                        <div className="text-[11px] font-mono-num text-slate-500">{d.loan_no}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num font-semibold text-emerald-700">{formatINR(d.paid_amount)}</td>
                      <td className="py-2.5 px-3"><StatusBadge status={d.approval_status} /></td>
                      <td className="py-2.5 px-3 text-slate-600">{d.approved_by_name || '-'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* View Pending Loan Details Modal */}
      <Modal
        open={Boolean(viewingLoan)}
        title={`Loan Review · ${viewingLoan?.loan_no || ''}`}
        subtitle={`${viewingLoan?.customer_name || ''} (${viewingLoan?.customer_code || ''})`}
        onClose={() => setViewingLoan(null)}
        maxWidth="max-w-3xl"
      >
        {viewingLoan && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
              <div>
                <div className="text-xs text-slate-500">Category / Branch</div>
                <div className="font-semibold text-slate-900">{viewingLoan.loan_category} · {viewingLoan.branch_name}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Scheme / Rate</div>
                <div className="font-semibold text-slate-900">{viewingLoan.scheme_name} ({viewingLoan.interest_rate}%)</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Principal / Net</div>
                <div className="font-mono-num font-bold text-slate-900">{formatINR(viewingLoan.principal_amount)} / {formatINR(viewingLoan.net_disbursement)}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">EMI / First Due</div>
                <div className="font-mono-num font-bold text-indigo-700">{formatINR(viewingLoan.installment_amount)} · {viewingLoan.first_due_date || '-'}</div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="space-y-1">
                <div className="font-bold text-slate-700 uppercase tracking-wider text-[11px]">Borrower & KYC</div>
                <div><span className="text-slate-500">Mobile:</span> <span className="font-mono-num font-medium">{viewingLoan.customer_mobile}</span></div>
                <div><span className="text-slate-500">Aadhaar:</span> <span className="font-mono-num">{viewingLoan.aadhaar_no || '-'}</span> ({viewingLoan.kyc_status || 'PENDING'})</div>
                <div><span className="text-slate-500">Address:</span> {viewingLoan.customer_address || '-'}</div>
              </div>
              <div className="space-y-1">
                <div className="font-bold text-slate-700 uppercase tracking-wider text-[11px]">Nominee & Staff</div>
                <div><span className="text-slate-500">Nominee:</span> {viewingLoan.nominee_name || '-'} ({viewingLoan.nominee_relation || '-'})</div>
                <div><span className="text-slate-500">Nominee Contact:</span> <span className="font-mono-num">{viewingLoan.nominee_mobile || '-'}</span></div>
                <div><span className="text-slate-500">Handling Staff:</span> {viewingLoan.staff_name || '-'}</div>
              </div>
            </div>

            <div className="max-h-60 overflow-y-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 sticky top-0 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 px-3">#</th>
                    <th className="py-2 px-3">Due Date</th>
                    <th className="py-2 px-3 text-right">Principal</th>
                    <th className="py-2 px-3 text-right">Interest</th>
                    <th className="py-2 px-3 text-right">Savings</th>
                    <th className="py-2 px-3 text-right">Total Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {viewInstallments.map((inst) => (
                    <tr key={inst.id}>
                      <td className="py-2 px-3 font-mono-num">{inst.installment_no}</td>
                      <td className="py-2 px-3 font-mono-num">{inst.due_date}</td>
                      <td className="py-2 px-3 text-right font-mono-num">{formatINR(inst.principal_due)}</td>
                      <td className="py-2 px-3 text-right font-mono-num">{formatINR(inst.interest_due)}</td>
                      <td className="py-2 px-3 text-right font-mono-num">{formatINR(inst.savings_due)}</td>
                      <td className="py-2 px-3 text-right font-mono-num font-semibold">{formatINR(inst.total_due)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {canApprove && (
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    const target = viewingLoan;
                    setViewingLoan(null);
                    openDecisionModal('LOAN', 'REJECTED', target);
                  }}
                  className="px-4 py-2 text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg hover:bg-rose-100"
                >
                  Reject Loan
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = viewingLoan;
                    setViewingLoan(null);
                    openDecisionModal('LOAN', 'APPROVED', target);
                  }}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700"
                >
                  Approve & Disburse
                </button>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* View Pending Collection Modal */}
      <Modal
        open={Boolean(viewingCollection)}
        title={`Collection Review · ${viewingCollection?.receipt_no || ''}`}
        subtitle={`${viewingCollection?.customer_name || ''} · ${viewingCollection?.collection_date || ''}`}
        onClose={() => setViewingCollection(null)}
        maxWidth="max-w-lg"
      >
        {viewingCollection && (
          <div className="space-y-4 text-sm">
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2">
              <div className="flex justify-between">
                <span className="text-slate-500">Loan Number</span>
                <span className="font-mono-num font-semibold text-indigo-700">{viewingCollection.loan_no}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Branch / Group</span>
                <span className="font-medium text-slate-800">{viewingCollection.branch_name} {viewingCollection.group_name ? `· ${viewingCollection.group_name}` : ''}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Payment Mode</span>
                <span className="font-medium text-slate-800">{viewingCollection.payment_mode}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Principal / Interest</span>
                <span className="font-mono-num text-slate-800">
                  {formatINR(viewingCollection.principal_amount)} / {formatINR(viewingCollection.interest_amount)}
                </span>
              </div>
              {Number(viewingCollection.savings_amount) > 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Member Savings</span>
                  <span className="font-mono-num text-slate-800">{formatINR(viewingCollection.savings_amount)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-slate-500">Collected By</span>
                <span className="font-medium text-slate-800">{viewingCollection.staff_name || '-'}</span>
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-200 text-base font-bold">
                <span className="text-slate-900">Collected Amount</span>
                <span className="font-mono-num text-emerald-700">{formatINR(viewingCollection.paid_amount)}</span>
              </div>
            </div>

            {canApprove && (
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    const target = viewingCollection;
                    setViewingCollection(null);
                    openDecisionModal('COLLECTION', 'REJECTED', target);
                  }}
                  className="px-4 py-2 text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg hover:bg-rose-100"
                >
                  Reject Receipt
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = viewingCollection;
                    setViewingCollection(null);
                    openDecisionModal('COLLECTION', 'APPROVED', target);
                  }}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700"
                >
                  Approve & Post Ledger
                </button>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Approve / Reject Decision Modal */}
      <Modal
        open={Boolean(decisionTarget)}
        title={
          decisionTarget
            ? `${decisionTarget.decision === 'APPROVED' ? 'Approve' : 'Reject'} ${
                decisionTarget.kind === 'LOAN'
                  ? decisionTarget.item.loan_no
                  : decisionTarget.kind === 'WAIVER'
                  ? decisionTarget.item.waiver_code
                  : decisionTarget.item.receipt_no
              }`
            : ''
        }
        subtitle={
          decisionTarget
            ? `${decisionTarget.item.customer_name} · ${formatINR(
                decisionTarget.kind === 'LOAN'
                  ? decisionTarget.item.principal_amount
                  : decisionTarget.kind === 'WAIVER'
                  ? decisionTarget.item.waiver_amount
                  : decisionTarget.item.paid_amount
              )}`
            : ''
        }
        onClose={() => setDecisionTarget(null)}
        maxWidth="max-w-md"
      >
        {decisionTarget && (
          <form onSubmit={submitDecision} className="space-y-4 text-sm">
            {decisionTarget.kind === 'LOAN' && decisionTarget.decision === 'APPROVED' && (
              <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Disbursement Mode</label>
                  <select
                    value={disbursementMode}
                    onChange={(e) => setDisbursementMode(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="CASH">Cash</option>
                    <option value="BANK">Bank Transfer</option>
                    <option value="UPI">UPI</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Disbursement Date</label>
                  <input
                    type="date"
                    value={disbursementDate}
                    onChange={(e) => setDisbursementDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white font-mono-num"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Approval Remarks {decisionTarget.decision === 'REJECTED' ? '(Recommended)' : '(Optional)'}
              </label>
              <textarea
                rows={3}
                value={decisionRemarks}
                onChange={(e) => setDecisionRemarks(e.target.value)}
                placeholder={
                  decisionTarget.decision === 'APPROVED'
                    ? 'Verified KYC and repayment terms...'
                    : 'Specify reason for rejection...'
                }
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDecisionTarget(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className={`px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-50 ${
                  decisionTarget.decision === 'APPROVED'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {submitting
                  ? 'Processing...'
                  : decisionTarget.decision === 'APPROVED'
                  ? 'Confirm Approval'
                  : 'Confirm Rejection'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
