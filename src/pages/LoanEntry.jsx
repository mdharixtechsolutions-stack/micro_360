import React, { useEffect, useState } from 'react';
import {
  Plus, Eye, Pencil, Trash2, Search, CheckCircle2, Printer, Sparkles, ShieldAlert, Landmark, BookOpen, FileCheck2, Receipt, Upload, Share2, Copy, Check, MessageCircle
} from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { calculateAgeFromDob, computeSchemeDueSummary, formatINR, round2 } from '../domain/loanMath.js';
import { getEnabledIndividualCollectionTypes } from '../domain/settingsConfig.js';
import { buildErpHref, isModifiedClick } from '../utils/urlNav.js';
import { useLanguage } from '../utils/i18n.js';
import { AlertBanner, ConfirmDialog, Modal, Pagination, RowActionMenu, StatusBadge } from '../components/UiPrimitives.jsx';
import A4LoanApplicationModal from '../components/A4LoanApplicationModal.jsx';
import PassbookModal from '../components/PassbookModal.jsx';
import LoanStageChecklistModal from '../components/LoanStageChecklistModal.jsx';
import LoanReceiptActionModal from '../components/LoanReceiptActionModal.jsx';
import ThermalReceiptModal from '../components/ThermalReceiptModal.jsx';
import LoanBulkImportModal from '../components/LoanBulkImportModal.jsx';
import LoanFullView from '../components/LoanFullView.jsx';
import LoanEntryFormPage from './LoanEntryFormPage.jsx';

