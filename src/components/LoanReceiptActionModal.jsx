import React, { useEffect, useState } from 'react';
import { Receipt, CheckCircle2, ShieldCheck, Coins } from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { captureGpsTag } from '../utils/geo.js';
import {
  computeDueCollectionBreakdown,
  computeMonthlyFlatInterestDue,
  computeSettlementTotals,
  formatINR,
  isMonthlyInterestLoan,
  round2
} from '../domain/loanMath.js';
import { fetchSettlementQuote, recordPayment, settleFullLoan } from '../domain/erpActions.js';
import { AlertBanner, Modal } from './UiPrimitives.jsx';

export default function LoanReceiptActionModal({
  open,
  loan,
  onClose,
  onDataChanged,
  onReceiptGenerated
}) {
  const [actionMode, setActionMode] = useState('DUE_COLLECT'); // DUE_COLLECT | FULL_SETTLEMENT
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  // Due Collection State
  const [installmentsList, setInstallmentsList] = useState([]);
  const [selectedInstallmentNo, setSelectedInstallmentNo] = useState('');
  const [dueBreakdown, setDueBreakdown] = useState(null);
  const [collectionDate, setCollectionDate] = useState(new Date().toISOString().slice(0, 10));
  const [paymentMode, setPaymentMode] = useState('CASH');
  const [paymentRef, setPaymentRef] = useState('');
  const [remarks, setRemarks] = useState('');
  const [paidAmount, setPaidAmount] = useState('');
  const [interestPaid, setInterestPaid] = useState('');
  const [principalPaid, setPrincipalPaid] = useState('');
  const [penaltyAmount, setPenaltyAmount] = useState('0');

  // Full Settlement State
  const [quote, setQuote] = useState(null);
  const [settlementInterest, setSettlementInterest] = useState('0');
  const [settlementPenalty, setSettlementPenalty] = useState('0');
  const [preclosureCharges, setPreclosureCharges] = useState('0');

  useEffect(() => {
    if (!open || !loan?.id) return;
    let active = true;
    const todayStr = new Date().toISOString().slice(0, 10);
    setActionMode('DUE_COLLECT');
    setCollectionDate(todayStr);
    setPaymentMode('CASH');
    setPaymentRef('');
    setRemarks('');
    setError('');
    setLoading(true);

    Promise.all([
      apiFetch(`/loans/${loan.id}/installments`),
      fetchSettlementQuote(loan.id).catch(() => null)
    ])
      .then(([insts, qRes]) => {
        if (!active) return;
        const allInst = Array.isArray(insts) ? insts : [];
        setInstallmentsList(allInst);
        setSelectedInstallmentNo('');
        const breakdown = computeDueCollectionBreakdown(loan, allInst);
        setDueBreakdown(breakdown);
        if (breakdown.isMonthlyInterest) {
          setInterestPaid(String(breakdown.interestDue || 0));
          setPrincipalPaid('0');
          setPaidAmount(String(breakdown.interestDue || 0));
        } else {
          setPaidAmount(String(breakdown.currentDueTotal || 0));
        }
        setPenaltyAmount('0');

        if (qRes) {
          setQuote(qRes);
          setSettlementInterest(String(qRes.outstandingInterest ?? 0));
          setSettlementPenalty(String(qRes.penalty ?? 0));
          setPreclosureCharges(String(qRes.preclosureCharges ?? 0));
        } else {
          const fallbackInt = isMonthlyInterestLoan(loan)
            ? computeMonthlyFlatInterestDue(loan)
            : Number(loan.outstanding_interest || 0);
          setQuote({
            outstandingPrincipal: Number(loan.outstanding_principal || 0),
            outstandingInterest: fallbackInt,
            penalty: 0,
            preclosureCharges: 0,
            pendingInstallments: (insts || []).filter((i) => i.status !== 'PAID').length
          });
          setSettlementInterest(String(fallbackInt));
          setSettlementPenalty('0');
          setPreclosureCharges('0');
        }
      })
      .catch((err) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, loan?.id]);

  if (!open || !loan) return null;

  const isMonthly = isMonthlyInterestLoan(loan);
  const outPrin = Number(loan.outstanding_principal || 0);
  const unpaidInsts = installmentsList.filter((i) => i.status !== 'PAID');
  const targetedInst = selectedInstallmentNo
    ? unpaidInsts.find((i) => Number(i.installment_no) === Number(selectedInstallmentNo))
    : (unpaidInsts[0] || null);
  const targetTermDue = targetedInst
    ? round2(Math.max(0, Number(targetedInst.total_due || 0) - Number(targetedInst.paid_amount || 0)))
    : Number(dueBreakdown?.currentDueTotal || 0);
  const monthlyTotalDue = round2(Number(interestPaid || 0) + Number(principalPaid || 0));
  const currentEnteringTotal = isMonthly ? monthlyTotalDue : round2(paidAmount || 0);
  const targetTermUnpaidAfter = isMonthly
    ? round2(Math.max(0, outPrin - Math.min(outPrin, Number(principalPaid || 0))))
    : round2(Math.max(0, targetTermDue - currentEnteringTotal));
  const settlementSummary = computeSettlementTotals({
    outstandingPrincipal: quote?.outstandingPrincipal ?? outPrin,
    outstandingInterest: settlementInterest,
    penaltyAmount: settlementPenalty,
    preclosureCharges
  });

  function handleSelectInstallmentNo(nextNo) {
    setSelectedInstallmentNo(nextNo);
    if (!isMonthly) {
      if (!nextNo) {
        setPaidAmount(String(dueBreakdown?.currentDueTotal || 0));
      } else {
        const inst = unpaidInsts.find((i) => Number(i.installment_no) === Number(nextNo));
        if (inst) {
          setPaidAmount(String(round2(Math.max(0, Number(inst.total_due || 0) - Number(inst.paid_amount || 0)))));
        }
      }
    }
  }

  async function handleSubmitDueCollect(e) {
    e.preventDefault();
    setError('');
    const totalToCollect = isMonthly ? monthlyTotalDue : round2(paidAmount);
    if (totalToCollect <= 0) {
      setError('Enter a positive due collection amount.');
      return;
    }

    setSubmitting(true);
    try {
      const gps = await captureGpsTag(1).catch(() => null);
      const receipt = await recordPayment({
        loanId: loan.id,
        paidAmount: totalToCollect,
        interestPaid: isMonthly ? Number(interestPaid || 0) : null,
        principalPaid: isMonthly ? Number(principalPaid || 0) : null,
        penaltyAmount: Number(penaltyAmount || 0),
        targetInstallmentNo: selectedInstallmentNo ? Number(selectedInstallmentNo) : null,
        paymentMode,
        paymentRef,
        collectionDate,
        remarks: remarks || (isMonthly ? 'Monthly Interest / Part-Principal Collection' : (selectedInstallmentNo ? `Installment #${selectedInstallmentNo} Collection` : 'EMI Due Collection')),
        gps: gps ? { gpsLat: gps.lat, gpsLng: gps.lng, gpsCapturedAt: gps.capturedAt } : null,
        onDataChanged
      });
      onClose?.();
      onReceiptGenerated?.(receipt);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmitSettlement(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await settleFullLoan({
        loanId: loan.id,
        settlementDate: collectionDate,
        penaltyAmount: Number(settlementPenalty || 0),
        preclosureCharges: Number(preclosureCharges || 0),
        paymentMode,
        paymentRef,
        onDataChanged
      });
      onClose?.();
      if (res.receipt) {
        onReceiptGenerated?.(res.receipt);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      title={`Loan Receipt · ${loan.loan_no}`}
      subtitle={`${loan.customer_name} (${loan.customer_code}) · Outstanding Principal: ${formatINR(outPrin)}`}
      onClose={onClose}
      maxWidth="max-w-xl"
    >
      <div className="space-y-4 text-xs">
        {/* Two Clear Options: Due Amount Collect vs Full Amount Settlement */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => { setActionMode('DUE_COLLECT'); setError(''); }}
            className={`p-3 rounded-xl border text-left transition-all flex items-start gap-2.5 ${
              actionMode === 'DUE_COLLECT'
                ? 'border-indigo-600 bg-indigo-50/70 ring-1 ring-indigo-600'
                : 'border-slate-200 bg-white hover:bg-slate-50'
            }`}
          >
            <Coins className={`w-4 h-4 mt-0.5 shrink-0 ${actionMode === 'DUE_COLLECT' ? 'text-indigo-600' : 'text-slate-400'}`} />
            <div>
              <div className="font-bold text-slate-900 text-xs">Due Amount Collect</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {isMonthly ? 'Collect Monthly Interest / Part-Principal' : 'Collect current due EMI & generate receipt'}
              </div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => { setActionMode('FULL_SETTLEMENT'); setError(''); }}
            className={`p-3 rounded-xl border text-left transition-all flex items-start gap-2.5 ${
              actionMode === 'FULL_SETTLEMENT'
                ? 'border-emerald-600 bg-emerald-50/70 ring-1 ring-emerald-600'
                : 'border-slate-200 bg-white hover:bg-slate-50'
            }`}
          >
            <ShieldCheck className={`w-4 h-4 mt-0.5 shrink-0 ${actionMode === 'FULL_SETTLEMENT' ? 'text-emerald-600' : 'text-slate-400'}`} />
            <div>
              <div className="font-bold text-slate-900 text-xs">Full Amount Settlement</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Settle total principal + interest &amp; close loan
              </div>
            </div>
          </button>
        </div>

        <AlertBanner message={error} onDismiss={() => setError('')} />

        {loading ? (
          <div className="py-10 text-center text-slate-500">Loading loan due &amp; settlement details...</div>
        ) : actionMode === 'DUE_COLLECT' ? (
          <form onSubmit={handleSubmitDueCollect} className="space-y-4">
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 grid grid-cols-3 gap-3">
              <div>
                <div className="text-[10px] uppercase text-slate-500">
                  {selectedInstallmentNo ? 'Selected Term' : 'Next Term'} / Due Date
                </div>
                <div className="font-mono-num font-bold text-slate-900 mt-0.5">
                  #{targetedInst?.installment_no || dueBreakdown?.installmentNo || 1} · {targetedInst?.due_date || dueBreakdown?.dueDate || '-'}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-slate-500">
                  {isMonthly ? 'Monthly Interest Due' : 'Term Due / Unpaid'}
                </div>
                <div className="font-mono-num font-bold text-indigo-700 mt-0.5">
                  {formatINR(isMonthly ? (dueBreakdown?.currentDueTotal || 0) : targetTermDue)}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-slate-500">
                  {isMonthly ? 'Rem. Principal After' : 'Due Part Unpaid Bal.'}
                </div>
                <div className={`font-mono-num font-bold mt-0.5 ${targetTermUnpaidAfter > 0.01 ? 'text-amber-700' : 'text-emerald-700'}`}>
                  {formatINR(targetTermUnpaidAfter)}
                </div>
              </div>
            </div>

            {!isMonthly && unpaidInsts.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="font-semibold text-slate-700">Installment # Target (Pay Any Term #1..#N)</label>
                  <select
                    value={selectedInstallmentNo}
                    onChange={(e) => handleSelectInstallmentNo(e.target.value)}
                    className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white font-mono-num text-xs"
                  >
                    <option value="">Auto Sequential (Next #{unpaidInsts[0]?.installment_no})</option>
                    {unpaidInsts.map((inst) => {
                      const rem = round2(Math.max(0, Number(inst.total_due || 0) - Number(inst.paid_amount || 0)));
                      return (
                        <option key={inst.id} value={inst.installment_no}>
                          #{inst.installment_no} · Due {inst.due_date} · Bal {formatINR(rem)} ({inst.status})
                        </option>
                      );
                    })}
                  </select>
                </div>
                <div className="flex flex-wrap gap-1">
                  {installmentsList.map((inst) => (
                    <button
                      key={inst.id}
                      type="button"
                      disabled={inst.status === 'PAID'}
                      onClick={() => inst.status !== 'PAID' && handleSelectInstallmentNo(String(inst.installment_no))}
                      title={`#${inst.installment_no} (${inst.due_date}) — ${inst.status}`}
                      className={`px-2 py-0.5 rounded text-[10px] font-mono-num font-bold border transition-colors ${
                        inst.status === 'PAID'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200 cursor-default'
                          : String(selectedInstallmentNo || unpaidInsts[0]?.installment_no) === String(inst.installment_no)
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : inst.status === 'PARTIAL'
                          ? 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      #{inst.installment_no} {inst.status === 'PAID' ? '✓' : inst.status === 'PARTIAL' ? '◐' : ''}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {isMonthly ? (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Interest Paid (₹)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={interestPaid}
                    onChange={(e) => setInterestPaid(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Part-Principal Reduction (Max {formatINR(outPrin)})
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={outPrin}
                    step="0.01"
                    value={principalPaid}
                    onChange={(e) => setPrincipalPaid(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num bg-white"
                  />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Collection Amount (₹) *</label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      step="0.01"
                      required
                      value={paidAmount}
                      onChange={(e) => setPaidAmount(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num bg-white font-bold"
                    />
                    <button
                      type="button"
                      onClick={() => setPaidAmount(String(dueBreakdown?.currentDueTotal || 0))}
                      className="px-2.5 py-2 text-[11px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg shrink-0"
                    >
                      Due
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Late Penalty (₹)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={penaltyAmount}
                    onChange={(e) => setPenaltyAmount(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num bg-white"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Receipt Date (Backdate OK)</label>
                <input
                  type="date"
                  required
                  value={collectionDate}
                  onChange={(e) => setCollectionDate(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-200 rounded-lg font-mono-num bg-white"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Payment Mode</label>
                <select
                  value={paymentMode}
                  onChange={(e) => setPaymentMode(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="CASH">Cash</option>
                  <option value="UPI">UPI</option>
                  <option value="BANK">Bank</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Ref / UTR</label>
                <input
                  value={paymentRef}
                  onChange={(e) => setPaymentRef(e.target.value)}
                  placeholder="Optional ref..."
                  className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Remarks</label>
              <input
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Collection remarks (optional)..."
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              />
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-200">
              <div className="text-slate-600">
                Total Receipt:{' '}
                <strong className="font-mono-num text-sm text-indigo-700">
                  {formatINR((isMonthly ? monthlyTotalDue : Number(paidAmount || 0)) + Number(penaltyAmount || 0))}
                </strong>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-4 py-2 font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50"
                >
                  <Receipt className="w-3.5 h-3.5" /> {submitting ? 'Generating...' : 'Collect & Print Receipt'}
                </button>
              </div>
            </div>
          </form>
        ) : (
          <form onSubmit={handleSubmitSettlement} className="space-y-4">
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
              <div className="flex justify-between">
                <span className="text-slate-500">Pending Installments</span>
                <span className="font-mono-num font-semibold text-slate-900">{quote?.pendingInstallments ?? 0} terms</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Outstanding Principal</span>
                <span className="font-mono-num font-bold text-slate-900">{formatINR(settlementSummary.outstandingPrincipal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Outstanding Interest</span>
                <span className="font-mono-num font-semibold text-slate-900">{formatINR(settlementSummary.outstandingInterest)}</span>
              </div>
              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-200">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Overdue Penalty (₹)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={settlementPenalty}
                    onChange={(e) => setSettlementPenalty(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md bg-white font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Pre-Closure Charge (₹)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={preclosureCharges}
                    onChange={(e) => setPreclosureCharges(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md bg-white font-mono-num"
                  />
                </div>
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-200 text-sm font-bold">
                <span className="text-slate-900">Full Settlement Payable</span>
                <span className="font-mono-num text-emerald-700">{formatINR(settlementSummary.totalSettlementAmount)}</span>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Settlement Date</label>
                <input
                  type="date"
                  required
                  value={collectionDate}
                  onChange={(e) => setCollectionDate(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-200 rounded-lg font-mono-num bg-white"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Payment Mode</label>
                <select
                  value={paymentMode}
                  onChange={(e) => setPaymentMode(e.target.value)}
                  className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="CASH">Cash</option>
                  <option value="UPI">UPI</option>
                  <option value="BANK">Bank</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Ref / UTR</label>
                <input
                  value={paymentRef}
                  onChange={(e) => setPaymentRef(e.target.value)}
                  placeholder="Optional ref..."
                  className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> {submitting ? 'Settling Loan...' : 'Confirm Full Settlement & Close'}
              </button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
