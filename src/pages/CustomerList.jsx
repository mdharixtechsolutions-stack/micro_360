import React, { useEffect, useState } from 'react';
import {
  Plus, Eye, Pencil, Trash2, Search, ArrowRightLeft, Sparkles, Upload, UserCheck, ShieldCheck, BookOpen, FileSpreadsheet, Download, MapPin, ExternalLink
} from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { formatINR } from '../utils/finance.js';
import { calculateAgeFromDob } from '../domain/loanMath.js';
import { exportToCsv, exportToExcel } from '../utils/exportUtils.js';
import { cleanMobile, formatAadhaar, formatPan, validateKycFields } from '../utils/validators.js';
import { computeNextSequenceCode } from '../domain/idGenerator.js';
import { buildErpHref, isModifiedClick } from '../utils/urlNav.js';
import { captureCurrentGpsTag } from '../utils/geo.js';
import SignaturePad from '../components/SignaturePad.jsx';
import PassbookModal from '../components/PassbookModal.jsx';
import BulkImportModal from '../components/BulkImportModal.jsx';
import CustomerFullView from '../components/CustomerFullView.jsx';
import { AlertBanner, ConfirmDialog, Modal, Pagination, RowActionMenu, StatusBadge } from '../components/UiPrimitives.jsx';

const EMPTY_FORM = {
  loanType: 'INDIVIDUAL',
  customerCode: '',
  fullName: '',
  dob: '',
  bloodRelation: '',
  gender: 'FEMALE',
  mobile: '',
  occupation: '',
  aadhaarNo: '',
  panNo: '',
  photoData: '',
  kycDocData: '',
  thumbData: '',
  signatureData: '',
  address: '',
  gpsLat: '',
  gpsLng: '',
  locationAddress: '',
  gpsCapturedAt: '',
  branchId: '',
  locationId: '',
  groupId: '',
  nomineeName: '',
  nomineeRelation: '',
  nomineeAge: '',
  nomineeMobile: '',
  nomineeIdRef: '',
  nomineeAddress: '',
  nomineeSignatureData: '',
  guarantorName: '',
  guarantorMobile: '',
  kycStatus: 'VERIFIED',
  status: 'ACTIVE'
};

