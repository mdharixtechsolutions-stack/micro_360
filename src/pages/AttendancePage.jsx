import React, { useEffect, useRef, useState } from 'react';
import { CalendarCheck, Clock, CheckCircle2, Users, BarChart2, Save, Camera, MapPin, Upload, LogIn, LogOut, RefreshCw } from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { useLanguage } from '../utils/i18n.js';
import { captureGpsTag } from '../utils/geo.js';
import { AlertBanner, Modal, StatusBadge } from '../components/UiPrimitives.jsx';

const STATUS_OPTS = [
  { key: 'PRESENT', label: 'Present', activeCls: 'bg-emerald-600 text-white border-emerald-600' },
  { key: 'HALF_DAY', label: 'Half Day', activeCls: 'bg-amber-500 text-white border-amber-500' },
  { key: 'LEAVE', label: 'Leave', activeCls: 'bg-blue-600 text-white border-blue-600' },
  { key: 'ABSENT', label: 'Absent', activeCls: 'bg-rose-600 text-white border-rose-600' }
];

export default function AttendancePage({ perms, activeBranchId = '', refreshSignal = 0 }) {
  const { t } = useLanguage();
  const [tab, setTab] = useState('DAILY'); // DAILY | MONTHLY
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [branchId, setBranchId] = useState(activeBranchId || '');
  const [branches, setBranches] = useState([]);

  const [dailyRows, setDailyRows] = useState([]);
  const [monthlyRows, setMonthlyRows] = useState([]);
  const [savingId, setSavingId] = useState(null);
  const [banner, setBanner] = useState({ type: 'error', message: '' });
  const [inspectRow, setInspectRow] = useState(null);

  // Direct Web Selfie Geo-Punch modal
  const [punchOpen, setPunchOpen] = useState(false);
  const [punchStaffId, setPunchStaffId] = useState('');
  const [punchSelfie, setPunchSelfie] = useState('');
  const [punchCameraActive, setPunchCameraActive] = useState(false);
  const [punchGps, setPunchGps] = useState({ lat: '', lng: '' });
  const [punchLocationLabel, setPunchLocationLabel] = useState('Branch / Field Zone');
  const [punchSaving, setPunchSaving] = useState(false);
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  useEffect(() => {
    apiFetch('/master/branches').then(setBranches).catch(() => {});
  }, []);

  useEffect(() => {
    setBranchId(activeBranchId || '');
  }, [activeBranchId]);

  async function loadDaily(d = date, bId = branchId) {
    try {
      const qs = new URLSearchParams({ date: d, branchId: bId });
      const rows = await apiFetch(`/attendance?${qs.toString()}`);
      setDailyRows(
        rows.map((r) => ({
          ...r,
          check_in_time: r.check_in_time || '09:30',
          check_out_time: r.check_out_time || '18:30',
          remarks: r.remarks || ''
        }))
      );
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  async function loadMonthly(m = month, bId = branchId) {
    try {
      const qs = new URLSearchParams({ month: m, branchId: bId });
      const res = await apiFetch(`/attendance/monthly-summary?${qs.toString()}`);
      setMonthlyRows(res.rows || []);
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  useEffect(() => {
    if (tab === 'DAILY') loadDaily(date, branchId);
    else loadMonthly(month, branchId);
  }, [tab, date, month, branchId, refreshSignal]);

  function stopPunchCamera() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    setPunchCameraActive(false);
  }

  async function openSelfiePunchModal() {
    setPunchSelfie('');
    if (!punchStaffId && dailyRows.length > 0) setPunchStaffId(String(dailyRows[0].staff_id));
    setPunchOpen(true);
    const tag = await captureGpsTag(branchId || 1);
    setPunchGps(tag);
  }

  async function startPunchCamera() {
    if (!navigator?.mediaDevices?.getUserMedia) {
      setBanner({ type: 'error', message: 'Live camera unavailable. Use photo upload instead.' });
      return;
    }
    try {
      stopPunchCamera();
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
      streamRef.current = stream;
      setPunchCameraActive(true);
      setTimeout(() => {
        if (videoRef.current) videoRef.current.srcObject = stream;
      }, 60);
    } catch (_) {
      setBanner({ type: 'error', message: 'Camera access denied. Upload a selfie photo instead.' });
    }
  }

  function capturePunchSnapshot() {
    const v = videoRef.current;
    if (!v) return;
    const canvas = document.createElement('canvas');
    const vw = v.videoWidth || 480;
    const vh = v.videoHeight || 360;
    const scale = Math.min(1, 480 / vw);
    canvas.width = Math.round(vw * scale);
    canvas.height = Math.round(vh * scale);
    canvas.getContext('2d').drawImage(v, 0, 0, canvas.width, canvas.height);
    setPunchSelfie(canvas.toDataURL('image/jpeg', 0.82));
    stopPunchCamera();
  }

  function handlePunchFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onerror = () => {
      setBanner({ type: 'error', message: 'Unable to read the selected selfie image.' });
    };
    reader.onload = () => {
      const raw = String(reader.result || '');
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 480 / (img.width || 480));
        canvas.width = Math.round((img.width || 480) * scale);
        canvas.height = Math.round((img.height || 360) * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        setPunchSelfie(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => {
        if (raw.startsWith('data:image/')) setPunchSelfie(raw);
        else setBanner({ type: 'error', message: 'Invalid image file selected.' });
      };
      img.src = raw;
    };
    reader.readAsDataURL(file);
  }

  async function submitWebSelfiePunch(punchType) {
    if (!punchStaffId || !punchSelfie) {
      setBanner({ type: 'error', message: 'Select staff and capture/upload a selfie first.' });
      return;
    }
    setPunchSaving(true);
    try {
      const tag = punchGps.lat && punchGps.lng ? punchGps : await captureGpsTag(branchId || 1);
      await apiFetch('/attendance/selfie-punch', {
        method: 'POST',
        body: JSON.stringify({
          staffId: Number(punchStaffId),
          punchType,
          date,
          selfieData: punchSelfie,
          gpsLat: tag.lat,
          gpsLng: tag.lng,
          locationLabel: punchLocationLabel,
          punchSource: 'WEB'
        })
      });
      stopPunchCamera();
      setPunchOpen(false);
      setBanner({ type: 'success', message: `Selfie Geo-Punch (${punchType}) saved.` });
      await loadDaily(date, branchId);
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setPunchSaving(false);
    }
  }

  async function saveRow(row, statusOverride) {
    const nextStatus = statusOverride || (row.status === 'UNMARKED' ? 'PRESENT' : row.status);
    setSavingId(row.staff_id);
    try {
      await apiFetch('/attendance', {
        method: 'POST',
        body: JSON.stringify({
          staffId: row.staff_id,
          date,
          status: nextStatus,
          checkInTime: row.check_in_time || '09:30',
          checkOutTime: row.check_out_time || '',
          remarks: row.remarks || ''
        })
      });
      setDailyRows((prev) =>
        prev.map((r) => (r.staff_id === row.staff_id ? { ...r, status: nextStatus } : r))
      );
      setBanner({ type: 'success', message: `Attendance saved for ${row.full_name} (${nextStatus.replace('_', ' ')}).` });
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSavingId(null);
    }
  }

  async function markAllPresent() {
    if (!perms?.create || savingId) return;
    setSavingId('ALL');
    try {
      for (const r of dailyRows) {
        if (r.status === 'UNMARKED') {
          await apiFetch('/attendance', {
            method: 'POST',
            body: JSON.stringify({
              staffId: r.staff_id,
              date,
              status: 'PRESENT',
              checkInTime: r.check_in_time || '09:30',
              checkOutTime: r.check_out_time || '18:30',
              remarks: r.remarks || ''
            })
          });
        }
      }
      await loadDaily(date, branchId);
      setBanner({ type: 'success', message: 'Marked all unmarked staff as Present.' });
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSavingId(null);
    }
  }

  const counts = dailyRows.reduce(
    (acc, r) => {
      acc[r.status] = (acc[r.status] || 0) + 1;
      return acc;
    },
    { PRESENT: 0, HALF_DAY: 0, LEAVE: 0, ABSENT: 0, UNMARKED: 0 }
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-sm shadow-blue-600/20 shrink-0">
            <CalendarCheck className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">{t('menu.staff_role.attendance', 'Staff Attendance')}</h1>
            <p className="text-sm text-slate-500">
              Daily staff check-in/out log, Present / Half-Day / Leave / Absent tracking, and monthly attendance register.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {perms?.create && tab === 'DAILY' && (
            <button
              type="button"
              onClick={openSelfiePunchModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold text-white bg-gradient-to-r from-indigo-600 to-blue-600 rounded-xl hover:from-indigo-700 hover:to-blue-700 shadow-xs"
            >
              <Camera className="w-4 h-4" /> Selfie Geo-Punch
            </button>
          )}
          <div className="inline-flex p-1 bg-white border border-slate-200 rounded-xl shadow-xs">
            <button
              type="button"
              onClick={() => setTab('DAILY')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg transition-all ${
                tab === 'DAILY' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Clock className="w-4 h-4" /> Daily Attendance
            </button>
            <button
              type="button"
              onClick={() => setTab('MONTHLY')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg transition-all ${
                tab === 'MONTHLY' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BarChart2 className="w-4 h-4" /> Monthly Summary
            </button>
          </div>
        </div>
      </div>

      <AlertBanner type={banner.type} message={banner.message} onDismiss={() => setBanner({ type: 'error', message: '' })} />

      {tab === 'DAILY' ? (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {[
              { label: 'Total Staff', val: dailyRows.length, cls: 'bg-gradient-to-br from-slate-700 to-slate-800 text-white' },
              { label: 'Present', val: counts.PRESENT, cls: 'bg-gradient-to-br from-emerald-600 to-green-700 text-white' },
              { label: 'Half Day', val: counts.HALF_DAY, cls: 'bg-gradient-to-br from-amber-500 to-orange-600 text-white' },
              { label: 'On Leave', val: counts.LEAVE, cls: 'bg-gradient-to-br from-blue-600 to-indigo-700 text-white' },
              { label: 'Absent', val: counts.ABSENT, cls: 'bg-gradient-to-br from-rose-600 to-pink-700 text-white' }
            ].map((card) => (
              <div key={card.label} className={`rounded-2xl p-4 shadow-sm ${card.cls}`}>
                <div className="text-xs font-semibold opacity-90">{card.label}</div>
                <div className="text-2xl font-extrabold font-mono-num mt-1">{card.val}</div>
              </div>
            ))}
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex flex-wrap items-end justify-between gap-3 bg-slate-50/50">
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Attendance Date</label>
                  <input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Branch Filter</label>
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

              {perms?.create && counts.UNMARKED > 0 && (
                <button
                  type="button"
                  onClick={markAllPresent}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-emerald-600 rounded-xl hover:bg-emerald-700 shadow-xs"
                >
                  <CheckCircle2 className="w-4 h-4" /> Mark Unmarked as Present ({counts.UNMARKED})
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                  <tr>
                    <th className="py-3 px-4">Staff</th>
                    <th className="py-3 px-4">Branch & Role</th>
                    <th className="py-3 px-4">Check-In</th>
                    <th className="py-3 px-4">Check-Out</th>
                    <th className="py-3 px-4">Selfie &amp; GPS</th>
                    <th className="py-3 px-4">Remarks</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Mark Attendance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dailyRows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-400">
                        No active staff found for the selected filter.
                      </td>
                    </tr>
                  ) : (
                    dailyRows.map((row, idx) => (
                      <tr key={row.staff_id} className="hover:bg-blue-50/30">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">{row.full_name}</div>
                          <div className="text-xs font-mono-num text-blue-700">{row.employee_code}</div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-800">{row.role_name}</div>
                          <div className="text-xs text-slate-400">{row.branch_name || 'Head Office'}</div>
                        </td>
                        <td className="py-3 px-4">
                          <input
                            type="time"
                            value={row.check_in_time}
                            onChange={(e) => {
                              const v = e.target.value;
                              setDailyRows((prev) => prev.map((r, i) => (i === idx ? { ...r, check_in_time: v } : r)));
                            }}
                            className="px-2 py-1.5 text-xs border border-slate-200 rounded-lg font-mono-num"
                          />
                        </td>
                        <td className="py-3 px-4">
                          <input
                            type="time"
                            value={row.check_out_time}
                            onChange={(e) => {
                              const v = e.target.value;
                              setDailyRows((prev) => prev.map((r, i) => (i === idx ? { ...r, check_out_time: v } : r)));
                            }}
                            className="px-2 py-1.5 text-xs border border-slate-200 rounded-lg font-mono-num"
                          />
                        </td>
                        <td className="py-3 px-4">
                          {row.selfie_data || (row.gps_lat && row.gps_lng) ? (
                            <button
                              type="button"
                              onClick={() => setInspectRow(row)}
                              className="inline-flex items-center gap-2 text-left p-1.5 rounded-lg bg-slate-50 border border-slate-200 hover:bg-indigo-50/70 hover:border-indigo-200 transition-colors"
                            >
                              {row.selfie_data && (
                                <img src={row.selfie_data} alt={row.full_name} className="w-8 h-8 rounded object-cover border border-slate-200 shrink-0" />
                              )}
                              <div className="text-[11px] leading-tight">
                                {row.gps_lat && row.gps_lng && (
                                  <div className="font-mono-num font-semibold text-indigo-700 inline-flex items-center gap-0.5">
                                    <MapPin className="w-3 h-3 text-rose-500" />
                                    {Number(row.gps_lat).toFixed(4)}, {Number(row.gps_lng).toFixed(4)}
                                  </div>
                                )}
                                <div className="text-slate-500 truncate max-w-[120px]">{row.location_label || row.punch_source || 'MOBILE_APP'}</div>
                              </div>
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-1">
                            <input
                              value={row.remarks}
                              placeholder="Optional note..."
                              onChange={(e) => {
                                const v = e.target.value;
                                setDailyRows((prev) => prev.map((r, i) => (i === idx ? { ...r, remarks: v } : r)));
                              }}
                              className="w-32 px-2 py-1.5 text-xs border border-slate-200 rounded-lg"
                            />
                            {perms?.create && (
                              <button
                                type="button"
                                onClick={() => saveRow(row)}
                                title="Save check-in/out & remarks"
                                className="p-1.5 text-slate-500 hover:text-indigo-700 hover:bg-indigo-50 rounded-lg"
                              >
                                <Save className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <StatusBadge status={row.status} />
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex flex-wrap justify-end gap-1">
                            {STATUS_OPTS.map((opt) => (
                              <button
                                key={opt.key}
                                type="button"
                                disabled={!perms?.create || savingId === row.staff_id}
                                onClick={() => saveRow(row, opt.key)}
                                className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors disabled:opacity-50 ${
                                  row.status === opt.key
                                    ? opt.activeCls
                                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-wrap items-end justify-between gap-3 bg-slate-50/50">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Month</label>
                <input
                  type="month"
                  value={month}
                  onChange={(e) => setMonth(e.target.value)}
                  className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Branch Filter</label>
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
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500">
              <Users className="w-4 h-4 text-indigo-600" /> {monthlyRows.length} staff member(s)
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                <tr>
                  <th className="py-3 px-4">Staff ID</th>
                  <th className="py-3 px-4">Staff Name</th>
                  <th className="py-3 px-4">Role / Branch</th>
                  <th className="py-3 px-4 text-right">Present</th>
                  <th className="py-3 px-4 text-right">Half Days</th>
                  <th className="py-3 px-4 text-right">Leave</th>
                  <th className="py-3 px-4 text-right">Absent</th>
                  <th className="py-3 px-4 text-right">Effective Days</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {monthlyRows.map((r) => (
                  <tr key={r.staff_id} className="hover:bg-blue-50/30">
                    <td className="py-3 px-4 font-mono-num font-bold text-blue-700">{r.employee_code}</td>
                    <td className="py-3 px-4 font-semibold text-slate-900">{r.full_name}</td>
                    <td className="py-3 px-4 text-slate-600">{r.role_name} · {r.branch_name || 'HO'}</td>
                    <td className="py-3 px-4 text-right font-mono-num font-bold text-emerald-700">{r.present_days}</td>
                    <td className="py-3 px-4 text-right font-mono-num font-semibold text-amber-600">{r.half_days}</td>
                    <td className="py-3 px-4 text-right font-mono-num text-blue-700">{r.leave_days}</td>
                    <td className="py-3 px-4 text-right font-mono-num font-bold text-rose-600">{r.absent_days}</td>
                    <td className="py-3 px-4 text-right font-mono-num font-extrabold text-slate-900">{r.effective_days}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Selfie & GPS Inspection Modal */}
      <Modal
        open={Boolean(inspectRow)}
        onClose={() => setInspectRow(null)}
        title={inspectRow ? `Selfie & GPS Verification · ${inspectRow.full_name}` : ''}
        subtitle={inspectRow ? `${inspectRow.employee_code} · ${date} · ${inspectRow.punch_source || 'MOBILE_APP'}` : ''}
        maxWidth="max-w-md"
      >
        {inspectRow && (
          <div className="space-y-3 text-sm">
            {inspectRow.selfie_data && (
              <img
                src={inspectRow.selfie_data}
                alt={inspectRow.full_name}
                className="w-full max-h-72 object-cover rounded-xl border border-slate-200"
              />
            )}
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Check-In / Out</span>
                <span className="font-mono-num font-bold text-slate-900">{inspectRow.check_in_time || '-'} / {inspectRow.check_out_time || '-'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">GPS Coordinates</span>
                <span className="font-mono-num font-bold text-indigo-700">
                  {inspectRow.gps_lat && inspectRow.gps_lng ? `${inspectRow.gps_lat}, ${inspectRow.gps_lng}` : '-'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Location Zone</span>
                <span className="font-semibold text-slate-800">{inspectRow.location_label || '-'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Logged At</span>
                <span className="font-mono-num text-slate-700">{inspectRow.punched_at ? new Date(inspectRow.punched_at).toLocaleString('en-IN') : '-'}</span>
              </div>
            </div>
            <div className="flex justify-end">
              <button type="button" onClick={() => setInspectRow(null)} className="px-4 py-1.5 text-xs font-semibold border border-slate-200 rounded-lg">
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Web Selfie Geo-Punch Modal */}
      <Modal
        open={punchOpen}
        onClose={() => { stopPunchCamera(); setPunchOpen(false); }}
        title="Staff Selfie Geo-Attendance Punch"
        subtitle="Capture live camera selfie (or upload photo) + GPS coordinates to mark Check-In or Check-Out."
        maxWidth="max-w-md"
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">Staff Member</label>
            <select
              value={punchStaffId}
              onChange={(e) => setPunchStaffId(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white"
            >
              <option value="">Select Staff</option>
              {dailyRows.map((r) => (
                <option key={r.staff_id} value={r.staff_id}>{r.full_name} ({r.employee_code})</option>
              ))}
            </select>
          </div>

          <div className="p-3 rounded-xl border border-dashed border-indigo-200 bg-indigo-50/30 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-800">Camera Selfie</span>
              <div className="flex items-center gap-1.5">
                {!punchCameraActive ? (
                  <button type="button" onClick={startPunchCamera} className="px-2.5 py-1 font-bold text-white bg-indigo-600 rounded-lg">
                    Open Camera
                  </button>
                ) : (
                  <button type="button" onClick={capturePunchSnapshot} className="px-2.5 py-1 font-bold text-white bg-emerald-600 rounded-lg">
                    Capture
                  </button>
                )}
                <label className="px-2.5 py-1 font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg cursor-pointer inline-flex items-center gap-1">
                  <Upload className="w-3 h-3" /> Upload
                  <input type="file" accept="image/*" capture="user" onChange={handlePunchFile} className="hidden" />
                </label>
              </div>
            </div>
            {punchCameraActive ? (
              <video ref={videoRef} autoPlay playsInline muted className="w-full h-44 object-cover rounded-lg bg-slate-900" />
            ) : punchSelfie ? (
              <img src={punchSelfie} alt="Selfie preview" className="w-full h-44 object-cover rounded-lg border border-emerald-200" />
            ) : (
              <div className="h-28 rounded-lg bg-white border border-slate-200 flex flex-col items-center justify-center text-slate-400">
                <Camera className="w-6 h-6 mb-1 text-slate-300" />
                Capture or upload staff selfie
              </div>
            )}
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-700 inline-flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-rose-600" />
                {punchGps.lat && punchGps.lng ? `${punchGps.lat}, ${punchGps.lng}` : 'Acquiring GPS...'}
              </span>
              <button
                type="button"
                onClick={async () => setPunchGps(await captureGpsTag(branchId || 1))}
                className="inline-flex items-center gap-1 text-indigo-600 font-semibold hover:underline"
              >
                <RefreshCw className="w-3 h-3" /> Refresh
              </button>
            </div>
            <input
              value={punchLocationLabel}
              onChange={(e) => setPunchLocationLabel(e.target.value)}
              placeholder="Location label"
              className="w-full px-3 py-1.5 border border-slate-200 rounded-lg bg-white"
            />
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              disabled={punchSaving}
              onClick={() => submitWebSelfiePunch('IN')}
              className="inline-flex items-center justify-center gap-1.5 py-2.5 font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl disabled:opacity-50"
            >
              <LogIn className="w-4 h-4" /> Punch In
            </button>
            <button
              type="button"
              disabled={punchSaving}
              onClick={() => submitWebSelfiePunch('OUT')}
              className="inline-flex items-center justify-center gap-1.5 py-2.5 font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl disabled:opacity-50"
            >
              <LogOut className="w-4 h-4" /> Punch Out
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