export default function LoanEntry({
  subView = 'group_loan',
  user,
  perms,
  settings,
  syncTick = 0,
  navContext,
  preFillRequest,
  onClearPreFill,
  onLaunchAddonLoan,
  onNavigate,
  onDataChanged
}) {
  const { t } = useLanguage();
  const activeCategory = subView === 'individual_loan' ? 'INDIVIDUAL' : 'GROUP';
  const enabledIndTypes = getEnabledIndividualCollectionTypes(settings);
  const isSupervisor = ['SUPER_ADMIN', 'MANAGER'].includes(String(user?.role_code || '').toUpperCase());

  const [loans, setLoans] = useState([]);
  const [branches, setBranches] = useState([]);
  const [locations, setLocations] = useState([]);
  const [groups, setGroups] = useState([]);
  const [schemes, setSchemes] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [staffOptions, setStaffOptions] = useState([]);

  const [q, setQ] = useState('');
  const [catFilter, setCatFilter] = useState(activeCategory);
  const [statusFilter, setStatusFilter] = useState('');
  const [freqFilter, setFreqFilter] = useState('');
  const [page, setPage] = useState(1);
  const [banner, setBanner] = useState({ type: 'error', message: '' });

  // Full-Screen Creation Form State (NO popup modal)
  const [createMode, setCreateMode] = useState(false);
  const [createCategory, setCreateCategory] = useState(activeCategory);
  const [preFillCustomer, setPreFillCustomer] = useState(null);
  const [preFillParentLoan, setPreFillParentLoan] = useState(null);
  const [preFillRecommendedLimit, setPreFillRecommendedLimit] = useState(0);
  const [preFillMonthlyReducing, setPreFillMonthlyReducing] = useState(false);
  const [preSelectGroupId, setPreSelectGroupId] = useState('');

  // View / Print Application / Edit / Delete / Add-On Eligibility modals
  const [viewingLoan, setViewingLoan] = useState(null);
  const [viewInstallments, setViewInstallments] = useState([]);
  const [viewPassbook, setViewPassbook] = useState(null);
  const [printAppLoan, setPrintAppLoan] = useState(null);
  const [passbookLoanId, setPassbookLoanId] = useState(null);
  const [stageModalLoan, setStageModalLoan] = useState(null);
  const [receiptActionLoan, setReceiptActionLoan] = useState(null);
  const [generatedReceipt, setGeneratedReceipt] = useState(null);
  const [editingLoan, setEditingLoan] = useState(null);
  const [editForm, setEditForm] = useState({ disbursementMode: 'CASH', disbursementRef: '', loanStatus: 'ACTIVE', staffId: '' });
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [eligLoading, setEligLoading] = useState(false);
  const [eligModalData, setEligModalData] = useState(null);
  const [bulkImportOpen, setBulkImportOpen] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);

  async function load() {
    try {
      const [ln, br, loc, grp, sch, cust, stf] = await Promise.all([
        apiFetch('/loans'),
        apiFetch('/master/branches'),
        apiFetch('/master/locations'),
        apiFetch('/master/groups'),
        apiFetch('/master/schemes'),
        apiFetch('/customers'),
        apiFetch('/staff/options')
      ]);
      setLoans(Array.isArray(ln) ? ln : []);
      setBranches(Array.isArray(br) ? br : []);
      setLocations(Array.isArray(loc) ? loc : []);
      setGroups(Array.isArray(grp) ? grp : []);
      setSchemes(Array.isArray(sch) ? sch : []);
      setCustomers(Array.isArray(cust) ? cust : []);
      setStaffOptions(Array.isArray(stf) ? stf : []);
      if (viewingLoan) {
        const refreshed = (Array.isArray(ln) ? ln : []).find((l) => Number(l.id) === Number(viewingLoan.id));
        if (refreshed) {
          setViewingLoan(refreshed);
          Promise.all([
            apiFetch(`/loans/${refreshed.id}/installments`).catch(() => []),
            apiFetch(`/loans/${refreshed.id}/passbook`).catch(() => null)
          ]).then(([inst, pb]) => {
            setViewInstallments(Array.isArray(inst) ? inst : []);
            setViewPassbook(pb);
          });
        }
      }
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  useEffect(() => {
    load();
  }, [syncTick]);

  useEffect(() => {
    const onChanged = () => load();
    window.addEventListener('micro360:data-changed', onChanged);
    return () => window.removeEventListener('micro360:data-changed', onChanged);
  }, []);

  useEffect(() => {
    setCatFilter(activeCategory);
    setCreateCategory(activeCategory);
    setCreateMode(false);
    setPage(1);
  }, [activeCategory]);

  useEffect(() => {
    if (!navContext) return;
    if (navContext.category !== undefined) setCatFilter(navContext.category || activeCategory);
    if (navContext.status !== undefined) setStatusFilter(navContext.status || '');
    if (navContext.frequency !== undefined) setFreqFilter(navContext.frequency || '');
    if (navContext.searchQuery !== undefined) setQ(navContext.searchQuery || '');
    if (navContext.openCreate && perms.create) {
      setCreateCategory(navContext.category || activeCategory);
      setPreFillCustomer(null);
      setPreFillMonthlyReducing(navContext.frequency === 'MONTHLY_REDUCING');
      setPreSelectGroupId(navContext.groupId ? String(navContext.groupId) : '');
      setCreateMode(true);
    }
    setPage(1);
  }, [navContext?.ts]);

  useEffect(() => {
    if (!navContext?.viewLoanId || loans.length === 0) return;
    const match = loans.find((l) => String(l.id) === String(navContext.viewLoanId));
    if (match) {
      openViewLoan(match);
    }
  }, [navContext?.viewLoanId, loans.length]);

  // Handle Customer -> Convert to Loan & Add-On Loan shortcut directly into full-screen entry
  useEffect(() => {
    if (preFillRequest?.customer) {
      const resolvedCat = preFillRequest.category || activeCategory;
      setCreateCategory(resolvedCat);
      setCatFilter(resolvedCat);
      setPreFillCustomer(preFillRequest.customer);
      setPreFillParentLoan(preFillRequest.parentLoan || null);
      setPreFillRecommendedLimit(Number(preFillRequest.recommendedLimit || 0));
      setPreFillMonthlyReducing(Boolean(preFillRequest.isMonthlyReducing));
      setCreateMode(true);
      onClearPreFill?.();
    }
  }, [preFillRequest]);

  async function checkAddonEligibility(row) {
    setEligModalData(null);
    setEligLoading(true);
    try {
      const res = await apiFetch(`/loans/${row.id}/addon-eligibility`);
      setEligModalData(res);
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setEligLoading(false);
    }
  }

  async function openViewLoan(row) {
    setViewingLoan(row);
    setViewPassbook(null);
    try {
      const [inst, pb] = await Promise.all([
        apiFetch(`/loans/${row.id}/installments`).catch(() => []),
        apiFetch(`/loans/${row.id}/passbook`).catch(() => null)
      ]);
      setViewInstallments(Array.isArray(inst) ? inst : []);
      setViewPassbook(pb);
    } catch (_) {
      setViewInstallments([]);
      setViewPassbook(null);
    }
  }

  async function handleApproveLoan(row, decision) {
    try {
      await apiFetch(`/loans/${row.id}/approve`, {
        method: 'POST',
        body: JSON.stringify({ decision, disbursementMode: row.disbursement_mode || 'CASH' })
      });
      setBanner({ type: 'success', message: `Loan ${row.loan_no} ${decision === 'APPROVED' ? 'approved & disbursed' : 'rejected'}.` });
      await load();
      onDataChanged?.();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  async function handleSaveEditLoan(e) {
    e.preventDefault();
    try {
      await apiFetch(`/loans/${editingLoan.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          ...editForm,
          staffId: editForm.staffId ? Number(editForm.staffId) : null
        })
      });
      setBanner({ type: 'success', message: `Loan ${editingLoan.loan_no} updated.` });
      setEditingLoan(null);
      await load();
      onDataChanged?.();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/loans/${deleteTarget.id}`, { method: 'DELETE' });
      setBanner({ type: 'success', message: `Loan ${deleteTarget.loan_no} deleted.` });
      setDeleteTarget(null);
      await load();
      onDataChanged?.();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
      setDeleteTarget(null);
    }
  }

  if (createMode) {
    return (
      <LoanEntryFormPage
        initialCategory={createCategory}
        user={user}
        settings={settings}
        branches={branches}
        locations={locations}
        groups={groups}
        schemes={schemes}
        customers={customers}
        staffOptions={staffOptions}
        preFillCustomer={preFillCustomer}
        preFillParentLoan={preFillParentLoan}
        preFillRecommendedLimit={preFillRecommendedLimit}
        preFillIsMonthlyReducing={preFillMonthlyReducing}
        preSelectGroupId={preSelectGroupId}
        onBack={() => {
          setCreateMode(false);
          setPreFillCustomer(null);
          setPreFillParentLoan(null);
          setPreFillRecommendedLimit(0);
          setPreFillMonthlyReducing(false);
          setPreSelectGroupId('');
        }}
        onSuccess={async (msg) => {
          setCreateMode(false);
          setPreFillCustomer(null);
          setPreFillParentLoan(null);
          setPreFillRecommendedLimit(0);
          setPreFillMonthlyReducing(false);
          setPreSelectGroupId('');
          setBanner({ type: 'success', message: msg });
          await load();
          onDataChanged?.();
        }}
      />
    );
  }

  const filtered = loans.filter((l) => {
    if (catFilter && l.loan_category !== catFilter) return false;
    if (statusFilter && l.loan_status !== statusFilter) return false;
    if (freqFilter) {
      if (freqFilter === 'MONTHLY_REDUCING') {
        if (l.interest_basis !== 'MONTHLY') return false;
      } else if (freqFilter === 'MONTHLY') {
        if (l.installment_frequency !== 'MONTHLY' || l.interest_basis === 'MONTHLY') return false;
      } else if (l.installment_frequency !== freqFilter) {
        return false;
      }
    }
    const s = q.trim().toLowerCase();
    if (!s) return true;
    return [l.loan_no, l.customer_name, l.customer_mobile, l.customer_code, l.group_name, l.scheme_name, l.staff_name]
      .some((v) => String(v || '').toLowerCase().includes(s));
  });
  const paged = filtered.slice((page - 1) * 10, page * 10);

  return (
    <div className="space-y-4">
      {viewingLoan ? (
        <LoanFullView
          loan={viewingLoan}
          installments={viewInstallments}
          passbookData={viewPassbook}
          isSupervisor={isSupervisor}
          perms={perms}
          onBack={() => { setViewingLoan(null); setViewInstallments([]); setViewPassbook(null); }}
          onOpenReceipt={(target) => setReceiptActionLoan(target)}
          onApproveLoan={(target, decision) => handleApproveLoan(target, decision)}
          onOpenApplicationPrint={(target) => setPrintAppLoan(target)}
          onOpenPassbook={(id) => setPassbookLoanId(id)}
          onOpenStageDocs={(target) => setStageModalLoan(target)}
          onEditLoan={(target) => {
            setEditingLoan(target);
            setEditForm({
              disbursementMode: target.disbursement_mode || 'CASH',
              disbursementRef: target.disbursement_ref || '',
              loanStatus: target.loan_status,
              staffId: target.staff_id ? String(target.staff_id) : ''
            });
          }}
          onCheckAddonEligibility={(target) => checkAddonEligibility(target)}
          onNavigate={onNavigate}
        />
      ) : (
        <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {activeCategory === 'GROUP' ? t('menu.entry.group_loan', 'Group Loan') : t('menu.entry.individual_loan', 'Individual Loan')}
          </h1>
          <p className="text-sm text-slate-500">
            {activeCategory === 'GROUP'
              ? 'Create JLG / SHG Group loans with full-screen onboarding, photo/KYC capture, and automated EMI schedules.'
              : 'Create Individual loans (Scheme-based or Direct) with auto IDs, DOB age calculation, and editable First Due Date.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onNavigate && activeCategory === 'GROUP' && (
            <button
              type="button"
              onClick={() => onNavigate('entry', 'survey_entry')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-sm font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-xl hover:bg-indigo-100"
            >
              Survey Entry
            </button>
          )}
          {perms.create && (
            <button
              type="button"
              onClick={() => setBulkImportOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-sm font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl hover:bg-emerald-100"
            >
              <Upload className="w-4 h-4" /> Import
            </button>
          )}
          {perms.create && (
            <button
              type="button"
              onClick={() => {
                setCreateCategory(activeCategory);
                setPreFillCustomer(null);
                setPreFillParentLoan(null);
                setPreFillRecommendedLimit(0);
                setPreFillMonthlyReducing(freqFilter === 'MONTHLY_REDUCING');
                setCreateMode(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold text-white bg-gradient-to-r from-blue-600 to-indigo-600 rounded-xl hover:from-blue-700 hover:to-indigo-700 shadow-sm shadow-blue-600/20"
            >
              <Plus className="w-4 h-4" /> {t('common.create', 'Create')}
            </button>
          )}
        </div>
      </div>

      <AlertBanner type={banner.type} message={banner.message} onDismiss={() => setBanner({ type: 'error', message: '' })} />

      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
        <div className="p-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={q}
                onChange={(e) => { setQ(e.target.value); setPage(1); }}
                placeholder="Search Loan #, customer, staff..."
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
              className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white text-slate-700"
            >
              <option value="">All Statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="CLOSED">Closed</option>
              <option value="PENDING">Pending</option>
              <option value="REJECTED">Rejected</option>
            </select>
            <select
              value={freqFilter}
              onChange={(e) => { setFreqFilter(e.target.value); setPage(1); }}
              className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white text-slate-700"
            >
              <option value="">All Frequencies</option>
              {activeCategory === 'INDIVIDUAL' ? (
                enabledIndTypes.map((ct) => (
                  <option key={ct.key} value={ct.key}>{ct.label}</option>
                ))
              ) : (
                <>
                  <option value="DAILY">Daily (D)</option>
                  <option value="WEEKLY">Weekly (W)</option>
                  <option value="BIWEEKLY">Bi-Weekly (BW)</option>
                  <option value="MONTHLY">Monthly (M)</option>
                </>
              )}
            </select>
          </div>
          <span className="text-sm text-slate-500 tabular-nums font-medium">{filtered.length} loans</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-xs">
              <tr>
                <th className="py-3 px-4 font-semibold">Loan No</th>
                <th className="py-3 px-4 font-semibold">Customer / Group</th>
                <th className="py-3 px-4 font-semibold">Scheme & Officer</th>
                <th className="py-3 px-4 font-semibold text-right">Principal</th>
                <th className="py-3 px-4 font-semibold text-right">EMI</th>
                <th className="py-3 px-4 font-semibold text-right">Total Due</th>
                <th className="py-3 px-4 font-semibold text-right">Paid Due</th>
                <th className="py-3 px-4 font-semibold text-right">Non-Paid Due</th>
                <th className="py-3 px-4 font-semibold text-center">Due Count</th>
                <th className="py-3 px-4 font-semibold">Status</th>
                <th className="py-3 px-4 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paged.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-10 text-center text-slate-400">
                    No {activeCategory === 'GROUP' ? 'Group' : 'Individual'} loans created yet. Click "+ Create" to create one.
                  </td>
                </tr>
              ) : (
                paged.map((row) => {
                  const dues = computeSchemeDueSummary(row);
                  const viewHref = buildErpHref('entry', activeCategory === 'GROUP' ? 'group_loan' : 'individual_loan', { viewLoanId: row.id });
                  return (
                  <tr key={row.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-4">
                      <div className="font-mono-num font-bold text-indigo-700 flex items-center gap-1.5 flex-wrap">
                        <a
                          href={viewHref}
                          onClick={(e) => {
                            if (isModifiedClick(e)) return;
                            e.preventDefault();
                            openViewLoan(row);
                          }}
                          className="hover:underline"
                          title="Click for Full View · Right-click to open in new tab"
                        >
                          {row.loan_no}
                        </a>
                        {row.parent_loan_no && (
                          <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Add-On
                          </span>
                        )}
                        {row.mandate_code && (
                          <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-sky-50 text-sky-700 border border-sky-200 inline-flex items-center gap-0.5">
                            <Landmark className="w-2.5 h-2.5" /> e-NACH
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-400 font-mono-num">{row.loan_date}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{row.customer_name}</div>
                      <div className="text-xs text-slate-500">
                        {row.customer_code} {row.group_name ? `· ${row.group_name}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-800 flex flex-wrap items-center gap-1.5">
                        <span>{row.scheme_name}</span>
                        {row.interest_basis === 'MONTHLY' && (
                          <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-violet-50 text-violet-700 border border-violet-200 font-mono-num">
                            Flat {row.monthly_interest_rate}%/mo
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500">
                        {row.interest_basis === 'MONTHLY' ? 'Monthly Interest (Flat)' : row.installment_frequency} {row.staff_name ? `· Staff: ${row.staff_name}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num font-semibold text-slate-900">
                      {formatINR(row.principal_amount)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num text-slate-700">
                      {formatINR(row.installment_amount)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num font-semibold text-blue-800">
                      {formatINR(dues.totalDue)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num font-semibold text-emerald-700">
                      {formatINR(dues.paidDue)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num font-bold text-rose-600">
                      {formatINR(dues.nonPaidDue)}
                    </td>
                    <td className="py-3 px-4 text-center font-mono-num font-bold text-slate-800 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-xs">
                        {dues.totalCount} / {dues.paidCount}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex flex-col gap-1 items-start">
                        <StatusBadge status={row.loan_status} />
                        {row.stage_status && (
                          <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">
                            {String(row.stage_status).replace(/_/g, ' ')}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center justify-end gap-1">
                        {row.approval_status === 'APPROVED' && row.loan_status !== 'CLOSED' && row.loan_status !== 'REJECTED' && (
                          <button
                            type="button"
                            onClick={() => setReceiptActionLoan(row)}
                            title="Receipt — Collect Due or Full Settlement"
                            className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 transition-colors"
                          >
                            <Receipt className="w-3.5 h-3.5" />
                            <span className="hidden xl:inline">Receipt</span>
                          </button>
                        )}
                        <RowActionMenu
                          actions={[
                            { label: 'Full View', icon: Eye, onClick: () => openViewLoan(row) },
                            {
                              label: 'Receipt (Collect / Settle)',
                              icon: Receipt,
                              highlight: true,
                              hidden: !(row.approval_status === 'APPROVED' && row.loan_status !== 'CLOSED' && row.loan_status !== 'REJECTED'),
                              onClick: () => setReceiptActionLoan(row)
                            },
                            { label: 'Passbook / Card', icon: BookOpen, highlight: true, onClick: () => setPassbookLoanId(row.id) },
                            { label: 'Stage & KYC Docs', icon: FileCheck2, onClick: () => setStageModalLoan(row) },
                            { label: 'Print Application', icon: Printer, onClick: () => setPrintAppLoan(row) },
                            { label: 'Check Add-On Eligibility', icon: Sparkles, onClick: () => checkAddonEligibility(row) },
                            {
                              label: 'Approve & Disburse',
                              icon: CheckCircle2,
                              highlight: true,
                              hidden: !(isSupervisor && row.approval_status === 'PENDING'),
                              onClick: () => handleApproveLoan(row, 'APPROVED')
                            },
                            {
                              label: 'Edit',
                              icon: Pencil,
                              hidden: !perms.edit,
                              onClick: () => {
                                setEditingLoan(row);
                                setEditForm({
                                  disbursementMode: row.disbursement_mode || 'CASH',
                                  disbursementRef: row.disbursement_ref || '',
                                  loanStatus: row.loan_status,
                                  staffId: row.staff_id ? String(row.staff_id) : ''
                                });
                              }
                            },
                            { label: 'Delete', icon: Trash2, danger: true, hidden: !perms.delete, onClick: () => setDeleteTarget(row) }
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <Pagination page={page} pageSize={10} total={filtered.length} onPageChange={setPage} />
      </div>
        </>
      )}

      {/* Printable & Exportable A4 Loan Application Modal */}
      <A4LoanApplicationModal
        application={printAppLoan}
        settings={settings}
        onClose={() => setPrintAppLoan(null)}
      />

      {/* Customer Passbook / Repayment Card Modal */}
      <PassbookModal
        open={Boolean(passbookLoanId)}
        loanId={passbookLoanId}
        settings={settings}
        onClose={() => setPassbookLoanId(null)}
      />

      {/* Visual Loan Stage Tracker & KYC Document Checklist Modal */}
      <LoanStageChecklistModal
        open={Boolean(stageModalLoan)}
        loan={stageModalLoan}
        user={user}
        perms={perms}
        onClose={() => setStageModalLoan(null)}
        onUpdated={() => {
          load();
          onDataChanged?.();
        }}
      />

      {/* Dedicated Loan Receipt Action Modal (Due Collect & Full Settlement) */}
      <LoanReceiptActionModal
        open={Boolean(receiptActionLoan)}
        loan={receiptActionLoan}
        onClose={() => setReceiptActionLoan(null)}
        onDataChanged={async () => {
          await load();
          onDataChanged?.();
        }}
        onReceiptGenerated={(rcp) => {
          setBanner({
            type: 'success',
            message: `Receipt ${rcp.receipt_no} (${formatINR(rcp.paid_amount)}) generated and synced.`
          });
          setGeneratedReceipt(rcp);
        }}
      />

      {/* Thermal Receipt (54mm / 80mm) Modal */}
      <ThermalReceiptModal
        receipt={generatedReceipt}
        receiptSettings={settings?.receipt_design}
        companyProfile={settings?.company_profile}
        onClose={() => setGeneratedReceipt(null)}
      />

      {/* Edit Loan Modal */}
      <Modal
        open={Boolean(editingLoan)}
        title={editingLoan ? `Edit Loan · ${editingLoan.loan_no}` : ''}
        onClose={() => setEditingLoan(null)}
        maxWidth="max-w-md"
      >
        {editingLoan && (
          <form onSubmit={handleSaveEditLoan} className="space-y-3.5 text-sm">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Handling Staff</label>
              <select
                value={editForm.staffId}
                onChange={(e) => setEditForm({ ...editForm, staffId: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="">Unassigned</option>
                {staffOptions.map((s) => (
                  <option key={s.id} value={s.id}>{s.full_name} ({s.employee_code})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Disbursement Mode</label>
              <select
                value={editForm.disbursementMode}
                onChange={(e) => setEditForm({ ...editForm, disbursementMode: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="CASH">Cash</option>
                <option value="BANK">Bank</option>
                <option value="UPI">UPI</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Disbursement Ref</label>
              <input
                value={editForm.disbursementRef}
                onChange={(e) => setEditForm({ ...editForm, disbursementRef: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Loan Status</label>
              <select
                value={editForm.loanStatus}
                onChange={(e) => setEditForm({ ...editForm, loanStatus: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="ACTIVE">ACTIVE</option>
                <option value="OVERDUE">OVERDUE</option>
                <option value="PENDING">PENDING</option>
                <option value="CLOSED">CLOSED</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingLoan(null)} className="px-4 py-1.5 border border-slate-200 rounded-lg">Cancel</button>
              <button type="submit" className="px-4 py-1.5 bg-indigo-600 text-white font-semibold rounded-lg">Update Loan</button>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Loan"
        message={`Delete loan ${deleteTarget?.loan_no} (${deleteTarget?.customer_name})? Only loans with zero collections can be deleted.`}
        confirmLabel="Delete"
        danger
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      {/* Add-On Loan Eligibility Modal */}
      <Modal
        open={Boolean(eligModalData) || eligLoading}
        title={eligModalData ? `Add-On Loan Eligibility · ${eligModalData.loan?.loan_no}` : 'Checking Add-On Eligibility...'}
        subtitle={eligModalData ? `${eligModalData.loan?.customer_name} (${eligModalData.loan?.customer_code})` : ''}
        onClose={() => {
          setEligModalData(null);
          setEligLoading(false);
        }}
        maxWidth="max-w-xl"
      >
        {eligLoading && !eligModalData ? (
          <div className="py-8 text-center text-sm text-slate-500">Evaluating repayment history &amp; exposure...</div>
        ) : eligModalData && (
          <div className="space-y-4 text-sm">
            <div className={`p-3.5 rounded-xl border flex items-center justify-between ${
              eligModalData.eligible ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-900'
            }`}>
              <div className="flex items-center gap-2 font-bold">
                {eligModalData.eligible ? <CheckCircle2 className="w-5 h-5 text-emerald-600" /> : <ShieldAlert className="w-5 h-5 text-rose-600" />}
                <span>{eligModalData.statusLabel}</span>
              </div>
              {eligModalData.eligible && (
                <span className="font-mono-num font-extrabold text-base text-emerald-700">
                  Recommended Limit: {formatINR(eligModalData.metrics?.recommendedLimit)}
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
              <div>
                <div className="text-xs text-slate-500">Paid EMIs</div>
                <div className="font-mono-num font-bold text-slate-900">
                  {eligModalData.metrics?.paidInstallments} / {eligModalData.metrics?.totalInstallments}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">On-Time %</div>
                <div className="font-mono-num font-bold text-indigo-700">{eligModalData.metrics?.consistencyPct}%</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Overdue / Max DPD</div>
                <div className="font-mono-num font-bold text-rose-700">
                  {eligModalData.metrics?.overdueInstallments} ({eligModalData.metrics?.maxDpd}d)
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Active Exposure</div>
                <div className="font-mono-num font-bold text-slate-900">{formatINR(eligModalData.metrics?.activeExposure)}</div>
              </div>
            </div>

            {eligModalData.reasons?.length > 0 && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
                <div className="font-bold">Eligibility Checks Not Met:</div>
                <ul className="list-disc pl-4 space-y-0.5">
                  {eligModalData.reasons.map((r, i) => <li key={i}>{r}</li>)}
                </ul>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEligModalData(null)} className="px-4 py-2 text-sm border border-slate-200 rounded-lg">
                Close
              </button>
              {eligModalData.eligible && (
                <button
                  type="button"
                  onClick={() => {
                    const data = eligModalData;
                    const cust = customers.find((c) => Number(c.id) === Number(data.loan.customer_id)) || {
                      id: data.loan.customer_id,
                      customer_code: data.loan.customer_code,
                      full_name: data.loan.customer_name,
                      mobile: data.loan.customer_mobile
                    };
                    setEligModalData(null);
                    onLaunchAddonLoan?.({
                      customer: cust,
                      loan: data.loan,
                      recommendedLimit: data.metrics?.recommendedLimit || data.loan.principal_amount
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700"
                >
                  <Sparkles className="w-4 h-4" /> Proceed to Add-On Loan
                </button>
              )}
            </div>
          </div>
        )}
      </Modal>
      <LoanBulkImportModal
        open={bulkImportOpen}
        onClose={() => setBulkImportOpen(false)}
        loanCategory={activeCategory}
        branches={branches}
        locations={locations}
        groups={groups}
        schemes={schemes}
        customers={customers}
        onImported={async (res) => {
          setBanner({
            type: 'success',
            message: `Imported ${res.importedCount} ${activeCategory === 'GROUP' ? 'Group' : 'Individual'} loan(s) cleanly.`
          });
          await load();
          onDataChanged?.();
        }}
      />
    </div>
  );
}
