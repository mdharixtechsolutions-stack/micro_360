import React, { useEffect, useState } from 'react';
import {
  Plus, Pencil, Trash2, ShieldCheck, CalendarCheck, Search,
  ArrowLeft, Eye, EyeOff, RefreshCw, UserSearch, CheckSquare, Clock, History, MapPin, ExternalLink, Route
} from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { computeNextSequenceCode } from '../domain/idGenerator.js';
import { SCREEN_CATALOG, buildPresetScreenPermissions } from '../utils/screens.js';
import { AlertBanner, ConfirmDialog, Modal, Pagination, RowActionMenu, StatusBadge } from '../components/UiPrimitives.jsx';

const MODULE_LABELS = [
  ['dashboard', 'Dashboard'],
  ['master', 'Master'],
  ['customer', 'Customer'],
  ['entry', 'Loan Entry'],
  ['billing', 'Billing'],
  ['pending_list', 'Pending List'],
  ['reports', 'Reports'],
  ['accounts', 'Accounts'],
  ['staff_role', 'Staff & Role'],
  ['settings', 'Settings']
];

const PREFERRED_ROLE_CODES = ['SUPER_ADMIN', 'MANAGER', 'OFFICE_STAFF', 'COLLECTION_AGENT'];

function normalizeScreenPerms(savedRows, roleCode) {
  const map = new Map();
  if (Array.isArray(savedRows) && savedRows.length > 0) {
    for (const r of savedRows) {
      map.set(r.screen_key || r.screenKey, {
        screenKey: r.screen_key || r.screenKey,
        access: Boolean(r.has_access ?? r.access),
        create: Boolean(r.can_create ?? r.create),
        view: Boolean(r.can_view ?? r.view),
        edit: Boolean(r.can_edit ?? r.edit),
        delete: Boolean(r.can_delete ?? r.delete)
      });
    }
    return SCREEN_CATALOG.map((sc) => (
      map.get(sc.screenKey) || {
        screenKey: sc.screenKey,
        access: false,
        create: false,
        view: false,
        edit: false,
        delete: false
      }
    ));
  }
  return buildPresetScreenPermissions(roleCode);
}

