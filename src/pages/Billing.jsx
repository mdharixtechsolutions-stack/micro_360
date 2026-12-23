import React, { useEffect, useState } from 'react';
import {
  Plus, Search, Printer, Users, User, CheckCircle2, Landmark, MessageCircle, MessageSquare, ShieldAlert, BookOpen
} from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { computeNextSequenceCode } from '../domain/idGenerator.js';
import { getEnabledIndividualCollectionTypes, getFinanceType } from '../domain/settingsConfig.js';
import { formatINR, round2 } from '../domain/loanMath.js';
import { recordBatchPayments, reprintReceipt } from '../domain/erpActions.js';
import { printElement } from '../utils/printUtils.js';
import { captureGpsTag } from '../utils/geo.js';
import PassbookModal from '../components/PassbookModal.jsx';
import ThermalReceiptModal from '../components/ThermalReceiptModal.jsx';
import {
  AlertBanner, Modal, Pagination, RowActionMenu, StatusBadge
} from '../components/UiPrimitives.jsx';

export default function Billing({ perms, settings, navContext, onDataChanged }) {
  const financeType = getFinanceType(settings);
  const enabledIndTypes = getEnabledIndividualCollectionTypes(settings);
  const defaultIndFreq = enabledIndTypes.some((t) => t.key === 'WEEKLY') ? 'WEEKLY' : (enabledIndTypes[0]?.key || 'WEEKLY');
  const [tab, setTab] = useState('COLLECTIONS'); // COLLECTIONS | ENACH
  const [receiptTypeFilter, setReceiptTypeFilter] = useState('ALL'); // ALL | REGULAR | SETTLEMENT
  const [receipts, setReceipts] = useState([]);
  const [groups, setGroups] = useState([]);
  const [enachMandates, setEnachMandates] = useState([]);
  const [enachDebits, setEnachDebits] = useState([]);
  const [enachDate, setEnachDate] = useState(new Date().toISOString().slice(0, 10));
  const [bounceTarget, setBounceTarget] = useState(null);
  const [bounceReason, setBounceReason] = useState('Insufficient Funds (R01)');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [banner, setBanner] = useState({ type: 'error', message: '' });

  const [collectOpen, setCollectOpen] = useState(false);
  const [collectStep, setCollectStep] = useState(1); // 1: Choose Group vs Individual, 2: Sheet
  const [collectMode, setCollectMode] = useState('GROUP'); // GROUP | INDIVIDUAL
  const [groupCollectScope, setGroupCollectScope] = useState('GROUP_WISE'); // GROUP_WISE | CUSTOMER_WISE
  const [selectedGroupMemberLoanId, setSelectedGroupMemberLoanId] = useState('');
  const [collectionDate, setCollectionDate] = useState(new Date().toISOString().slice(0, 10));
  const [paymentMode, setPaymentMode] = useState('CASH');

  // Group sheet state
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [groupSheet, setGroupSheet] = useState([]);

  // Individual sheet state
  const [indFreq, setIndFreq] = useState(defaultIndFreq);
  const [indSheet, setIndSheet] = useState([]);

  const [saving, setSaving] = useState(false);
  const [sheetLoading, setSheetLoading] = useState(false);
  const [nextReceiptNo, setNextReceiptNo] = useState('');
  const [activeReceipt, setActiveReceipt] = useState(null);
  const [passbookLoanId, setPassbookLoanId] = useState(null);
  const [batchResult, setBatchResult] = useState(null);

  async function load(typeOverride) {
    try {
      const rType = typeOverride ?? receiptTypeFilter;
      const typeQs = rType && rType !== 'ALL' ? `?type=${encodeURIComponent(rType)}` : '';
      const [rcps, grps, mnds, batches] = await Promise.all([
        apiFetch(`/billing/receipts${typeQs}`),
        apiFetch('/master/groups'),
        apiFetch('/enach/mandates').catch(() => []),
        apiFetch('/enach/batches').catch(() => [])
      ]);
      setReceipts(Array.isArray(rcps) ? rcps : []);
      setGroups(Array.isArray(grps) ? grps : []);
      setEnachMandates(Array.isArray(mnds) ? mnds : []);
      setEnachDebits(Array.isArray(batches) ? batches : []);
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (!navContext) return;
    if (navContext.searchQuery !== undefined) {
      setQ(navContext.searchQuery || '');
      setPage(1);
    }
    if (navContext.openCollectModal && perms.create) {
      const mode = navContext.billingMode || 'GROUP';
      setCollectMode(mode);
      setCollectStep(2);
      setSelectedGroupId('');
      setGroupSheet([]);
      setBatchResult(null);
      setCollectOpen(true);
      if (mode === 'INDIVIDUAL') {
        loadIndividualSheet(navContext.frequency || 'WEEKLY');
      }
    }
  }, [navContext?.ts]);

  async function loadGroupSheet(groupId, dateOverride = null) {
    setSelectedGroupId(groupId);
    setSelectedGroupMemberLoanId('');
    if (!groupId) {
      setGroupSheet([]);
      return;
    }
    const targetDate = dateOverride || collectionDate;
    setSheetLoading(true);
    try {
      const res = await apiFetch(`/billing/group-sheet/${groupId}?date=${encodeURIComponent(targetDate)}`);
      const members = Array.isArray(res?.members) ? res.members : [];
      const rows = members.map((m) => ({
        ...m,
        payAmount: Number(m.total_due_now || 0) > 0 ? m.total_due_now : '',
        mode: paymentMode
      }));
      setGroupSheet(rows);
      if (rows.length > 0) {
        setSelectedGroupMemberLoanId(String(rows[0].loan_id));
      }
    } catch (err) {
      setGroupSheet([]);
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSheetLoading(false);
    }
  }

  async function loadIndividualSheet(freq, dateOverride = null) {
    setIndFreq(freq);
    const targetDate = dateOverride || collectionDate;
    setSheetLoading(true);
    try {
      const rows = await apiFetch(`/billing/individual-sheet?frequency=${freq}&date=${encodeURIComponent(targetDate)}`);
      const safeRows = Array.isArray(rows) ? rows : [];
      setIndSheet(
        safeRows.map((r) => ({
          ...r,
          interestPaid: '',
          principalPaid: '',
          payAmount: '',
          mode: paymentMode
        }))
      );
    } catch (err) {
      setIndSheet([]);
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSheetLoading(false);
    }
  }

  function handleCollectionDateChange(newDate) {
    setCollectionDate(newDate);
    if (!collectOpen || collectStep !== 2) return;
    if (collectMode === 'GROUP' && selectedGroupId) {
      loadGroupSheet(selectedGroupId, newDate);
    } else if (collectMode === 'INDIVIDUAL') {
      loadIndividualSheet(indFreq, newDate);
    }
  }

  function openCollectModal() {
    setCollectStep(financeType === 'BOTH' ? 1 : 2);
    const forcedMode = financeType === 'INDIVIDUAL' ? 'INDIVIDUAL' : 'GROUP';
    setCollectMode(forcedMode);
    setGroupCollectScope('GROUP_WISE');
    setSelectedGroupMemberLoanId('');
    setSelectedGroupId('');
    setGroupSheet([]);
    setIndSheet([]);
    setBatchResult(null);
    if (financeType === 'INDIVIDUAL') {
      loadIndividualSheet(defaultIndFreq);
    }
    const fallbackRcp = computeNextSequenceCode({
      prefixSettings: settings,
      typeKey: 'receipt',
      records: receipts,
      codeKey: 'receipt_no'
    });
    setNextReceiptNo(fallbackRcp);
    apiFetch('/billing/next-receipt-id?type=EMI')
      .then((res) => { if (res?.receiptNo) setNextReceiptNo(res.receiptNo); })
      .catch(() => {});
    setCollectOpen(true);
  }

  async function handleSaveBatch(rows) {
    const isMonthlyRed = collectMode === 'INDIVIDUAL' && indFreq === 'MONTHLY_REDUCING';
    const items = rows
      .filter((r) => Number(r.payAmount) > 0)
      .map((r) => ({
        loanId: r.loan_id,
        paidAmount: Number(r.payAmount),
        penaltyAmount: Number(r.penalty_due || 0),
        interestPaid: isMonthlyRed ? Number(r.interestPaid || 0) : undefined,
        principalPaid: isMonthlyRed ? Number(r.principalPaid || 0) : undefined,
        targetInstallmentNo: r.targetInstallmentNo || null,
        paymentMode: r.mode || paymentMode
      }));

    if (items.length === 0) {
      setBanner({ type: 'error', message: 'Enter at least one positive collection amount.' });
      return;
    }

    setSaving(true);
    try {
      const gps = await captureGpsTag(1).catch(() => null);
      const res = await recordBatchPayments({
        collectionDate,
        paymentMode,
        gps: gps ? { gpsLat: gps.lat, gpsLng: gps.lng, gpsCapturedAt: gps.capturedAt } : null,
        items,
        onDataChanged: async () => {
          await load();
          onDataChanged?.();
        }
      });
      setCollectOpen(false);
      if (res.receipts.length === 1) {
        setActiveReceipt(res.receipts[0]);
      } else {
        setBatchResult(res);
      }
      if (res.approvalStatus === 'PENDING') {
        setBanner({
          type: 'success',
          message: `Recorded ${res.receipts.length} receipt(s) and sent to Manager Approval Center.`
        });
      } else {
        setBanner({ type: 'success', message: `Recorded ${res.receipts.length} receipt(s) dated ${collectionDate}.` });
      }
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSaving(false);
    }
  }

  async function handleReprintReceipt(row) {
    try {
      const reprinted = await reprintReceipt({
        receipt: row,
        onDataChanged: () => load()
      });
      setActiveReceipt(reprinted);
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  async function logReceiptNotification(channel, row) {
    const mobile = row.customer_mobile || '9999999999';
    const msg = `Micro360 Receipt ${row.receipt_no}: Paid ${formatINR(row.paid_amount)} for Loan ${row.loan_no} on ${row.collection_date}. Balance: ${formatINR(row.balance_after)}.`;
    try {
      await apiFetch('/notifications/log', {
        method: 'POST',
        body: JSON.stringify({
          channel,
          recipientMobile: mobile,
          recipientName: row.customer_name || '',
          loanNo: row.loan_no || '',
          message: msg
        })
      });
      if (channel === 'SMS') {
        setBanner({ type: 'success', message: `SMS receipt alert logged for ${row.customer_name} (${mobile}).` });
      }
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  async function handleGenerateEnachBatch() {
    setSaving(true);
    try {
      const res = await apiFetch('/enach/batches/generate', {
        method: 'POST',
        body: JSON.stringify({ scheduledDate: enachDate })
      });
      setBanner({
        type: 'success',
        message: `Generated e-NACH batch ${res.batchCode} with ${res.count} debit item(s).`
      });
      await load();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSaving(false);
    }
  }

  async function handleSettleDebit(debitId, decision, reason = '') {
    setSaving(true);
    try {
      await apiFetch(`/enach/debits/${debitId}/settle`, {
        method: 'POST',
        body: JSON.stringify({ decision, bounceReason: reason })
      });
      setBounceTarget(null);
      setBanner({
        type: 'success',
        message: decision === 'CLEARED' ? 'e-NACH debit marked CLEARED and receipt posted.' : 'e-NACH debit marked BOUNCED.'
      });
      await load();
      onDataChanged?.();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSaving(false);
    }
  }

  const filtered = receipts.filter((r) => {
    const s = q.trim().toLowerCase();
    if (!s) return true;
    return [r.receipt_no, r.loan_no, r.customer_name, r.customer_mobile, r.group_name]
      .some((v) => String(v || '').toLowerCase().includes(s));
  });
  const paged = filtered.slice((page - 1) * 10, page * 10);

  const visibleGroupSheet = (collectMode === 'GROUP' && groupCollectScope === 'CUSTOMER_WISE' && selectedGroupMemberLoanId)
    ? groupSheet.filter((m) => String(m.loan_id) === String(selectedGroupMemberLoanId))
    : groupSheet;

  const activeRows = collectMode === 'GROUP' ? visibleGroupSheet : indSheet;
  const batchTotal = round2(activeRows.reduce((s, r) => s + Number(r.payAmount || 0) + Number(r.penalty_due || 0), 0));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">EMI Collection &amp; e-NACH Auto-Debit</h1>
          <p className="text-xs text-slate-500">Collect Group/Individual EMIs with GPS tagging, send WhatsApp/SMS receipts, and settle NPCI e-NACH batches.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-white border border-slate-200 p-1 text-xs font-semibold shadow-xs">
            <button
              type="button"
              onClick={() => setTab('COLLECTIONS')}
              className={`px-3.5 py-1.5 rounded-lg transition-all ${tab === 'COLLECTIONS' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}
            >
              EMI Receipts
            </button>
            <button
              type="button"
              onClick={() => setTab('ENACH')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-all ${tab === 'ENACH' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}
            >
              <Landmark className="w-3.5 h-3.5" /> e-NACH Auto-Debit Batches ({enachDebits.length})
            </button>
          </div>
          {perms.create && tab === 'COLLECTIONS' && (
            <button
              type="button"
              onClick={openCollectModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 shadow-sm shadow-indigo-600/20"
            >
              <Plus className="w-4 h-4" /> Collect EMI
            </button>
          )}
        </div>
      </div>

      <AlertBanner type={banner.type} message={banner.message} onDismiss={() => setBanner({ type: 'error', message: '' })} />

      {tab === 'COLLECTIONS' ? (
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
          <div className="p-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={q}
                  onChange={(e) => { setQ(e.target.value); setPage(1); }}
                  placeholder="Search receipt #, loan #, customer, group..."
                  className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                />
              </div>
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-semibold">
                {[
                  { key: 'ALL', label: 'All Receipts' },
                  { key: 'REGULAR', label: 'EMI' },
                  { key: 'SETTLEMENT', label: 'Settlements' }
                ].map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => {
                      setReceiptTypeFilter(opt.key);
                      setPage(1);
                      load(opt.key);
                    }}
                    className={`px-2.5 py-1 rounded-md transition-colors ${
                      receiptTypeFilter === opt.key ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <span className="text-xs text-slate-500 tabular-nums">{filtered.length} receipts</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[11px]">
                <tr>
                  <th className="py-3 px-4 font-semibold">Receipt No</th>
                  <th className="py-3 px-4 font-semibold">Date</th>
                  <th className="py-3 px-4 font-semibold">Customer / Group</th>
                  <th className="py-3 px-4 font-semibold">Loan No</th>
                  <th className="py-3 px-4 font-semibold">Mode</th>
                  <th className="py-3 px-4 font-semibold">Approval</th>
                  <th className="py-3 px-4 font-semibold text-right">Paid Amount</th>
                  <th className="py-3 px-4 font-semibold text-right">Balance After</th>
                  <th className="py-3 px-4 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paged.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-slate-400">
                      No EMI receipts recorded yet. Click "+ Collect EMI" to start collecting.
                    </td>
                  </tr>
                ) : (
                  paged.map((row) => {
                    const cleanDigits = String(row.customer_mobile || '').replace(/\D/g, '');
                    const waPhone = cleanDigits.length === 10 ? `91${cleanDigits}` : cleanDigits;
                    const waText = `Micro360 Receipt ${row.receipt_no}%0ALoan: ${row.loan_no}%0APaid: ${formatINR(row.paid_amount)}%0ABalance: ${formatINR(row.balance_after)}`;
                    const waHref = `https://wa.me/${waPhone}?text=${waText}`;
                    return (
                      <tr key={row.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-4">
                          <div className="font-mono-num font-semibold text-indigo-700">{row.receipt_no}</div>
                          {row.batch_receipt_no && (
                            <div className="text-[10px] text-slate-400 font-mono-num">Batch: {row.batch_receipt_no}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono-num text-slate-600">{row.collection_date}</td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">{row.customer_name}</div>
                          <div className="text-[11px] text-slate-400">{row.group_name || row.loan_category}</div>
                        </td>
                        <td className="py-3 px-4 font-mono-num text-slate-700">{row.loan_no}</td>
                        <td className="py-3 px-4"><StatusBadge status={row.payment_mode} /></td>
                        <td className="py-3 px-4"><StatusBadge status={row.approval_status || 'APPROVED'} /></td>
                        <td className="py-3 px-4 text-right font-mono-num font-bold text-emerald-700">{formatINR(row.paid_amount)}</td>
                        <td className="py-3 px-4 text-right font-mono-num text-slate-700">{formatINR(row.balance_after)}</td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleReprintReceipt(row)}
                              title="Reprint Thermal Receipt (54mm / 80mm)"
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              <span className="hidden lg:inline">Reprint</span>
                            </button>
                            <a
                              href={waHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => logReceiptNotification('WHATSAPP', row)}
                              title="Send Receipt on WhatsApp"
                              className="p-1.5 rounded-lg text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                            </a>
                            <button
                              type="button"
                              onClick={() => logReceiptNotification('SMS', row)}
                              title="Send SMS Receipt"
                              className="p-1.5 rounded-lg text-sky-700 bg-sky-50 border border-sky-200 hover:bg-sky-100"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                            </button>
                            <RowActionMenu
                              actions={[
                                { label: 'View / Print Receipt', icon: Printer, highlight: true, onClick: () => setActiveReceipt(row) },
                                { label: 'Reprint (Mark REPRINT)', icon: Printer, onClick: () => handleReprintReceipt(row) },
                                { label: 'Passbook / Card', icon: BookOpen, onClick: () => setPassbookLoanId(row.loan_id) }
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
      ) : (
        <div className="space-y-4">
          {/* e-NACH Controls & Active Mandates Summary */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <div>
                <div className="text-slate-500">Registered Mandates</div>
                <div className="text-lg font-extrabold text-slate-900 font-mono-num">{enachMandates.length}</div>
              </div>
              <div>
                <div className="text-slate-500">Active Mandates</div>
                <div className="text-lg font-extrabold text-emerald-700 font-mono-num">
                  {enachMandates.filter((m) => m.mandate_status === 'ACTIVE').length}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Scheduled Debits</div>
                <div className="text-lg font-extrabold text-indigo-700 font-mono-num">
                  {enachDebits.filter((d) => d.status === 'SCHEDULED').length}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input
                type="date"
                value={enachDate}
                onChange={(e) => setEnachDate(e.target.value)}
                className="px-3 py-2 border border-slate-200 rounded-lg font-mono-num bg-white"
              />
              {perms.create && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleGenerateEnachBatch}
                  className="inline-flex items-center gap-1.5 px-4 py-2 font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50"
                >
                  <Landmark className="w-3.5 h-3.5" /> Generate Debit Batch
                </button>
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-800">
              e-NACH Auto-Debit Presentation Queue
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[11px]">
                  <tr>
                    <th className="py-2.5 px-4">Batch Code</th>
                    <th className="py-2.5 px-4">Loan &amp; Customer</th>
                    <th className="py-2.5 px-4">Bank &amp; UMRN</th>
                    <th className="py-2.5 px-4">Scheduled</th>
                    <th className="py-2.5 px-4 text-right">Debit Amount</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Settlement</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {enachDebits.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-400">
                        No e-NACH debit batches generated yet. Enable e-NACH on a Loan and click &ldquo;Generate Debit Batch&rdquo;.
                      </td>
                    </tr>
                  ) : (
                    enachDebits.map((d) => (
                      <tr key={d.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-mono-num font-bold text-indigo-700">{d.batch_code}</td>
                        <td className="py-2.5 px-4">
                          <div className="font-semibold text-slate-900">{d.customer_name}</div>
                          <div className="text-[11px] font-mono-num text-slate-500">{d.loan_no}</div>
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-slate-800">{d.bank_name} ({d.ifsc_code})</div>
                          <div className="text-[11px] font-mono-num text-slate-400">UMRN: {d.umrn}</div>
                        </td>
                        <td className="py-2.5 px-4 font-mono-num text-slate-600">{d.scheduled_date}</td>
                        <td className="py-2.5 px-4 text-right font-mono-num font-bold text-slate-900">{formatINR(d.debit_amount)}</td>
                        <td className="py-2.5 px-4">
                          <StatusBadge status={d.status} />
                          {d.bounce_reason && <div className="text-[10px] text-rose-600 mt-0.5">{d.bounce_reason}</div>}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          {d.status === 'SCHEDULED' ? (
                            <div className="inline-flex gap-1.5">
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => handleSettleDebit(d.id, 'CLEARED')}
                                className="px-2.5 py-1 font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700"
                              >
                                Mark Cleared
                              </button>
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => {
                                  setBounceTarget(d);
                                  setBounceReason('Insufficient Funds (R01)');
                                }}
                                className="px-2.5 py-1 font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg hover:bg-rose-100"
                              >
                                Mark Bounced
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">Settled</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Collect EMI Modal */}
      <Modal
        open={collectOpen}
        title={
          collectStep === 1
            ? 'Collect EMI — Choose Collection Type'
            : collectMode === 'GROUP'
            ? 'Group Loan EMI Collection Sheet'
            : 'Individual Loan EMI Collection Sheet'
        }
        subtitle={
          collectStep === 1
            ? 'Select Group Loan sheet or Individual Loan frequency collection list.'
            : 'Enter collected amounts and click Save Collection to generate receipts.'
        }
        onClose={() => setCollectOpen(false)}
        maxWidth={collectStep === 1 ? 'max-w-lg' : 'max-w-5xl'}
      >
        {collectStep === 1 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                setCollectMode('GROUP');
                setCollectStep(2);
              }}
              className="p-5 border border-slate-200 rounded-xl hover:border-indigo-500 hover:bg-indigo-50/50 text-left transition-all"
            >
              <Users className="w-6 h-6 text-indigo-600 mb-2" />
              <div className="text-sm font-semibold text-slate-900">Group Loan</div>
              <div className="text-xs text-slate-500 mt-1">Select a Group to load all member EMIs, savings, and arrears in one sheet.</div>
            </button>
            <button
              type="button"
              onClick={() => {
                setCollectMode('INDIVIDUAL');
                setCollectStep(2);
                loadIndividualSheet(indFreq);
              }}
              className="p-5 border border-slate-200 rounded-xl hover:border-indigo-500 hover:bg-indigo-50/50 text-left transition-all"
            >
              <User className="w-6 h-6 text-indigo-600 mb-2" />
              <div className="text-sm font-semibold text-slate-900">Individual Loan</div>
              <div className="text-xs text-slate-500 mt-1">Filter by Daily, Weekly, Bi-Weekly, or Monthly to view active due customers.</div>
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
              {collectMode === 'GROUP' ? (
                <div className="sm:col-span-2 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-[11px] font-medium text-slate-600">Select Group &amp; Collection Scope</label>
                    <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-[11px] font-semibold">
                      <button
                        type="button"
                        onClick={() => setGroupCollectScope('GROUP_WISE')}
                        className={`px-2.5 py-1 rounded-md transition-colors ${
                          groupCollectScope === 'GROUP_WISE' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        Group-Wise
                      </button>
                      <button
                        type="button"
                        onClick={() => setGroupCollectScope('CUSTOMER_WISE')}
                        className={`px-2.5 py-1 rounded-md transition-colors ${
                          groupCollectScope === 'CUSTOMER_WISE' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        Customer-Wise
                      </button>
                    </div>
                  </div>
                  <div className={`grid gap-2 ${groupCollectScope === 'CUSTOMER_WISE' ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
                    <select
                      value={selectedGroupId}
                      onChange={(e) => loadGroupSheet(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="">Choose Group to Load Members</option>
                      {groups.map((g) => (
                        <option key={g.id} value={g.id}>{g.group_name} ({g.collection_type} · {g.collection_day})</option>
                      ))}
                    </select>
                    {groupCollectScope === 'CUSTOMER_WISE' && (
                      <select
                        value={selectedGroupMemberLoanId}
                        onChange={(e) => setSelectedGroupMemberLoanId(e.target.value)}
                        disabled={groupSheet.length === 0}
                        className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white disabled:bg-slate-100"
                      >
                        <option value="">All Members ({groupSheet.length})</option>
                        {groupSheet.map((m) => (
                          <option key={m.loan_id} value={m.loan_id}>
                            {m.customer_name} ({m.loan_no} · Due {formatINR(m.total_due_now)})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>
              ) : (
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Collection Frequency</label>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                    {enabledIndTypes.map((freq) => (
                      <button
                        key={freq.key}
                        type="button"
                        onClick={() => loadIndividualSheet(freq.key)}
                        className={`py-2 px-2 text-[11px] font-semibold rounded-lg border transition-colors ${
                          indFreq === freq.key
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {freq.key === 'MONTHLY_REDUCING' ? 'Monthly Int. (Flat)' : freq.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Collection Date <span className="text-slate-400">(Backdate OK)</span>
                </label>
                <input
                  type="date"
                  value={collectionDate}
                  onChange={(e) => handleCollectionDateChange(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white font-mono-num"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Default Mode</label>
                <select
                  value={paymentMode}
                  onChange={(e) => setPaymentMode(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                >
                  <option value="CASH">Cash</option>
                  <option value="UPI">UPI</option>
                  <option value="BANK">Bank</option>
                </select>
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="max-h-80 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  {collectMode === 'INDIVIDUAL' && indFreq === 'MONTHLY_REDUCING' ? (
                    <>
                      <thead className="bg-slate-50 sticky top-0 border-b border-slate-200 text-[11px] text-slate-500">
                        <tr>
                          <th className="py-2.5 px-3">Customer</th>
                          <th className="py-2.5 px-3">Loan #</th>
                          <th className="py-2.5 px-3">Due Date</th>
                          <th className="py-2.5 px-3 text-right">Rem. Principal</th>
                          <th className="py-2.5 px-3 text-right">Monthly Int. Due</th>
                          <th className="py-2.5 px-3">Interest Paid (₹)</th>
                          <th className="py-2.5 px-3">Part-Principal (₹)</th>
                          <th className="py-2.5 px-3">Next Month Preview</th>
                          <th className="py-2.5 px-3">Mode</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {sheetLoading ? (
                          <tr>
                            <td colSpan={9} className="py-8 text-center text-slate-500">
                              Loading Monthly Interest (Flat) collection sheet...
                            </td>
                          </tr>
                        ) : activeRows.length === 0 ? (
                          <tr>
                            <td colSpan={9} className="py-8 text-center text-slate-400">
                              No active Individual loans found under Monthly Interest (Flat).
                            </td>
                          </tr>
                        ) : (
                          activeRows.map((row, idx) => {
                            const intDue = Number(row.interest_due_now || row.emi_due || 0);
                            const outPrin = Number(row.outstanding_principal || 0);
                            const prinPaidNum = Math.min(outPrin, Math.max(0, Number(row.principalPaid || 0)));
                            const newOutPrin = Math.max(0, round2(outPrin - prinPaidNum));
                            const origPrin = Number(row.principal_amount || outPrin);
                            const nextInt = newOutPrin <= 0.01 ? 0 : round2((origPrin * Number(row.monthly_interest_rate || 0)) / 100);
                            return (
                              <tr key={row.loan_id} className="hover:bg-slate-50">
                                <td className="py-2 px-3">
                                  <div className="font-medium text-slate-900">{row.customer_name}</div>
                                  <div className="text-[11px] text-slate-400 font-mono-num">{row.customer_mobile}</div>
                                </td>
                                <td className="py-2 px-3">
                                  <div className="font-mono-num font-semibold text-indigo-700">{row.loan_no}</div>
                                  <div className="text-[10px] font-mono-num text-violet-700 font-semibold">{row.monthly_interest_rate}% / mo</div>
                                </td>
                                <td className="py-2 px-3 font-mono-num">
                                  <div>{row.due_date}</div>
                                  {row.due_status && <StatusBadge status={row.due_status} />}
                                </td>
                                <td className="py-2 px-3 text-right font-mono-num font-bold text-slate-900">{formatINR(outPrin)}</td>
                                <td className="py-2 px-3 text-right font-mono-num font-semibold text-indigo-700">{formatINR(intDue)}</td>
                                <td className="py-2 px-3">
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="number"
                                      min={0}
                                      step="0.01"
                                      placeholder={String(intDue)}
                                      value={row.interestPaid}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setIndSheet((prev) => prev.map((r, i) => {
                                          if (i !== idx) return r;
                                          const tot = round2(Number(val || 0) + Number(r.principalPaid || 0));
                                          return { ...r, interestPaid: val, payAmount: tot > 0 ? tot : '' };
                                        }));
                                      }}
                                      className="w-24 px-2 py-1 text-xs border border-slate-200 rounded-md font-mono-num"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setIndSheet((prev) => prev.map((r, i) => {
                                          if (i !== idx) return r;
                                          const tot = round2(intDue + Number(r.principalPaid || 0));
                                          return { ...r, interestPaid: intDue, payAmount: tot > 0 ? tot : '' };
                                        }));
                                      }}
                                      className="text-[11px] font-semibold text-indigo-600 hover:underline"
                                    >
                                      Int
                                    </button>
                                  </div>
                                </td>
                                <td className="py-2 px-3">
                                  <input
                                    type="number"
                                    min={0}
                                    max={outPrin}
                                    step="0.01"
                                    placeholder="0"
                                    value={row.principalPaid}
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      const clamped = raw === '' ? '' : Math.min(outPrin, Math.max(0, Number(raw)));
                                      setIndSheet((prev) => prev.map((r, i) => {
                                        if (i !== idx) return r;
                                        const tot = round2(Number(r.interestPaid || 0) + Number(clamped || 0));
                                        return { ...r, principalPaid: raw === '' ? '' : clamped, payAmount: tot > 0 ? tot : '' };
                                      }));
                                    }}
                                    className="w-24 px-2 py-1 text-xs border border-slate-200 rounded-md font-mono-num"
                                  />
                                </td>
                                <td className="py-2 px-3 text-[11px] font-mono-num">
                                  <div className="text-slate-700">Bal: <strong>{formatINR(newOutPrin)}</strong></div>
                                  <div className="text-emerald-700 font-semibold">
                                    {newOutPrin <= 0.01 ? 'Closed (₹0/mo)' : `Flat Int: ${formatINR(nextInt)}/mo`}
                                  </div>
                                </td>
                                <td className="py-2 px-3">
                                  <select
                                    value={row.mode}
                                    onChange={(e) => {
                                      const m = e.target.value;
                                      setIndSheet((prev) => prev.map((r, i) => i === idx ? { ...r, mode: m } : r));
                                    }}
                                    className="px-2 py-1 text-xs border border-slate-200 rounded-md bg-white"
                                  >
                                    <option value="CASH">Cash</option>
                                    <option value="UPI">UPI</option>
                                    <option value="BANK">Bank</option>
                                  </select>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </>
                  ) : (
                    <>
                      <thead className="bg-slate-50 sticky top-0 border-b border-slate-200 text-[11px] text-slate-500">
                        <tr>
                          <th className="py-2.5 px-3">Customer</th>
                          <th className="py-2.5 px-3">Loan # / Term</th>
                          <th className="py-2.5 px-3">Due Date</th>
                          <th className="py-2.5 px-3 text-right">Due EMI</th>
                          <th className="py-2.5 px-3 text-right">Savings</th>
                          <th className="py-2.5 px-3 text-right">Arrears</th>
                          <th className="py-2.5 px-3 text-right">Penalty</th>
                          <th className="py-2.5 px-3">Pay Amount</th>
                          <th className="py-2.5 px-3 text-right">Due Part Unpaid</th>
                          <th className="py-2.5 px-3">Mode</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {sheetLoading ? (
                          <tr>
                            <td colSpan={10} className="py-8 text-center text-slate-500">
                              Loading EMI collection sheet...
                            </td>
                          </tr>
                        ) : activeRows.length === 0 ? (
                          <tr>
                            <td colSpan={10} className="py-8 text-center text-slate-400">
                              {collectMode === 'GROUP'
                                ? 'Select a Group above to load active member loans.'
                                : `No active Individual loans found under ${indFreq} frequency.`}
                            </td>
                          </tr>
                        ) : (
                          activeRows.map((row) => {
                            const gsIdx = collectMode === 'GROUP'
                              ? groupSheet.findIndex((g) => Number(g.loan_id) === Number(row.loan_id))
                              : indSheet.findIndex((ind) => Number(ind.loan_id) === Number(row.loan_id));
                            const unpaidTermList = Array.isArray(row.unpaid_installments) ? row.unpaid_installments : [];
                            const selectedInstNo = row.targetInstallmentNo || row.installment_no;
                            const activeInstObj = unpaidTermList.find((u) => Number(u.installment_no) === Number(selectedInstNo));
                            const selectedDueAmt = activeInstObj ? Number(activeInstObj.unpaid_balance || 0) : Number(row.total_due_now || 0);
                            const duePartBalance = round2(Math.max(0, selectedDueAmt - Number(row.payAmount || 0)));
                            return (
                              <tr key={row.loan_id} className="hover:bg-slate-50">
                                <td className="py-2 px-3">
                                  <div className="font-medium text-slate-900">{row.customer_name}</div>
                                  <div className="text-[11px] text-slate-400 font-mono-num">{row.customer_mobile}</div>
                                </td>
                                <td className="py-2 px-3">
                                  <div className="font-mono-num text-indigo-700 font-semibold">{row.loan_no}</div>
                                  {unpaidTermList.length > 0 ? (
                                    <select
                                      value={selectedInstNo}
                                      onChange={(e) => {
                                        const tNo = Number(e.target.value);
                                        const instObj = unpaidTermList.find((u) => Number(u.installment_no) === tNo);
                                        const upd = (r, i) => i === gsIdx ? {
                                          ...r,
                                          targetInstallmentNo: tNo,
                                          due_date: instObj?.due_date || r.due_date,
                                          payAmount: instObj ? instObj.unpaid_balance : r.payAmount
                                        } : r;
                                        if (collectMode === 'GROUP') setGroupSheet((prev) => prev.map(upd));
                                        else setIndSheet((prev) => prev.map(upd));
                                      }}
                                      className="mt-0.5 px-1.5 py-0.5 text-[10px] border border-slate-200 rounded bg-white font-mono-num"
                                    >
                                      {unpaidTermList.map((u) => (
                                        <option key={u.installment_no} value={u.installment_no}>
                                          Term #{u.installment_no} ({formatINR(u.unpaid_balance)})
                                        </option>
                                      ))}
                                    </select>
                                  ) : (
                                    <div className="text-[10px] text-slate-500 font-mono-num">Term #{row.installment_no}</div>
                                  )}
                                </td>
                                <td className="py-2 px-3 font-mono-num">
                                  <div>{row.due_date}</div>
                                  {row.collection_date_shifted && <button type="button" onClick={() => handleCollectionDateChange(row.scheduled_collection_date)} className="text-[10px] text-amber-700 underline">Use {row.scheduled_collection_date} (previous workday)</button>}
                                  {row.due_status && <StatusBadge status={row.due_status} />}
                                </td>
                                <td className="py-2 px-3 text-right font-mono-num">{formatINR(row.emi_due)}</td>
                                <td className="py-2 px-3 text-right font-mono-num">{formatINR(row.savings_due)}</td>
                                <td className="py-2 px-3 text-right font-mono-num text-rose-600">{formatINR(row.arrears_due)}</td>
                                <td className="py-2 px-3 text-right font-mono-num text-amber-700">{formatINR(row.penalty_due)}</td>
                                <td className="py-2 px-3">
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="number"
                                      min={0}
                                      step="0.01"
                                      placeholder={String(selectedDueAmt)}
                                      value={row.payAmount}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        if (collectMode === 'GROUP') {
                                          setGroupSheet((prev) => prev.map((r, i) => i === gsIdx ? { ...r, payAmount: val } : r));
                                        } else {
                                          setIndSheet((prev) => prev.map((r, i) => i === gsIdx ? { ...r, payAmount: val } : r));
                                        }
                                      }}
                                      className="w-24 px-2 py-1 text-xs border border-slate-200 rounded-md font-mono-num"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (collectMode === 'GROUP') {
                                          setGroupSheet((prev) => prev.map((r, i) => i === gsIdx ? { ...r, payAmount: selectedDueAmt } : r));
                                        } else {
                                          setIndSheet((prev) => prev.map((r, i) => i === gsIdx ? { ...r, payAmount: selectedDueAmt } : r));
                                        }
                                      }}
                                      className="text-[11px] text-indigo-600 hover:underline"
                                    >
                                      Due
                                    </button>
                                  </div>
                                </td>
                                <td className={`py-2 px-3 text-right font-mono-num font-bold ${duePartBalance > 0.01 ? 'text-amber-700' : 'text-emerald-700'}`}>
                                  {formatINR(duePartBalance)}
                                </td>
                                <td className="py-2 px-3">
                                  <select
                                    value={row.mode}
                                    onChange={(e) => {
                                      const m = e.target.value;
                                      if (collectMode === 'GROUP') {
                                        setGroupSheet((prev) => prev.map((r, i) => i === gsIdx ? { ...r, mode: m } : r));
                                      } else {
                                        setIndSheet((prev) => prev.map((r, i) => i === gsIdx ? { ...r, mode: m } : r));
                                      }
                                    }}
                                    className="px-2 py-1 text-xs border border-slate-200 rounded-md bg-white"
                                  >
                                    <option value="CASH">Cash</option>
                                    <option value="UPI">UPI</option>
                                    <option value="BANK">Bank</option>
                                  </select>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </>
                  )}
                </table>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <div className="flex items-center gap-3">
                <button type="button" onClick={() => setCollectStep(1)} className="text-xs text-slate-500 hover:text-slate-900">
                  ← Change Collection Type
                </button>
                {nextReceiptNo && (
                  <span className="px-2 py-0.5 text-[11px] font-mono-num font-semibold rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                    Next Receipt ID: {nextReceiptNo}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-4">
                <div className="text-xs text-slate-600">
                  Batch Total: <strong className="font-mono-num text-sm text-indigo-700">{formatINR(batchTotal)}</strong>
                </div>
                <button
                  type="button"
                  disabled={saving || batchTotal <= 0}
                  onClick={() => handleSaveBatch(activeRows)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> {saving ? 'Recording...' : 'Save Collection & Print Receipts'}
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Group Batch Receipts Summary Modal */}
      <Modal
        open={Boolean(batchResult)}
        title={`Group Batch Receipts · ${batchResult?.batchReceiptNo || ''}`}
        subtitle={`${batchResult?.receipts?.length || 0} member receipts generated`}
        onClose={() => setBatchResult(null)}
        maxWidth="max-w-2xl"
      >
        {batchResult && (
          <div className="space-y-3 text-xs group-batch-print">
            <table className="w-full text-left border border-slate-200 rounded-lg overflow-hidden">
              <thead className="bg-slate-50 text-[11px] text-slate-500">
                <tr>
                  <th className="py-2 px-3">Receipt #</th>
                  <th className="py-2 px-3">Customer</th>
                  <th className="py-2 px-3">Loan #</th>
                  <th className="py-2 px-3 text-right">Paid</th>
                  <th className="py-2 px-3 text-right">Print</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {batchResult.receipts.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2 px-3 font-mono-num text-indigo-700">{r.receipt_no}</td>
                    <td className="py-2 px-3 font-medium">{r.customer_name}</td>
                    <td className="py-2 px-3 font-mono-num">{r.loan_no}</td>
                    <td className="py-2 px-3 text-right font-mono-num font-semibold">{formatINR(r.paid_amount)}</td>
                    <td className="py-2 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => setActiveReceipt(r)}
                        className="text-indigo-600 font-medium hover:underline"
                      >
                        Print / WhatsApp
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex justify-end gap-2 no-print">
              <button type="button" onClick={() => printElement('.group-batch-print', { title: 'Group Collection Receipts' })} className="px-4 py-1.5 text-xs font-semibold text-white bg-indigo-600 rounded-lg">
                Print Group Sheet
              </button>
              <button type="button" onClick={() => setBatchResult(null)} className="px-4 py-1.5 text-xs border border-slate-200 rounded-lg">
                Done
              </button>
            </div>
          </div>
        )}
      </Modal>

      <ThermalReceiptModal
        receipt={activeReceipt}
        receiptSettings={settings?.receipt_design}
        companyProfile={settings?.company_profile}
        onClose={() => setActiveReceipt(null)}
      />

      <PassbookModal
        open={Boolean(passbookLoanId)}
        loanId={passbookLoanId}
        settings={settings}
        onClose={() => setPassbookLoanId(null)}
      />

      {/* e-NACH Bounce Reason Modal */}
      <Modal
        open={Boolean(bounceTarget)}
        title={bounceTarget ? `Mark e-NACH Debit Bounced · ${bounceTarget.batch_code}` : ''}
        subtitle={bounceTarget ? `${bounceTarget.customer_name} (${bounceTarget.loan_no}) · ${formatINR(bounceTarget.debit_amount)}` : ''}
        onClose={() => setBounceTarget(null)}
        maxWidth="max-w-md"
      >
        {bounceTarget && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSettleDebit(bounceTarget.id, 'BOUNCED', bounceReason);
            }}
            className="space-y-3.5 text-sm"
          >
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">NPCI Return / Bounce Reason</label>
              <select
                value={bounceReason}
                onChange={(e) => setBounceReason(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="Insufficient Funds (R01)">Insufficient Funds (R01)</option>
                <option value="Account Closed / Frozen (R02)">Account Closed / Frozen (R02)</option>
                <option value="Mandate Paused / Revoked by Customer (R10)">Mandate Paused / Revoked by Customer (R10)</option>
                <option value="Exceeds Max Debit Limit (R06)">Exceeds Max Debit Limit (R06)</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setBounceTarget(null)} className="px-4 py-1.5 border border-slate-200 rounded-lg">Cancel</button>
              <button type="submit" disabled={saving} className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-rose-600 text-white font-semibold rounded-lg hover:bg-rose-700">
                <ShieldAlert className="w-4 h-4" /> Confirm Bounced
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
