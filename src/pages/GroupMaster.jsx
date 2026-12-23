import React, { useEffect, useState } from 'react';
import {
  Plus, Eye, Pencil, Trash2, Search, Users, CalendarCheck, PiggyBank, MapPin, UserPlus, UserMinus, CheckCircle2, Upload, FileSpreadsheet, Download
} from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { formatINR } from '../utils/finance.js';
import { exportToCsv, exportToExcel } from '../utils/exportUtils.js';
import { captureGpsTag, formatGpsLabel } from '../utils/geo.js';
import { computeNextSequenceCode } from '../domain/idGenerator.js';
import BulkImportModal from '../components/BulkImportModal.jsx';
import { AlertBanner, ConfirmDialog, Modal, Pagination, RowActionMenu, StatusBadge } from '../components/UiPrimitives.jsx';

const WEEK_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTH_DATES = Array.from({ length: 28 }, (_, i) => `Day ${i + 1}`);

const GRT_STAGES = [
  { value: 'GRT_1', label: 'GRT 1' },
  { value: 'GRT_2', label: 'GRT 2' },
  { value: 'GRT_3', label: 'GRT 3' },
  { value: 'GRT_DONE', label: 'GRT Done' }
];

const EMPTY_FORM = {
  groupCode: '',
  groupName: '',
  membersCount: 5,
  collectionType: 'WEEKLY',
  collectionDay: 'Monday',
  locationId: '',
  branchId: '',
  staffId: '',
  meetingPlace: '',
  grtStage: 'GRT_1',
  grtSpecialFlow: 'NO',
  grtRemarks: '',
  status: 'ACTIVE'
};

