import React, { useEffect, useState } from 'react';
import { WalletCards, Plus, Printer, Trash2, CalendarRange, CheckCircle2, TrendingUp, Sparkles } from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { formatINR, round2 } from '../utils/finance.js';
import { useLanguage } from '../utils/i18n.js';
import { printElement } from '../utils/printUtils.js';
import { AlertBanner, ConfirmDialog, Modal, RowActionMenu, StatusBadge } from '../components/UiPrimitives.jsx';

export default function SalarySlipPage({ perms, settings, activeBranchId = '' }) {
  const { t } = useLanguage();
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [branchId, setBranchId] = useState(activeBranchId || '');
  const [branches, setBranches] = useState([]);
  const [staffList, setStaffList] = useState([]);
  const [attendanceSummary, setAttendanceSummary] = useState([]);
  const [efficiencyRows, setEfficiencyRows] = useState([]);
  const [slips, setSlips] = useState([]);
  const [banner, setBanner] = useState({ type: 'error', message: '' });

  const [form, setForm] = useState({
    staffId: '',
    salaryMonth: new Date().toISOString().slice(0, 7),
    workingDays: 26,
    basicPay: 18000,
    allowances: 2500,
    incentives: 1500,
    deductions: 0,
    paymentMode: 'BANK',
    linkAttendance: true,
    remarks: ''
  });
  const [saving, setSaving] = useState(false);
  const [printSlip, setPrintSlip] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);

  useEffect(() => {
    setBranchId(activeBranchId || '');
  }, [activeBranchId]);

  async function loadAll(targetMonth = month, targetBranch = branchId) {
    try {
      const qs = new URLSearchParams({ month: targetMonth, branchId: targetBranch });
      const [brs, stf, att, slp, eff] = await Promise.all([
        apiFetch('/master/branches'),
        apiFetch(`/staff/options${targetBranch ? `?branchId=${targetBranch}` : ''}`),
        apiFetch(`/attendance/monthly-summary?${qs.toString()}`),
        apiFetch(`/salary-slips?${qs.toString()}`),
        apiFetch(`/staff/efficiency?${qs.toString()}`)
      ]);
      setBranches(brs);
      setStaffList(stf);
      setAttendanceSummary(att.rows || []);
      setSlips(slp);
      setEfficiencyRows(eff?.rows || []);
      setForm((prev) => ({
        ...prev,
        staffId: prev.staffId || (stf[0]?.id ? String(stf[0].id) : ''),
        salaryMonth: targetMonth
      }));
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  useEffect(() => {
    loadAll(month, branchId);
  }, [month, branchId]);

  const selectedAtt = attendanceSummary.find((a) => String(a.staff_id) === String(form.staffId)) || {
    present_days: 0,
    half_days: 0,
    leave_days: 0,
    absent_days: 0,
    effective_days: 0
  };
  const selectedEff = efficiencyRows.find((r) => String(r.staff_id) === String(form.staffId)) || null;

  const wDays = Math.max(1, Number(form.workingDays || 26));
  const basic = round2(form.basicPay);
  const allow = round2(form.allowances);
  const inc = round2(form.incentives);
  const ded = round2(form.deductions);
  const dailyRate = round2(basic / wDays);
  const unpaidUnits = form.linkAttendance ? round2(Number(selectedAtt.absent_days || 0) + Number(selectedAtt.half_days || 0) * 0.5) : 0;
  const attDeduction = form.linkAttendance ? round2(Math.min(basic, unpaidUnits * dailyRate)) : 0;
  const liveNetPay = round2(Math.max(0, basic + allow + inc - ded - attDeduction));

  async function handleGenerateSlip(e) {
    e.preventDefault();
    if (!form.staffId) {
      setBanner({ type: 'error', message: 'Please select a staff member.' });
      return;
    }
    setSaving(true);
    try {
      const created = await apiFetch('/salary-slips', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          staffId: Number(form.staffId),
          salaryMonth: form.salaryMonth || month,
          workingDays: wDays,
          basicPay: basic,
          allowances: allow,
          incentives: inc,
          deductions: ded
        })
      });
      setBanner({ type: 'success', message: `Salary Slip ${created.slip_no} generated for ${created.full_name}.` });
      await loadAll(month, branchId);
      setPrintSlip(created);
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/salary-slips/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      setBanner({ type: 'success', message: 'Salary slip deleted.' });
      await loadAll(month, branchId);
    } catch (err) {
      setDeleteTarget(null);
      setBanner({ type: 'error', message: err.message });
    }
  }

  const companyName = settings?.company_profile?.companyName || 'Micro360 Micro Finance Services';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-sm shadow-blue-600/20 shrink-0">
            <WalletCards className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">{t('menu.staff_role.salary_slip', 'Staff Salary Slip')}</h1>
            <p className="text-sm text-slate-500">
              Generate attendance-linked monthly payroll slips with Basic Pay, Allowances, Incentives, Deductions, and printable PDF view.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="month"
            value={month}
            onChange={(e) => {
              setMonth(e.target.value);
              setForm((prev) => ({ ...prev, salaryMonth: e.target.value }));
            }}
            className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white font-mono-num"
          />
          <select
            value={branchId}
            onChange={(e) => setBranchId(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
          >
            <option value="">All Branches</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.branch_name}</option>
            ))}
          </select>
        </div>
      </div>

      <AlertBanner type={banner.type} message={banner.message} onDismiss={() => setBanner({ type: 'error', message: '' })} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Salary Slip Generator Form */}
        <form onSubmit={handleGenerateSlip} className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h2 className="text-base font-bold text-slate-900">Generate Monthly Salary Slip</h2>
            <span className="text-xs font-mono-num font-semibold text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-lg">
              {form.salaryMonth}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div className="sm:col-span-2">
              <label className="block font-semibold text-slate-700 mb-1">Staff Member *</label>
              <select
                required
                value={form.staffId}
                onChange={(e) => setForm({ ...form, staffId: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white"
              >
                <option value="">Select Staff</option>
                {staffList.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name} ({s.employee_code} · {s.role_name})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Salary Month</label>
              <input
                type="month"
                required
                value={form.salaryMonth}
                onChange={(e) => setForm({ ...form, salaryMonth: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono-num"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Working Days</label>
              <input
                type="number"
                min={1}
                max={31}
                value={form.workingDays}
                onChange={(e) => setForm({ ...form, workingDays: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono-num"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Basic Pay (₹)</label>
              <input
                type="number"
                min={0}
                value={form.basicPay}
                onChange={(e) => setForm({ ...form, basicPay: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono-num"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Allowances (₹)</label>
              <input
                type="number"
                min={0}
                value={form.allowances}
                onChange={(e) => setForm({ ...form, allowances: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono-num"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Incentives / Bonus (₹)</label>
              <input
                type="number"
                min={0}
                value={form.incentives}
                onChange={(e) => setForm({ ...form, incentives: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono-num"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Other Deductions (₹)</label>
              <input
                type="number"
                min={0}
                value={form.deductions}
                onChange={(e) => setForm({ ...form, deductions: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono-num"
              />
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Payment Mode</label>
              <select
                value={form.paymentMode}
                onChange={(e) => setForm({ ...form, paymentMode: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white"
              >
                <option value="BANK">Bank Transfer</option>
                <option value="CASH">Cash</option>
                <option value="UPI">UPI</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Remarks</label>
              <input
                value={form.remarks}
                onChange={(e) => setForm({ ...form, remarks: e.target.value })}
                placeholder="Optional note..."
                className="w-full px-3 py-2 border border-slate-200 rounded-xl"
              />
            </div>
          </div>

          {/* Live Attendance Sync Summary */}
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-700 inline-flex items-center gap-1.5">
                <CalendarRange className="w-4 h-4 text-indigo-600" /> Attendance Sync ({form.salaryMonth})
              </span>
              <label className="inline-flex items-center gap-1.5 font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.linkAttendance}
                  onChange={(e) => setForm({ ...form, linkAttendance: e.target.checked })}
                  className="rounded border-slate-300 text-indigo-600"
                />
                Deduct Absent / Half-Day
              </label>
            </div>
            <div className="grid grid-cols-4 gap-2 text-center pt-1">
              <div className="bg-white p-2 rounded-lg border border-slate-200">
                <div className="text-[11px] text-slate-500">Present</div>
                <div className="font-mono-num font-bold text-emerald-700">{selectedAtt.present_days}</div>
              </div>
              <div className="bg-white p-2 rounded-lg border border-slate-200">
                <div className="text-[11px] text-slate-500">Half-Day</div>
                <div className="font-mono-num font-bold text-amber-600">{selectedAtt.half_days}</div>
              </div>
              <div className="bg-white p-2 rounded-lg border border-slate-200">
                <div className="text-[11px] text-slate-500">Leave</div>
                <div className="font-mono-num font-bold text-blue-700">{selectedAtt.leave_days}</div>
              </div>
              <div className="bg-white p-2 rounded-lg border border-slate-200">
                <div className="text-[11px] text-slate-500">Absent</div>
                <div className="font-mono-num font-bold text-rose-600">{selectedAtt.absent_days}</div>
              </div>
            </div>
            {attDeduction > 0 && (
              <div className="flex justify-between text-rose-700 font-semibold pt-1">
                <span>Attendance Loss-of-Pay Deduction:</span>
                <span className="font-mono-num">- {formatINR(attDeduction)}</span>
              </div>
            )}
          </div>

          {selectedEff && (
            <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-emerald-900 inline-flex items-center gap-1.5">
                  <TrendingUp className="w-4 h-4 text-emerald-600" /> Collection Efficiency ({selectedEff.month})
                </span>
                <span
                  className={`px-2 py-0.5 rounded-md font-mono-num font-bold ${
                    Number(selectedEff.efficiency_pct) >= 95
                      ? 'bg-emerald-600 text-white'
                      : Number(selectedEff.efficiency_pct) >= 85
                      ? 'bg-blue-600 text-white'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {selectedEff.efficiency_pct}%
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="bg-white p-2 rounded-lg border border-emerald-100">
                  <div className="text-[11px] text-slate-500">Demand</div>
                  <div className="font-mono-num font-bold text-slate-800">{formatINR(selectedEff.month_demand)}</div>
                </div>
                <div className="bg-white p-2 rounded-lg border border-emerald-100">
                  <div className="text-[11px] text-slate-500">Collected</div>
                  <div className="font-mono-num font-bold text-emerald-700">{formatINR(selectedEff.month_cash_collected)}</div>
                </div>
                <div className="bg-white p-2 rounded-lg border border-emerald-100">
                  <div className="text-[11px] text-slate-500">Active Loans</div>
                  <div className="font-mono-num font-bold text-indigo-700">{selectedEff.active_loans}</div>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-emerald-900">
                  Suggested Incentive: <strong className="font-mono-num">{formatINR(selectedEff.suggested_incentive)}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, incentives: Number(selectedEff.suggested_incentive || 0) }))}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 bg-white border border-emerald-300 rounded-lg hover:bg-emerald-100"
                >
                  <Sparkles className="w-3 h-3" /> Apply Suggested Incentive
                </button>
              </div>
            </div>
          )}

          <div className="bg-gradient-to-r from-indigo-600 to-blue-600 text-white rounded-xl p-4 flex items-center justify-between">
            <div>
              <div className="text-xs font-medium text-indigo-100">Calculated Net Salary Payable</div>
              <div className="text-2xl font-extrabold font-mono-num">{formatINR(liveNetPay)}</div>
            </div>
            {perms?.create && (
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-bold text-indigo-700 bg-white rounded-xl hover:bg-indigo-50 shadow-sm disabled:opacity-50"
              >
                <Plus className="w-4 h-4" /> {saving ? 'Saving...' : 'Generate Slip'}
              </button>
            )}
          </div>
        </form>

        {/* Generated Salary Slips Table */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-slate-900">Generated Salary Slips ({slips.length})</h2>
              <p className="text-xs text-slate-500">Click Print / View on any slip to open printable PDF salary voucher.</p>
            </div>
          </div>

          <div className="overflow-x-auto flex-1">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                <tr>
                  <th className="py-3 px-4">Slip #</th>
                  <th className="py-3 px-4">Staff</th>
                  <th className="py-3 px-4 text-right">Basic + Allow</th>
                  <th className="py-3 px-4 text-right">Deductions</th>
                  <th className="py-3 px-4 text-right">Net Pay</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {slips.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-400">
                      No salary slips generated for {month} yet.
                    </td>
                  </tr>
                ) : (
                  slips.map((s) => (
                    <tr key={s.id} className="hover:bg-blue-50/30">
                      <td className="py-3 px-4">
                        <div className="font-mono-num font-bold text-indigo-700">{s.slip_no}</div>
                        <div className="text-xs text-slate-400 font-mono-num">{s.salary_month}</div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{s.full_name}</div>
                        <div className="text-xs text-slate-500">{s.employee_code} · {s.role_name}</div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono-num">
                        {formatINR(Number(s.basic_pay) + Number(s.allowances) + Number(s.incentives))}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-num text-rose-600">
                        {formatINR(Number(s.deductions) + Number(s.attendance_deduction))}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-num font-extrabold text-emerald-700">
                        {formatINR(s.net_pay)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <RowActionMenu
                          actions={[
                            { label: 'View / Print Slip', icon: Printer, highlight: true, onClick: () => setPrintSlip(s) },
                            { label: 'Delete', icon: Trash2, danger: true, hidden: !perms?.delete, onClick: () => setDeleteTarget(s) }
                          ]}
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Printable Salary Slip Modal */}
      <Modal
        open={Boolean(printSlip)}
        title={printSlip ? `Salary Slip · ${printSlip.slip_no}` : ''}
        subtitle={printSlip ? `${printSlip.full_name} (${printSlip.employee_code}) · ${printSlip.salary_month}` : ''}
        onClose={() => setPrintSlip(null)}
        maxWidth="max-w-2xl"
      >
        {printSlip && (
          <div className="space-y-4 text-sm salary-slip-print">
            <div className="text-center border-b border-slate-200 pb-3">
              <div className="text-base font-bold text-slate-900">{companyName}</div>
              <div className="text-xs text-slate-500">PAYSLIP FOR MONTH OF {printSlip.salary_month}</div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200 text-xs">
              <div><span className="text-slate-400 block">Employee Name</span><strong className="text-slate-900">{printSlip.full_name}</strong></div>
              <div><span className="text-slate-400 block">Employee ID</span><strong className="font-mono-num">{printSlip.employee_code}</strong></div>
              <div><span className="text-slate-400 block">Role / Designation</span><strong>{printSlip.role_name}</strong></div>
              <div><span className="text-slate-400 block">Branch</span><strong>{printSlip.branch_name || 'Head Office'}</strong></div>
              <div><span className="text-slate-400 block">Payment Mode</span><StatusBadge status={printSlip.payment_mode} /></div>
              <div>
                <span className="text-slate-400 block">Attendance Summary</span>
                <strong className="font-mono-num">
                  P:{printSlip.present_days} · H:{printSlip.half_days} · L:{printSlip.leave_days} · A:{printSlip.absent_days}
                </strong>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="border border-slate-200 rounded-xl p-3.5 space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-emerald-700 border-b border-slate-100 pb-1.5">Earnings</div>
                <div className="flex justify-between"><span>Basic Pay</span><span className="font-mono-num font-semibold">{formatINR(printSlip.basic_pay)}</span></div>
                <div className="flex justify-between"><span>Allowances</span><span className="font-mono-num font-semibold">{formatINR(printSlip.allowances)}</span></div>
                <div className="flex justify-between"><span>Incentives</span><span className="font-mono-num font-semibold">{formatINR(printSlip.incentives)}</span></div>
                <div className="flex justify-between border-t border-slate-200 pt-2 font-bold">
                  <span>Gross Earnings</span>
                  <span className="font-mono-num">{formatINR(Number(printSlip.basic_pay) + Number(printSlip.allowances) + Number(printSlip.incentives))}</span>
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl p-3.5 space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-rose-700 border-b border-slate-100 pb-1.5">Deductions</div>
                <div className="flex justify-between"><span>Other Deductions</span><span className="font-mono-num font-semibold">{formatINR(printSlip.deductions)}</span></div>
                <div className="flex justify-between"><span>Attendance LOP</span><span className="font-mono-num font-semibold">{formatINR(printSlip.attendance_deduction)}</span></div>
                <div className="flex justify-between border-t border-slate-200 pt-2 font-bold">
                  <span>Total Deductions</span>
                  <span className="font-mono-num text-rose-700">{formatINR(Number(printSlip.deductions) + Number(printSlip.attendance_deduction))}</span>
                </div>
              </div>
            </div>

            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex items-center justify-between">
              <span className="font-bold text-emerald-900 inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-5 h-5 text-emerald-600" /> Net Salary Payable
              </span>
              <span className="text-xl font-extrabold font-mono-num text-emerald-800">{formatINR(printSlip.net_pay)}</span>
            </div>

            {printSlip.remarks && (
              <div className="text-xs text-slate-600"><strong>Remarks:</strong> {printSlip.remarks}</div>
            )}

            <div className="flex justify-between pt-6 text-xs font-semibold text-slate-600">
              <span>Employee Signature</span>
              <span>Authorized Signatory</span>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 no-print">
              <button type="button" onClick={() => setPrintSlip(null)} className="px-4 py-1.5 border border-slate-200 rounded-lg">
                Close
              </button>
              <button
                type="button"
                onClick={() => printElement('.salary-slip-print', { title: 'Salary Slip' })}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-indigo-600 text-white font-semibold rounded-lg hover:bg-indigo-700"
              >
                <Printer className="w-4 h-4" /> Print / Save PDF
              </button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Salary Slip"
        message={deleteTarget ? `Delete salary slip ${deleteTarget.slip_no} for ${deleteTarget.full_name}?` : ''}
        confirmLabel="Delete"
        danger
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
