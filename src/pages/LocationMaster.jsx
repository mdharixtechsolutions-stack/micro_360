import React, { useEffect, useState } from 'react';
import { Plus, Eye, Pencil, Trash2, Search, MapPin } from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { computeNextSequenceCode } from '../domain/idGenerator.js';
import { AlertBanner, ConfirmDialog, Modal, Pagination, RowActionMenu, StatusBadge } from '../components/UiPrimitives.jsx';

const EMPTY_FORM = {
  locationCode: '',
  branchId: '',
  locationName: '',
  city: '',
  district: '',
  state: '',
  pincode: '',
  status: 'ACTIVE'
};

export default function LocationMaster({ perms }) {
  const [locations, setLocations] = useState([]);
  const [branches, setBranches] = useState([]);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [banner, setBanner] = useState({ type: 'error', message: '' });

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  async function load() {
    try {
      const [locs, brs] = await Promise.all([apiFetch('/master/locations'), apiFetch('/master/branches')]);
      setLocations(locs);
      setBranches(brs);
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  useEffect(() => {
    load();
  }, []);

  function openCreate() {
    setEditing(null);
    const fallbackCode = computeNextSequenceCode({
      typeKey: 'location',
      records: locations,
      codeKey: 'location_code'
    });
    setForm({
      ...EMPTY_FORM,
      locationCode: fallbackCode,
      branchId: branches[0]?.id ? String(branches[0].id) : ''
    });
    setModalOpen(true);
    apiFetch('/master/locations/next-id')
      .then((res) => {
        if (res?.locationCode) {
          setForm((prev) => ({ ...prev, locationCode: prev.locationCode === fallbackCode || !prev.locationCode ? res.locationCode : prev.locationCode }));
        }
      })
      .catch(() => {});
  }

  function openEdit(row) {
    setEditing(row);
    setForm({
      locationCode: row.location_code || '',
      branchId: row.branch_id ? String(row.branch_id) : '',
      locationName: row.location_name,
      city: row.city,
      district: row.district,
      state: row.state,
      pincode: row.pincode,
      status: row.status
    });
    setModalOpen(true);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    try {
      if (editing) {
        await apiFetch(`/master/locations/${editing.id}`, { method: 'PUT', body: JSON.stringify(form) });
        setBanner({ type: 'success', message: 'Location updated successfully.' });
      } else {
        await apiFetch('/master/locations', { method: 'POST', body: JSON.stringify(form) });
        setBanner({ type: 'success', message: 'Location created successfully.' });
      }
      setModalOpen(false);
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
      await apiFetch(`/master/locations/${deleteTarget.id}`, { method: 'DELETE' });
      setBanner({ type: 'success', message: 'Location deleted.' });
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
      setDeleteTarget(null);
    }
  }

  const filtered = locations.filter((l) => {
    const s = q.trim().toLowerCase();
    if (!s) return true;
    return [l.location_code, l.location_name, l.city, l.district, l.state, l.pincode, l.branch_name]
      .some((v) => String(v || '').toLowerCase().includes(s));
  });
  const paged = filtered.slice((page - 1) * 10, page * 10);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Location / Center Master</h1>
          <p className="text-xs text-slate-500">Manage service villages, centers, and branch-linked collection hubs.</p>
        </div>
        {perms.create && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 shadow-sm shadow-indigo-600/20"
          >
            <Plus className="w-4 h-4" /> Create Location
          </button>
        )}
      </div>

      <AlertBanner type={banner.type} message={banner.message} onDismiss={() => setBanner({ type: 'error', message: '' })} />

      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        <div className="p-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={q}
              onChange={(e) => { setQ(e.target.value); setPage(1); }}
              placeholder="Search location, city, pincode..."
              className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
            />
          </div>
          <span className="text-xs text-slate-500 tabular-nums">{filtered.length} locations</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[11px]">
              <tr>
                <th className="py-3 px-4 font-semibold">Location ID</th>
                <th className="py-3 px-4 font-semibold">Location / Center</th>
                <th className="py-3 px-4 font-semibold">Branch</th>
                <th className="py-3 px-4 font-semibold">City / District</th>
                <th className="py-3 px-4 font-semibold">State & Pincode</th>
                <th className="py-3 px-4 font-semibold">Status</th>
                <th className="py-3 px-4 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paged.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-400">
                    No locations configured yet. Click "+ Create Location" to add one.
                  </td>
                </tr>
              ) : (
                paged.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-4 font-mono-num font-medium text-indigo-700">{row.location_code}</td>
                    <td className="py-3 px-4 font-medium text-slate-900">{row.location_name}</td>
                    <td className="py-3 px-4 text-slate-600">{row.branch_name || 'All Branches'}</td>
                    <td className="py-3 px-4 text-slate-600">{row.city}, {row.district}</td>
                    <td className="py-3 px-4 text-slate-600">
                      {row.state} · <span className="font-mono-num">{row.pincode}</span>
                    </td>
                    <td className="py-3 px-4"><StatusBadge status={row.status} /></td>
                    <td className="py-3 px-4 text-right">
                      <RowActionMenu
                        actions={[
                          { label: 'View', icon: Eye, onClick: () => setViewing(row) },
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
      <Modal
        open={modalOpen}
        title={editing ? `Edit Location · ${editing.location_code}` : 'Create Location / Center'}
        subtitle="Link this center to a branch for cascading selection in Customer & Group Masters."
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Location ID</label>
              <input
                disabled={Boolean(editing)}
                value={editing ? editing.location_code : form.locationCode}
                onChange={(e) => setForm({ ...form, locationCode: e.target.value.toUpperCase() })}
                placeholder="LOC-0001"
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 font-mono-num disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Branch</label>
              <select
                required
                value={form.branchId}
                onChange={(e) => setForm({ ...form, branchId: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="">Select Branch</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.branch_name}</option>)}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Location / Center Name</label>
            <input
              required
              value={form.locationName}
              onChange={(e) => setForm({ ...form, locationName: e.target.value })}
              placeholder="e.g. Anna Nagar Center 01"
              className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
              <input
                required
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">District</label>
              <input
                required
                value={form.district}
                onChange={(e) => setForm({ ...form, district: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">State</label>
              <input
                required
                value={form.state}
                onChange={(e) => setForm({ ...form, state: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Pincode</label>
              <input
                required
                value={form.pincode}
                onChange={(e) => setForm({ ...form, pincode: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
              >
                <option value="ACTIVE">ACTIVE</option>
                <option value="INACTIVE">INACTIVE</option>
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-xs font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50">
              {saving ? 'Saving...' : editing ? 'Update Location' : 'Save Location'}
            </button>
          </div>
        </form>
      </Modal>

      {/* View Modal */}
      <Modal
        open={Boolean(viewing)}
        title={viewing ? viewing.location_name : ''}
        subtitle={viewing ? `Location ID: ${viewing.location_code}` : ''}
        onClose={() => setViewing(null)}
      >
        {viewing && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3 bg-slate-50 p-4 rounded-lg border border-slate-200">
              <div>
                <div className="text-slate-400">Branch</div>
                <div className="font-medium text-slate-900 mt-0.5">{viewing.branch_name || 'Unassigned'}</div>
              </div>
              <div>
                <div className="text-slate-400">Status</div>
                <div className="mt-0.5"><StatusBadge status={viewing.status} /></div>
              </div>
              <div>
                <div className="text-slate-400">City & District</div>
                <div className="font-medium text-slate-900 mt-0.5">{viewing.city}, {viewing.district}</div>
              </div>
              <div>
                <div className="text-slate-400">State & Pincode</div>
                <div className="font-medium text-slate-900 mt-0.5">{viewing.state} · {viewing.pincode}</div>
              </div>
            </div>
            <div className="flex justify-end pt-2">
              <button type="button" onClick={() => setViewing(null)} className="px-4 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg">
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Location"
        message={`Are you sure you want to delete "${deleteTarget?.location_name}"?`}
        confirmLabel="Delete"
        danger
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