export default function GroupMaster({ perms, navContext }) {
  const [groups, setGroups] = useState([]);
  const [locations, setLocations] = useState([]);
  const [branches, setBranches] = useState([]);
  const [staffOptions, setStaffOptions] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [banner, setBanner] = useState({ type: 'error', message: '' });

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [viewTab, setViewTab] = useState('MEMBERS'); // MEMBERS | ATTENDANCE | SAVINGS
  const [viewMembers, setViewMembers] = useState([]);
  const [addCustId, setAddCustId] = useState('');
  const [addCustRole, setAddCustRole] = useState('MEMBER');

  // Center Meeting Attendance state
  const [meetingDate, setMeetingDate] = useState(new Date().toISOString().slice(0, 10));
  const [meetingRows, setMeetingRows] = useState([]);
  const [recentMeetings, setRecentMeetings] = useState([]);

  // Savings Passbook state
  const [savingsBalances, setSavingsBalances] = useState([]);
  const [savingsLedger, setSavingsLedger] = useState([]);
  const [savForm, setSavForm] = useState({
    customerId: '',
    entryType: 'DEPOSIT',
    amount: 100,
    entryDate: new Date().toISOString().slice(0, 10),
    remarks: ''
  });

  const [grtTarget, setGrtTarget] = useState(null);
  const [grtForm, setGrtForm] = useState({ grtStage: 'GRT_1', grtSpecialFlow: 'NO', grtRemarks: '' });
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [staffSwitchTarget, setStaffSwitchTarget] = useState(null);
  const [staffSwitchId, setStaffSwitchId] = useState('');
  const [bulkImportOpen, setBulkImportOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  async function load() {
    try {
      const [grps, locs, brs, stf, custs] = await Promise.all([
        apiFetch('/master/groups'),
        apiFetch('/master/locations'),
        apiFetch('/master/branches'),
        apiFetch('/staff/options'),
        apiFetch('/customers')
      ]);
      setGroups(grps);
      setLocations(locs);
      setBranches(brs);
      setStaffOptions(stf);
      setCustomers(custs);
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (!navContext) return;
    if (navContext.status !== undefined) setStatusFilter(navContext.status || '');
    if (navContext.searchQuery !== undefined) setQ(navContext.searchQuery || '');
    setPage(1);
  }, [navContext?.ts]);

  function getDayOptions(cType) {
    if (cType === 'DAILY') return ['Every Day'];
    if (cType === 'MONTHLY') return MONTH_DATES;
    return WEEK_DAYS;
  }

  function handleCollectionTypeChange(nextType) {
    const opts = getDayOptions(nextType);
    setForm((prev) => ({
      ...prev,
      collectionType: nextType,
      collectionDay: opts[0]
    }));
  }

  function handleLocationChange(locId) {
    const loc = locations.find((l) => String(l.id) === String(locId));
    setForm((prev) => ({
      ...prev,
      locationId: locId,
      branchId: loc?.branch_id ? String(loc.branch_id) : prev.branchId
    }));
  }

  function openCreate() {
    setEditing(null);
    const defaultLoc = locations[0];
    const fallbackCode = computeNextSequenceCode({
      typeKey: 'group',
      records: groups,
      codeKey: 'group_code'
    });
    setForm({
      ...EMPTY_FORM,
      groupCode: fallbackCode,
      locationId: defaultLoc?.id ? String(defaultLoc.id) : '',
      branchId: defaultLoc?.branch_id ? String(defaultLoc.branch_id) : (branches[0]?.id ? String(branches[0].id) : ''),
      staffId: staffOptions[0]?.id ? String(staffOptions[0].id) : ''
    });
    setModalOpen(true);
    apiFetch('/master/groups/next-id')
      .then((res) => {
        if (res?.groupCode) {
          setForm((prev) => ({ ...prev, groupCode: prev.groupCode === fallbackCode || !prev.groupCode ? res.groupCode : prev.groupCode }));
        }
      })
      .catch(() => {});
  }

  function openEdit(row) {
    setEditing(row);
    setForm({
      groupCode: row.group_code || '',
      groupName: row.group_name,
      membersCount: row.members_count || row.active_member_count || 0,
      collectionType: row.collection_type || 'WEEKLY',
      collectionDay: row.collection_day || 'Monday',
      locationId: String(row.location_id || ''),
      branchId: String(row.branch_id || ''),
      staffId: row.staff_id ? String(row.staff_id) : '',
      meetingPlace: row.meeting_place || '',
      grtStage: row.grt_stage || 'GRT_1',
      grtSpecialFlow: row.grt_special_flow || 'NO',
      grtRemarks: row.grt_remarks || '',
      status: row.status || 'ACTIVE'
    });
    setModalOpen(true);
  }

  function openGrtModal(row) {
    setGrtTarget(row);
    setGrtForm({
      grtStage: row.grt_stage || 'GRT_1',
      grtSpecialFlow: row.grt_special_flow || 'NO',
      grtRemarks: row.grt_remarks || ''
    });
  }

  async function handleSaveGrt(e) {
    e.preventDefault();
    if (!grtTarget) return;
    setSaving(true);
    try {
      const gps = await captureGpsTag(grtTarget.branch_id || 1);
      await apiFetch(`/master/groups/${grtTarget.id}/grt`, {
        method: 'PUT',
        body: JSON.stringify({
          ...grtForm,
          gpsLat: gps.lat,
          gpsLng: gps.lng,
          gpsCapturedAt: gps.capturedAt
        })
      });
      setGrtTarget(null);
      setBanner({ type: 'success', message: 'Group GRT stage, Special Flow & GPS check-in updated.' });
      await load();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSaving(false);
    }
  }

  async function refreshHubData(groupId, dateOverride = meetingDate) {
    try {
      const [mems, mtgs, sav] = await Promise.all([
        apiFetch(`/master/groups/${groupId}/members`),
        apiFetch(`/master/groups/${groupId}/meetings?date=${dateOverride}`),
        apiFetch(`/master/groups/${groupId}/savings`)
      ]);
      const safeMems = Array.isArray(mems) ? mems : [];
      setViewMembers(safeMems);
      setMeetingRows((Array.isArray(mtgs?.rows) ? mtgs.rows : []).map((r) => ({
        ...r,
        attendance_status: r.attendance_status === 'UNMARKED' ? 'PRESENT' : r.attendance_status
      })));
      setRecentMeetings(Array.isArray(mtgs?.recentDates) ? mtgs.recentDates : []);
      setSavingsBalances(Array.isArray(sav?.balances) ? sav.balances : []);
      setSavingsLedger(Array.isArray(sav?.ledger) ? sav.ledger : []);
      if (safeMems.length > 0) {
        setSavForm((prev) => ({ ...prev, customerId: prev.customerId || String(safeMems[0].id) }));
      }
    } catch (err) {
      setViewMembers([]);
      setBanner({ type: 'error', message: err.message || 'Unable to load group hub details.' });
    }
  }

  async function openView(row) {
    setViewing(row);
    setViewTab('MEMBERS');
    setAddCustId('');
    await refreshHubData(row.id, meetingDate);
  }

  async function handleAddMember() {
    if (!viewing || !addCustId) return;
    try {
      await apiFetch(`/master/groups/${viewing.id}/members`, {
        method: 'POST',
        body: JSON.stringify({ customerId: Number(addCustId), memberRole: addCustRole })
      });
      setAddCustId('');
      setBanner({ type: 'success', message: 'Member added to group.' });
      await refreshHubData(viewing.id);
      await load();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  async function handleRemoveMember(customerId) {
    if (!viewing) return;
    try {
      await apiFetch(`/master/groups/${viewing.id}/members/${customerId}`, { method: 'DELETE' });
      setBanner({ type: 'success', message: 'Member removed from group.' });
      await refreshHubData(viewing.id);
      await load();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  async function handleMeetingDateChange(nextDate) {
    setMeetingDate(nextDate);
    if (!viewing) return;
    try {
      const mtgs = await apiFetch(`/master/groups/${viewing.id}/meetings?date=${nextDate}`);
      setMeetingRows((mtgs.rows || []).map((r) => ({
        ...r,
        attendance_status: r.attendance_status === 'UNMARKED' ? 'PRESENT' : r.attendance_status
      })));
      setRecentMeetings(mtgs.recentDates || []);
    } catch (_) {}
  }

  async function handleSaveAttendance() {
    if (!viewing || meetingRows.length === 0) return;
    setSaving(true);
    try {
      await apiFetch(`/master/groups/${viewing.id}/meetings`, {
        method: 'POST',
        body: JSON.stringify({
          meetingDate,
          entries: meetingRows.map((r) => ({
            customerId: r.customer_id,
            attendanceStatus: r.attendance_status,
            remarks: r.remarks || ''
          }))
        })
      });
      setBanner({ type: 'success', message: `Saved center meeting attendance for ${meetingDate}.` });
      await handleMeetingDateChange(meetingDate);
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSaving(false);
    }
  }

  async function handlePostSavings(e) {
    e.preventDefault();
    if (!viewing || !savForm.customerId) return;
    setSaving(true);
    try {
      await apiFetch(`/master/groups/${viewing.id}/savings`, {
        method: 'POST',
        body: JSON.stringify({
          customerId: Number(savForm.customerId),
          entryType: savForm.entryType,
          amount: Number(savForm.amount),
          entryDate: savForm.entryDate,
          remarks: savForm.remarks
        })
      });
      setBanner({ type: 'success', message: `Recorded member savings ${savForm.entryType.toLowerCase()}.` });
      setSavForm((prev) => ({ ...prev, remarks: '' }));
      await refreshHubData(viewing.id);
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        staffId: form.staffId ? Number(form.staffId) : null
      };
      if (editing) {
        await apiFetch(`/master/groups/${editing.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        setBanner({ type: 'success', message: 'Group updated successfully.' });
      } else {
        await apiFetch('/master/groups', { method: 'POST', body: JSON.stringify(payload) });
        setBanner({ type: 'success', message: 'Group created successfully.' });
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSaving(false);
    }
  }

  async function saveStaffSwitch() {
    if (!staffSwitchTarget) return;
    setSaving(true);
    try {
      await apiFetch(`/master/groups/${staffSwitchTarget.id}/staff`, {
        method: 'PUT',
        body: JSON.stringify({ staffId: staffSwitchId ? Number(staffSwitchId) : null })
      });
      setBanner({ type: 'success', message: `Handling employee updated for ${staffSwitchTarget.group_name}.` });
      setStaffSwitchTarget(null);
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
      await apiFetch(`/master/groups/${deleteTarget.id}`, { method: 'DELETE' });
      setBanner({ type: 'success', message: 'Group deleted.' });
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
      setDeleteTarget(null);
    }
  }

  const filtered = groups.filter((g) => {
    if (statusFilter && g.status !== statusFilter) return false;
    const s = q.trim().toLowerCase();
    if (!s) return true;
    return [g.group_code, g.group_name, g.location_name, g.branch_name, g.staff_name, g.collection_type, g.collection_day]
      .some((v) => String(v || '').toLowerCase().includes(s));
  });
  const paged = filtered.slice((page - 1) * 10, page * 10);
  const dayOptions = getDayOptions(form.collectionType);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Group Master</h1>
          <p className="text-sm text-slate-500">Manage JLG / SHG lending groups, assigned staff officers, collection schedules, and center assignments.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => exportToCsv('Micro360_Groups', [
              { key: 'group_code', label: 'Group Code' },
              { key: 'group_name', label: 'Group Name' },
              { key: 'collection_type', label: 'Collection Type' },
              { key: 'collection_day', label: 'Collection Day' },
              { key: 'branch_name', label: 'Branch' },
              { key: 'location_name', label: 'Location' },
              { key: 'staff_name', label: 'Staff Officer' },
              { key: 'meeting_place', label: 'Meeting Place' },
              { key: 'status', label: 'Status' }
            ], filtered)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
          >
            <Download className="w-3.5 h-3.5" /> CSV
          </button>
          <button
            type="button"
            onClick={() => exportToExcel('Micro360_Groups', 'Groups', [
              { key: 'group_code', label: 'Group Code' },
              { key: 'group_name', label: 'Group Name' },
              { key: 'collection_type', label: 'Collection Type' },
              { key: 'collection_day', label: 'Collection Day' },
              { key: 'branch_name', label: 'Branch' },
              { key: 'location_name', label: 'Location' },
              { key: 'staff_name', label: 'Staff Officer' },
              { key: 'meeting_place', label: 'Meeting Place' },
              { key: 'status', label: 'Status' }
            ], filtered)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
          </button>
          {perms.create && (
            <>
              <button
                type="button"
                onClick={() => setBulkImportOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100"
              >
                <Upload className="w-3.5 h-3.5" /> Bulk Import
              </button>
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 shadow-sm shadow-indigo-600/20"
              >
                <Plus className="w-4 h-4" /> Create Group
              </button>
            </>
          )}
        </div>
      </div>

      <AlertBanner type={banner.type} message={banner.message} onDismiss={() => setBanner({ type: 'error', message: '' })} />

      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        <div className="p-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={q}
                onChange={(e) => { setQ(e.target.value); setPage(1); }}
                placeholder="Search group ID, name, staff, location..."
                className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
              className="px-3 py-1.5 text-sm border border-slate-200 rounded-lg bg-white text-slate-700"
            >
              <option value="">All Groups</option>
              <option value="ACTIVE">Active Only</option>
              <option value="INACTIVE">Inactive</option>
            </select>
          </div>
          <span className="text-sm text-slate-500 tabular-nums">{filtered.length} groups</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-xs">
              <tr>
                <th className="py-3 px-4 font-semibold">Group ID</th>
                <th className="py-3 px-4 font-semibold">Group Name</th>
                <th className="py-3 px-4 font-semibold">Members</th>
                <th className="py-3 px-4 font-semibold">Schedule</th>
                <th className="py-3 px-4 font-semibold">Handling Staff</th>
                <th className="py-3 px-4 font-semibold">Location</th>
                <th className="py-3 px-4 font-semibold">GRT &amp; Special Flow</th>
                <th className="py-3 px-4 font-semibold">Status</th>
                <th className="py-3 px-4 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paged.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-400">
                    No groups registered yet. Click "+ Create Group" to add one.
                  </td>
                </tr>
              ) : (
                paged.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-4 font-mono-num font-semibold text-indigo-700">{row.group_code}</td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{row.group_name}</div>
                      {row.meeting_place && <div className="text-xs text-slate-400">{row.meeting_place}</div>}
                    </td>
                    <td className="py-3 px-4 font-mono-num text-slate-700">
                      {row.members_count || row.active_member_count || 0}
                      {row.active_member_count > 0 && (
                        <span className="text-xs text-slate-400 ml-1">({row.active_member_count} linked)</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-700">
                      <div>{row.collection_type}</div>
                      <div className="text-xs text-slate-400">{row.collection_day}</div>
                    </td>
                    <td className="py-3 px-4 text-slate-700">
                      {row.staff_name ? (
                        <div>
                          <div className="font-medium text-slate-900">{row.staff_name}</div>
                          {row.staff_code && <div className="text-xs font-mono-num text-slate-400">{row.staff_code}</div>}
                        </div>
                      ) : (
                        <span className="text-slate-400">Unassigned</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-600">{row.location_name}</td>
                    <td className="py-3 px-4">
                      <div className="flex flex-wrap items-center gap-1">
                        <StatusBadge status={row.grt_stage || 'GRT_1'} />
                        {row.grt_special_flow === 'YES' && (
                          <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-violet-50 text-violet-700 border border-violet-200">
                            Special: YES
                          </span>
                        )}
                        {String(row.grt_stage || 'GRT_1').toUpperCase() === 'GRT_DONE' ? (
                          <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-emerald-50 text-emerald-700 border border-emerald-200 inline-flex items-center gap-0.5">
                            <CheckCircle2 className="w-2.5 h-2.5" /> Ready for Loan
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-amber-50 text-amber-700 border border-amber-200">
                            Pending GRT
                          </span>
                        )}
                      </div>
                      {formatGpsLabel(row.grt_gps_lat, row.grt_gps_lng) && (
                        <div className="text-[10px] font-mono-num text-slate-400 mt-0.5 inline-flex items-center gap-0.5">
                          <MapPin className="w-2.5 h-2.5 text-emerald-600" /> {formatGpsLabel(row.grt_gps_lat, row.grt_gps_lng)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4"><StatusBadge status={row.status} /></td>
                    <td className="py-3 px-4 text-right">
                      <RowActionMenu
                        actions={[
                          { label: 'View', icon: Eye, onClick: () => openView(row) },
                          { label: 'Update GRT Stage', icon: Users, hidden: !perms.edit, onClick: () => openGrtModal(row) },
                          { label: 'Switch Employee', icon: UserPlus, hidden: !perms.edit, onClick: () => { setStaffSwitchTarget(row); setStaffSwitchId(row.staff_id ? String(row.staff_id) : ''); } },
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

      {/* Create / Edit Modal */}
      <Modal open={Boolean(staffSwitchTarget)} title={`Switch Employee · ${staffSwitchTarget?.group_code || ''}`} subtitle={`Current employee: ${staffSwitchTarget?.staff_name || 'Unassigned'}`} onClose={() => setStaffSwitchTarget(null)}>
        <div className="space-y-3 text-sm">
          <label className="block text-xs font-medium text-slate-700">Assign handling employee</label>
          <select value={staffSwitchId} onChange={(e) => setStaffSwitchId(e.target.value)} className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white">
            <option value="">Unassigned</option>
            {staffOptions.map((staff) => <option key={staff.id} value={staff.id}>{staff.full_name} ({staff.employee_code} · {staff.role_name})</option>)}
          </select>
          <div className="flex justify-end gap-2"><button type="button" onClick={() => setStaffSwitchTarget(null)} className="px-3 py-2 text-xs border rounded-lg">Cancel</button><button type="button" disabled={saving} onClick={saveStaffSwitch} className="px-3 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg disabled:opacity-60">{saving ? 'Saving…' : 'Save Employee'}</button></div>
        </div>
      </Modal>

      {/* Create / Edit Modal */}
      <Modal
        open={modalOpen}
        title={editing ? `Edit Group · ${editing.group_code}` : 'Create Group'}
        subtitle="Configure group capacity, handling staff officer, collection frequency, day, and location."
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSubmit} className="space-y-3.5 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Group ID</label>
              <input
                disabled={Boolean(editing)}
                value={editing ? editing.group_code : form.groupCode}
                onChange={(e) => setForm({ ...form, groupCode: e.target.value.toUpperCase() })}
                placeholder="GRP-0001"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 font-mono-num disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Group Name *</label>
              <input
                required
                value={form.groupName}
                onChange={(e) => setForm({ ...form, groupName: e.target.value })}
                placeholder="e.g. Shakti Women JLG"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Members Count</label>
              <input
                required
                type="number"
                min={1}
                value={form.membersCount}
                onChange={(e) => setForm({ ...form, membersCount: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Collection Type</label>
              <select
                value={form.collectionType}
                onChange={(e) => handleCollectionTypeChange(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value="DAILY">Daily</option>
                <option value="WEEKLY">Weekly</option>
                <option value="BIWEEKLY">Bi-Weekly</option>
                <option value="MONTHLY">Monthly</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Collection Day</label>
              <select
                value={form.collectionDay}
                onChange={(e) => setForm({ ...form, collectionDay: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                {dayOptions.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Location *</label>
              <select
                required
                value={form.locationId}
                onChange={(e) => handleLocationChange(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value="">Select Location</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.location_name} ({l.city})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Handling Staff / Field Officer</label>
              <select
                value={form.staffId}
                onChange={(e) => setForm({ ...form, staffId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value="">Select Staff / Agent</option>
                {staffOptions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name} ({s.employee_code} · {s.role_name})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Meeting Place</label>
              <input
                value={form.meetingPlace}
                onChange={(e) => setForm({ ...form, meetingPlace: e.target.value })}
                placeholder="e.g. Community Hall, Mylapore"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value="ACTIVE">ACTIVE</option>
                <option value="INACTIVE">INACTIVE</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-indigo-50/50 border border-indigo-200/70 rounded-xl">
            <div>
              <label className="block text-xs font-semibold text-indigo-900 mb-1">GRT Stage</label>
              <select
                value={form.grtStage}
                onChange={(e) => setForm({ ...form, grtStage: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                {GRT_STAGES.map((st) => <option key={st.value} value={st.value}>{st.label}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-indigo-900 mb-1">Special Flow (Yes / No)</label>
              <select
                value={form.grtSpecialFlow}
                onChange={(e) => setForm({ ...form, grtSpecialFlow: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value="NO">No (Standard GRT Progression)</option>
                <option value="YES">Yes (Special Approval Flow)</option>
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-sm font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50">
              {saving ? 'Saving...' : editing ? 'Update Group' : 'Save Group'}
            </button>
          </div>
        </form>
      </Modal>

      {/* View JLG Hub Modal (Members, Attendance, Savings Passbook) */}
      <Modal
        open={Boolean(viewing)}
        title={viewing ? viewing.group_name : ''}
        subtitle={viewing ? `Group ID: ${viewing.group_code} · ${viewing.location_name} · ${String(viewing.grt_stage || 'GRT_1').replace(/_/g, ' ')}` : ''}
        onClose={() => setViewing(null)}
        maxWidth="max-w-3xl"
      >
        {viewing && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3.5 rounded-lg border border-slate-200">
              <div>
                <div className="text-xs text-slate-400">Collection</div>
                <div className="font-semibold text-slate-900 mt-0.5">{viewing.collection_type} · {viewing.collection_day}</div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Handling Staff</div>
                <div className="font-semibold text-slate-900 mt-0.5">{viewing.staff_name || 'Unassigned'}</div>
              </div>
              <div>
                <div className="text-xs text-slate-400">Meeting Place</div>
                <div className="font-medium text-slate-900 mt-0.5">{viewing.meeting_place || '-'}</div>
              </div>
              <div>
                <div className="text-xs text-slate-400">GRT &amp; Status</div>
                <div className="mt-0.5 flex flex-wrap gap-1">
                  <StatusBadge status={viewing.grt_stage || 'GRT_1'} />
                  <StatusBadge status={viewing.status} />
                </div>
              </div>
            </div>

            {/* 3-Tab JLG Hub Header */}
            <div className="inline-flex p-1 bg-slate-100 rounded-xl border border-slate-200 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setViewTab('MEMBERS')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg transition-all ${
                  viewTab === 'MEMBERS' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Users className="w-3.5 h-3.5" /> Members ({viewMembers.length})
              </button>
              <button
                type="button"
                onClick={() => setViewTab('ATTENDANCE')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg transition-all ${
                  viewTab === 'ATTENDANCE' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <CalendarCheck className="w-3.5 h-3.5" /> Center Attendance
              </button>
              <button
                type="button"
                onClick={() => setViewTab('SAVINGS')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg transition-all ${
                  viewTab === 'SAVINGS' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <PiggyBank className="w-3.5 h-3.5" /> Savings Passbook
              </button>
            </div>

            {viewTab === 'MEMBERS' && (
              <div className="space-y-3">
                {perms.edit && (
                  <div className="flex flex-wrap items-center gap-2 p-3 rounded-xl bg-indigo-50/40 border border-indigo-200/70 text-xs">
                    <select
                      value={addCustId}
                      onChange={(e) => setAddCustId(e.target.value)}
                      className="flex-1 min-w-[200px] px-3 py-1.5 border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="">-- Select Customer to Add --</option>
                      {customers
                        .filter((c) => !viewMembers.some((m) => Number(m.id) === Number(c.id)))
                        .map((c) => (
                          <option key={c.id} value={c.id}>{c.customer_code} · {c.full_name} ({c.mobile})</option>
                        ))}
                    </select>
                    <select
                      value={addCustRole}
                      onChange={(e) => setAddCustRole(e.target.value)}
                      className="px-3 py-1.5 border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="MEMBER">Member</option>
                      <option value="LEADER">Group Leader</option>
                    </select>
                    <button
                      type="button"
                      disabled={!addCustId}
                      onClick={handleAddMember}
                      className="inline-flex items-center gap-1 px-3 py-1.5 bg-indigo-600 text-white font-semibold rounded-lg hover:bg-indigo-700 disabled:opacity-50"
                    >
                      <UserPlus className="w-3.5 h-3.5" /> Add Member
                    </button>
                  </div>
                )}

                {viewMembers.length === 0 ? (
                  <p className="text-slate-400 py-4 text-center border border-dashed border-slate-200 rounded-lg">
                    No customers linked to this group yet. Use the selector above to add members.
                  </p>
                ) : (
                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-500 uppercase">
                        <tr>
                          <th className="py-2 px-3">Customer ID</th>
                          <th className="py-2 px-3">Name</th>
                          <th className="py-2 px-3">Mobile</th>
                          <th className="py-2 px-3">Role</th>
                          {perms.edit && <th className="py-2 px-3 text-right">Action</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {viewMembers.map((m) => (
                          <tr key={m.id}>
                            <td className="py-2 px-3 font-mono-num text-indigo-700 font-semibold">{m.customer_code}</td>
                            <td className="py-2 px-3 font-medium text-slate-900">{m.full_name}</td>
                            <td className="py-2 px-3 font-mono-num text-slate-600">{m.mobile}</td>
                            <td className="py-2 px-3"><StatusBadge status={m.member_role} /></td>
                            {perms.edit && (
                              <td className="py-2 px-3 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveMember(m.id)}
                                  className="inline-flex items-center gap-1 text-rose-600 hover:underline font-semibold"
                                >
                                  <UserMinus className="w-3 h-3" /> Remove
                                </button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {viewTab === 'ATTENDANCE' && (
              <div className="space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <div className="flex items-center gap-2">
                    <label className="font-semibold text-slate-700">Meeting Date:</label>
                    <input
                      type="date"
                      value={meetingDate}
                      onChange={(e) => handleMeetingDateChange(e.target.value)}
                      className="px-3 py-1.5 border border-slate-200 rounded-lg bg-white font-mono-num"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={saving || meetingRows.length === 0}
                    onClick={handleSaveAttendance}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-indigo-600 text-white font-semibold rounded-lg hover:bg-indigo-700 disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> Save Attendance
                  </button>
                </div>

                {meetingRows.length === 0 ? (
                  <p className="text-slate-400 py-6 text-center border border-dashed border-slate-200 rounded-lg">
                    Add members to this group to mark Center Meeting attendance.
                  </p>
                ) : (
                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <table className="w-full text-left">
                      <thead className="bg-slate-50 text-slate-500 uppercase">
                        <tr>
                          <th className="py-2 px-3">Member</th>
                          <th className="py-2 px-3">Role</th>
                          <th className="py-2 px-3">Attendance</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {meetingRows.map((r, idx) => (
                          <tr key={r.customer_id}>
                            <td className="py-2 px-3">
                              <span className="font-semibold text-slate-900">{r.full_name}</span>
                              <span className="text-slate-400 font-mono-num ml-1.5">({r.customer_code})</span>
                            </td>
                            <td className="py-2 px-3">{r.member_role}</td>
                            <td className="py-2 px-3">
                              <div className="inline-flex gap-1">
                                {['PRESENT', 'ABSENT', 'EXCUSED'].map((st) => (
                                  <button
                                    key={st}
                                    type="button"
                                    onClick={() => setMeetingRows((prev) => prev.map((row, i) => i === idx ? { ...row, attendance_status: st } : row))}
                                    className={`px-2.5 py-1 rounded-md font-semibold border ${
                                      r.attendance_status === st
                                        ? st === 'PRESENT'
                                          ? 'bg-emerald-600 text-white border-emerald-600'
                                          : st === 'ABSENT'
                                            ? 'bg-rose-600 text-white border-rose-600'
                                            : 'bg-amber-500 text-white border-amber-500'
                                        : 'bg-white text-slate-600 border-slate-200'
                                    }`}
                                  >
                                    {st}
                                  </button>
                                ))}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {recentMeetings.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <span className="text-slate-500 font-semibold">Recent Meetings:</span>
                    {recentMeetings.map((m) => (
                      <button
                        key={m.meeting_date}
                        type="button"
                        onClick={() => handleMeetingDateChange(m.meeting_date)}
                        className="px-2 py-0.5 rounded bg-slate-100 hover:bg-indigo-50 text-slate-700 font-mono-num border border-slate-200"
                      >
                        {m.meeting_date} ({m.present_count}/{m.marked_count})
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {viewTab === 'SAVINGS' && (
              <div className="space-y-3 text-xs">
                <form onSubmit={handlePostSavings} className="grid grid-cols-2 sm:grid-cols-5 gap-2 bg-emerald-50/40 p-3 rounded-xl border border-emerald-200/70">
                  <select
                    required
                    value={savForm.customerId}
                    onChange={(e) => setSavForm({ ...savForm, customerId: e.target.value })}
                    className="sm:col-span-2 px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="">-- Select Member --</option>
                    {viewMembers.map((m) => (
                      <option key={m.id} value={m.id}>{m.customer_code} · {m.full_name}</option>
                    ))}
                  </select>
                  <select
                    value={savForm.entryType}
                    onChange={(e) => setSavForm({ ...savForm, entryType: e.target.value })}
                    className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="DEPOSIT">Deposit (+)</option>
                    <option value="WITHDRAWAL">Withdrawal (-)</option>
                  </select>
                  <input
                    type="number"
                    required
                    min={1}
                    value={savForm.amount}
                    onChange={(e) => setSavForm({ ...savForm, amount: e.target.value })}
                    placeholder="Amount ₹"
                    className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white font-mono-num font-bold"
                  />
                  <button
                    type="submit"
                    disabled={saving || !savForm.customerId}
                    className="px-3 py-1.5 bg-emerald-600 text-white font-semibold rounded-lg hover:bg-emerald-700 disabled:opacity-50"
                  >
                    Post Entry
                  </button>
                </form>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 font-bold text-slate-800">Member Savings Balances</div>
                    <table className="w-full text-left">
                      <tbody className="divide-y divide-slate-100">
                        {savingsBalances.length === 0 ? (
                          <tr><td className="py-4 text-center text-slate-400">No savings balances yet.</td></tr>
                        ) : (
                          savingsBalances.map((b) => (
                            <tr key={b.customer_id}>
                              <td className="py-2 px-3 font-medium text-slate-900">{b.full_name} <span className="text-slate-400 font-mono-num">({b.customer_code})</span></td>
                              <td className="py-2 px-3 text-right font-mono-num font-bold text-emerald-700">{formatINR(b.savings_balance)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="border border-slate-200 rounded-lg overflow-hidden max-h-56 overflow-y-auto">
                    <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 font-bold text-slate-800">Recent Passbook Entries</div>
                    <table className="w-full text-left">
                      <tbody className="divide-y divide-slate-100">
                        {savingsLedger.length === 0 ? (
                          <tr><td className="py-4 text-center text-slate-400">No transactions yet.</td></tr>
                        ) : (
                          savingsLedger.map((tx) => (
                            <tr key={tx.id}>
                              <td className="py-2 px-3">
                                <div className="font-medium text-slate-900">{tx.full_name}</div>
                                <div className="text-[11px] text-slate-400 font-mono-num">{tx.entry_date} · {tx.entry_type}</div>
                              </td>
                              <td className={`py-2 px-3 text-right font-mono-num font-bold ${tx.entry_type === 'DEPOSIT' ? 'text-emerald-700' : 'text-rose-700'}`}>
                                {tx.entry_type === 'DEPOSIT' ? '+' : '-'}{formatINR(tx.amount)}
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

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setViewing(null)} className="px-4 py-1.5 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg">
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(grtTarget)}
        title={grtTarget ? `Update GRT Stage · ${grtTarget.group_name}` : ''}
        subtitle="Manage Group Recognition Test stage (GRT 1 to GRT Done) and Special Flow status."
        onClose={() => setGrtTarget(null)}
        maxWidth="max-w-md"
      >
        {grtTarget && (
          <form onSubmit={handleSaveGrt} className="space-y-3.5 text-sm">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">GRT Stage</label>
              <select
                value={grtForm.grtStage}
                onChange={(e) => setGrtForm({ ...grtForm, grtStage: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                {GRT_STAGES.map((st) => <option key={st.value} value={st.value}>{st.label}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Special Flow (Yes / No)</label>
              <select
                value={grtForm.grtSpecialFlow}
                onChange={(e) => setGrtForm({ ...grtForm, grtSpecialFlow: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="NO">No (Standard Flow)</option>
                <option value="YES">Yes (Special Flow)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">GRT Remarks</label>
              <textarea
                rows={3}
                value={grtForm.grtRemarks}
                onChange={(e) => setGrtForm({ ...grtForm, grtRemarks: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setGrtTarget(null)} className="px-4 py-1.5 border border-slate-200 rounded-lg">Cancel</button>
              <button type="submit" disabled={saving} className="px-4 py-1.5 bg-indigo-600 text-white font-semibold rounded-lg">Save GRT</button>
            </div>
          </form>
        )}
      </Modal>

      <BulkImportModal
        open={bulkImportOpen}
        mode="group"
        branches={branches}
        locations={locations}
        onClose={() => setBulkImportOpen(false)}
        onImported={(res) => {
          setBanner({ type: 'success', message: `Imported ${res?.importedCount || 0} group(s) successfully.` });
          load();
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Group"
        message={`Are you sure you want to delete group "${deleteTarget?.group_name}"?`}
        confirmLabel="Delete"
        danger
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
