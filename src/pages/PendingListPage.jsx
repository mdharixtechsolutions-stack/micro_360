import React, { useEffect, useState } from 'react';
import { Search, Receipt, Download, MessageCircle, MessageSquare, ShieldAlert } from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { formatINR } from '../utils/finance.js';
import { exportToExcel } from '../utils/exportUtils.js';
import { AlertBanner, Modal, Pagination, RowActionMenu, StatusBadge } from '../components/UiPrimitives.jsx';
import { getFinanceType } from '../domain/settingsConfig.js';

const AGING_FILTERS = [
  { key: 'ALL', label: 'All Aging' },
  { key: '1_30', label: '1–30 Days' },
  { key: '31_60', label: '31–60 Days' },
  { key: '61_90', label: '61–90 Days' },
  { key: '90_PLUS', label: '90+ Days' }
];

function matchAgingBucket(daysPastDue, agingKey) {
  const d = Number(daysPastDue || 0);
  if (agingKey === '1_30') return d >= 1 && d <= 30;
  if (agingKey === '31_60') return d >= 31 && d <= 60;
  if (agingKey === '61_90') return d >= 61 && d <= 90;
  if (agingKey === '90_PLUS') return d > 90;
  return true;
}

export default function PendingListPage({ navContext, settings, onCollectShortcut }) {
  const financeType = getFinanceType(settings);
  const [rows, setRows] = useState([]);
  const [branches, setBranches] = useState([]);
  const [groups, setGroups] = useState([]);
  const [scope, setScope] = useState(
    financeType === 'GROUP' ? 'group' : financeType === 'INDIVIDUAL' ? 'individual' : 'all'
  );
  const [aging, setAging] = useState('ALL');
  const [branchId, setBranchId] = useState('');
  const [groupId, setGroupId] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [banner, setBanner] = useState({ type: 'error', message: '' });

  const [waiverTarget, setWaiverTarget] = useState(null);
  const [waiverForm, setWaiverForm] = useState({ penaltyAmount: 0, waiverAmount: 0, reason: '' });
  const [savingWaiver, setSavingWaiver] = useState(false);
  const [loading, setLoading] = useState(true);

  async function load(overrides = {}) {
    setLoading(true);
    setBanner((prev) => (prev.type === 'error' ? { type: 'error', message: '' } : prev));
    try {
      const effLoanType = financeType === 'GROUP' ? 'GROUP' : financeType === 'INDIVIDUAL' ? 'INDIVIDUAL' : '';
      const params = new URLSearchParams({
        scope: overrides.scope ?? scope,
        aging: overrides.aging ?? aging,
        loanType: effLoanType,
        date,
        branchId,
        groupId,
        q: overrides.q ?? q
      });
      const data = await apiFetch(`/pending?${params.toString()}`);
      setRows(Array.isArray(data) ? data : []);
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setLoading(false);
    }
  }

  async function logReminder(channel, row) {
    const mobile = row.customer_mobile || '9999999999';
    const msg = `Micro360 EMI Reminder: Dear ${row.customer_name}, EMI #${row.installment_no} of ${formatINR(row.pending_amount)} for Loan ${row.loan_no} (Due ${row.due_date}) is pending.`;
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
        setBanner({ type: 'success', message: `SMS overdue reminder sent & logged for ${row.customer_name} (${mobile}).` });
      }
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  function openWaiverModal(row) {
    const estPenalty = Number(row.estimated_penalty || Math.round(Number(row.pending_amount || 0) * 0.02));
    setWaiverTarget(row);
    setWaiverForm({
      penaltyAmount: estPenalty,
      waiverAmount: estPenalty,
      reason: ''
    });
  }

  async function handleSubmitWaiver(e) {
    e.preventDefault();
    if (!waiverTarget) return;
    setSavingWaiver(true);
    try {
      await apiFetch('/penalty-waivers', {
        method: 'POST',
        body: JSON.stringify({
          loanId: waiverTarget.loan_id,
          installmentId: waiverTarget.id,
          overdueAmount: Number(waiverTarget.pending_amount || 0),
          penaltyAmount: Number(waiverForm.penaltyAmount || 0),
          waiverAmount: Number(waiverForm.waiverAmount || 0),
          reason: waiverForm.reason
        })
      });
      setWaiverTarget(null);
      setBanner({ type: 'success', message: `Penalty waiver request submitted for Manager approval (${waiverTarget.loan_no}).` });
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSavingWaiver(false);
    }
  }

  useEffect(() => {
    Promise.all([apiFetch('/master/branches'), apiFetch('/master/groups')])
      .then(([brs, grps]) => {
        setBranches(brs);
        setGroups(grps);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!navContext) return;
    const nextScope = navContext.scope ?? scope;
    const nextQ = navContext.searchQuery ?? '';
    if (navContext.scope !== undefined) setScope(nextScope);
    if (navContext.searchQuery !== undefined) setQ(nextQ);
    setPage(1);
    load({ scope: nextScope, q: nextQ });
  }, [navContext?.ts]);

  useEffect(() => {
    load();
  }, [scope, aging, date, branchId, groupId, financeType]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setPage(1);
    }, 100);
    return () => clearTimeout(timer);
  }, [q]);

  const filteredRows = (Array.isArray(rows) ? rows : []).filter((row) => {
    if (financeType === 'GROUP' && row.loan_category !== 'GROUP') return false;
    if (financeType === 'INDIVIDUAL' && row.loan_category !== 'INDIVIDUAL') return false;
    if (!matchAgingBucket(row.days_past_due, aging)) return false;
    const kw = q.trim().toLowerCase();
    if (!kw) return true;
    return [row.loan_no, row.customer_name, row.customer_mobile, row.customer_code, row.group_name, row.branch_name, row.due_date]
      .some((v) => String(v || '').toLowerCase().includes(kw));
  });

  const paged = filteredRows.slice((page - 1) * 12, page * 12);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Pending & Overdue Follow-ups</h1>
          <p className="text-xs text-slate-500">Track due today, overdue arrears, and upcoming Group & Individual installments.</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => exportToExcel('Micro360_Pending_List', 'Pending', [
              { key: 'loan_no', label: 'Loan No' },
              { key: 'customer_name', label: 'Customer' },
              { key: 'customer_mobile', label: 'Mobile' },
              { key: 'installment_no', label: 'Term #' },
              { key: 'due_date', label: 'Due Date' },
              { key: 'pending_since', label: 'Pending Since' },
              { key: 'days_past_due', label: 'Aging Days' },
              { key: 'pending_amount', label: 'Pending Amount' },
              { key: 'estimated_penalty', label: 'Estimated Penalty' }
            ], filteredRows)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
          >
            <Download className="w-3.5 h-3.5" /> Export Excel
          </button>
          <button
            type="button"
            onClick={onCollectShortcut}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 shadow-sm shadow-indigo-600/20"
          >
            <Receipt className="w-3.5 h-3.5" /> Collect EMI
          </button>
        </div>
      </div>

      <AlertBanner type={banner.type} message={banner.message} onDismiss={() => setBanner({ type: 'error', message: '' })} />

      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        <div className="p-3.5 border-b border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          <div className="relative lg:col-span-2">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={q}
              onChange={(e) => { setQ(e.target.value); setPage(1); }}
              onKeyDown={(e) => e.key === 'Enter' && load()}
              placeholder="Search loan #, customer, mobile, group..."
              className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>
          <select
            value={aging}
            onChange={(e) => { setAging(e.target.value); setPage(1); }}
            className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-white font-medium text-slate-700"
          >
            {AGING_FILTERS.map((ag) => (
              <option key={ag.key} value={ag.key}>{ag.label}</option>
            ))}
          </select>
          <select
            value={scope}
            onChange={(e) => { setScope(e.target.value); setPage(1); }}
            className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
          >
            <option value="all">All Pending</option>
            <option value="today">Due Today</option>
            <option value="overdue">Overdue Only</option>
            {financeType !== 'INDIVIDUAL' && <option value="group">Group Loans</option>}
            {financeType !== 'GROUP' && <option value="individual">Individual Loans</option>}
          </select>
          <select
            value={branchId}
            onChange={(e) => { setBranchId(e.target.value); setPage(1); }}
            className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
          >
            <option value="">All Branches</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.branch_name}</option>)}
          </select>
          {financeType !== 'INDIVIDUAL' ? (
            <select
              value={groupId}
              onChange={(e) => { setGroupId(e.target.value); setPage(1); }}
              className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
            >
              <option value="">All Groups</option>
              {groups.map((g) => <option key={g.id} value={g.id}>{g.group_name}</option>)}
            </select>
          ) : (
            <div className="flex items-center justify-end text-xs font-mono-num text-slate-500 px-2">
              {filteredRows.length} due(s)
            </div>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[11px]">
              <tr>
                <th className="py-3 px-4 font-semibold">Loan #</th>
                <th className="py-3 px-4 font-semibold">Customer / Group</th>
                <th className="py-3 px-4 font-semibold">Term & Frequency</th>
                <th className="py-3 px-4 font-semibold">Due Date</th>
                <th className="py-3 px-4 font-semibold">Pending Since / After Pending Date</th>
                <th className="py-3 px-4 font-semibold text-right">Aging</th>
                <th className="py-3 px-4 font-semibold text-right">Pending Due</th>
                <th className="py-3 px-4 font-semibold text-right">Penalty</th>
                <th className="py-3 px-4 font-semibold">Status</th>
                <th className="py-3 px-4 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && paged.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-slate-500">
                    Loading pending installments...
                  </td>
                </tr>
              ) : paged.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-slate-400">
                    No pending installments matching current filters.
                  </td>
                </tr>
              ) : (
                paged.map((row) => {
                  const daysPastDue = Number(row.days_past_due || 0);
                  const isOverdue = daysPastDue > 0;
                  const cleanDigits = String(row.customer_mobile || '').replace(/\D/g, '');
                  const waPhone = cleanDigits.length === 10 ? `91${cleanDigits}` : cleanDigits;
                  const waMsg = `Micro360 EMI Reminder%0ADear ${row.customer_name}, EMI #${row.installment_no} of ${formatINR(row.pending_amount)} for Loan ${row.loan_no} (Due ${row.due_date}) is pending.`;
                  const waHref = `https://wa.me/${waPhone}?text=${waMsg}`;
                  return (
                    <tr key={row.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 font-mono-num font-semibold text-indigo-700">{row.loan_no}</td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{row.customer_name}</div>
                        <div className="text-[11px] text-slate-400">
                          {row.customer_mobile} {row.group_name ? `· ${row.group_name}` : ''}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono-num text-slate-600">
                        #{row.installment_no} ({row.installment_frequency})
                      </td>
                      <td className="py-3 px-4 font-mono-num text-slate-700">{row.due_date}</td>
                      <td className="py-3 px-4 font-mono-num text-slate-700">{row.pending_since || row.due_date}</td>
                      <td className="py-3 px-4 text-right font-mono-num text-slate-700">{daysPastDue > 0 ? `${daysPastDue} days` : '0 days'}</td>
                      <td className="py-3 px-4 text-right font-mono-num font-bold text-slate-900">
                        {formatINR(row.pending_amount)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-num font-semibold text-amber-700">{formatINR(row.estimated_penalty || 0)}</td>
                      <td className="py-3 px-4">
                        <StatusBadge status={isOverdue ? `OVERDUE ${daysPastDue}d` : row.status} />
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1">
                          <a
                            href={waHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => logReminder('WHATSAPP', row)}
                            title="Send WhatsApp Reminder"
                            className="p-1.5 rounded-lg text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                          </a>
                          <button
                            type="button"
                            onClick={() => logReminder('SMS', row)}
                            title="Send SMS Reminder"
                            className="p-1.5 rounded-lg text-sky-700 bg-sky-50 border border-sky-200 hover:bg-sky-100"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                          </button>
                          <RowActionMenu
                            actions={[
                              { label: 'Collect EMI', icon: Receipt, highlight: true, onClick: onCollectShortcut },
                              { label: 'Request Penalty Waiver', icon: ShieldAlert, onClick: () => openWaiverModal(row) }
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
        <Pagination page={page} pageSize={12} total={filteredRows.length} onPageChange={setPage} />
      </div>

      {/* Request Penalty Waiver Modal */}
      <Modal
        open={Boolean(waiverTarget)}
        title={waiverTarget ? `Request Penalty Waiver · ${waiverTarget.loan_no}` : ''}
        subtitle={waiverTarget ? `${waiverTarget.customer_name} · Pending ${formatINR(waiverTarget.pending_amount)} (Due ${waiverTarget.due_date})` : ''}
        onClose={() => setWaiverTarget(null)}
        maxWidth="max-w-md"
      >
        {waiverTarget && (
          <form onSubmit={handleSubmitWaiver} className="space-y-3.5 text-sm">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Assessed Penalty (₹)</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={waiverForm.penaltyAmount}
                  onChange={(e) => setWaiverForm({ ...waiverForm, penaltyAmount: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Waiver Requested (₹) *</label>
                <input
                  type="number"
                  required
                  min={1}
                  step="0.01"
                  value={waiverForm.waiverAmount}
                  onChange={(e) => setWaiverForm({ ...waiverForm, waiverAmount: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num font-bold text-indigo-700"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Justification / Reason *</label>
              <textarea
                required
                rows={3}
                value={waiverForm.reason}
                onChange={(e) => setWaiverForm({ ...waiverForm, reason: e.target.value })}
                placeholder="e.g. Medical hardship / crop delay / first-time delay"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setWaiverTarget(null)} className="px-4 py-1.5 border border-slate-200 rounded-lg">Cancel</button>
              <button type="submit" disabled={savingWaiver} className="px-4 py-1.5 bg-indigo-600 text-white font-semibold rounded-lg hover:bg-indigo-700">
                {savingWaiver ? 'Submitting...' : 'Submit for Approval'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
