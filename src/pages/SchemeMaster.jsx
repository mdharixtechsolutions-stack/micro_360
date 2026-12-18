import React, { useEffect, useState } from 'react';
import { Plus, Eye, Pencil, Trash2, Search, Calculator, CheckCircle2 } from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { calculateLoanSchedule, formatINR, recalculateScheduleRows, round2 } from '../utils/finance.js';
import { computeNextSequenceCode } from '../domain/idGenerator.js';
import { getEnabledIndividualCollectionTypes, getFinanceType } from '../domain/settingsConfig.js';
import { AlertBanner, ConfirmDialog, Modal, Pagination, RowActionMenu, StatusBadge } from '../components/UiPrimitives.jsx';

const EMPTY_FORM = {
  schemeCode: '',
  schemeName: '',
  loanType: 'INDIVIDUAL',
  interestType: 'FLAT',
  interestMethod: 'POST',
  frequency: 'WEEKLY',
  loanAmount: 10000,
  interestRate: 18,
  totalTerms: 12,
  processingFees: 200,
  insuranceFees: 100,
  extraFees: 0,
  savingsEnabled: false,
  savingsAmount: 50,
  penaltyAmount: 0,
  latePenaltyPct: 2.0,
  preclosureChargePct: 2.0,
  status: 'ACTIVE'
};

