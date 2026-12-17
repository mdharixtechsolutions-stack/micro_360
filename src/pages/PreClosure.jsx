import React, { useEffect, useState } from 'react';
import { Plus, Search, Printer, Calculator, CheckCircle2 } from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { computeSettlementTotals, formatINR } from '../domain/loanMath.js';
import { fetchSettlementQuote, reprintReceipt, settleFullLoan } from '../domain/erpActions.js';
import ThermalReceiptModal from '../components/ThermalReceiptModal.jsx';
import { AlertBanner, Modal, Pagination, StatusBadge } from '../components/UiPrimitives.jsx';

export default function PreClosure({ perms, settings, onDataChanged }) {
  const [settlements, setSettlements] = useState([]);
  const [activeLoans, setActiveLoans] = useState([]);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [banner, setBanner] = useState({ type: 'error', message: '' });

  const [modalOpen, setModalOpen] = useState(false);
  const [selectedLoanId, setSelectedLoanId] = useState('');
  const [quote, setQuote] = useState(null);
  const [form, setForm] = useState({
    settlementDate: new Date().toISOString().slice(0, 10),
    penaltyAmount: 0,
    preclosureCharges: 0,
    paymentMode: 'CASH',
    paymentRef: ''
  });
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingQuote, setLoadingQuote] = useState(false);
  const [receiptPreview, setReceiptPreview] = useState(null);

  async function load() {
    setLoading(true);
    setBanner({ type: 'error', message: '' });
    try {
      const [stls, lns] = await Promise.all([
        apiFetch('/billing/settlements'),
        apiFetch('/loans?status=ACTIVE')
      ]);
      setSettlements(Array.isArray(stls) ? stls : []);
      setActiveLoans(Array.isArray(lns) ? lns : []);
    } catch (err) {
      setBanner({ type: 'error', message: err.message || 'Unable to load settlements.' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleSelectLoan(loanId) {
    setSelectedLoanId(loanId);
    setQuote(null);
    if (!loanId) return;
    setLoadingQuote(true);
    try {
      const res = await fetchSettlementQuote(loanId);
      setQuote(res);
      setForm((prev) => ({
        ...prev,
        penaltyAmount: res.penalty || 0,
        preclosureCharges: res.preclosureCharges || 0
      }));
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setLoadingQuote(false);
    }
  }

  async function handleConfirmPreclosure(e) {
    e.preventDefault();
    if (!selectedLoanId || !quote) return;
    setSaving(true);
    try {
      const res = await settleFullLoan({
        loanId: selectedLoanId,
        ...form,
        onDataChanged: async () => {
          await load();
          onDataChanged?.();
        }
      });
      setModalOpen(false);
      setBanner({ type: 'success', message: `Loan pre-closed! Settlement #${res.settlementNo} (${formatINR(res.totalSettlement)})` });
      if (res.receipt) setReceiptPreview(res.receipt);
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSaving(false);
    }
  }

  async function openSettlementReceipt(receiptNo) {
    try {
      const reprinted = await reprintReceipt({ receiptNo, onDataChanged: () => load() });
      setReceiptPreview(reprinted);
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  const netPayable = quote
    ? computeSettlementTotals({
        outstandingPrincipal: quote.outstandingPrincipal,
        outstandingInterest: quote.outstandingInterest,
        penaltyAmount: form.penaltyAmount,
        preclosureCharges: form.preclosureCharges
      }).totalSettlementAmount
    : 0;

  const filtered = settlements.filter((s) => {
    const term = q.trim().toLowerCase();
    if (!term) return true;
    return [s.settlement_no, s.receipt_no, s.loan_no, s.customer_name, s.customer_mobile]
      .some((v) => String(v || '').toLowerCase().includes(term));
  });
  const paged = filtered.slice((page - 1) * 10, page * 10);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Pre-Closure / Foreclosure</h1>
          <p className="text-xs text-slate-500">Calculate live foreclosure quotes and close active loans with balanced settlement vouchers.</p>
        </div>
        {perms.create && (
          <button
            type="button"
            onClick={() => { setSelectedLoanId(''); setQuote(null); setModalOpen(true); }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 shadow-sm shadow-indigo-600/20"
          >
            <Plus className="w-4 h-4" /> Pre-Close Loan
          </button>
        )}
      </div>

      <AlertBanner type={banner.type} message={banner.message} onDismiss={() => setBanner({ type: 'error', message: '' })} />

      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        <div className="p-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={q}
              onChange={(e) => { setQ(e.target.value); setPage(1); }}
              placeholder="Search settlement #, loan #, customer..."
              className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
            />
          </div>
          <span className="text-xs text-slate-500 tabular-nums">{filtered.length} settled loans</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[11px]">
              <tr>
                <th className="py-3 px-4 font-semibold">Settlement #</th>
                <th className="py-3 px-4 font-semibold">Date</th>
                <th className="py-3 px-4 font-semibold">Loan # & Customer</th>
                <th className="py-3 px-4 font-semibold text-right">Out. Principal</th>
                <th className="py-3 px-4 font-semibold text-right">Charges / Penalty</th>
                <th className="py-3 px-4 font-semibold text-right">Total Settled</th>
                <th className="py-3 px-4 font-semibold">Mode</th>
                <th className="py-3 px-4 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paged.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-400">
                    No pre-closed loans yet. Click "+ Pre-Close Loan" to settle an active loan.
                  </td>
                </tr>
              ) : (
                paged.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-4">
                      <div className="font-mono-num font-semibold text-indigo-700">{row.settlement_no}</div>
                      <div className="text-[11px] text-slate-400 font-mono-num">{row.receipt_no}</div>
                    </td>
                    <td className="py-3 px-4 font-mono-num text-slate-600">{row.settlement_date}</td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{row.customer_name}</div>
                      <div className="text-[11px] text-slate-400 font-mono-num">{row.loan_no}</div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono-num">{formatINR(row.outstanding_principal)}</td>
                    <td className="py-3 px-4 text-right font-mono-num">{formatINR(Number(row.penalty_amount || 0) + Number(row.preclosure_charges || 0))}</td>
                    <td className="py-3 px-4 text-right font-mono-num font-bold text-emerald-700">{formatINR(row.total_settlement_amount)}</td>
                    <td className="py-3 px-4"><StatusBadge status={row.payment_mode} /></td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => openSettlementReceipt(row.receipt_no)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100"
                      >
                        <Printer className="w-3.5 h-3.5" /> Reprint
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <Pagination page={page} pageSize={10} total={filtered.length} onPageChange={setPage} />
      </div>

      {/* Pre-Close Loan Modal */}
      <Modal
        open={modalOpen}
        title="Loan Pre-Closure / Foreclosure Quote"
        subtitle="Select an active loan to compute live settlement principal, remaining interest, and foreclosure fee."
        onClose={() => setModalOpen(false)}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleConfirmPreclosure} className="space-y-4 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Active Loan *</label>
            <select
              required
              value={selectedLoanId}
              onChange={(e) => handleSelectLoan(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
            >
              <option value="">Choose Active Loan</option>
              {activeLoans.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.loan_no} — {l.customer_name} (Bal: {formatINR(Number(l.outstanding_principal || 0) + Number(l.outstanding_interest || 0))})
                </option>
              ))}
            </select>
          </div>

          {loadingQuote && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-center text-slate-500">
              Computing live settlement quote...
            </div>
          )}

          {quote && !loadingQuote && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2.5">
              <div className="flex items-center gap-1.5 text-indigo-700 font-semibold">
                <Calculator className="w-4 h-4" /> Settlement Breakdown ({quote.pendingInstallments} pending terms)
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Outstanding Principal</span>
                <span className="font-mono-num font-semibold text-slate-900">{formatINR(quote.outstandingPrincipal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Outstanding Interest</span>
                <span className="font-mono-num font-semibold text-slate-900">{formatINR(quote.outstandingInterest)}</span>
              </div>
              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-200">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Overdue Penalty</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={form.penaltyAmount}
                    onChange={(e) => setForm({ ...form, penaltyAmount: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md bg-white font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Pre-Closure Charge</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={form.preclosureCharges}
                    onChange={(e) => setForm({ ...form, preclosureCharges: e.target.value })}
                    className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md bg-white font-mono-num"
                  />
                </div>
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-200 text-sm font-bold">
                <span className="text-slate-900">Net Foreclosure Amount</span>
                <span className="font-mono-num text-indigo-700">{formatINR(netPayable)}</span>
              </div>
            </div>
          )}

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Date</label>
              <input
                type="date"
                required
                value={form.settlementDate}
                onChange={(e) => setForm({ ...form, settlementDate: e.target.value })}
                className="w-full px-2.5 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Mode</label>
              <select
                value={form.paymentMode}
                onChange={(e) => setForm({ ...form, paymentMode: e.target.value })}
                className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="CASH">Cash</option>
                <option value="UPI">UPI</option>
                <option value="BANK">Bank</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Ref / UTR</label>
              <input
                value={form.paymentRef}
                onChange={(e) => setForm({ ...form, paymentRef: e.target.value })}
                className="w-full px-2.5 py-2 border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 border border-slate-200 rounded-lg">
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !quote}
              className="inline-flex items-center gap-1.5 px-4 py-2 font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" /> {saving ? 'Settling...' : 'Confirm Foreclosure'}
            </button>
          </div>
        </form>
      </Modal>

      <ThermalReceiptModal
        receipt={receiptPreview}
        receiptSettings={settings?.receipt_design}
        companyProfile={settings?.company_profile}
        onClose={() => setReceiptPreview(null)}
      />
    </div>
  );
}