export default function CustomerList({ perms, navContext, onConvertToLoan, onNavigate }) {
  const [customers, setCustomers] = useState([]);
  const [branches, setBranches] = useState([]);
  const [locations, setLocations] = useState([]);
  const [branchLocations, setBranchLocations] = useState([]);
  const [branchGroups, setBranchGroups] = useState([]);

  const [q, setQ] = useState('');
  const [loanTypeFilter, setLoanTypeFilter] = useState('');
  const [page, setPage] = useState(1);
  const [banner, setBanner] = useState({ type: 'error', message: '' });

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [autoMatchedMsg, setAutoMatchedMsg] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [viewing, setViewing] = useState(null);
  const [viewHistory, setViewHistory] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [convertCustomer, setConvertCustomer] = useState(null);
  const [passbookCustomerId, setPassbookCustomerId] = useState(null);
  const [bulkImportOpen, setBulkImportOpen] = useState(false);

  async function load() {
    try {
      const [custs, brs, locs] = await Promise.all([
        apiFetch('/customers'),
        apiFetch('/master/branches'),
        apiFetch('/master/locations').catch(() => [])
      ]);
      setCustomers(custs);
      setBranches(brs);
      setLocations(locs);
      if (viewing) {
        const updated = (Array.isArray(custs) ? custs : []).find((c) => Number(c.id) === Number(viewing.id));
        if (updated) {
          setViewing(updated);
          apiFetch(`/customers/${updated.id}/history`).then((h) => setViewHistory(h)).catch(() => {});
        }
      }
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (!navContext) return;
    if (navContext.loanType !== undefined) setLoanTypeFilter(navContext.loanType || '');
    if (navContext.searchQuery !== undefined) setQ(navContext.searchQuery || '');
    setPage(1);
  }, [navContext?.ts]);

  useEffect(() => {
    if (!navContext?.viewCustomerId || customers.length === 0) return;
    const match = customers.find((c) => String(c.id) === String(navContext.viewCustomerId));
    if (match) {
      openView(match);
    }
  }, [navContext?.viewCustomerId, customers.length]);

  async function loadBranchLinks(branchId) {
    try {
      if (!branchId) {
        const links = await apiFetch('/master/branch-links/all');
        setBranchLocations(Array.isArray(links?.locations) ? links.locations : []);
        setBranchGroups(Array.isArray(links?.groups) ? links.groups : []);
        return;
      }
      const links = await apiFetch(`/master/branch-links/${branchId}`);
      setBranchLocations(Array.isArray(links?.locations) ? links.locations : []);
      setBranchGroups(Array.isArray(links?.groups) ? links.groups : []);
    } catch (err) {
      setBranchLocations([]);
      setBranchGroups([]);
      setFormError(err.message || 'Unable to load branch locations and groups.');
    }
  }

  function handleBranchChange(branchId) {
    setForm((prev) => ({ ...prev, branchId, locationId: '', groupId: '' }));
    loadBranchLinks(branchId);
  }

  async function openCreate() {
    setEditing(null);
    setAutoMatchedMsg('');
    setFormError('');
    const defBranch = branches[0]?.id ? String(branches[0].id) : '';
    const fallbackCode = computeNextSequenceCode({
      typeKey: 'customer',
      records: customers,
      codeKey: 'customer_code'
    });
    setForm({ ...EMPTY_FORM, customerCode: fallbackCode, branchId: defBranch });
    apiFetch('/customers/next-id')
      .then((res) => {
        if (res?.customerCode) {
          setForm((prev) => ({
            ...prev,
            customerCode: prev.customerCode === fallbackCode || !prev.customerCode ? res.customerCode : prev.customerCode
          }));
        }
      })
      .catch(() => {});
    await loadBranchLinks(defBranch);
    setModalOpen(true);
  }

  async function openEdit(row) {
    setEditing(row);
    setAutoMatchedMsg('');
    setFormError('');
    await loadBranchLinks(row.branch_id ? String(row.branch_id) : '');
    setForm({
      loanType: row.loan_type || 'INDIVIDUAL',
      customerCode: row.customer_code,
      fullName: row.full_name,
      dob: row.dob || '',
      bloodRelation: row.blood_relation || '',
      gender: row.gender || 'FEMALE',
      mobile: row.mobile,
      occupation: row.occupation || '',
      aadhaarNo: row.aadhaar_no || row.id_proof_number || '',
      panNo: row.pan_no || '',
      photoData: row.photo_data || '',
      kycDocData: row.kyc_doc_data || '',
      thumbData: row.thumb_data || '',
      signatureData: row.signature_data || '',
      address: row.address,
      gpsLat: row.gps_lat ?? '',
      gpsLng: row.gps_lng ?? '',
      locationAddress: row.location_address || '',
      gpsCapturedAt: row.gps_captured_at || '',
      branchId: row.branch_id ? String(row.branch_id) : '',
      locationId: row.location_id ? String(row.location_id) : '',
      groupId: row.group_id ? String(row.group_id) : '',
      nomineeName: row.nominee_name || '',
      nomineeRelation: row.nominee_relation || '',
      nomineeAge: row.nominee_age || '',
      nomineeMobile: row.nominee_mobile || '',
      nomineeIdRef: row.nominee_id_ref || '',
      nomineeAddress: row.nominee_address || '',
      nomineeSignatureData: row.nominee_signature_data || '',
      guarantorName: row.guarantor_name || '',
      guarantorMobile: row.guarantor_mobile || '',
      kycStatus: row.kyc_status || 'VERIFIED',
      status: row.status || 'ACTIVE'
    });
    setModalOpen(true);
  }

  async function handleGenerateCustomerId() {
    try {
      const res = await apiFetch('/customers/next-id');
      if (res?.customerCode) {
        setForm((prev) => ({ ...prev, customerCode: res.customerCode }));
        setAutoMatchedMsg('');
      }
    } catch (_) {
      // ignore
    }
  }

  async function captureCustomerLocation() {
    try {
      const point = await captureCurrentGpsTag();
      setForm((prev) => ({ ...prev, gpsLat: point.lat, gpsLng: point.lng, gpsCapturedAt: point.capturedAt }));
    } catch (err) {
      setFormError(err.message);
    }
  }

  async function handleCustomerIdLookup() {
    const code = form.customerCode.trim();
    if (!code || editing) return;
    try {
      const res = await apiFetch(`/customers/lookup?query=${encodeURIComponent(code)}`);
      if (res.found && res.customer) {
        const c = res.customer;
        setEditing(c);
        await loadBranchLinks(c.branch_id ? String(c.branch_id) : '');
        setForm({
          loanType: c.loan_type || 'INDIVIDUAL',
          customerCode: c.customer_code,
          fullName: c.full_name,
          dob: c.dob || '',
          bloodRelation: c.blood_relation || '',
          gender: c.gender || 'FEMALE',
          mobile: c.mobile,
          occupation: c.occupation || '',
          aadhaarNo: c.aadhaar_no || c.id_proof_number || '',
          panNo: c.pan_no || '',
          photoData: c.photo_data || '',
          kycDocData: c.kyc_doc_data || '',
          thumbData: c.thumb_data || '',
          signatureData: c.signature_data || '',
          address: c.address,
          gpsLat: c.gps_lat ?? '',
          gpsLng: c.gps_lng ?? '',
          locationAddress: c.location_address || '',
          gpsCapturedAt: c.gps_captured_at || '',
          branchId: c.branch_id ? String(c.branch_id) : '',
          locationId: c.location_id ? String(c.location_id) : '',
          groupId: c.group_id ? String(c.group_id) : '',
          nomineeName: c.nominee_name || '',
          nomineeRelation: c.nominee_relation || '',
          nomineeAge: c.nominee_age || '',
          nomineeMobile: c.nominee_mobile || '',
          nomineeIdRef: c.nominee_id_ref || '',
          nomineeAddress: c.nominee_address || '',
          nomineeSignatureData: c.nominee_signature_data || '',
          guarantorName: c.guarantor_name || '',
          guarantorMobile: c.guarantor_mobile || '',
          kycStatus: c.kyc_status || 'VERIFIED',
          status: c.status || 'ACTIVE'
        });
        setAutoMatchedMsg(`Auto-fetched existing customer ${c.customer_code} (${c.full_name})`);
      }
    } catch (_) {
      // ignore lookup error
    }
  }

  function handleFileRead(field, file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setForm((prev) => ({ ...prev, [field]: String(reader.result || '') }));
    };
    reader.readAsDataURL(file);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setFormError('');
    if (form.dob && !calculateAgeFromDob(form.dob)) {
      setFormError('DOB invalid or in the future. Please select a valid past date.');
      return;
    }
    const errs = [
      ...validateKycFields({
        mobile: form.mobile,
        mobileRequired: true,
        aadhaar: form.aadhaarNo,
        pan: form.panNo,
        label: 'Customer'
      }),
      ...validateKycFields({ mobile: form.nomineeMobile, label: 'Nominee' }),
      ...validateKycFields({ mobile: form.guarantorMobile, label: 'Guarantor' })
    ];
    if (errs.length > 0) {
      setFormError(errs.join(' · '));
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        await apiFetch(`/customers/${editing.id}`, { method: 'PUT', body: JSON.stringify(form) });
        setBanner({ type: 'success', message: 'Customer details updated.' });
      } else {
        await apiFetch('/customers', { method: 'POST', body: JSON.stringify(form) });
        setBanner({ type: 'success', message: 'New customer registered.' });
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setFormError(err.message);
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSaving(false);
    }
  }

  async function openView(row) {
    setViewing(row);
    setViewHistory(null);
    try {
      const hist = await apiFetch(`/customers/${row.id}/history`);
      setViewHistory(hist);
    } catch (_) {
      // ignore
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    try {
      await apiFetch(`/customers/${deleteTarget.id}`, { method: 'DELETE' });
      setBanner({ type: 'success', message: 'Customer deleted.' });
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
      setDeleteTarget(null);
    }
  }

  const filtered = customers.filter((c) => {
    if (loanTypeFilter && c.loan_type !== loanTypeFilter) return false;
    const s = q.trim().toLowerCase();
    if (!s) return true;
    return [c.customer_code, c.full_name, c.mobile, c.aadhaar_no, c.pan_no, c.branch_name, c.group_name, c.nominee_name]
      .some((v) => String(v || '').toLowerCase().includes(s));
  });
  const paged = filtered.slice((page - 1) * 10, page * 10);
  const nomineeUnlocked = Boolean(editing || form.customerCode.trim());

  return (
    <div className="space-y-4">
      {viewing ? (
        <CustomerFullView
          customer={viewing}
          history={viewHistory}
          perms={perms}
          onBack={() => { setViewing(null); setViewHistory(null); }}
          onOpenPassbook={(cid) => setPassbookCustomerId(cid)}
          onEdit={(cust) => openEdit(cust)}
          onConvertToLoan={(cust) => setConvertCustomer(cust)}
          onOpenLoanFullView={(ln) => {
            if (!onNavigate) return;
            const subTab = ln.loan_category === 'GROUP' ? 'group_loan' : 'individual_loan';
            onNavigate('entry', subTab, { viewLoanId: ln.id });
          }}
        />
      ) : (
        <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Customer Directory</h1>
          <p className="text-sm text-slate-500">Manage customer KYC, nominee records, branch/group links, and one-click Convert to Loan.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => exportToCsv('Micro360_Customers', [
              { key: 'customer_code', label: 'Customer ID' },
              { key: 'full_name', label: 'Full Name' },
              { key: 'loan_type', label: 'Loan Type' },
              { key: 'mobile', label: 'Mobile' },
              { key: 'aadhaar_no', label: 'Aadhaar' },
              { key: 'pan_no', label: 'PAN' },
              { key: 'branch_name', label: 'Branch' },
              { key: 'location_name', label: 'Location' },
              { key: 'kyc_status', label: 'KYC Status' }
            ], filtered)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
          >
            <Download className="w-3.5 h-3.5" /> CSV
          </button>
          <button
            type="button"
            onClick={() => exportToExcel('Micro360_Customers', 'Customers', [
              { key: 'customer_code', label: 'Customer ID' },
              { key: 'full_name', label: 'Full Name' },
              { key: 'loan_type', label: 'Loan Type' },
              { key: 'mobile', label: 'Mobile' },
              { key: 'aadhaar_no', label: 'Aadhaar' },
              { key: 'pan_no', label: 'PAN' },
              { key: 'branch_name', label: 'Branch' },
              { key: 'location_name', label: 'Location' },
              { key: 'kyc_status', label: 'KYC Status' }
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
                <Plus className="w-4 h-4" /> New Customer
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
                placeholder="Search ID, name, mobile, Aadhaar..."
                className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
              />
            </div>
            <select
              value={loanTypeFilter}
              onChange={(e) => { setLoanTypeFilter(e.target.value); setPage(1); }}
              className="px-3 py-1.5 text-sm border border-slate-200 rounded-lg bg-white text-slate-700"
            >
              <option value="">All Loan Types</option>
              <option value="GROUP">Group</option>
              <option value="INDIVIDUAL">Individual</option>
            </select>
          </div>
          <span className="text-sm text-slate-500 tabular-nums">{filtered.length} customers</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-xs">
              <tr>
                <th className="py-3 px-4 font-semibold">Customer ID</th>
                <th className="py-3 px-4 font-semibold">Customer Name</th>
                <th className="py-3 px-4 font-semibold">Loan Type</th>
                <th className="py-3 px-4 font-semibold">Mobile</th>
                <th className="py-3 px-4 font-semibold">Nominee</th>
                <th className="py-3 px-4 font-semibold">Branch / Location</th>
                <th className="py-3 px-4 font-semibold">Status</th>
                <th className="py-3 px-4 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paged.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-400">
                    No customers found. Click "+ New Customer" to register a customer.
                  </td>
                </tr>
              ) : (
                paged.map((row) => {
                  const viewHref = buildErpHref('customer', '', { viewCustomerId: row.id });
                  return (
                  <tr key={row.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3 px-4 font-mono-num font-semibold text-indigo-700">
                      <a
                        href={viewHref}
                        onClick={(e) => {
                          if (isModifiedClick(e)) return;
                          e.preventDefault();
                          openView(row);
                        }}
                        className="hover:underline"
                        title="Click for Customer Full View · Right-click to open in new tab"
                      >
                        {row.customer_code}
                      </a>
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2.5">
                        {row.photo_data ? (
                          <img src={row.photo_data} alt={row.full_name} className="w-8 h-8 rounded-full object-cover border border-slate-200" />
                        ) : (
                          <div className="w-8 h-8 rounded-full bg-indigo-50 text-indigo-700 font-semibold flex items-center justify-center text-xs">
                            {String(row.full_name || 'C').slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div>
                          <a
                            href={viewHref}
                            onClick={(e) => {
                              if (isModifiedClick(e)) return;
                              e.preventDefault();
                              openView(row);
                            }}
                            className="font-semibold text-slate-900 hover:text-indigo-700 hover:underline"
                          >
                            {row.full_name}
                          </a>
                          {row.group_name && <div className="text-xs text-slate-400">Group: {row.group_name}</div>}
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4"><StatusBadge status={row.loan_type || 'INDIVIDUAL'} /></td>
                    <td className="py-3 px-4 font-mono-num text-slate-700">{row.mobile}</td>
                    <td className="py-3 px-4 text-slate-700">
                      {row.nominee_name ? (
                        <div>
                          <div className="font-medium text-slate-900">{row.nominee_name}</div>
                          <div className="text-xs text-slate-400">{row.nominee_relation || 'Nominee'}{row.nominee_age ? ` · Age ${row.nominee_age}` : ''}</div>
                        </div>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-600">
                      <div>{row.branch_name || '-'}</div>
                      <div className="text-xs text-slate-400">{row.location_name || '-'}</div>
                    </td>
                    <td className="py-3 px-4"><StatusBadge status={row.kyc_status} /></td>
                    <td className="py-3 px-4 text-right">
                      <RowActionMenu
                        actions={[
                          { label: 'Full View', icon: Eye, onClick: () => openView(row) },
                          { label: 'Passbook / Card', icon: BookOpen, highlight: true, onClick: () => setPassbookCustomerId(row.id) },
                          { label: 'Edit', icon: Pencil, hidden: !perms.edit, onClick: () => openEdit(row) },
                          { label: 'Convert to Loan', icon: ArrowRightLeft, onClick: () => setConvertCustomer(row) },
                          { label: 'Delete', icon: Trash2, danger: true, hidden: !perms.delete, onClick: () => setDeleteTarget(row) }
                        ]}
                      />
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
        </>
      )}

      {/* Create / Edit Customer Modal */}
      <Modal
        open={modalOpen}
        title={editing ? `Customer Profile · ${editing.customer_code}` : 'New Customer Registration'}
        subtitle="Enter or auto-generate a Customer ID to unlock Nominee Details or auto-fetch an existing profile."
        onClose={() => setModalOpen(false)}
        maxWidth="max-w-4xl"
      >
        <form onSubmit={handleSubmit} className="space-y-4 text-sm">
          {formError && (
            <AlertBanner type="error" message={formError} onDismiss={() => setFormError('')} />
          )}
          {autoMatchedMsg && (
            <div className="px-3.5 py-2 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-800 text-xs flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-indigo-600" />
              <span className="font-medium">{autoMatchedMsg}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-slate-700 mb-1">Loan Type</label>
              <select
                value={form.loanType}
                onChange={(e) => setForm({ ...form, loanType: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="INDIVIDUAL">Individual</option>
                <option value="GROUP">Group</option>
              </select>
            </div>
            <div className="sm:col-span-5">
              <label className="block text-xs font-medium text-slate-700 mb-1">Customer ID</label>
              <div className="flex gap-1.5">
                <input
                  value={form.customerCode}
                  onChange={(e) => setForm({ ...form, customerCode: e.target.value })}
                  onBlur={handleCustomerIdLookup}
                  placeholder="Enter ID or Auto-ID"
                  disabled={Boolean(editing)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num disabled:bg-slate-100"
                />
                {!editing && (
                  <>
                    <button
                      type="button"
                      onClick={handleGenerateCustomerId}
                      className="px-2.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 border border-slate-200 rounded-lg hover:bg-slate-200 whitespace-nowrap"
                    >
                      Auto ID
                    </button>
                    <button
                      type="button"
                      onClick={handleCustomerIdLookup}
                      className="px-2.5 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100"
                    >
                      Fetch
                    </button>
                  </>
                )}
              </div>
            </div>
            <div className="sm:col-span-4">
              <label className="block text-xs font-medium text-slate-700 mb-1">Customer Full Name *</label>
              <input
                required
                value={form.fullName}
                onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                placeholder="Full legal name"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Mobile Number *</label>
              <input
                required
                maxLength={10}
                value={form.mobile}
                onChange={(e) => setForm({ ...form, mobile: cleanMobile(e.target.value) })}
                placeholder="10-digit mobile"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Date of Birth</label>
              <input
                type="date"
                  max={new Date().toISOString().slice(0, 10)}
                value={form.dob}
                onChange={(e) => setForm({ ...form, dob: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
                <div className="mt-1 text-xs text-indigo-700">Age: {calculateAgeFromDob(form.dob) ? `${calculateAgeFromDob(form.dob)} years` : (form.dob ? 'Invalid DOB' : 'Select DOB')}</div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Blood Relation</label>
                <select value={form.bloodRelation} onChange={(e) => setForm({ ...form, bloodRelation: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white">
                  <option value="">Select relation</option>
                  {['Father', 'Mother', 'Husband', 'Wife', 'Son', 'Daughter', 'Brother', 'Sister', 'Guardian', 'Other'].map((relation) => <option key={relation} value={relation}>{relation}</option>)}
                </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Gender</label>
              <select
                value={form.gender}
                onChange={(e) => setForm({ ...form, gender: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="FEMALE">Female</option>
                <option value="MALE">Male</option>
                <option value="OTHER">Other</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Occupation</label>
              <input
                value={form.occupation}
                onChange={(e) => setForm({ ...form, occupation: e.target.value })}
                placeholder="e.g. Tailoring / Dairy"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Aadhaar No</label>
              <input
                maxLength={14}
                value={form.aadhaarNo}
                onChange={(e) => setForm({ ...form, aadhaarNo: formatAadhaar(e.target.value) })}
                placeholder="1234 5678 9012"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">PAN No</label>
              <input
                maxLength={10}
                value={form.panNo}
                onChange={(e) => setForm({ ...form, panNo: formatPan(e.target.value) })}
                placeholder="ABCDE1234F"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num uppercase"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Guarantor Name</label>
              <input
                value={form.guarantorName}
                onChange={(e) => setForm({ ...form, guarantorName: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Guarantor Mobile</label>
              <input
                maxLength={10}
                value={form.guarantorMobile}
                onChange={(e) => setForm({ ...form, guarantorMobile: cleanMobile(e.target.value) })}
                placeholder="10-digit mobile"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
          </div>

          {/* Nominee Details Block */}
          <div className="p-3.5 rounded-xl border border-indigo-200/80 bg-indigo-50/40 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold text-indigo-950 text-xs uppercase tracking-wide">
                <ShieldCheck className="w-4 h-4 text-indigo-600" /> Nominee Details
              </div>
              {!nomineeUnlocked && (
                <span className="text-xs text-slate-500">Enter or click Auto ID above to link nominee</span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nominee Full Name</label>
                <input
                  value={form.nomineeName}
                  onChange={(e) => setForm({ ...form, nomineeName: e.target.value })}
                  className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Relationship</label>
                <input
                  value={form.nomineeRelation}
                  onChange={(e) => setForm({ ...form, nomineeRelation: e.target.value })}
                  placeholder="Spouse / Parent / Child"
                  className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nominee Age</label>
                <input
                  value={form.nomineeAge}
                  onChange={(e) => setForm({ ...form, nomineeAge: e.target.value })}
                  placeholder="e.g. 34"
                  className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nominee Mobile</label>
                <input
                  maxLength={10}
                  value={form.nomineeMobile}
                  onChange={(e) => setForm({ ...form, nomineeMobile: cleanMobile(e.target.value) })}
                  placeholder="10-digit mobile"
                  className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nominee ID / Aadhaar Ref</label>
                <input
                  value={form.nomineeIdRef}
                  onChange={(e) => setForm({ ...form, nomineeIdRef: e.target.value })}
                  className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nominee Address</label>
                <input
                  value={form.nomineeAddress}
                  onChange={(e) => setForm({ ...form, nomineeAddress: e.target.value })}
                  className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 p-3 rounded-lg border border-slate-200">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Branch (Auto-filters Locations & Groups)</label>
              <select
                required
                value={form.branchId}
                onChange={(e) => handleBranchChange(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="">Select Branch</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.branch_name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Location / Center</label>
              <select
                value={form.locationId}
                onChange={(e) => setForm({ ...form, locationId: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="">Select Location</option>
                {branchLocations.map((l) => <option key={l.id} value={l.id}>{l.location_name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Group (For Group Loan)</label>
              <select
                value={form.groupId}
                onChange={(e) => setForm({ ...form, groupId: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="">No Group / Individual</option>
                {branchGroups.map((g) => <option key={g.id} value={g.id}>{g.group_name}</option>)}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Address Details *</label>
              <textarea
                required
                rows={2}
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                placeholder="Door no, street, village/area, pincode"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Customer Photo</label>
                <label className="flex flex-col items-center justify-center border border-dashed border-slate-300 rounded-lg p-2 cursor-pointer hover:bg-slate-50 h-[62px]">
                  {form.photoData ? (
                    <img src={form.photoData} alt="Preview" className="h-11 w-11 rounded-full object-cover" />
                  ) : (
                    <span className="text-[11px] text-slate-500 flex items-center gap-1"><Upload className="w-3.5 h-3.5" /> Photo</span>
                  )}
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => handleFileRead('photoData', e.target.files?.[0])} />
                </label>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">KYC Document</label>
                <label className="flex flex-col items-center justify-center border border-dashed border-slate-300 rounded-lg p-2 cursor-pointer hover:bg-slate-50 h-[62px]">
                  {form.kycDocData ? (
                    <span className="text-[11px] text-emerald-700 font-medium flex items-center gap-1"><UserCheck className="w-3.5 h-3.5" /> Uploaded</span>
                  ) : (
                    <span className="text-[11px] text-slate-500 flex items-center gap-1"><Upload className="w-3.5 h-3.5" /> KYC</span>
                  )}
                  <input type="file" accept="image/*,.pdf" className="hidden" onChange={(e) => handleFileRead('kycDocData', e.target.files?.[0])} />
                </label>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Left Thumb Print</label>
                <label className="flex flex-col items-center justify-center border border-dashed border-slate-300 rounded-lg p-2 cursor-pointer hover:bg-slate-50 h-[62px]">
                  {form.thumbData ? (
                    <img src={form.thumbData} alt="Thumb" className="h-11 w-11 rounded object-contain" />
                  ) : (
                    <span className="text-[11px] text-slate-500 flex items-center gap-1"><Upload className="w-3.5 h-3.5" /> Thumb</span>
                  )}
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => handleFileRead('thumbData', e.target.files?.[0])} />
                </label>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-sky-100 bg-sky-50/60 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"><MapPin className="w-3.5 h-3.5 text-sky-700" /> Customer Geo Location</span>
              <button type="button" onClick={captureCustomerLocation} className="text-xs font-semibold text-sky-700 hover:underline">Capture Current Location</button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input type="number" step="any" value={form.gpsLat} onChange={(e) => setForm({ ...form, gpsLat: e.target.value })} placeholder="Latitude" className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white" />
              <input type="number" step="any" value={form.gpsLng} onChange={(e) => setForm({ ...form, gpsLng: e.target.value })} placeholder="Longitude" className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white" />
              <input value={form.locationAddress} onChange={(e) => setForm({ ...form, locationAddress: e.target.value })} placeholder="Location / address (optional)" className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white" />
            </div>
            {form.gpsLat && form.gpsLng && <a className="inline-flex items-center gap-1 text-xs text-blue-700 hover:underline" target="_blank" rel="noreferrer" href={`https://maps.google.com/?q=${form.gpsLat},${form.gpsLng}`}><ExternalLink className="w-3 h-3" /> View on Map</a>}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
            <SignaturePad
              label="Customer Digital Signature"
              value={form.signatureData}
              onChange={(val) => setForm((prev) => ({ ...prev, signatureData: val }))}
              height={110}
            />
            <SignaturePad
              label="Nominee Digital Signature"
              value={form.nomineeSignatureData}
              onChange={(val) => setForm((prev) => ({ ...prev, nomineeSignatureData: val }))}
              height={110}
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-sm font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50">
              {saving ? 'Saving...' : editing ? 'Update Customer' : 'Save Customer'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Convert to Loan Modal */}
      <Modal
        open={Boolean(convertCustomer)}
        title="Convert Customer to Loan"
        subtitle={convertCustomer ? `Pre-fill ${convertCustomer.full_name} (${convertCustomer.customer_code}) into Loan Entry` : ''}
        onClose={() => setConvertCustomer(null)}
        maxWidth="max-w-md"
      >
        {convertCustomer && (
          <div className="space-y-4">
            <p className="text-sm text-slate-600">Select the loan category to open Loan Entry with this customer's KYC and branch details pre-filled:</p>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  const cust = convertCustomer;
                  setConvertCustomer(null);
                  onConvertToLoan?.(cust, 'GROUP');
                }}
                className="p-4 border border-slate-200 rounded-xl hover:border-indigo-500 hover:bg-indigo-50/50 text-left transition-all"
              >
                <div className="text-sm font-semibold text-slate-900">Group Loan</div>
                <div className="text-xs text-slate-500 mt-1">JLG / SHG group disbursement flow</div>
              </button>
              <button
                type="button"
                onClick={() => {
                  const cust = convertCustomer;
                  setConvertCustomer(null);
                  onConvertToLoan?.(cust, 'INDIVIDUAL');
                }}
                className="p-4 border border-slate-200 rounded-xl hover:border-indigo-500 hover:bg-indigo-50/50 text-left transition-all"
              >
                <div className="text-sm font-semibold text-slate-900">Individual Loan</div>
                <div className="text-xs text-slate-500 mt-1">Direct individual loan & EMI card</div>
              </button>
            </div>
          </div>
        )}
      </Modal>

      <PassbookModal
        open={Boolean(passbookCustomerId)}
        customerId={passbookCustomerId}
        onClose={() => setPassbookCustomerId(null)}
      />

      <BulkImportModal
        open={bulkImportOpen}
        mode="customer"
        branches={branches}
        locations={locations}
        onClose={() => setBulkImportOpen(false)}
        onImported={(res) => {
          setBanner({ type: 'success', message: `Imported ${res?.importedCount || 0} customer(s) successfully.` });
          load();
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Customer"
        message={`Are you sure you want to delete customer "${deleteTarget?.full_name}"?`}
        confirmLabel="Delete"
        danger
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
