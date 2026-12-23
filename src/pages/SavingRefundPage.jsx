import React, { useEffect, useMemo, useState } from 'react';
import { Banknote, Printer, Search, WalletCards } from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { formatINR } from '../utils/finance.js';
import { AlertBanner } from '../components/UiPrimitives.jsx';
import { printElement } from '../utils/printUtils.js';

export default function SavingRefundPage({ perms = {}, onDataChanged }) {
  const [members, setMembers] = useState([]);
  const [memberId, setMemberId] = useState('');
  const [query, setQuery] = useState('');
  const [amount, setAmount] = useState('');
  const [paymentMode, setPaymentMode] = useState('CASH');
  const [remarks, setRemarks] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState({ type: 'error', message: '' });
  const [receipt, setReceipt] = useState(null);
  const selected = useMemo(() => members.find((m) => String(m.customer_id) === String(memberId)) || null, [members, memberId]);

  async function loadMembers(search = query) {
    setLoading(true);
    try {
      const rows = await apiFetch(`/accounts/savings/members?q=${encodeURIComponent(search)}`);
      const safeRows = Array.isArray(rows) ? rows : [];
      setMembers(safeRows);
      if (memberId && !safeRows.some((row) => String(row.customer_id) === String(memberId))) setMemberId('');
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadMembers(''); }, []);

  async function handleSubmit(e) {
    e.preventDefault();
    setBanner({ type: 'error', message: '' });
    if (!selected) return setBanner({ type: 'error', message: 'Select a customer with available member savings.' });
    const refundAmount = Number(amount);
    if (!Number.isFinite(refundAmount) || refundAmount <= 0 || refundAmount > Number(selected.savings_balance || 0)) {
      return setBanner({ type: 'error', message: `Enter an amount above zero and no more than ${formatINR(selected.savings_balance)}.` });
    }
    setSaving(true);
    try {
      const saved = await apiFetch('/accounts/savings/refunds', {
        method: 'POST',
        body: JSON.stringify({ customerId: selected.customer_id, amount: refundAmount, paymentMode, remarks })
      });
      setReceipt(saved);
      setAmount('');
      setRemarks('');
      setBanner({ type: 'success', message: `Refund receipt ${saved.receipt_no} posted to Day Book.` });
      await loadMembers(query);
      onDataChanged?.({ type: 'SAVINGS_REFUNDED', receiptNo: saved.receipt_no });
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Saving Refund</h1>
          <p className="text-sm text-slate-500">Refund verified member savings with balanced Cash / Bank posting to ledger 2101.</p>
        </div>
        {receipt && <button type="button" onClick={() => printElement('.savings-refund-print', { title: 'Savings Refund Receipt' })} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 no-print"><Printer className="h-4 w-4" /> Print Refund Receipt</button>}
      </div>
      <AlertBanner type={banner.type} message={banner.message} onDismiss={() => setBanner({ type: 'error', message: '' })} />

      {receipt && <section className="savings-refund-print mx-auto max-w-xl rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm print:shadow-none">
        <div className="text-center border-b border-dashed border-slate-300 pb-3">
          <div className="text-xs font-bold uppercase tracking-widest text-emerald-700">Micro360 · Savings Refund</div>
          <div className="mt-1 font-mono-num text-lg font-extrabold text-slate-900">{receipt.receipt_no}</div>
          <div className="text-xs text-slate-500">{receipt.entry_date}</div>
        </div>
        <div className="grid grid-cols-2 gap-3 py-4 text-sm">
          <div><div className="text-xs text-slate-500">Member</div><div className="font-semibold">{receipt.customer_name}</div></div>
          <div><div className="text-xs text-slate-500">Customer ID</div><div className="font-mono-num">{receipt.customer_code}</div></div>
          <div><div className="text-xs text-slate-500">Paid by</div><div>{receipt.payment_mode}</div></div>
          <div><div className="text-xs text-slate-500">Refund Amount</div><div className="font-mono-num text-lg font-bold text-emerald-700">{formatINR(receipt.amount)}</div></div>
          <div className="col-span-2"><div className="text-xs text-slate-500">Savings Balance After Refund</div><div className="font-mono-num font-semibold">{formatINR(receipt.savings_balance_after)}</div></div>
        </div>
        <div className="border-t border-slate-200 pt-3 text-xs text-slate-600">Accounting entry: Dr 2101 Member Savings Payable · Cr {receipt.payment_ledger_code} Cash / Bank</div>
      </section>}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_1.2fr]">
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-900"><WalletCards className="h-4 w-4 text-indigo-600" /> Members with available savings</div>
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1"><Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" /><input value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') loadMembers(query); }} placeholder="Search member, ID, mobile" className="w-full rounded-lg border border-slate-200 py-2 pl-9 pr-3 text-sm" /></div>
            <button type="button" onClick={() => loadMembers(query)} className="rounded-lg bg-indigo-600 px-3 text-sm font-semibold text-white">Search</button>
          </div>
          <div className="mt-3 max-h-80 space-y-2 overflow-y-auto">
            {loading ? <div className="py-8 text-center text-sm text-slate-400">Loading member balances…</div> : members.length === 0 ? <div className="py-8 text-center text-sm text-slate-400">No members have refundable savings.</div> : members.map((member) => (
              <button type="button" key={member.customer_id} onClick={() => setMemberId(String(member.customer_id))} className={`w-full rounded-xl border p-3 text-left transition ${String(memberId) === String(member.customer_id) ? 'border-indigo-400 bg-indigo-50' : 'border-slate-200 hover:bg-slate-50'}`}>
                <span className="flex items-center justify-between gap-3"><span className="min-w-0"><span className="block truncate text-sm font-semibold text-slate-900">{member.customer_name}</span><span className="text-xs text-slate-500">{member.customer_code} · {member.mobile} · {member.group_name || 'Individual'}</span></span><span className="shrink-0 font-mono-num text-sm font-bold text-emerald-700">{formatINR(member.savings_balance)}</span></span>
              </button>
            ))}
          </div>
        </section>

        <form onSubmit={handleSubmit} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900"><Banknote className="h-4 w-4 text-emerald-600" /> Refund payout</div>
          <div className="rounded-xl bg-slate-50 p-3 text-sm"><div className="text-xs text-slate-500">Selected member</div><div className="font-semibold text-slate-900">{selected?.customer_name || 'Select a member from the list'}</div><div className="mt-1 text-xs text-slate-500">Available savings (2101): <strong className="font-mono-num text-emerald-700">{formatINR(selected?.savings_balance || 0)}</strong></div></div>
          <div><label className="mb-1 block text-xs font-semibold text-slate-700">Refund Amount (₹)</label><input required type="number" min="0.01" max={selected?.savings_balance || 0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2.5 font-mono-num" /></div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><div><label className="mb-1 block text-xs font-semibold text-slate-700">Payout Mode</label><select value={paymentMode} onChange={(e) => setPaymentMode(e.target.value)} className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5"><option value="CASH">Cash</option><option value="BANK">Bank</option><option value="UPI">UPI / Bank</option></select></div><div><label className="mb-1 block text-xs font-semibold text-slate-700">Remarks</label><input value={remarks} onChange={(e) => setRemarks(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2.5" /></div></div>
          <button type="submit" disabled={saving || !perms.create || !selected} className="w-full rounded-xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">{saving ? 'Posting refund…' : 'Refund Savings & Generate Receipt'}</button>
        </form>
      </div>
    </div>
  );
}
