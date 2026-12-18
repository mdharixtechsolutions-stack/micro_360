import React, { useEffect, useState } from 'react';
import {
  Plus, Search, Users, ArrowRight, ClipboardCheck,
  MapPin, Trash2
} from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { formatINR, round2 } from '../utils/finance.js';
import { captureGpsTag, formatGpsLabel } from '../utils/geo.js';
import { cleanMobile, formatAadhaar, validateKycFields } from '../utils/validators.js';
import { computeNextSequenceCode } from '../domain/idGenerator.js';
import { AlertBanner, ConfirmDialog, Modal, StatusBadge } from '../components/UiPrimitives.jsx';

const WEEK_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export default function SurveyEntryPage({
  user,
  perms,
  activeBranchId = '',
  onNavigate
}) {
  const [surveysData, setSurveysData] = useState({ rows: [], staffLocationSummary: [], totals: { visited: 0, onlyVisited: 0, confirmed: 0, readyForGroup: 0, converted: 0 } });
  const [groups, setGroups] = useState([]);
  const [branches, setBranches] = useState([]);
  const [locations, setLocations] = useState([]);
  const [staffOptions, setStaffOptions] = useState([]);

  // Filters
  const [branchId, setBranchId] = useState(activeBranchId || '');
  const [locationId, setLocationId] = useState('');
  const [staffId, setStaffId] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [q, setQ] = useState('');

  const [selectedSurveyIds, setSelectedSurveyIds] = useState([]);
  const [banner, setBanner] = useState({ type: 'error', message: '' });
  const [saving, setSaving] = useState(false);

  // Add Survey Modal
  const today = new Date().toISOString().slice(0, 10);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [surveyForm, setSurveyForm] = useState({
    surveyCode: '',
    customerName: '',
    mobile: '',
    address: '',
    dob: '',
    gender: 'FEMALE',
    occupation: '',
    aadhaarNo: '',
    branchId: activeBranchId || '',
    locationId: '',
    staffId: '',
    surveyDate: today,
    monthlyIncome: 15000,
    proposedAmount: 25000,
    loanPurpose: '',
    status: 'VISITED',
    remarks: ''
  });

  // Convert to Group Modal
  const [convertModalOpen, setConvertModalOpen] = useState(false);
  const [convertMode, setConvertMode] = useState('NEW_GROUP');
  const [targetGroupId, setTargetGroupId] = useState('');
  const [newGroupForm, setNewGroupForm] = useState({
    groupName: '',
    branchId: activeBranchId || '',
    locationId: '',
    staffId: '',
    collectionType: 'WEEKLY',
    collectionDay: 'Wednesday',
    meetingPlace: ''
  });

  const [deleteTarget, setDeleteTarget] = useState(null);

  useEffect(() => {
    setBranchId(activeBranchId || '');
  }, [activeBranchId]);

  async function loadAll() {
    try {
      const qs = new URLSearchParams();
      if (branchId) qs.set('branchId', branchId);
      if (locationId) qs.set('locationId', locationId);
      if (staffId) qs.set('staffId', staffId);
      if (statusFilter) qs.set('status', statusFilter);
      if (q.trim()) qs.set('q', q.trim());

      const [srv, grps, brs, locs, stf] = await Promise.all([
        apiFetch(`/surveys?${qs.toString()}`),
        apiFetch('/master/groups'),
        apiFetch('/master/branches'),
        apiFetch('/master/locations'),
        apiFetch('/staff/options')
      ]);

      setSurveysData(srv);
      setGroups(grps);
      setBranches(brs);
      setLocations(locs);
      setStaffOptions(stf);

      setSurveyForm((prev) => ({
        ...prev,
        branchId: prev.branchId || branchId || (brs[0]?.id ? String(brs[0].id) : ''),
        locationId: prev.locationId || (locs[0]?.id ? String(locs[0].id) : ''),
        staffId: prev.staffId || (stf[0]?.id ? String(stf[0].id) : '')
      }));
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  useEffect(() => {
    loadAll();
  }, [branchId, locationId, staffId, statusFilter]);

  function openAddSurvey() {
    const fallbackCode = computeNextSequenceCode({
      typeKey: 'survey',
      records: surveysData?.rows || [],
      codeKey: 'survey_code'
    });
    setSurveyForm({
      surveyCode: fallbackCode,
      customerName: '',
      mobile: '',
      address: '',
      dob: '',
      gender: 'FEMALE',
      occupation: '',
      aadhaarNo: '',
      branchId: branchId || (branches[0]?.id ? String(branches[0].id) : ''),
      locationId: locationId || (locations[0]?.id ? String(locations[0].id) : ''),
      staffId: staffId || (user?.id ? String(user.id) : (staffOptions[0]?.id ? String(staffOptions[0].id) : '')),
      surveyDate: today,
      monthlyIncome: 15000,
      proposedAmount: 25000,
      loanPurpose: '',
      status: 'VISITED',
      remarks: '',
      gpsLat: null,
      gpsLng: null,
      gpsCapturedAt: ''
    });
    setAddModalOpen(true);
    apiFetch('/surveys/next-id')
      .then((res) => {
        if (res?.surveyCode) {
          setSurveyForm((prev) => ({
            ...prev,
            surveyCode: prev.surveyCode === fallbackCode || !prev.surveyCode ? res.surveyCode : prev.surveyCode
          }));
        }
      })
      .catch(() => {});
    captureGpsTag(branchId || 1).then((gps) => {
      setSurveyForm((prev) => ({
        ...prev,
        gpsLat: gps.lat,
        gpsLng: gps.lng,
        gpsCapturedAt: gps.capturedAt
      }));
    }).catch(() => {});
  }

  async function handleCreateSurvey(e) {
    e.preventDefault();
    const errs = validateKycFields({
      mobile: surveyForm.mobile,
      mobileRequired: true,
      aadhaar: surveyForm.aadhaarNo,
      label: 'Survey prospect'
    });
    if (errs.length > 0) {
      setBanner({ type: 'error', message: errs.join(' · ') });
      return;
    }
    setSaving(true);
    try {
      const gps = surveyForm.gpsLat !== null
        ? { lat: surveyForm.gpsLat, lng: surveyForm.gpsLng, capturedAt: surveyForm.gpsCapturedAt }
        : await captureGpsTag(surveyForm.branchId || 1);
      await apiFetch('/surveys', {
        method: 'POST',
        body: JSON.stringify({
          ...surveyForm,
          gpsLat: gps.lat,
          gpsLng: gps.lng,
          gpsCapturedAt: gps.capturedAt
        })
      });
      setAddModalOpen(false);
      setBanner({ type: 'success', message: 'Field survey entry recorded with GPS tag.' });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdateSurveyStatus(row, nextStatus) {
    try {
      await apiFetch(`/surveys/${row.id}/status`, {
        method: 'PUT',
        body: JSON.stringify({ status: nextStatus })
      });
      setBanner({ type: 'success', message: `${row.customer_name} marked as ${nextStatus}.` });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  function openConvertModal(idsOverride = null) {
    const ids = Array.isArray(idsOverride) ? idsOverride : selectedSurveyIds;
    if (ids.length === 0) {
      setBanner({ type: 'error', message: 'Select at least one surveyed/confirmed customer to convert into a group.' });
      return;
    }
    setSelectedSurveyIds(ids);
    const firstSrv = surveysData.rows.find((r) => r.id === ids[0]);
    setConvertMode('NEW_GROUP');
    setTargetGroupId(groups[0]?.id ? String(groups[0].id) : '');
    setNewGroupForm({
      groupName: firstSrv?.location_name ? `${firstSrv.location_name} JLG Group` : 'New JLG Group',
      branchId: String(firstSrv?.branch_id || branchId || branches[0]?.id || ''),
      locationId: String(firstSrv?.location_id || locationId || locations[0]?.id || ''),
      staffId: String(firstSrv?.staff_id || staffId || staffOptions[0]?.id || ''),
      collectionType: 'WEEKLY',
      collectionDay: 'Wednesday',
      meetingPlace: firstSrv?.location_name ? `${firstSrv.location_name} Center` : ''
    });
    setConvertModalOpen(true);
  }

  async function handleConvertSubmit(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch('/surveys/convert-to-group', {
        method: 'POST',
        body: JSON.stringify({
          surveyIds: selectedSurveyIds,
          mode: convertMode,
          groupId: convertMode === 'EXISTING_GROUP' ? Number(targetGroupId) : null,
          newGroup: newGroupForm
        })
      });
      setConvertModalOpen(false);
      setSelectedSurveyIds([]);
      setBanner({
        type: 'success',
        message: `Converted ${res.convertedIds?.length || 0} customer(s) into group ${res.group?.group_name || ''} (${res.group?.group_code || ''}). Complete GRT inside Group Master before Group Loan.`
      });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSaving(false);
    }
  }

  async function confirmDeleteSurvey() {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/surveys/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      setBanner({ type: 'success', message: 'Survey entry deleted.' });
      await loadAll();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
      setDeleteTarget(null);
    }
  }

  const rows = surveysData.rows.filter((r) => {
    const s = q.trim().toLowerCase();
    if (!s) return true;
    return [r.survey_code, r.customer_name, r.mobile, r.location_name, r.staff_name, r.group_name]
      .some((v) => String(v || '').toLowerCase().includes(s));
  });

  const totals = surveysData.totals || { visited: 0, onlyVisited: 0, confirmed: 0, readyForGroup: 0, converted: 0 };
  const convPct = totals.visited > 0 ? round2((totals.converted / totals.visited) * 100) : 0;

  function toggleSurveySelect(id) {
    setSelectedSurveyIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Survey Entry</h1>
          <p className="text-sm text-slate-500">
            Staff &amp; Location-wise field survey funnel (Visited → Confirmed → Converted to Group) with GPS geo-tagging. Manage GRT stages inside Group Master.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('master', 'groups')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-sm font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-xl hover:bg-indigo-100"
            >
              <ClipboardCheck className="w-4 h-4" /> Open Group Master (GRT)
            </button>
          )}
          {perms.create && (
            <button
              type="button"
              onClick={openAddSurvey}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold text-white bg-gradient-to-r from-blue-600 to-indigo-600 rounded-xl hover:from-blue-700 hover:to-indigo-700 shadow-sm"
            >
              <Plus className="w-4 h-4" /> Add Survey Entry
            </button>
          )}
        </div>
      </div>

      <AlertBanner type={banner.type} message={banner.message} onDismiss={() => setBanner({ type: 'error', message: '' })} />

      {/* Shared Staff & Location Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 shadow-xs flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search survey #, customer, mobile, group..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-xl"
          />
        </div>
        <select
          value={staffId}
          onChange={(e) => setStaffId(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white text-slate-700"
        >
          <option value="">All Staff Officers</option>
          {staffOptions.map((s) => (
            <option key={s.id} value={s.id}>{s.full_name} ({s.employee_code})</option>
          ))}
        </select>
        <select
          value={locationId}
          onChange={(e) => setLocationId(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white text-slate-700"
        >
          <option value="">All Locations</option>
          {locations.map((l) => (
            <option key={l.id} value={l.id}>{l.location_name}</option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white text-slate-700"
        >
          <option value="">All Survey Stages</option>
          <option value="VISITED">Visited Only</option>
          <option value="CONFIRMED">Confirmed (Ready for Group)</option>
          <option value="CONVERTED">Converted to Group</option>
        </select>
        {(staffId || locationId || statusFilter || q) && (
          <button
            type="button"
            onClick={() => { setStaffId(''); setLocationId(''); setStatusFilter(''); setQ(''); }}
            className="px-3 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 rounded-xl hover:bg-indigo-100"
          >
            Reset Filters
          </button>
        )}
      </div>

      <div className="space-y-4">
          {/* Funnel KPI Cards (Light Fintech Palette) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <button
              type="button"
              onClick={() => setStatusFilter(statusFilter === 'VISITED' ? '' : 'VISITED')}
              className={`text-left bg-white border rounded-2xl p-4 shadow-xs transition-all border-t-[3px] border-t-sky-500 ${
                statusFilter === 'VISITED' ? 'ring-2 ring-sky-500/30 border-sky-300' : 'border-slate-200 hover:border-sky-300'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">1. Visited / Surveyed</span>
                <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-sky-50 text-sky-700">Field Visit</span>
              </div>
              <div className="text-2xl font-extrabold text-slate-900 font-mono-num mt-2">{totals.visited}</div>
              <div className="text-xs text-slate-500 mt-1">{totals.onlyVisited} awaiting confirmation</div>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter(statusFilter === 'CONFIRMED' ? '' : 'CONFIRMED')}
              className={`text-left bg-white border rounded-2xl p-4 shadow-xs transition-all border-t-[3px] border-t-indigo-500 ${
                statusFilter === 'CONFIRMED' ? 'ring-2 ring-indigo-500/30 border-indigo-300' : 'border-slate-200 hover:border-indigo-300'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">2. Confirmed Customers</span>
                <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-indigo-50 text-indigo-700">Qualified</span>
              </div>
              <div className="text-2xl font-extrabold text-indigo-700 font-mono-num mt-2">{totals.confirmed}</div>
              <div className="text-xs text-slate-500 mt-1">{totals.readyForGroup} ready to convert to group</div>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter(statusFilter === 'CONVERTED' ? '' : 'CONVERTED')}
              className={`text-left bg-white border rounded-2xl p-4 shadow-xs transition-all border-t-[3px] border-t-emerald-500 ${
                statusFilter === 'CONVERTED' ? 'ring-2 ring-emerald-500/30 border-emerald-300' : 'border-slate-200 hover:border-emerald-300'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">3. Converted to Group</span>
                <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-emerald-50 text-emerald-700">{convPct}% Conv.</span>
              </div>
              <div className="text-2xl font-extrabold text-emerald-700 font-mono-num mt-2">{totals.converted}</div>
              <div className="text-xs text-slate-500 mt-1">Linked to JLG / SHG groups &amp; GRT</div>
            </button>
          </div>

          {/* Staff & Location-Wise Funnel Summary Table */}
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <MapPin className="w-4 h-4 text-indigo-600" />
                Staff &amp; Location-Wise Conversion Funnel
              </div>
              <span className="text-xs text-slate-500">Click any row to filter surveys by that officer &amp; center</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                  <tr>
                    <th className="py-2.5 px-4">Staff Officer</th>
                    <th className="py-2.5 px-4">Location / Center</th>
                    <th className="py-2.5 px-4">Branch</th>
                    <th className="py-2.5 px-4 text-right">Visited</th>
                    <th className="py-2.5 px-4 text-right">Confirmed</th>
                    <th className="py-2.5 px-4 text-right">Ready for Group</th>
                    <th className="py-2.5 px-4 text-right">Converted</th>
                    <th className="py-2.5 px-4 text-right">Conv. %</th>
                    <th className="py-2.5 px-4 text-right">Proposed Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {surveysData.staffLocationSummary.length === 0 ? (
                    <tr><td colSpan={9} className="py-6 text-center text-slate-400">No survey funnel metrics for current filter.</td></tr>
                  ) : (
                    surveysData.staffLocationSummary.map((s, idx) => {
                      const pct = s.total_visited > 0 ? round2((s.converted_count / s.total_visited) * 100) : 0;
                      return (
                        <tr
                          key={`${s.staff_id}-${s.location_id}-${idx}`}
                          onClick={() => {
                            if (s.staff_id) setStaffId(String(s.staff_id));
                            if (s.location_id) setLocationId(String(s.location_id));
                          }}
                          className="hover:bg-indigo-50/40 cursor-pointer transition-colors"
                        >
                          <td className="py-2.5 px-4 font-semibold text-slate-900">
                            {s.staff_name} {s.staff_code ? <span className="text-slate-400 font-mono-num">({s.staff_code})</span> : ''}
                          </td>
                          <td className="py-2.5 px-4 text-slate-700 font-medium">{s.location_name}</td>
                          <td className="py-2.5 px-4 text-slate-500">{s.branch_name || '-'}</td>
                          <td className="py-2.5 px-4 text-right font-mono-num font-bold text-sky-700">{s.total_visited}</td>
                          <td className="py-2.5 px-4 text-right font-mono-num font-bold text-indigo-700">{s.confirmed_total_count}</td>
                          <td className="py-2.5 px-4 text-right font-mono-num text-amber-700 font-semibold">{s.ready_to_convert_count}</td>
                          <td className="py-2.5 px-4 text-right font-mono-num font-bold text-emerald-700">{s.converted_count}</td>
                          <td className="py-2.5 px-4 text-right font-mono-num">{pct}%</td>
                          <td className="py-2.5 px-4 text-right font-mono-num font-semibold text-slate-900">{formatINR(s.total_proposed_amount)}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Survey Register Table */}
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-bold text-slate-900">
                Surveyed Customers Register ({rows.length})
              </div>
              {perms.create && selectedSurveyIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => openConvertModal()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold text-white bg-emerald-600 rounded-xl hover:bg-emerald-700 shadow-xs"
                >
                  <Users className="w-3.5 h-3.5" /> Convert Selected to Group ({selectedSurveyIds.length})
                </button>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                  <tr>
                    <th className="py-3 px-3 w-10">Pick</th>
                    <th className="py-3 px-4">Survey #</th>
                    <th className="py-3 px-4">Customer &amp; Activity</th>
                    <th className="py-3 px-4">Staff &amp; Location</th>
                    <th className="py-3 px-4 text-right">Proposed Loan</th>
                    <th className="py-3 px-4">Stage / Group Link</th>
                    <th className="py-3 px-4 text-right">Workflow Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.length === 0 ? (
                    <tr><td colSpan={7} className="py-10 text-center text-slate-400">No survey entries match the selected filters.</td></tr>
                  ) : (
                    rows.map((row) => {
                      const canSelect = row.status !== 'CONVERTED';
                      const checked = selectedSurveyIds.includes(row.id);
                      return (
                        <tr key={row.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-3 px-3">
                            <input
                              type="checkbox"
                              disabled={!canSelect}
                              checked={checked}
                              onChange={() => toggleSurveySelect(row.id)}
                              className="rounded border-slate-300 text-indigo-600 disabled:opacity-30"
                            />
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-mono-num font-bold text-indigo-700">{row.survey_code}</div>
                            <div className="text-xs text-slate-400 font-mono-num">{row.survey_date}</div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-900">{row.customer_name}</div>
                            <div className="text-xs text-slate-500 font-mono-num">
                              {row.mobile} {row.occupation ? `· ${row.occupation}` : ''}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-800">{row.location_name || '-'}</div>
                            <div className="text-xs text-slate-500">{row.staff_name || 'Unassigned'}</div>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="font-mono-num font-bold text-slate-900">{formatINR(row.proposed_amount)}</div>
                            {row.loan_purpose && <div className="text-xs text-slate-400">{row.loan_purpose}</div>}
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <StatusBadge status={row.status} />
                              {row.group_code && (
                                <span className="text-xs font-semibold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded">
                                  {row.group_name} ({row.group_code})
                                </span>
                              )}
                              {formatGpsLabel(row.gps_lat, row.gps_lng) && (
                                <span className="inline-flex items-center gap-0.5 text-[10px] font-mono-num text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                                  <MapPin className="w-2.5 h-2.5" /> {formatGpsLabel(row.gps_lat, row.gps_lng)}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {row.status === 'VISITED' && perms.create && (
                                <button
                                  type="button"
                                  onClick={() => handleUpdateSurveyStatus(row, 'CONFIRMED')}
                                  className="px-2.5 py-1 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100"
                                >
                                  Confirm
                                </button>
                              )}
                              {row.status !== 'CONVERTED' && perms.create && (
                                <button
                                  type="button"
                                  onClick={() => openConvertModal([row.id])}
                                  className="px-2.5 py-1 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100"
                                >
                                  To Group
                                </button>
                              )}
                              {row.status === 'CONVERTED' && row.converted_group_id && onNavigate && (
                                <button
                                  type="button"
                                  onClick={() => onNavigate('master', 'groups', { searchQuery: row.group_code || row.group_name || '' })}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700"
                                >
                                  Open in Group Master <ArrowRight className="w-3 h-3" />
                                </button>
                              )}
                              {row.status !== 'CONVERTED' && perms.delete && (
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(row)}
                                  className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50"
                                  title="Delete survey"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

      {/* Add Survey Modal */}
      <Modal
        open={addModalOpen}
        title="Add Field Survey Entry"
        subtitle="Record a customer visit by Handling Staff and Location before Group confirmation."
        onClose={() => setAddModalOpen(false)}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleCreateSurvey} className="space-y-3.5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Survey ID</label>
              <input
                value={surveyForm.surveyCode || ''}
                onChange={(e) => setSurveyForm({ ...surveyForm, surveyCode: e.target.value.toUpperCase() })}
                placeholder="SRV-0001"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num font-semibold text-indigo-700"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Customer Name *</label>
              <input
                required
                value={surveyForm.customerName}
                onChange={(e) => setSurveyForm({ ...surveyForm, customerName: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Mobile Number *</label>
              <input
                required
                maxLength={10}
                value={surveyForm.mobile}
                onChange={(e) => setSurveyForm({ ...surveyForm, mobile: cleanMobile(e.target.value) })}
                placeholder="10-digit mobile"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Branch</label>
              <select
                value={surveyForm.branchId}
                onChange={(e) => setSurveyForm({ ...surveyForm, branchId: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                {branches.map((b) => <option key={b.id} value={b.id}>{b.branch_name}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Location / Center</label>
              <select
                value={surveyForm.locationId}
                onChange={(e) => setSurveyForm({ ...surveyForm, locationId: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="">Select Location</option>
                {locations.map((l) => <option key={l.id} value={l.id}>{l.location_name}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Survey Staff Officer</label>
              <select
                value={surveyForm.staffId}
                onChange={(e) => setSurveyForm({ ...surveyForm, staffId: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                {staffOptions.map((s) => <option key={s.id} value={s.id}>{s.full_name} ({s.employee_code})</option>)}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Occupation</label>
              <input
                value={surveyForm.occupation}
                onChange={(e) => setSurveyForm({ ...surveyForm, occupation: e.target.value })}
                placeholder="Tailoring / Dairy"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Monthly Income</label>
              <input
                type="number"
                min={0}
                value={surveyForm.monthlyIncome}
                onChange={(e) => setSurveyForm({ ...surveyForm, monthlyIncome: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Proposed Loan (INR)</label>
              <input
                type="number"
                min={0}
                value={surveyForm.proposedAmount}
                onChange={(e) => setSurveyForm({ ...surveyForm, proposedAmount: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num font-bold"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Initial Stage</label>
              <select
                value={surveyForm.status}
                onChange={(e) => setSurveyForm({ ...surveyForm, status: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="VISITED">Visited</option>
                <option value="CONFIRMED">Confirmed</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Loan Purpose</label>
              <input
                value={surveyForm.loanPurpose}
                onChange={(e) => setSurveyForm({ ...surveyForm, loanPurpose: e.target.value })}
                placeholder="e.g. Grocery Stock / Weaving"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Aadhaar No</label>
              <input
                maxLength={14}
                value={surveyForm.aadhaarNo}
                onChange={(e) => setSurveyForm({ ...surveyForm, aadhaarNo: formatAadhaar(e.target.value) })}
                placeholder="1234 5678 9012"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Address &amp; Remarks</label>
            <input
              value={surveyForm.address}
              onChange={(e) => setSurveyForm({ ...surveyForm, address: e.target.value })}
              placeholder="Village / Street address"
              className="w-full px-3 py-2 border border-slate-200 rounded-lg"
            />
          </div>

          <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-50 border border-slate-200">
            <div className="flex items-center gap-1.5 text-slate-600">
              <MapPin className="w-3.5 h-3.5 text-emerald-600" />
              <span className="font-mono-num">
                {formatGpsLabel(surveyForm.gpsLat, surveyForm.gpsLng) || 'Auto-capturing GPS coordinates...'}
              </span>
            </div>
            <button
              type="button"
              onClick={async () => {
                const gps = await captureGpsTag(surveyForm.branchId || 1);
                setSurveyForm((prev) => ({ ...prev, gpsLat: gps.lat, gpsLng: gps.lng, gpsCapturedAt: gps.capturedAt }));
              }}
              className="text-indigo-600 font-semibold hover:underline"
            >
              Refresh GPS
            </button>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAddModalOpen(false)} className="px-4 py-2 border border-slate-200 rounded-lg">Cancel</button>
            <button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-600 text-white font-semibold rounded-lg">
              {saving ? 'Saving...' : 'Save Survey Entry'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Convert to Group Modal */}
      <Modal
        open={convertModalOpen}
        title={`Convert ${selectedSurveyIds.length} Customer(s) to Lending Group`}
        subtitle="Create a new JLG/SHG group or link to an existing group. GRT verification continues in Group Master."
        onClose={() => setConvertModalOpen(false)}
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleConvertSubmit} className="space-y-3.5 text-xs">
          <div className="flex gap-2 p-1 bg-slate-100 rounded-xl font-semibold">
            <button
              type="button"
              onClick={() => setConvertMode('NEW_GROUP')}
              className={`flex-1 py-2 rounded-lg transition-all ${convertMode === 'NEW_GROUP' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600'}`}
            >
              Create New Group
            </button>
            <button
              type="button"
              onClick={() => setConvertMode('EXISTING_GROUP')}
              className={`flex-1 py-2 rounded-lg transition-all ${convertMode === 'EXISTING_GROUP' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600'}`}
            >
              Add to Existing Group
            </button>
          </div>

          {convertMode === 'EXISTING_GROUP' ? (
            <div>
              <label className="block font-medium text-slate-700 mb-1">Select Existing Group *</label>
              <select
                required
                value={targetGroupId}
                onChange={(e) => setTargetGroupId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="">-- Choose Group --</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.group_code} · {g.group_name} ({g.location_name})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">New Group Name *</label>
                  <input
                    required
                    value={newGroupForm.groupName}
                    onChange={(e) => setNewGroupForm({ ...newGroupForm, groupName: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Location *</label>
                  <select
                    required
                    value={newGroupForm.locationId}
                    onChange={(e) => setNewGroupForm({ ...newGroupForm, locationId: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="">Select Location</option>
                    {locations.map((l) => <option key={l.id} value={l.id}>{l.location_name}</option>)}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Handling Staff</label>
                  <select
                    value={newGroupForm.staffId}
                    onChange={(e) => setNewGroupForm({ ...newGroupForm, staffId: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {staffOptions.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Collection Type</label>
                  <select
                    value={newGroupForm.collectionType}
                    onChange={(e) => setNewGroupForm({ ...newGroupForm, collectionType: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="WEEKLY">Weekly</option>
                    <option value="BIWEEKLY">Bi-Weekly</option>
                    <option value="MONTHLY">Monthly</option>
                    <option value="DAILY">Daily</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Collection Day</label>
                  <select
                    value={newGroupForm.collectionDay}
                    onChange={(e) => setNewGroupForm({ ...newGroupForm, collectionDay: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {WEEK_DAYS.map((d) => <option key={d} value={d}>{d}</option>)}
                  </select>
                </div>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setConvertModalOpen(false)} className="px-4 py-2 border border-slate-200 rounded-lg">Cancel</button>
            <button type="submit" disabled={saving} className="px-4 py-2 bg-emerald-600 text-white font-semibold rounded-lg hover:bg-emerald-700">
              {saving ? 'Converting...' : 'Confirm & Convert to Group'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Survey Entry"
        message={`Delete survey ${deleteTarget?.survey_code} (${deleteTarget?.customer_name})?`}
        confirmLabel="Delete"
        danger
        onConfirm={confirmDeleteSurvey}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
