import React, { useEffect, useRef, useState } from 'react';
import {
  Smartphone, Download, Camera, MapPin, CheckCircle2, ShieldCheck,
  UserCheck, LogIn, LogOut, RefreshCw, Upload, Clock
} from 'lucide-react';
import { apiFetch, getAuthToken } from '../utils/api.js';
import { formatINR } from '../utils/finance.js';
import { captureGpsTag } from '../utils/geo.js';
import { AlertBanner, Modal, StatusBadge } from './UiPrimitives.jsx';

// Deterministic scannable-style QR SVG for Micro360 Mobile APK / Web App link
function MobileQrSvg() {
  const cells = [];
  const size = 21;
  const isFinder = (r, c) =>
    (r < 7 && c < 7) ||
    (r < 7 && c >= size - 7) ||
    (r >= size - 7 && c < 7);

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      let dark = false;
      if (isFinder(r, c)) {
        const lr = r >= size - 7 ? r - (size - 7) : r;
        const lc = c >= size - 7 ? c - (size - 7) : c;
        dark = lr === 0 || lr === 6 || lc === 0 || lc === 6 || (lr >= 2 && lr <= 4 && lc >= 2 && lc <= 4);
      } else if (r === 6 || c === 6) {
        dark = (r + c) % 2 === 0;
      } else {
        dark = ((r * 7 + c * 13 + r * c) % 5) < 2;
      }
      if (dark) {
        cells.push(<rect key={`${r}-${c}`} x={c * 6 + 12} y={r * 6 + 12} width="5.6" height="5.6" rx="0.8" fill="#0f172a" />);
      }
    }
  }
  return (
    <svg viewBox="0 0 150 150" className="w-36 h-36 bg-white rounded-xl border border-slate-200 p-1 shadow-2xs" aria-label="Micro360 Mobile App QR Code">
      <rect width="150" height="150" fill="#ffffff" rx="8" />
      {cells}
    </svg>
  );
}