export default function StaffRolePage({ perms, onPermissionsUpdated }) {
  const [staff, setStaff] = useState([]);
  const [roles, setRoles] = useState([]);
  const [permissions, setPermissions] = useState([]);
  const [branches, setBranches] = useState([]);
  const [attendance, setAttendance] = useState([]);
  const [attDate, setAttDate] = useState(new Date().toISOString().slice(0, 10));
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [banner, setBanner] = useState({ type: 'error', message: '' });

  // View mode: LIST | FORM | AUDIT
  const [viewMode, setViewMode] = useState('LIST');
  const [editingStaff, setEditingStaff] = useState(null);
  const [lookupNote, setLookupNote] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [auditLogs, setAuditLogs] = useState([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditModule, setAuditModule] = useState('');
  const [auditAction, setAuditAction] = useState('');
  const [auditQ, setAuditQ] = useState('');
  const [trackingDate, setTrackingDate] = useState(new Date().toISOString().slice(0, 10));
  const [trackingStaffId, setTrackingStaffId] = useState('');
  const [locationLogs, setLocationLogs] = useState([]);
  const [trackingLoading, setTrackingLoading] = useState(false);

  const [staffForm, setStaffForm] = useState({
    employeeCode: '',
    fullName: '',
    mobile: '',
    email: '',
    branchId: '',
    roleId: '',
    username: '',
    password: '',
    loginTimeFrom: '00:00',
    loginTimeTo: '23:59',
    dataScope: '',
    status: 'ACTIVE'
  });
  const [screenMatrix, setScreenMatrix] = useState(() => buildPresetScreenPermissions('COLLECTION_AGENT'));

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [permModalOpen, setPermModalOpen] = useState(false);
  const [selectedRoleId, setSelectedRoleId] = useState('');
  const [attModalOpen, setAttModalOpen] = useState(false);

  async function load() {
    try {
      const [stf, rl, br] = await Promise.all([
        apiFetch('/staff'),
        apiFetch('/roles'),
        apiFetch('/master/branches')
      ]);
      setStaff(stf);
      const allRoles = rl.roles || [];
      setRoles(allRoles);
      setPermissions(rl.permissions || []);
      setBranches(br);
      if (!selectedRoleId && allRoles.length) {
        const mgr = allRoles.find((r) => r.role_code === 'MANAGER') || allRoles[0];
        setSelectedRoleId(String(mgr.id));
      }
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  async function loadAttendance(dateStr) {
    try {
      const rows = await apiFetch(`/attendance?date=${dateStr}`);
      setAttendance(rows);
    } catch (_) {}
  }

  async function loadLocationLogs(dateStr = trackingDate, staffId = trackingStaffId) {
    setTrackingLoading(true);
    try {
      const qs = new URLSearchParams({ date: dateStr });
      if (staffId) qs.set('staffId', staffId);
      const rows = await apiFetch(`/staff/location-log?${qs.toString()}`);
      setLocationLogs(Array.isArray(rows) ? rows : []);
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setTrackingLoading(false);
    }
  }

  async function loadAuditLogs(mod = auditModule, act = auditAction, search = auditQ) {
    setAuditLoading(true);
    try {
      const qs = new URLSearchParams();
      if (mod) qs.set('moduleKey', mod);
      if (act) qs.set('actionType', act);
      if (search.trim()) qs.set('q', search.trim());
      const rows = await apiFetch(`/audit-logs?${qs.toString()}`);
      setAuditLogs(Array.isArray(rows) ? rows : []);
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setAuditLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  const selectableRoles = roles.filter((r) => PREFERRED_ROLE_CODES.includes(r.role_code));
  const formRoleOptions = selectableRoles.length > 0 ? selectableRoles : roles;

  async function openCreateStaff() {
    setBanner({ type: 'error', message: '' });
    setEditingStaff(null);
    setLookupNote('');
    setShowPassword(false);

    let nextCode = computeNextSequenceCode({
      typeKey: 'staff',
      records: staff,
      codeKey: 'employee_code'
    });
    try {
      const res = await apiFetch('/staff/next-id');
      if (res?.staffId) nextCode = res.staffId;
    } catch (_) {}

    const defaultRole =
      formRoleOptions.find((r) => r.role_code === 'COLLECTION_AGENT') ||
      formRoleOptions[0] ||
      roles[0];

    setStaffForm({
      employeeCode: nextCode,
      fullName: '',
      mobile: '',
      email: '',
      branchId: branches[0]?.id ? String(branches[0].id) : '',
      roleId: defaultRole ? String(defaultRole.id) : '',
      username: '',
      password: '',
      loginTimeFrom: '00:00',
      loginTimeTo: '23:59',
      dataScope: '',
      status: 'ACTIVE'
    });
    setScreenMatrix(buildPresetScreenPermissions(defaultRole?.role_code || 'COLLECTION_AGENT'));
    setViewMode('FORM');
  }

  async function openEditStaff(row) {
    setBanner({ type: 'error', message: '' });
    setShowPassword(false);
    setLookupNote('');
    try {
      const full = await apiFetch(`/staff/${row.id}`);
      populateFormFromStaff(full, full.screenPermissions);
      setViewMode('FORM');
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  function populateFormFromStaff(record, savedPerms = []) {
    setEditingStaff(record);
    setStaffForm({
      employeeCode: record.employee_code || '',
      fullName: record.full_name || '',
      mobile: record.mobile || '',
      email: record.email || '',
      branchId: record.branch_id ? String(record.branch_id) : '',
      roleId: String(record.role_id),
      username: record.username || record.mobile || '',
      password: '',
      loginTimeFrom: record.login_time_from || '00:00',
      loginTimeTo: record.login_time_to || '23:59',
      dataScope: record.staff_data_scope || '',
      status: record.status || 'ACTIVE'
    });
    setScreenMatrix(normalizeScreenPerms(savedPerms, record.role_code));
  }

  async function handleLookupByStaffId() {
    const code = String(staffForm.employeeCode || '').trim();
    if (!code) return;
    try {
      const res = await apiFetch(`/staff/lookup?staffId=${encodeURIComponent(code)}`);
      if (res.found && res.staff) {
        populateFormFromStaff(res.staff, res.screenPermissions);
        setLookupNote(`Loaded existing staff profile (${res.staff.employee_code}) for editing.`);
      } else {
        setEditingStaff(null);
        setLookupNote(`No existing account for "${code}". Ready to create new staff.`);
      }
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  async function handleGenerateNextId() {
    try {
      const res = await apiFetch('/staff/next-id');
      setEditingStaff(null);
      setLookupNote('Generated next available Staff ID.');
      setStaffForm((prev) => ({
        ...prev,
        employeeCode: res.staffId || prev.employeeCode,
        password: ''
      }));
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  function handleRoleSelect(newRoleId) {
    const chosen = roles.find((r) => String(r.id) === String(newRoleId));
    setStaffForm((prev) => ({ ...prev, roleId: newRoleId }));
    if (chosen && !editingStaff) {
      setScreenMatrix(buildPresetScreenPermissions(chosen.role_code));
    }
  }

  function applyRolePresetToMatrix() {
    const chosen = roles.find((r) => String(r.id) === String(staffForm.roleId));
    if (!chosen) return;
    setScreenMatrix(buildPresetScreenPermissions(chosen.role_code));
  }

  function toggleMatrixField(screenKey, field) {
    setScreenMatrix((prev) =>
      prev.map((row) => {
        if (row.screenKey !== screenKey) return row;
        if (field === 'access') {
          const nextAccess = !row.access;
          if (!nextAccess) {
            return { ...row, access: false, create: false, view: false, edit: false, delete: false };
          }
          const hasAnyCrud = row.create || row.view || row.edit || row.delete;
          return { ...row, access: true, view: hasAnyCrud ? row.view : true };
        }
        const nextVal = !row[field];
        return {
          ...row,
          access: nextVal ? true : row.access,
          [field]: nextVal
        };
      })
    );
  }

  function toggleRowAll(screenKey) {
    setScreenMatrix((prev) =>
      prev.map((row) => {
        if (row.screenKey !== screenKey) return row;
        const allChecked = row.access && row.create && row.view && row.edit && row.delete;
        return allChecked
          ? { ...row, access: false, create: false, view: false, edit: false, delete: false }
          : { ...row, access: true, create: true, view: true, edit: true, delete: true };
      })
    );
  }

  function setAllMatrix(grant) {
    setScreenMatrix((prev) =>
      prev.map((row) => ({
        ...row,
        access: grant,
        create: grant,
        view: grant,
        edit: grant,
        delete: grant
      }))
    );
  }

  async function handleSaveStaff(e) {
    e.preventDefault();
    setBanner({ type: 'error', message: '' });

    if (!editingStaff && (!staffForm.password || staffForm.password.length < 6)) {
      setBanner({ type: 'error', message: 'Password must be at least 6 characters for a new staff account.' });
      return;
    }

    setSaving(true);
    try {
      const payload = {
        ...staffForm,
        screenPermissions: screenMatrix
      };
      if (editingStaff) {
        await apiFetch(`/staff/${editingStaff.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        setBanner({ type: 'success', message: `Staff ${staffForm.employeeCode} and screen permissions updated.` });
      } else {
        await apiFetch('/staff', { method: 'POST', body: JSON.stringify(payload) });
        setBanner({ type: 'success', message: `Staff account ${staffForm.employeeCode} created with screen permissions.` });
      }
      setViewMode('LIST');
      setEditingStaff(null);
      await load();
      onPermissionsUpdated?.();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSaving(false);
    }
  }

  async function confirmDeleteStaff() {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/staff/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      setBanner({ type: 'success', message: 'Staff account removed.' });
      await load();
    } catch (err) {
      setDeleteTarget(null);
      setBanner({ type: 'error', message: err.message });
    }
  }

  function togglePerm(moduleKey, field) {
    setPermissions((prev) => {
      const idx = prev.findIndex((p) => String(p.role_id) === String(selectedRoleId) && p.module_key === moduleKey);
      const colName = `can_${field}`;
      if (idx === -1) {
        return [...prev, { role_id: Number(selectedRoleId), module_key: moduleKey, can_create: 0, can_view: 0, can_edit: 0, can_delete: 0, [colName]: 1 }];
      }
      return prev.map((p, i) => (i === idx ? { ...p, [colName]: p[colName] ? 0 : 1 } : p));
    });
  }

  async function handleSavePermissions() {
    try {
      const roleObj = roles.find((r) => String(r.id) === String(selectedRoleId));
      const rolePerms = MODULE_LABELS.map(([modKey]) => {
        const found = permissions.find((p) => String(p.role_id) === String(selectedRoleId) && p.module_key === modKey);
        return {
          moduleKey: modKey,
          create: Boolean(found?.can_create),
          view: Boolean(found?.can_view),
          edit: Boolean(found?.can_edit),
          delete: Boolean(found?.can_delete)
        };
      });
      await apiFetch(`/roles/${selectedRoleId}/permissions`, {
        method: 'PUT',
        body: JSON.stringify({
          permissions: rolePerms,
          dataScope: roleObj?.data_scope || 'BRANCH'
        })
      });
      setPermModalOpen(false);
      setBanner({ type: 'success', message: 'Role default permissions & visibility scope updated.' });
      await load();
      onPermissionsUpdated?.();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  async function markAttendance(staffId, status) {
    try {
      await apiFetch('/attendance', {
        method: 'POST',
        body: JSON.stringify({ staffId, date: attDate, status })
      });
      await loadAttendance(attDate);
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  const filtered = staff.filter((s) => {
    const term = q.trim().toLowerCase();
    if (!term) return true;
    return [s.employee_code, s.username, s.full_name, s.mobile, s.email, s.role_name, s.branch_name]
      .some((v) => String(v || '').toLowerCase().includes(term));
  });
  const paged = filtered.slice((page - 1) * 10, page * 10);

  if (viewMode === 'TRACKING') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => setViewMode('LIST')} className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl"><ArrowLeft className="w-3.5 h-3.5" /> Back to Staff List</button>
            <div><h1 className="text-lg font-bold text-slate-900 flex items-center gap-2"><Route className="w-4 h-4 text-indigo-600" /> Staff Route &amp; Timeline</h1><p className="text-xs text-slate-500">GPS check-in, field activity, collection and check-out points.</p></div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input type="date" value={trackingDate} onChange={(e) => { setTrackingDate(e.target.value); loadLocationLogs(e.target.value, trackingStaffId); }} className="px-3 py-2 text-xs border border-slate-200 rounded-lg" />
            <select value={trackingStaffId} onChange={(e) => { setTrackingStaffId(e.target.value); loadLocationLogs(trackingDate, e.target.value); }} className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"><option value="">All staff</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.full_name} ({s.employee_code})</option>)}</select>
            <button type="button" onClick={() => loadLocationLogs()} className="px-3 py-2 text-xs font-semibold bg-indigo-600 text-white rounded-lg">Refresh</button>
          </div>
        </div>
        <AlertBanner type={banner.type} message={banner.message} onDismiss={() => setBanner({ type: 'error', message: '' })} />
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          {trackingLoading ? <div className="p-8 text-center text-sm text-slate-500">Loading staff GPS route…</div> : locationLogs.length === 0 ? <div className="p-8 text-center text-sm text-slate-400">No GPS activity logged for this filter. Mobile staff tracking requires location permission and active attendance.</div> : (
            <div className="divide-y divide-slate-100">{locationLogs.map((point) => (
              <div key={point.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-3"><span className="mt-0.5 w-8 h-8 rounded-full bg-sky-50 text-sky-700 flex items-center justify-center"><MapPin className="w-4 h-4" /></span><div><div className="text-sm font-semibold text-slate-900">{point.full_name} <span className="text-xs text-slate-400">{point.employee_code}</span></div><div className="text-xs text-slate-600">{point.action_tag} {point.reference_type ? `· ${point.reference_type}${point.reference_id ? ` #${point.reference_id}` : ''}` : ''}</div><div className="text-xs text-slate-400">{point.branch_name || 'Branch'}{point.location_address ? ` · ${point.location_address}` : ''}</div></div></div>
                <div className="flex items-center gap-3"><span className="text-xs font-mono-num text-slate-500">{new Date(point.logged_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span><a target="_blank" rel="noreferrer" href={`https://maps.google.com/?q=${point.latitude},${point.longitude}`} className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline">{Number(point.latitude).toFixed(5)}, {Number(point.longitude).toFixed(5)} <ExternalLink className="w-3 h-3" /></a></div>
              </div>
            ))}</div>
          )}
        </div>
      </div>
    );
  }

  if (viewMode === 'AUDIT') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setViewMode('LIST')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 shadow-xs"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Staff List
            </button>
            <div>
              <h1 className="text-lg font-bold text-slate-900">Server Audit Trail</h1>
              <p className="text-xs text-slate-500">Tamper-evident log of loan disbursements, approvals, e-NACH settlements, waivers, and staff changes.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => loadAuditLogs(auditModule, auditAction, auditQ)}
            disabled={auditLoading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${auditLoading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>

        <AlertBanner type={banner.type} message={banner.message} onDismiss={() => setBanner({ type: 'error', message: '' })} />

        <div className="bg-white border border-slate-200/90 rounded-2xl shadow-xs overflow-hidden">
          <div className="p-3.5 border-b border-slate-100 flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={auditQ}
                onChange={(e) => {
                  const val = e.target.value;
                  setAuditQ(val);
                  loadAuditLogs(auditModule, auditAction, val);
                }}
                placeholder="Search actor, entity ID, or action summary..."
                className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-200 rounded-xl"
              />
            </div>
            <select
              value={auditModule}
              onChange={(e) => {
                const val = e.target.value;
                setAuditModule(val);
                loadAuditLogs(val, auditAction, auditQ);
              }}
              className="px-3 py-1.5 text-xs border border-slate-200 rounded-xl bg-white"
            >
              <option value="">All Modules</option>
              <option value="loans">Loans</option>
              <option value="approvals">Approvals</option>
              <option value="billing">Billing & e-NACH</option>
              <option value="master">Master / Groups</option>
              <option value="customer">Customers</option>
              <option value="staff_role">Staff & Role</option>
              <option value="settings">Settings</option>
            </select>
            <select
              value={auditAction}
              onChange={(e) => {
                const val = e.target.value;
                setAuditAction(val);
                loadAuditLogs(auditModule, val, auditQ);
              }}
              className="px-3 py-1.5 text-xs border border-slate-200 rounded-xl bg-white"
            >
              <option value="">All Actions</option>
              <option value="CREATE">CREATE</option>
              <option value="UPDATE">UPDATE</option>
              <option value="APPROVE">APPROVE</option>
              <option value="REJECT">REJECT</option>
              <option value="SETTLE">SETTLE</option>
              <option value="NOTIFY">NOTIFY</option>
            </select>
            <span className="text-xs text-slate-500 font-mono-num">{auditLogs.length} event(s)</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500 uppercase">
                <tr>
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Actor</th>
                  <th className="py-3 px-4">Module</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Entity</th>
                  <th className="py-3 px-4">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      {auditLoading ? 'Loading audit trail...' : 'No audit events match your filter.'}
                    </td>
                  </tr>
                ) : (
                  auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-blue-50/30">
                      <td className="py-2.5 px-4 font-mono-num text-slate-500 whitespace-nowrap">
                        {String(log.created_at || '').replace('T', ' ').slice(0, 19)}
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="font-semibold text-slate-900">{log.actor_name || 'System'}</div>
                        <div className="text-[11px] text-slate-500">{log.actor_role || '-'}</div>
                      </td>
                      <td className="py-2.5 px-4 font-mono-num text-slate-700">{log.module_key}</td>
                      <td className="py-2.5 px-4">
                        <StatusBadge status={log.action_type} />
                      </td>
                      <td className="py-2.5 px-4 font-mono-num text-indigo-700">
                        {log.entity_type} {log.entity_id ? `#${log.entity_id}` : ''}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 max-w-md">{log.summary}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  if (viewMode === 'FORM') {
    const enabledScreensCount = screenMatrix.filter((s) => s.access).length;
    const groupedScreens = SCREEN_CATALOG.reduce((acc, item) => {
      if (!acc[item.group]) acc[item.group] = [];
      acc[item.group].push(item);
      return acc;
    }, {});

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => { setViewMode('LIST'); setEditingStaff(null); }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 shadow-xs"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Staff List
            </button>
            <div>
              <h1 className="text-lg font-bold text-slate-900">
                {editingStaff ? `Edit Staff · ${editingStaff.employee_code}` : 'Create Staff & Screen Permissions'}
              </h1>
              <p className="text-xs text-slate-500">
                Assign Staff ID, credentials, login time window, and per-screen CRUD access rights.
              </p>
            </div>
          </div>
        </div>

        <AlertBanner type={banner.type} message={banner.message} onDismiss={() => setBanner({ type: 'error', message: '' })} />

        <form onSubmit={handleSaveStaff} className="space-y-5">
          {/* Staff ID & Profile Card */}
          <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <h2 className="text-sm font-bold text-slate-900">1. Staff Profile & Login Window</h2>
              {lookupNote && (
                <span className="text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 px-2.5 py-1 rounded-lg">
                  {lookupNote}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Staff ID *</label>
                <div className="flex gap-1.5">
                  <input
                    required
                    value={staffForm.employeeCode}
                    onChange={(e) => setStaffForm({ ...staffForm, employeeCode: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleLookupByStaffId();
                      }
                    }}
                    placeholder="EMP-0001"
                    className="flex-1 min-w-0 px-3 py-2 border border-slate-200 rounded-xl font-mono-num font-semibold text-blue-700 bg-blue-50/40 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                  <button
                    type="button"
                    onClick={handleLookupByStaffId}
                    title="Lookup existing Staff ID"
                    className="px-2.5 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-xl hover:bg-blue-100 inline-flex items-center gap-1 shrink-0"
                  >
                    <UserSearch className="w-3.5 h-3.5" /> Fetch
                  </button>
                  <button
                    type="button"
                    onClick={handleGenerateNextId}
                    title="Auto-generate next Staff ID"
                    className="px-2.5 py-2 text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-xl hover:bg-slate-100 shrink-0"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Staff Name *</label>
                <input
                  required
                  value={staffForm.fullName}
                  onChange={(e) => setStaffForm({ ...staffForm, fullName: e.target.value })}
                  placeholder="Enter full name"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Role *</label>
                <select
                  required
                  value={staffForm.roleId}
                  onChange={(e) => handleRoleSelect(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                >
                  {formRoleOptions.map((r) => (
                    <option key={r.id} value={r.id}>{r.role_name}</option>
                  ))}
                  {editingStaff && !formRoleOptions.some((r) => String(r.id) === String(editingStaff.role_id)) && (
                    <option value={editingStaff.role_id}>{editingStaff.role_name}</option>
                  )}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Mobile *</label>
                <input
                  required
                  value={staffForm.mobile}
                  onChange={(e) => setStaffForm({ ...staffForm, mobile: e.target.value })}
                  placeholder="10-digit mobile number"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono-num focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Email</label>
                <input
                  type="email"
                  value={staffForm.email}
                  onChange={(e) => setStaffForm({ ...staffForm, email: e.target.value })}
                  placeholder="staff@micro360.in"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Branch</label>
                <select
                  value={staffForm.branchId}
                  onChange={(e) => setStaffForm({ ...staffForm, branchId: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                >
                  <option value="">All / Head Office</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>{b.branch_name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Username *</label>
                <input
                  required
                  value={staffForm.username}
                  onChange={(e) => setStaffForm({ ...staffForm, username: e.target.value })}
                  placeholder="e.g. anitha.manager"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  {editingStaff ? 'New Password (optional)' : 'Password (min 6 chars) *'}
                </label>
                <div className="relative">
                  <input
                    required={!editingStaff}
                    type={showPassword ? 'text' : 'password'}
                    minLength={editingStaff ? undefined : 6}
                    value={staffForm.password}
                    onChange={(e) => setStaffForm({ ...staffForm, password: e.target.value })}
                    placeholder={editingStaff ? 'Leave blank to keep existing' : 'Minimum 6 characters'}
                    className="w-full pl-3 pr-9 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Login From</label>
                  <input
                    type="time"
                    value={staffForm.loginTimeFrom}
                    onChange={(e) => setStaffForm({ ...staffForm, loginTimeFrom: e.target.value })}
                    className="w-full px-2 py-2 border border-slate-200 rounded-xl font-mono-num focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Login To</label>
                  <input
                    type="time"
                    value={staffForm.loginTimeTo}
                    onChange={(e) => setStaffForm({ ...staffForm, loginTimeTo: e.target.value })}
                    className="w-full px-2 py-2 border border-slate-200 rounded-xl font-mono-num focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Status</label>
                  <select
                    value={staffForm.status}
                    onChange={(e) => setStaffForm({ ...staffForm, status: e.target.value })}
                    className="w-full px-2 py-2 border border-slate-200 rounded-xl bg-white font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                  >
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="INACTIVE">INACTIVE</option>
                  </select>
                </div>
              </div>

              <div className="md:col-span-3">
                <label className="block font-semibold text-slate-700 mb-1">Data Visibility Scope Override</label>
                <select
                  value={staffForm.dataScope}
                  onChange={(e) => setStaffForm({ ...staffForm, dataScope: e.target.value })}
                  className="w-full sm:w-96 px-3 py-2 border border-slate-200 rounded-xl bg-white font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                >
                  <option value="">Inherit Role Default ({roles.find((r) => String(r.id) === String(staffForm.roleId))?.data_scope || 'BRANCH'})</option>
                  <option value="OWN">OWN — Own Created / Assigned Records Only</option>
                  <option value="BRANCH">BRANCH — Assigned Branch Records Only</option>
                  <option value="ALL_BRANCHES">ALL_BRANCHES — Organization-Wide (All Branches)</option>
                </select>
              </div>
            </div>
          </div>

          {/* Screen-Level Access & CRUD Matrix Card */}
          <div className="bg-white border border-slate-200/90 rounded-2xl shadow-xs overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  2. Screen Access & CRUD Permission Matrix
                </h2>
                <p className="text-xs text-slate-500">
                  Tick Screen Access and granular Create, View, Edit, Delete permissions per menu & sub-menu ({enabledScreensCount} / {SCREEN_CATALOG.length} screens enabled).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={applyRolePresetToMatrix}
                  className="px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-xl hover:bg-blue-100"
                >
                  Apply Role Preset
                </button>
                <button
                  type="button"
                  onClick={() => setAllMatrix(true)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl hover:bg-emerald-100"
                >
                  <CheckSquare className="w-3.5 h-3.5" /> Grant All
                </button>
                <button
                  type="button"
                  onClick={() => setAllMatrix(false)}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-600 bg-slate-50 border border-slate-200 rounded-xl hover:bg-slate-100"
                >
                  Clear All
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500 uppercase tracking-wider">
                  <tr>
                    <th className="py-2.5 px-4">Menu / Sub-Menu Screen</th>
                    <th className="py-2.5 px-3 text-center">Screen Access</th>
                    <th className="py-2.5 px-3 text-center">Create</th>
                    <th className="py-2.5 px-3 text-center">View</th>
                    <th className="py-2.5 px-3 text-center">Edit</th>
                    <th className="py-2.5 px-3 text-center">Delete</th>
                    <th className="py-2.5 px-4 text-right">Row</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {Object.entries(groupedScreens).map(([groupName, items]) => (
                    <React.Fragment key={groupName}>
                      <tr className="bg-[#f4f7fe]/75">
                        <td colSpan={7} className="py-1.5 px-4 text-[11px] font-bold uppercase tracking-wider text-blue-700">
                          {groupName}
                        </td>
                      </tr>
                      {items.map((item) => {
                        const rowPerm = screenMatrix.find((r) => r.screenKey === item.screenKey) || {
                          access: false, create: false, view: false, edit: false, delete: false
                        };
                        const allRow = rowPerm.access && rowPerm.create && rowPerm.view && rowPerm.edit && rowPerm.delete;
                        return (
                          <tr key={item.screenKey} className={`hover:bg-blue-50/30 ${rowPerm.access ? '' : 'opacity-65'}`}>
                            <td className="py-2.5 px-4 font-medium text-slate-800">{item.label}</td>
                            <td className="py-2.5 px-3 text-center">
                              <input
                                type="checkbox"
                                checked={rowPerm.access}
                                onChange={() => toggleMatrixField(item.screenKey, 'access')}
                                className="w-4 h-4 accent-blue-600 rounded cursor-pointer"
                              />
                            </td>
                            {['create', 'view', 'edit', 'delete'].map((act) => (
                              <td key={act} className="py-2.5 px-3 text-center">
                                <input
                                  type="checkbox"
                                  checked={rowPerm[act]}
                                  onChange={() => toggleMatrixField(item.screenKey, act)}
                                  className="w-4 h-4 accent-indigo-600 rounded cursor-pointer"
                                />
                              </td>
                            ))}
                            <td className="py-2.5 px-4 text-right">
                              <button
                                type="button"
                                onClick={() => toggleRowAll(item.screenKey)}
                                className="px-2 py-0.5 text-[11px] font-semibold text-slate-600 hover:text-blue-700 bg-slate-100 hover:bg-blue-50 rounded"
                              >
                                {allRow ? 'Clear' : 'All'}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="p-4 border-t border-slate-100 bg-slate-50/60 flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => { setViewMode('LIST'); setEditingStaff(null); }}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 text-xs font-semibold text-white bg-gradient-to-r from-blue-600 to-indigo-600 rounded-xl hover:from-blue-700 hover:to-indigo-700 shadow-sm shadow-blue-600/20 disabled:opacity-60"
              >
                {saving ? 'Saving...' : (editingStaff ? 'Update Staff & Permissions' : 'Create Staff & Permissions')}
              </button>
            </div>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Staff & Role Management</h1>
          <p className="text-xs text-slate-500">Manage Staff IDs, login hours, role profiles, screen-level CRUD permissions, and daily attendance.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => { loadAuditLogs(); setViewMode('AUDIT'); }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-xl hover:bg-indigo-100"
          >
            <History className="w-3.5 h-3.5" /> Audit Trail
          </button>
          <button
            type="button"
            onClick={() => { loadAttendance(attDate); setAttModalOpen(true); }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 shadow-xs"
          >
            <CalendarCheck className="w-3.5 h-3.5" /> Attendance
          </button>
          <button
            type="button"
            onClick={() => { setViewMode('TRACKING'); loadLocationLogs(); }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-sky-700 bg-sky-50 border border-sky-200 rounded-xl hover:bg-sky-100 shadow-xs"
          >
            <Route className="w-3.5 h-3.5" /> Staff Tracking
          </button>
          <button
            type="button"
            onClick={() => setPermModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-xl hover:bg-blue-100"
          >
            <ShieldCheck className="w-3.5 h-3.5" /> Role Defaults
          </button>
          {perms.create && (
            <button
              type="button"
              onClick={openCreateStaff}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-blue-600 to-indigo-600 rounded-xl hover:from-blue-700 hover:to-indigo-700 shadow-sm shadow-blue-600/20"
            >
              <Plus className="w-4 h-4" /> Create Staff
            </button>
          )}
        </div>
      </div>

      <AlertBanner type={banner.type} message={banner.message} onDismiss={() => setBanner({ type: 'error', message: '' })} />

      <div className="bg-white border border-slate-200/90 rounded-2xl shadow-xs overflow-hidden">
        <div className="p-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={q}
              onChange={(e) => { setQ(e.target.value); setPage(1); }}
              placeholder="Search Staff ID, username, name, mobile, role..."
              className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>
          <span className="text-xs text-slate-500 font-medium tabular-nums">{filtered.length} staff member(s)</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500 uppercase">
              <tr>
                <th className="py-3 px-4">Staff ID</th>
                <th className="py-3 px-4">Staff Name</th>
                <th className="py-3 px-4">Username</th>
                <th className="py-3 px-4">Mobile / Email</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">Branch</th>
                <th className="py-3 px-4">Data Scope</th>
                <th className="py-3 px-4">Login Window</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paged.map((s) => (
                <tr key={s.id} className="hover:bg-blue-50/30 transition-colors">
                  <td className="py-3 px-4 font-mono-num font-bold text-blue-700">{s.employee_code}</td>
                  <td className="py-3 px-4 font-semibold text-slate-900">{s.full_name}</td>
                  <td className="py-3 px-4 font-mono-num text-slate-600">{s.username || s.mobile}</td>
                  <td className="py-3 px-4">
                    <div className="font-mono-num text-slate-700">{s.mobile}</div>
                    {s.email && <div className="text-[11px] text-slate-400">{s.email}</div>}
                  </td>
                  <td className="py-3 px-4 font-semibold text-slate-700">{s.role_name}</td>
                  <td className="py-3 px-4 text-slate-600">{s.branch_name || 'All Branches'}</td>
                  <td className="py-3 px-4">
                    <span className={`inline-block px-2 py-0.5 text-[11px] font-semibold rounded-md border ${
                      s.data_scope === 'ALL_BRANCHES'
                        ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                        : s.data_scope === 'OWN'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : 'bg-sky-50 text-sky-700 border-sky-200'
                    }`}>
                      {s.data_scope === 'ALL_BRANCHES' ? 'All Branches' : s.data_scope === 'OWN' ? 'Own Only' : 'Branch'}
                    </span>
                  </td>
                  <td className="py-3 px-4">
                    <span className="inline-flex items-center gap-1 font-mono-num text-[11px] text-slate-600 bg-slate-100 px-2 py-0.5 rounded-md">
                      <Clock className="w-3 h-3 text-slate-400" />
                      {s.login_time_from || '00:00'} – {s.login_time_to || '23:59'}
                    </span>
                  </td>
                  <td className="py-3 px-4"><StatusBadge status={s.status} /></td>
                  <td className="py-3 px-4 text-right">
                    <RowActionMenu
                      actions={[
                        { label: 'Edit & Permissions', icon: Pencil, hidden: !perms.edit, onClick: () => openEditStaff(s) },
                        { label: 'Delete', icon: Trash2, danger: true, hidden: !perms.delete, onClick: () => setDeleteTarget(s) }
                      ]}
                    />
                  </td>
                </tr>
              ))}
              {paged.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-slate-400">
                    No matching staff records found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination page={page} pageSize={10} total={filtered.length} onPageChange={setPage} />
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Staff Account"
        message={deleteTarget ? `Remove "${deleteTarget.full_name}" (${deleteTarget.employee_code})? This revokes login access immediately.` : ''}
        confirmLabel="Delete Staff"
        danger
        onConfirm={confirmDeleteStaff}
        onCancel={() => setDeleteTarget(null)}
      />

      {/* Role Default Permissions Modal */}
      <Modal
        open={permModalOpen}
        title="Default Role Permissions"
        subtitle="Configure baseline Create, View, Edit, and Delete rights per role."
        onClose={() => setPermModalOpen(false)}
        maxWidth="max-w-2xl"
      >
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Select Role</label>
              <select
                value={selectedRoleId}
                onChange={(e) => setSelectedRoleId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-medium"
              >
                {roles.map((r) => <option key={r.id} value={r.id}>{r.role_name} — {r.description}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Default Data Visibility Scope</label>
              <select
                disabled={roles.find((r) => String(r.id) === String(selectedRoleId))?.role_code === 'SUPER_ADMIN'}
                value={roles.find((r) => String(r.id) === String(selectedRoleId))?.data_scope || 'BRANCH'}
                onChange={(e) => {
                  const nextScope = e.target.value;
                  setRoles((prev) => prev.map((r) => (String(r.id) === String(selectedRoleId) ? { ...r, data_scope: nextScope } : r)));
                }}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white font-medium disabled:bg-slate-100"
              >
                <option value="OWN">OWN — Own Records Only</option>
                <option value="BRANCH">BRANCH — Assigned Branch Records</option>
                <option value="ALL_BRANCHES">ALL_BRANCHES — All Branches</option>
              </select>
            </div>
          </div>
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500">
                <tr>
                  <th className="py-2 px-3">Module</th>
                  <th className="py-2 px-3 text-center">View</th>
                  <th className="py-2 px-3 text-center">Create</th>
                  <th className="py-2 px-3 text-center">Edit</th>
                  <th className="py-2 px-3 text-center">Delete</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {MODULE_LABELS.map(([key, label]) => {
                  const row = permissions.find((p) => String(p.role_id) === String(selectedRoleId) && p.module_key === key) || {};
                  return (
                    <tr key={key}>
                      <td className="py-2 px-3 font-medium text-slate-800">{label}</td>
                      {['view', 'create', 'edit', 'delete'].map((act) => (
                        <td key={act} className="py-2 px-3 text-center">
                          <input
                            type="checkbox"
                            checked={Boolean(row[`can_${act}`])}
                            onChange={() => togglePerm(key, act)}
                            className="w-4 h-4 accent-blue-600 rounded"
                          />
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setPermModalOpen(false)} className="px-4 py-1.5 border border-slate-200 rounded-lg">Cancel</button>
            {perms.edit && (
              <button type="button" onClick={handleSavePermissions} className="px-4 py-1.5 bg-blue-600 text-white font-semibold rounded-lg">
                Save Role Defaults
              </button>
            )}
          </div>
        </div>
      </Modal>

      {/* Attendance Modal */}
      <Modal
        open={attModalOpen}
        title="Staff Daily Attendance"
        onClose={() => setAttModalOpen(false)}
        maxWidth="max-w-2xl"
      >
        <div className="space-y-3 text-xs">
          <div className="flex items-center gap-3">
            <label className="font-medium text-slate-700">Date:</label>
            <input
              type="date"
              value={attDate}
              onChange={(e) => { setAttDate(e.target.value); loadAttendance(e.target.value); }}
              className="px-3 py-1.5 border border-slate-200 rounded-lg font-mono-num"
            />
          </div>
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500">
                <tr>
                  <th className="py-2 px-3">Staff</th>
                  <th className="py-2 px-3">Role</th>
                  <th className="py-2 px-3">Status</th>
                  <th className="py-2 px-3 text-right">Mark</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {attendance.map((a) => (
                  <tr key={a.staff_id}>
                    <td className="py-2 px-3 font-medium">{a.full_name}</td>
                    <td className="py-2 px-3 text-slate-500">{a.role_name}</td>
                    <td className="py-2 px-3"><StatusBadge status={a.status} /></td>
                    <td className="py-2 px-3 text-right space-x-1">
                      {['PRESENT', 'HALF_DAY', 'ABSENT'].map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => markAttendance(a.staff_id, st)}
                          className={`px-2 py-1 rounded border text-[11px] ${
                            a.status === st ? 'bg-blue-600 text-white border-blue-600' : 'bg-white border-slate-200 text-slate-600'
                          }`}
                        >
                          {st.replace('_', ' ')}
                        </button>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Modal>
    </div>
  );
}