export default function SchemeMaster({ perms, settings }) {
  const financeType = getFinanceType(settings);
  const enabledIndSchemeFreqs = getEnabledIndividualCollectionTypes(settings).filter((t) => t.key !== 'MONTHLY_REDUCING');
  const [schemes, setSchemes] = useState([]);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [banner, setBanner] = useState({ type: 'error', message: '' });

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const [form, setForm] = useState(EMPTY_FORM);
  const [schedules, setSchedules] = useState([]);
  const [calcSummary, setCalcSummary] = useState(null);
  const [saving, setSaving] = useState(false);

  async function load() {
    try {
      const rows = await apiFetch('/master/schemes');
      setSchemes(rows);
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  useEffect(() => {
    load();
  }, []);

  function openCreate() {
    setEditing(null);
    const fallbackCode = computeNextSequenceCode({
      typeKey: 'scheme',
      records: schemes,
      codeKey: 'scheme_code'
    });
    const defaultType = financeType === 'GROUP' ? 'GROUP' : 'INDIVIDUAL';
    const defFreq = defaultType === 'INDIVIDUAL' && enabledIndSchemeFreqs.length > 0
      ? (enabledIndSchemeFreqs.some((t) => t.key === 'WEEKLY') ? 'WEEKLY' : enabledIndSchemeFreqs[0].key)
      : 'WEEKLY';
    setForm({ ...EMPTY_FORM, loanType: defaultType, frequency: defFreq, schemeCode: fallbackCode });
    setSchedules([]);
    setCalcSummary(null);
    setModalOpen(true);
    apiFetch('/master/schemes/next-id')
      .then((res) => {
        if (res?.schemeCode) {
          setForm((prev) => ({ ...prev, schemeCode: prev.schemeCode === fallbackCode || !prev.schemeCode ? res.schemeCode : prev.schemeCode }));
        }
      })
      .catch(() => {});
  }

  async function openEdit(row) {
    try {
      const full = await apiFetch(`/master/schemes/${row.id}`);
      setEditing(full);
      setForm({
        schemeCode: full.scheme_code || '',
        schemeName: full.scheme_name,
        loanType: full.loan_type || 'INDIVIDUAL',
        interestType: full.interest_type || 'FLAT',
        interestMethod: full.interest_method || 'POST',
        frequency: full.installment_frequency || 'WEEKLY',
        loanAmount: full.loan_amount || full.min_amount || 10000,
        interestRate: full.interest_rate,
        totalTerms: full.tenure,
        processingFees: full.processing_fees || 0,
        insuranceFees: full.insurance_fees || 0,
        extraFees: full.extra_fees || 0,
        savingsEnabled: Boolean(full.savings_enabled),
        savingsAmount: full.savings_amount || 0,
        penaltyAmount: full.penalty_amount || 0,
        latePenaltyPct: full.late_penalty_pct ?? 2,
        preclosureChargePct: full.preclosure_charge_pct ?? 2,
        status: full.status || 'ACTIVE'
      });
      const mapped = (full.schedules || []).map((s) => ({
        termNo: s.term_no,
        dueDate: s.due_date,
        principal: s.principal,
        interest: s.interest,
        savings: s.savings,
        totalEmi: s.total_emi,
        balance: s.balance
      }));
      setSchedules(mapped);
      setCalcSummary(null);
      setModalOpen(true);
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  async function openView(row) {
    try {
      const full = await apiFetch(`/master/schemes/${row.id}`);
      setViewing(full);
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  async function handleCalculate() {
    try {
      const res = await apiFetch('/master/schemes/calculate', {
        method: 'POST',
        body: JSON.stringify(form)
      });
      setSchedules(res.schedule);
      setCalcSummary(res);
    } catch (_) {
      const localRes = calculateLoanSchedule({
        principal: Number(form.loanAmount),
        interestType: form.interestType,
        interestMethod: form.interestMethod,
        interestRate: Number(form.interestRate),
        tenure: Number(form.totalTerms),
        frequency: form.frequency,
        processingFees: Number(form.processingFees),
        insuranceFees: Number(form.insuranceFees),
        extraFees: Number(form.extraFees || 0),
        savingsEnabled: Boolean(form.savingsEnabled),
        savingsAmount: Number(form.savingsAmount)
      });
      setSchedules(localRes.schedule);
      setCalcSummary(localRes);
    }
  }

  function handleScheduleCellChange(idx, field, val) {
    setSchedules((prev) => {
      const next = prev.map((row, i) => {
        if (i !== idx) return row;
        return {
          ...row,
          [field]: field === 'dueDate' ? val : Number(val || 0)
        };
      });
      return recalculateScheduleRows(next, Number(form.loanAmount));
    });
  }

  async function handleSaveScheme(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        schedules: schedules.length > 0 ? schedules : undefined
      };
      if (editing) {
        await apiFetch(`/master/schemes/${editing.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        setBanner({ type: 'success', message: 'Scheme and repayment schedule updated.' });
      } else {
        await apiFetch('/master/schemes', { method: 'POST', body: JSON.stringify(payload) });
        setBanner({ type: 'success', message: 'Scheme and repayment schedule saved.' });
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/master/schemes/${deleteTarget.id}`, { method: 'DELETE' });
      setBanner({ type: 'success', message: 'Scheme deleted.' });
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
      setDeleteTarget(null);
    }
  }

  const filtered = schemes.filter((s) => {
    const term = q.trim().toLowerCase();
    if (!term) return true;
    return [s.scheme_code, s.scheme_name, s.loan_type, s.interest_type, s.installment_frequency]
      .some((v) => String(v || '').toLowerCase().includes(term));
  });
  const paged = filtered.slice((page - 1) * 10, page * 10);

  const liveTotals = schedules.reduce(
    (acc, r) => ({
      principal: round2(acc.principal + Number(r.principal || 0)),
      interest: round2(acc.interest + Number(r.interest || 0)),
      savings: round2(acc.savings + Number(r.savings || 0)),
      emi: round2(acc.emi + Number(r.totalEmi || 0))
    }),
    { principal: 0, interest: 0, savings: 0, emi: 0 }
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Scheme Master</h1>
          <p className="text-xs text-slate-500">Define loan products with Flat/IRR, Pre/Post interest, savings per term, and editable repayment sheets.</p>
        </div>
        {perms.create && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 shadow-sm shadow-indigo-600/20"
          >
            <Plus className="w-4 h-4" /> Create Scheme
          </button>
        )}
      </div>

      <AlertBanner type={banner.type} message={banner.message} onDismiss={() => setBanner({ type: 'error', message: '' })} />

      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        <div className="p-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={q}
              onChange={(e) => { setQ(e.target.value); setPage(1); }}
              placeholder="Search scheme ID, name, loan type..."
              className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
            />
          </div>
          <span className="text-xs text-slate-500 tabular-nums">{filtered.length} schemes</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[11px]">
              <tr>
                <th className="py-3 px-4 font-semibold">Scheme ID</th>
                <th className="py-3 px-4 font-semibold">Scheme Name</th>
                <th className="py-3 px-4 font-semibold">Loan Type</th>
                <th className="py-3 px-4 font-semibold">Interest (Type / Method)</th>
                <th className="py-3 px-4 font-semibold">Loan Amount</th>
                <th className="py-3 px-4 font-semibold">Terms</th>
                <th className="py-3 px-4 font-semibold">Savings / Term</th>
                <th className="py-3 px-4 font-semibold">Status</th>
                <th className="py-3 px-4 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paged.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-400">
                    No loan schemes configured yet. Click "+ Create Scheme" to build your first product.
                  </td>
                </tr>
              ) : (
                paged.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-4 font-mono-num font-medium text-indigo-700">{row.scheme_code}</td>
                    <td className="py-3 px-4 font-medium text-slate-900">{row.scheme_name}</td>
                    <td className="py-3 px-4"><StatusBadge status={row.loan_type} /></td>
                    <td className="py-3 px-4 text-slate-700">
                      <span className="font-mono-num font-semibold">{row.interest_rate}%</span> · {row.interest_type} / {row.interest_method || 'POST'}
                    </td>
                    <td className="py-3 px-4 font-mono-num font-medium text-slate-900">{formatINR(row.loan_amount || row.min_amount)}</td>
                    <td className="py-3 px-4 font-mono-num text-slate-600">
                      {row.tenure} ({row.installment_frequency})
                    </td>
                    <td className="py-3 px-4 font-mono-num text-slate-700">
                      {row.savings_enabled ? formatINR(row.savings_amount) : 'No'}
                    </td>
                    <td className="py-3 px-4"><StatusBadge status={row.status} /></td>
                    <td className="py-3 px-4 text-right">
                      <RowActionMenu
                        actions={[
                          { label: 'View Schedule', icon: Eye, onClick: () => openView(row) },
                          { label: 'Edit', icon: Pencil, hidden: !perms.edit, onClick: () => openEdit(row) },
                          { label: 'Delete', icon: Trash2, danger: true, hidden: !perms.delete, onClick: () => setDeleteTarget(row) }
                        ]}
                      />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <Pagination page={page} pageSize={10} total={filtered.length} onPageChange={setPage} />
      </div>

      {/* Create / Edit Scheme + Editable Repayment Schedule Modal */}
      <Modal
        open={modalOpen}
        title={editing ? `Edit Scheme · ${editing.scheme_code}` : 'Create Loan Scheme & Repayment Sheet'}
        subtitle="Configure loan terms, click Calculate to generate the repayment sheet, and edit any row before saving."
        onClose={() => setModalOpen(false)}
        maxWidth="max-w-5xl"
      >
        <form onSubmit={handleSaveScheme} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Scheme ID</label>
              <input
                disabled={Boolean(editing)}
                value={editing ? editing.scheme_code : form.schemeCode}
                onChange={(e) => setForm({ ...form, schemeCode: e.target.value.toUpperCase() })}
                placeholder="SCH-0001"
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 font-mono-num disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Scheme Name</label>
              <input
                required
                value={form.schemeName}
                onChange={(e) => setForm({ ...form, schemeName: e.target.value })}
                placeholder="e.g. JLG Weekly Micro Enterprise 25K"
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Loan Type</label>
              <select
                value={form.loanType}
                onChange={(e) => setForm({ ...form, loanType: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="GROUP">Group</option>
                <option value="INDIVIDUAL">Individual</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Interest Type</label>
              <select
                value={form.interestType}
                onChange={(e) => setForm({ ...form, interestType: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="FLAT">Flat</option>
                <option value="IRR">IRR (Reducing)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Interest Method</label>
              <select
                value={form.interestMethod}
                onChange={(e) => setForm({ ...form, interestMethod: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="POST">Post (In EMI)</option>
                <option value="PRE">Pre (Upfront Deducted)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Frequency</label>
              <select
                value={form.frequency}
                onChange={(e) => setForm({ ...form, frequency: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                {(form.loanType === 'INDIVIDUAL' && enabledIndSchemeFreqs.length > 0
                  ? enabledIndSchemeFreqs
                  : [
                      { key: 'DAILY', label: 'Daily' },
                      { key: 'WEEKLY', label: 'Weekly' },
                      { key: 'BIWEEKLY', label: 'Bi-Weekly' },
                      { key: 'MONTHLY', label: 'Monthly' }
                    ]
                ).map((opt) => (
                  <option key={opt.key} value={opt.key}>{opt.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Loan Amount (INR)</label>
              <input
                required
                type="number"
                min={100}
                value={form.loanAmount}
                onChange={(e) => setForm({ ...form, loanAmount: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Interest % (p.a.)</label>
              <input
                required
                type="number"
                step="0.01"
                min={0}
                value={form.interestRate}
                onChange={(e) => setForm({ ...form, interestRate: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 items-end">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Total Terms</label>
              <input
                required
                type="number"
                min={1}
                value={form.totalTerms}
                onChange={(e) => setForm({ ...form, totalTerms: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Penalty Amount per overdue due (₹)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={form.penaltyAmount}
                onChange={(e) => setForm({ ...form, penaltyAmount: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Processing Fees</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={form.processingFees}
                onChange={(e) => setForm({ ...form, processingFees: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Insurance Fees</label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={form.insuranceFees}
                onChange={(e) => setForm({ ...form, insuranceFees: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Documentation / Extra Deduction</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={form.extraFees}
                onChange={(e) => setForm({ ...form, extraFees: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Savings Amount?</label>
              <select
                value={form.savingsEnabled ? 'YES' : 'NO'}
                onChange={(e) => setForm({ ...form, savingsEnabled: e.target.value === 'YES' })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="NO">No</option>
                <option value="YES">Yes</option>
              </select>
            </div>
            {form.savingsEnabled ? (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Savings / Term</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={form.savingsAmount}
                  onChange={(e) => setForm({ ...form, savingsAmount: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg font-mono-num"
                />
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                <select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="INACTIVE">INACTIVE</option>
                </select>
              </div>
            )}
            <div>
              <button
                type="button"
                onClick={handleCalculate}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100"
              >
                <Calculator className="w-3.5 h-3.5" /> Calculate
              </button>
            </div>
          </div>

          {calcSummary && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 bg-indigo-50/70 border border-indigo-100 rounded-lg p-3 text-xs">
              <div>
                <span className="text-slate-500">Net Disbursement</span>
                <div className="font-mono-num font-bold text-indigo-700">{formatINR(calcSummary.netDisbursement)}</div>
              </div>
              <div>
                <span className="text-slate-500">First EMI</span>
                <div className="font-mono-num font-semibold text-slate-900">{formatINR(calcSummary.installmentAmount)}</div>
              </div>
              <div>
                <span className="text-slate-500">Total Interest</span>
                <div className="font-mono-num font-semibold text-slate-900">{formatINR(calcSummary.computedTotalInterest)}</div>
              </div>
              <div>
                <span className="text-slate-500">Total Savings</span>
                <div className="font-mono-num font-semibold text-slate-900">{formatINR(calcSummary.totalSavings)}</div>
              </div>
              <div>
                <span className="text-slate-500">Total Repayable</span>
                <div className="font-mono-num font-bold text-slate-900">{formatINR(calcSummary.totalRepayable)}</div>
              </div>
            </div>
          )}

          {/* Interactive Editable Repayment Sheet Table */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-800">
                Editable Repayment Sheet ({schedules.length} terms)
              </span>
              {schedules.length > 0 && (
                <span className="text-[11px] text-slate-500 font-mono-num">
                  Prin: {formatINR(liveTotals.principal)} · Int: {formatINR(liveTotals.interest)} · Sav: {formatINR(liveTotals.savings)} · Total: {formatINR(liveTotals.emi)}
                </span>
              )}
            </div>
            {schedules.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">
                Click <strong className="text-indigo-600">Calculate</strong> above to generate the interactive repayment schedule table.
              </div>
            ) : (
              <div className="max-h-72 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 sticky top-0 border-b border-slate-200 text-[11px] text-slate-500">
                    <tr>
                      <th className="py-2 px-3">Term No</th>
                      <th className="py-2 px-3">Due Date</th>
                      <th className="py-2 px-3">Principal</th>
                      <th className="py-2 px-3">Interest</th>
                      <th className="py-2 px-3">Savings</th>
                      <th className="py-2 px-3 text-right">Total EMI</th>
                      <th className="py-2 px-3 text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {schedules.map((row, idx) => (
                      <tr key={row.termNo} className="hover:bg-slate-50">
                        <td className="py-1.5 px-3 font-mono-num font-medium text-slate-700">#{row.termNo}</td>
                        <td className="py-1.5 px-3">
                          <input
                            type="date"
                            value={row.dueDate}
                            onChange={(e) => handleScheduleCellChange(idx, 'dueDate', e.target.value)}
                            className="px-2 py-1 text-xs border border-slate-200 rounded bg-white font-mono-num"
                          />
                        </td>
                        <td className="py-1.5 px-3">
                          <input
                            type="number"
                            step="0.01"
                            value={row.principal}
                            onChange={(e) => handleScheduleCellChange(idx, 'principal', e.target.value)}
                            className="w-24 px-2 py-1 text-xs border border-slate-200 rounded bg-white font-mono-num"
                          />
                        </td>
                        <td className="py-1.5 px-3">
                          <input
                            type="number"
                            step="0.01"
                            value={row.interest}
                            onChange={(e) => handleScheduleCellChange(idx, 'interest', e.target.value)}
                            className="w-24 px-2 py-1 text-xs border border-slate-200 rounded bg-white font-mono-num"
                          />
                        </td>
                        <td className="py-1.5 px-3">
                          <input
                            type="number"
                            step="0.01"
                            value={row.savings}
                            onChange={(e) => handleScheduleCellChange(idx, 'savings', e.target.value)}
                            className="w-20 px-2 py-1 text-xs border border-slate-200 rounded bg-white font-mono-num"
                          />
                        </td>
                        <td className="py-1.5 px-3 text-right font-mono-num font-semibold text-indigo-700">
                          {formatINR(row.totalEmi)}
                        </td>
                        <td className="py-1.5 px-3 text-right font-mono-num text-slate-600">
                          {formatINR(row.balance)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-xs font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50">
              <CheckCircle2 className="w-3.5 h-3.5" /> {saving ? 'Saving...' : 'Save Scheme'}
            </button>
          </div>
        </form>
      </Modal>

      {/* View Scheme Modal */}
      <Modal
        open={Boolean(viewing)}
        title={viewing ? viewing.scheme_name : ''}
        subtitle={viewing ? `Scheme ID: ${viewing.scheme_code} · ${viewing.loan_type} · ${viewing.interest_type} (${viewing.interest_method || 'POST'})` : ''}
        onClose={() => setViewing(null)}
        maxWidth="max-w-3xl"
      >
        {viewing && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3.5 rounded-lg border border-slate-200">
              <div><div className="text-slate-400">Loan Amount</div><div className="font-mono-num font-bold text-slate-900 mt-0.5">{formatINR(viewing.loan_amount)}</div></div>
              <div><div className="text-slate-400">Interest Rate</div><div className="font-mono-num font-semibold text-slate-900 mt-0.5">{viewing.interest_rate}% ({viewing.installment_frequency})</div></div>
              <div><div className="text-slate-400">Fees (Proc / Ins)</div><div className="font-mono-num text-slate-900 mt-0.5">{formatINR(viewing.processing_fees)} / {formatINR(viewing.insurance_fees)}</div></div>
              <div><div className="text-slate-400">Savings / Term</div><div className="font-mono-num text-slate-900 mt-0.5">{viewing.savings_enabled ? formatINR(viewing.savings_amount) : 'None'}</div></div>
            </div>

            <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left">
                <thead className="bg-slate-50 sticky top-0 border-b border-slate-200 text-[11px] text-slate-500">
                  <tr>
                    <th className="py-2 px-3">Term</th>
                    <th className="py-2 px-3">Due Date</th>
                    <th className="py-2 px-3 text-right">Principal</th>
                    <th className="py-2 px-3 text-right">Interest</th>
                    <th className="py-2 px-3 text-right">Savings</th>
                    <th className="py-2 px-3 text-right">Total EMI</th>
                    <th className="py-2 px-3 text-right">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(viewing.schedules || []).map((s) => (
                    <tr key={s.term_no}>
                      <td className="py-2 px-3 font-mono-num">#{s.term_no}</td>
                      <td className="py-2 px-3 font-mono-num">{s.due_date}</td>
                      <td className="py-2 px-3 text-right font-mono-num">{formatINR(s.principal)}</td>
                      <td className="py-2 px-3 text-right font-mono-num">{formatINR(s.interest)}</td>
                      <td className="py-2 px-3 text-right font-mono-num">{formatINR(s.savings)}</td>
                      <td className="py-2 px-3 text-right font-mono-num font-semibold text-indigo-700">{formatINR(s.total_emi)}</td>
                      <td className="py-2 px-3 text-right font-mono-num text-slate-600">{formatINR(s.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end">
              <button type="button" onClick={() => setViewing(null)} className="px-4 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg">
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Scheme"
        message={`Are you sure you want to delete "${deleteTarget?.scheme_name}"?`}
        confirmLabel="Delete"
        danger
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