export default function MobileAppHubModal({
  open,
  user,
  onClose,
  onAttendanceSubmitted,
  onDataChanged
}) {
  const isDefaultAdmin = ['SUPER_ADMIN', 'MANAGER', 'ADMIN'].includes(String(user?.role_code || '').toUpperCase());
  const [phoneTab, setPhoneTab] = useState(isDefaultAdmin ? 'ADMIN' : 'STAFF'); // ADMIN | STAFF
  const [mobileUser, setMobileUser] = useState(user);
  const [mobileToken, setMobileToken] = useState('');
  const [loginOpen, setLoginOpen] = useState(false);
  const [loginForm, setLoginForm] = useState({ username: '', password: '' });
  const [banner, setBanner] = useState({ type: 'info', message: '' });

  // Admin preview data
  const [dashData, setDashData] = useState(null);
  const [pendingApprovals, setPendingApprovals] = useState([]);
  const [todayLogs, setTodayLogs] = useState([]);

  // Staff Selfie & GPS Attendance state
  const [staffOptions, setStaffOptions] = useState([]);
  const [selectedStaffId, setSelectedStaffId] = useState('');
  const [selfieData, setSelfieData] = useState('');
  const [cameraActive, setCameraActive] = useState(false);
  const [gps, setGps] = useState({ lat: '', lng: '', capturedAt: '', source: '' });
  const [locationLabel, setLocationLabel] = useState('Field Collection Zone');
  const [remarks, setRemarks] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Android APK availability & build guide state
  const [apkStatus, setApkStatus] = useState({
    checked: false,
    available: false,
    sizeBytes: 0,
    expectedPath: 'mobile_app/android/app/build/outputs/apk/release/app-release.apk',
    buildCommand: 'cd mobile_app/android && ./gradlew assembleRelease',
    windowsBuildCommand: 'cd mobile_app\\android && .\\gradlew.bat assembleRelease'
  });
  const [showBuildGuide, setShowBuildGuide] = useState(false);
  const [downloadingApk, setDownloadingApk] = useState(false);

  const videoRef = useRef(null);
  const streamRef = useRef(null);

  function stopCamera() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }

  async function mobileApi(path, options = {}) {
    const tokenToUse = mobileToken || getAuthToken();
    const headers = { ...(options.headers || {}) };
    if (tokenToUse) headers.Authorization = `Bearer ${tokenToUse}`;
    return apiFetch(path, { ...options, headers });
  }

  async function refreshMobileData() {
    if (!open) return;
    const today = new Date().toISOString().slice(0, 10);
    try {
      const [stf, att, dash, appRes, apkRes] = await Promise.all([
        mobileApi('/staff/options').catch(() => []),
        mobileApi(`/attendance?date=${today}`).catch(() => []),
        mobileApi('/dashboard').catch(() => null),
        mobileApi('/approvals/summary').catch(() => null),
        apiFetch('/download-app/status').catch(() => null)
      ]);
      if (apkRes) {
        setApkStatus({ checked: true, ...apkRes });
      }
      setStaffOptions(stf);
      if (!selectedStaffId && stf.length > 0) {
        const own = stf.find((s) => Number(s.id) === Number((mobileUser || user)?.id));
        setSelectedStaffId(String(own?.id || stf[0].id));
      }
      setTodayLogs(att);
      setDashData(dash);
      if (appRes) {
        const queued = [
          ...(appRes.groupLoans || appRes.pendingGroupLoans || []).map((x) => ({ ...x, kind: 'GROUP_LOAN', title: `${x.loan_no} · ${x.customer_name}` })),
          ...(appRes.individualLoans || appRes.pendingIndividualLoans || []).map((x) => ({ ...x, kind: 'INDIVIDUAL_LOAN', title: `${x.loan_no} · ${x.customer_name}` })),
          ...(appRes.collections || appRes.pendingCollections || []).map((x) => ({ ...x, kind: 'COLLECTION', title: `${x.receipt_no} · ${x.customer_name}` }))
        ];
        setPendingApprovals(queued);
      }
    } catch (_) {}
  }

  async function refreshGpsLocation() {
    const tag = await captureGpsTag((mobileUser || user)?.branch_id || 1);
    setGps(tag);
  }

  useEffect(() => {
    if (open) {
      setMobileUser(user);
      setBanner({ type: 'info', message: '' });
      refreshMobileData();
      refreshGpsLocation();
    } else {
      stopCamera();
    }
    return () => stopCamera();
  }, [open]);

  async function startCamera() {
    setBanner({ type: 'info', message: '' });
    if (!navigator?.mediaDevices?.getUserMedia) {
      setBanner({ type: 'error', message: 'Live camera unavailable in this browser. Use Upload Photo below.' });
      return;
    }
    try {
      stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 480 }, height: { ideal: 360 } },
        audio: false
      });
      streamRef.current = stream;
      setCameraActive(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      }, 60);
    } catch (_) {
      setBanner({ type: 'error', message: 'Camera permission denied or unavailable. Use Upload Photo below.' });
    }
  }

  function captureSelfieFrame() {
    const video = videoRef.current;
    if (!video) return;
    const canvas = document.createElement('canvas');
    const vw = video.videoWidth || 480;
    const vh = video.videoHeight || 360;
    const scale = Math.min(1, 480 / vw);
    canvas.width = Math.round(vw * scale);
    canvas.height = Math.round(vh * scale);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    setSelfieData(dataUrl);
    stopCamera();
  }

  function handleFileUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 480 / (img.width || 480));
        canvas.width = Math.round((img.width || 480) * scale);
        canvas.height = Math.round((img.height || 360) * scale);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        setSelfieData(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  }

  async function handleMobileSignIn(e) {
    e.preventDefault();
    try {
      const json = await apiFetch('/auth/login', {
        method: 'POST',
        body: JSON.stringify(loginForm)
      });
      setMobileToken(json.token);
      setMobileUser(json.user);
      const isAdm = ['SUPER_ADMIN', 'MANAGER', 'ADMIN'].includes(String(json.user?.role_code || '').toUpperCase());
      setPhoneTab(isAdm ? 'ADMIN' : 'STAFF');
      setSelectedStaffId(String(json.user?.id || ''));
      setLoginOpen(false);
      setLoginForm({ username: '', password: '' });
      setBanner({ type: 'success', message: `Signed into Mobile Preview as ${json.user.full_name} (${json.user.role_name}).` });
      await refreshMobileData();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  async function handleSelfiePunch(punchType) {
    if (!selectedStaffId) {
      setBanner({ type: 'error', message: 'Please select a staff member before punching.' });
      return;
    }
    if (!selfieData) {
      setBanner({ type: 'error', message: 'Capture or upload a live selfie photo before punching attendance.' });
      return;
    }
    setSubmitting(true);
    try {
      const activeGps = gps.lat && gps.lng ? gps : await captureGpsTag((mobileUser || user)?.branch_id || 1);
      setGps(activeGps);
      const today = new Date().toISOString().slice(0, 10);
      await mobileApi('/attendance/selfie-punch', {
        method: 'POST',
        body: JSON.stringify({
          staffId: Number(selectedStaffId),
          punchType,
          date: today,
          selfieData,
          gpsLat: activeGps.lat,
          gpsLng: activeGps.lng,
          locationLabel: locationLabel || 'Mobile Field Zone',
          remarks: remarks || `Mobile ${punchType} Selfie Punch`,
          punchSource: 'MOBILE_APP'
        })
      });
      setBanner({
        type: 'success',
        message: `Punch ${punchType} saved with Selfie & GPS (${activeGps.lat}, ${activeGps.lng}).`
      });
      await refreshMobileData();
      onAttendanceSubmitted?.();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleQuickApprove(item) {
    try {
      if (item.kind === 'COLLECTION') {
        await mobileApi(`/approvals/collections/${item.id}/decision`, {
          method: 'POST',
          body: JSON.stringify({ decision: 'APPROVED' })
        });
      } else {
        await mobileApi(`/loans/${item.id}/approve`, {
          method: 'POST',
          body: JSON.stringify({ decision: 'APPROVED', disbursementMode: item.disbursement_mode || 'CASH' })
        });
      }
      setBanner({ type: 'success', message: `Approved ${item.title}.` });
      await refreshMobileData();
      onDataChanged?.();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  async function handleDownloadApk() {
    setDownloadingApk(true);
    setBanner({ type: 'info', message: '' });
    try {
      const status = await apiFetch('/download-app/status').catch(() => apkStatus);
      if (status) {
        setApkStatus({ checked: true, ...status });
      }
      if (!status?.available) {
        setShowBuildGuide(true);
        setBanner({
          type: 'info',
          message:
            'Release APK is not built on disk yet. Build the Android APK in /mobile_app using the Gradle command below, then download Micro360-Mobile-App.apk.'
        });
        return;
      }

      const candidates = ['/api/download-app'];
      if (typeof window !== 'undefined' && String(window.location?.port) !== '4000') {
        candidates.push('http://localhost:4000/api/download-app');
      }

      let downloaded = false;
      for (const downloadUrl of candidates) {
        try {
          const res = await fetch(downloadUrl);
          const contentType = res.headers.get('content-type') || '';
          if (res.ok && contentType.includes('application/vnd.android.package-archive')) {
            const blob = await res.blob();
            const blobUrl = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = blobUrl;
            a.download = 'Micro360-Mobile-App.apk';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(blobUrl);
            downloaded = true;
            setBanner({
              type: 'success',
              message: 'Downloading Micro360-Mobile-App.apk (Android Release APK).'
            });
            break;
          }
        } catch (_) {
          // try fallback port 4000 candidate
        }
      }

      if (!downloaded) {
        setShowBuildGuide(true);
        setBanner({
          type: 'error',
          message: 'APK binary was not returned by /api/download-app. Follow the Gradle build steps below to generate Micro360-Mobile-App.apk.'
        });
      }
    } finally {
      setDownloadingApk(false);
    }
  }

  const activeMobileUser = mobileUser || user;
  const selfieLogsToday = todayLogs.filter((r) => r.selfie_data || r.punch_source === 'MOBILE_APP');

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Micro360 React Native Mobile App Hub (Admin & Field Staff)"
      subtitle="Connect the React Native Android app (/mobile_app), switch Admin / Staff mobile logins, and test live Selfie + GPS Attendance."
      maxWidth="max-w-5xl"
    >
      <div className="space-y-4">
        <AlertBanner type={banner.type} message={banner.message} onDismiss={() => setBanner({ type: 'info', message: '' })} />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Panel: APK Download, QR & Capabilities */}
          <div className="lg:col-span-5 space-y-4">
            <div className="p-4 rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-50/70 via-white to-sky-50/70 space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-indigo-600 to-blue-600 text-white flex items-center justify-center shrink-0 shadow-sm">
                  <Smartphone className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Micro360 React Native Android</h3>
                  <p className="text-xs text-slate-600 mt-0.5">v3.6.0 · com.micro360.mobile · Offline AsyncStorage Sync</p>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row lg:flex-col xl:flex-row items-center gap-4 bg-white p-3.5 rounded-xl border border-slate-200">
                <MobileQrSvg />
                <div className="space-y-2 text-xs text-slate-600 w-full">
                  <div className="font-bold text-slate-900 text-sm">
                    {apkStatus.available ? 'Download Android APK' : 'Build or Download Android APK'}
                  </div>
                  <p>
                    Built in plain JavaScript React Native (<code>/mobile_app</code>) with Admin Approvals, Field Spot Billing, and EOD Cash Tally.
                  </p>
                  <button
                    type="button"
                    disabled={downloadingApk}
                    onClick={handleDownloadApk}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-gradient-to-r from-indigo-600 to-blue-600 rounded-xl hover:from-indigo-700 hover:to-blue-700 disabled:opacity-60 shadow-sm"
                  >
                    <Download className="w-4 h-4" />
                    {downloadingApk ? 'Checking APK...' : 'Download Admin App (.apk)'}
                  </button>
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>
                      {apkStatus.available
                        ? `APK Ready (${(apkStatus.sizeBytes / (1024 * 1024)).toFixed(2)} MB)`
                        : 'APK not compiled on server yet'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowBuildGuide((v) => !v)}
                      className="font-semibold text-indigo-700 hover:underline"
                    >
                      {showBuildGuide ? 'Hide Build Steps' : 'APK Build Steps'}
                    </button>
                  </div>
                </div>
              </div>

              {(showBuildGuide || (apkStatus.checked && !apkStatus.available)) && (
                <div className="p-3 rounded-xl bg-slate-900 text-slate-100 text-[11px] space-y-1.5 font-mono">
                  <div className="font-sans font-bold text-xs text-amber-300">
                    Build Real Android APK (React Native / Gradle)
                  </div>
                  <div className="text-slate-300 font-sans">
                    Run once with JDK 17 + Android SDK installed, then refresh and click <strong>Download Admin App (.apk)</strong>:
                  </div>
                  <div className="bg-slate-800/90 px-2.5 py-1.5 rounded border border-slate-700 select-all">
                    cd mobile_app &amp;&amp; npm install
                  </div>
                  <div className="bg-slate-800/90 px-2.5 py-1.5 rounded border border-slate-700 select-all">
                    {apkStatus.buildCommand}
                  </div>
                  <div className="bg-slate-800/90 px-2.5 py-1.5 rounded border border-slate-700 select-all">
                    Windows: {apkStatus.windowsBuildCommand}
                  </div>
                  <div className="text-slate-400 font-sans">
                    Output served automatically at <code>/api/download-app</code> from <code>{apkStatus.expectedPath}</code>.
                  </div>
                </div>
              )}

              <div className="space-y-2 text-xs">
                <div className="p-3 rounded-xl bg-white border border-slate-200 flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold text-slate-900">Admin Mobile Console</div>
                    <div className="text-slate-500">Monitor live Cash/Bank &amp; Portfolio totals, approve pending loans/receipts, and verify field staff selfies.</div>
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-white border border-slate-200 flex items-start gap-2.5">
                  <Camera className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold text-slate-900">Staff Selfie Geo-Attendance</div>
                    <div className="text-slate-500">Live camera selfie snapshot + GPS coordinates automatically sync into Staff &amp; Role → Attendance.</div>
                  </div>
                </div>
              </div>
            </div>

            {/* Active Mobile Session Box */}
            <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-slate-500 font-medium">Mobile Session Account</div>
                  <div className="font-bold text-slate-900 text-sm">{activeMobileUser?.full_name}</div>
                  <div className="text-slate-500">{activeMobileUser?.role_name} ({activeMobileUser?.employee_code})</div>
                </div>
                <button
                  type="button"
                  onClick={() => setLoginOpen((v) => !v)}
                  className="px-3 py-1.5 font-semibold text-indigo-700 bg-white border border-indigo-200 rounded-lg hover:bg-indigo-50"
                >
                  {loginOpen ? 'Close Login' : 'Switch Account'}
                </button>
              </div>

              {loginOpen && (
                <form onSubmit={handleMobileSignIn} className="pt-2 border-t border-slate-200 space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      required
                      placeholder="Username"
                      value={loginForm.username}
                      onChange={(e) => setLoginForm({ ...loginForm, username: e.target.value })}
                      className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
                    />
                    <input
                      required
                      type="password"
                      placeholder="Password"
                      value={loginForm.password}
                      onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
                      className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
                    />
                  </div>
                  <button type="submit" className="w-full py-1.5 font-bold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700">
                    Sign In to Mobile App
                  </button>
                </form>
              )}
            </div>
          </div>

          {/* Right Panel: Interactive Mobile Phone Preview */}
          <div className="lg:col-span-7 flex justify-center">
            <div className="w-full max-w-md rounded-[2rem] border-4 border-slate-800 bg-slate-900 p-2.5 shadow-xl">
              <div className="bg-[#f4f7fe] rounded-[1.5rem] overflow-hidden flex flex-col max-h-[600px]">
                {/* Phone Status & Header */}
                <div className="bg-gradient-to-r from-indigo-600 to-blue-600 text-white px-4 py-3 shrink-0">
                  <div className="flex items-center justify-between text-[11px] text-blue-100 mb-1.5">
                    <span className="font-semibold">Micro360 Mobile</span>
                    <span className="font-mono-num">{activeMobileUser?.employee_code} · {activeMobileUser?.role_code}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 bg-white/15 p-1 rounded-xl text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => setPhoneTab('ADMIN')}
                      className={`py-1.5 rounded-lg transition-all ${phoneTab === 'ADMIN' ? 'bg-white text-indigo-700 shadow-xs' : 'text-white/90 hover:bg-white/10'}`}
                    >
                      Admin App View
                    </button>
                    <button
                      type="button"
                      onClick={() => setPhoneTab('STAFF')}
                      className={`py-1.5 rounded-lg transition-all ${phoneTab === 'STAFF' ? 'bg-white text-indigo-700 shadow-xs' : 'text-white/90 hover:bg-white/10'}`}
                    >
                      Staff Selfie Punch
                    </button>
                  </div>
                </div>

                {/* Phone Content Body */}
                <div className="p-3.5 overflow-y-auto space-y-3 text-xs flex-1">
                  {phoneTab === 'ADMIN' ? (
                    <>
                      <div className="grid grid-cols-2 gap-2.5">
                        <div className="bg-white p-3 rounded-xl border border-slate-200">
                          <div className="text-[11px] text-slate-500">Total Disbursed</div>
                          <div className="text-base font-extrabold font-mono-num text-slate-900 mt-0.5">
                            {formatINR(dashData?.kpis?.totalDisbursed || 0)}
                          </div>
                        </div>
                        <div className="bg-white p-3 rounded-xl border border-slate-200">
                          <div className="text-[11px] text-slate-500">Today Collection</div>
                          <div className="text-base font-extrabold font-mono-num text-emerald-700 mt-0.5">
                            {formatINR(dashData?.kpis?.todayCollection || 0)}
                          </div>
                        </div>
                        <div className="bg-white p-3 rounded-xl border border-slate-200">
                          <div className="text-[11px] text-slate-500">Monthly Int. Active</div>
                          <div className="text-base font-extrabold font-mono-num text-violet-700 mt-0.5">
                            {dashData?.individual?.monthlyInterest?.activeCount ?? 0} Loans
                          </div>
                        </div>
                        <div className="bg-white p-3 rounded-xl border border-slate-200">
                          <div className="text-[11px] text-slate-500">Selfie Punches Today</div>
                          <div className="text-base font-extrabold font-mono-num text-blue-700 mt-0.5">
                            {selfieLogsToday.length} Staff
                          </div>
                        </div>
                      </div>

                      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
                        <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 font-bold text-slate-800 flex items-center justify-between">
                          <span>Pending Approvals ({pendingApprovals.length})</span>
                          <button type="button" onClick={refreshMobileData} className="text-indigo-600 hover:underline font-semibold">Refresh</button>
                        </div>
                        {pendingApprovals.length === 0 ? (
                          <div className="p-3 text-center text-slate-400">All approvals are up to date.</div>
                        ) : (
                          <div className="divide-y divide-slate-100">
                            {pendingApprovals.slice(0, 4).map((item) => (
                              <div key={`${item.kind}-${item.id}`} className="p-2.5 flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="font-semibold text-slate-900 truncate">{item.title}</div>
                                  <div className="text-[11px] font-mono-num text-slate-500">{formatINR(item.principal_amount || item.paid_amount)}</div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleQuickApprove(item)}
                                  className="px-2.5 py-1 text-[11px] font-bold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 shrink-0"
                                >
                                  Approve
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
                        <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 font-bold text-slate-800">
                          Recent Selfie Geo-Attendance
                        </div>
                        {selfieLogsToday.length === 0 ? (
                          <div className="p-3 text-center text-slate-400">No selfie punches recorded today yet. Switch to Staff Selfie Punch tab to log one.</div>
                        ) : (
                          <div className="divide-y divide-slate-100">
                            {selfieLogsToday.slice(0, 4).map((row) => (
                              <div key={row.staff_id} className="p-2.5 flex items-center gap-2.5">
                                {row.selfie_data ? (
                                  <img src={row.selfie_data} alt={row.full_name} className="w-10 h-10 rounded-lg object-cover border border-slate-200 shrink-0" />
                                ) : (
                                  <div className="w-10 h-10 rounded-lg bg-slate-100 flex items-center justify-center shrink-0"><UserCheck className="w-4 h-4 text-slate-400" /></div>
                                )}
                                <div className="min-w-0 flex-1">
                                  <div className="font-semibold text-slate-900 truncate">{row.full_name}</div>
                                  <div className="text-[11px] text-slate-500 font-mono-num truncate">
                                    {row.gps_lat && row.gps_lng ? `${Number(row.gps_lat).toFixed(4)}, ${Number(row.gps_lng).toFixed(4)}` : 'GPS Tagged'} · {row.check_in_time || '--:--'}
                                  </div>
                                </div>
                                <StatusBadge status={row.status} />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="bg-white p-3 rounded-xl border border-slate-200 space-y-2.5">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Staff / Field Officer</label>
                          <select
                            value={selectedStaffId}
                            onChange={(e) => setSelectedStaffId(e.target.value)}
                            className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white font-semibold"
                          >
                            <option value="">Select Staff</option>
                            {staffOptions.map((st) => (
                              <option key={st.id} value={st.id}>{st.full_name} ({st.employee_code})</option>
                            ))}
                          </select>
                        </div>

                        {/* Live Camera / Selfie Preview */}
                        <div className="border border-dashed border-indigo-200 rounded-xl p-2.5 bg-indigo-50/30 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-slate-800 inline-flex items-center gap-1">
                              <Camera className="w-3.5 h-3.5 text-indigo-600" /> Live Selfie Verification
                            </span>
                            <div className="flex items-center gap-1.5">
                              {!cameraActive ? (
                                <button
                                  type="button"
                                  onClick={startCamera}
                                  className="px-2.5 py-1 text-[11px] font-bold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700"
                                >
                                  Open Camera
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={captureSelfieFrame}
                                  className="px-2.5 py-1 text-[11px] font-bold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700"
                                >
                                  Capture Selfie
                                </button>
                              )}
                              <label className="px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50 inline-flex items-center gap-1">
                                <Upload className="w-3 h-3" /> Upload
                                <input type="file" accept="image/*" capture="user" onChange={handleFileUpload} className="hidden" />
                              </label>
                            </div>
                          </div>

                          {cameraActive ? (
                            <video ref={videoRef} autoPlay playsInline muted className="w-full h-44 object-cover rounded-lg bg-slate-900" />
                          ) : selfieData ? (
                            <div className="relative">
                              <img src={selfieData} alt="Captured selfie" className="w-full h-44 object-cover rounded-lg border border-emerald-200" />
                              <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded bg-emerald-700/90 text-white text-[10px] font-bold inline-flex items-center gap-1">
                                <CheckCircle2 className="w-3 h-3" /> Selfie Ready
                              </span>
                            </div>
                          ) : (
                            <div className="h-28 rounded-lg bg-white border border-slate-200 flex flex-col items-center justify-center text-slate-400 text-[11px]">
                              <Camera className="w-6 h-6 mb-1 text-slate-300" />
                              Click &ldquo;Open Camera&rdquo; or &ldquo;Upload&rdquo; to attach selfie
                            </div>
                          )}
                        </div>

                        {/* GPS Location & Timestamp */}
                        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-slate-700 inline-flex items-center gap-1">
                              <MapPin className="w-3.5 h-3.5 text-rose-600" /> GPS Coordinates
                            </span>
                            <button
                              type="button"
                              onClick={refreshGpsLocation}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:underline"
                            >
                              <RefreshCw className="w-3 h-3" /> Refresh GPS
                            </button>
                          </div>
                          <div className="font-mono-num text-[11px] text-slate-800 font-semibold">
                            {gps.lat && gps.lng ? `${gps.lat}, ${gps.lng}` : 'Acquiring GPS...'}
                            <span className="ml-2 text-slate-400 font-normal inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" /> {new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </div>
                          <input
                            value={locationLabel}
                            onChange={(e) => setLocationLabel(e.target.value)}
                            placeholder="Location / Center Note"
                            className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
                          />
                          <input
                            value={remarks}
                            onChange={(e) => setRemarks(e.target.value)}
                            placeholder="Remarks (optional)"
                            className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
                          />
                        </div>

                        {/* Punch In / Out Buttons */}
                        <div className="grid grid-cols-2 gap-2 pt-1">
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => handleSelfiePunch('IN')}
                            className="inline-flex items-center justify-center gap-1.5 py-2.5 font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl disabled:opacity-50"
                          >
                            <LogIn className="w-4 h-4" /> Punch In
                          </button>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => handleSelfiePunch('OUT')}
                            className="inline-flex items-center justify-center gap-1.5 py-2.5 font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl disabled:opacity-50"
                          >
                            <LogOut className="w-4 h-4" /> Punch Out
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
