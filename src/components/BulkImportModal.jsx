import React, { useEffect, useState } from 'react';
import { Upload, Download, CheckCircle2, AlertTriangle, FileSpreadsheet } from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { downloadBulkSampleTemplate, parseSpreadsheetFile } from '../utils/exportUtils.js';
import { cleanAadhaar, cleanMobile, isValidMobile, isValidPan } from '../utils/validators.js';
import { Modal, AlertBanner } from './UiPrimitives.jsx';

function validateCustomerRow(raw) {
  const fullName = String(raw.fullName || raw.full_name || raw['Full Name'] || raw.name || '').trim();
  const mobile = cleanMobile(raw.mobile || raw.Mobile || raw['Mobile Number'] || '');
  const address = String(raw.address || raw.Address || '').trim();
  const aadhaarDigits = cleanAadhaar(raw.aadhaarNo || raw.aadhaar_no || raw.Aadhaar || raw['Aadhaar No'] || '');
  const panNo = String(raw.panNo || raw.pan_no || raw.PAN || raw['PAN No'] || '').trim().toUpperCase();
  const nomineeMobile = cleanMobile(raw.nomineeMobile || raw.nominee_mobile || raw['Nominee Mobile'] || '');

  const errors = [];
  if (!fullName) errors.push('Full Name missing');
  if (!mobile || !isValidMobile(mobile)) errors.push('Mobile must be 10 digits (6-9)');
  if (!address) errors.push('Address missing');
  if (aadhaarDigits && !/^\d{12}$/.test(aadhaarDigits)) errors.push('Aadhaar must be 12 numeric digits');
  if (panNo && !isValidPan(panNo, true)) errors.push('PAN must match AAAAA9999A');
  if (nomineeMobile && !isValidMobile(nomineeMobile)) errors.push('Nominee mobile invalid');

  return {
    rowNumber: raw._rowNum,
    label: fullName || mobile || `Row ${raw._rowNum}`,
    sublabel: mobile ? `${mobile}${aadhaarDigits ? ` · Aadhaar ${aadhaarDigits}` : ''}` : 'No Mobile',
    errors,
    valid: errors.length === 0
  };
}

function validateGroupRow(raw) {
  const groupName = String(raw.groupName || raw.group_name || raw['Group Name'] || '').trim();
  const colType = String(raw.collectionType || raw.collection_type || raw['Collection Type'] || 'WEEKLY')
    .trim()
    .toUpperCase();
  const errors = [];
  if (!groupName) errors.push('Group Name missing');
  if (!['DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY'].includes(colType)) {
    errors.push(`Invalid frequency "${colType}"`);
  }
  return {
    rowNumber: raw._rowNum,
    label: groupName || `Row ${raw._rowNum}`,
    sublabel: `${colType} · ${raw.collectionDay || raw['Collection Day'] || 'Monday'}`,
    errors,
    valid: errors.length === 0
  };
}

export default function BulkImportModal({
  open,
  onClose,
  mode = 'customer',
  allowModeSwitch = false,
  branches = [],
  locations = [],
  defaultBranchId = '',
  defaultLocationId = '',
  onImported
}) {
  const [activeMode, setActiveMode] = useState(mode);
  const [branchId, setBranchId] = useState(defaultBranchId || '');
  const [locationId, setLocationId] = useState(defaultLocationId || '');
  const [fileName, setFileName] = useState('');
  const [rawRows, setRawRows] = useState([]);
  const [validated, setValidated] = useState([]);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!open) return;
    setActiveMode(mode);
    setBranchId(defaultBranchId || branches[0]?.id || '');
    setLocationId(defaultLocationId || locations[0]?.id || '');
    setFileName('');
    setRawRows([]);
    setValidated([]);
    setResult(null);
    setError('');
  }, [open, mode, defaultBranchId, defaultLocationId]);

  useEffect(() => {
    if (rawRows.length === 0) {
      setValidated([]);
      return;
    }
    const fn = activeMode === 'group' ? validateGroupRow : validateCustomerRow;
    setValidated(rawRows.map(fn));
  }, [rawRows, activeMode]);

  async function handleFileSelect(file) {
    if (!file) return;
    setError('');
    setResult(null);
    try {
      const parsed = await parseSpreadsheetFile(file);
      if (!parsed.rows || parsed.rows.length === 0) {
        setError('Uploaded sheet is empty or could not be parsed.');
        return;
      }
      setFileName(file.name);
      setRawRows(parsed.rows);
    } catch (err) {
      setError(`Could not parse spreadsheet: ${err.message}`);
    }
  }

  async function handleImport() {
    if (rawRows.length === 0) return;
    setImporting(true);
    setError('');
    setResult(null);
    try {
      const endpoint = activeMode === 'group' ? '/master/groups/bulk-import' : '/customers/bulk-import';
      const res = await apiFetch(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          rows: rawRows,
          defaultBranchId: branchId ? Number(branchId) : null,
          defaultLocationId: locationId ? Number(locationId) : null
        })
      });
      setResult(res);
      if (res.importedCount > 0) {
        onImported?.(res);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setImporting(false);
    }
  }

  const validCount = validated.filter((r) => r.valid).length;
  const errCount = validated.filter((r) => !r.valid).length;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={activeMode === 'group' ? 'Bulk Group Import (CSV / Excel)' : 'Bulk Customer KYC Import (CSV / Excel)'}
      subtitle="Download a sample template, upload CSV/XLSX rows, review validation checks, and import valid records."
      maxWidth="max-w-4xl"
    >
      <div className="space-y-4">
        {error && <AlertBanner message={error} onDismiss={() => setError('')} />}
        {result && (
          <AlertBanner
            type={result.importedCount > 0 ? 'success' : 'error'}
            message={`Bulk Import finished: ${result.importedCount} record(s) imported, ${result.skippedCount} skipped due to validation or duplicates.`}
            onDismiss={() => setResult(null)}
          />
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3.5">
          {allowModeSwitch && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Import Target</label>
              <select
                value={activeMode}
                onChange={(e) => {
                  setActiveMode(e.target.value);
                  setRawRows([]);
                  setFileName('');
                  setResult(null);
                }}
                className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
              >
                <option value="customer">Customers (KYC Master)</option>
                <option value="group">Groups (Group Master)</option>
              </select>
            </div>
          )}
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Default Branch (if blank in file)</label>
            <select
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
            >
              <option value="">Auto-detect / User Branch</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.branch_name} ({b.branch_code})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Default Location (if blank in file)</label>
            <select
              value={locationId}
              onChange={(e) => setLocationId(e.target.value)}
              className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
            >
              <option value="">First Available Location</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.location_name} ({l.location_code})
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Templates + File Picker */}
        <div className="flex flex-wrap items-center justify-between gap-3 border border-slate-200 rounded-xl p-3.5 bg-white">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => downloadBulkSampleTemplate(activeMode, 'csv')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
            >
              <Download className="w-3.5 h-3.5" /> Sample CSV
            </button>
            <button
              type="button"
              onClick={() => downloadBulkSampleTemplate(activeMode, 'xlsx')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" /> Sample Excel (.xlsx)
            </button>
          </div>

          <label className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl cursor-pointer shadow-xs">
            <Upload className="w-4 h-4" />
            <span>{fileName ? `Replace: ${fileName}` : 'Upload CSV / Excel File'}</span>
            <input
              type="file"
              accept=".csv,.xlsx,.xls"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFileSelect(f);
                e.target.value = '';
              }}
            />
          </label>
        </div>

        {/* Validation Preview Table */}
        {validated.length > 0 && (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                <div className="text-[10px] uppercase text-slate-500 font-semibold">Parsed Rows</div>
                <div className="text-lg font-bold font-mono-num text-slate-900">{validated.length}</div>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5">
                <div className="text-[10px] uppercase text-emerald-700 font-semibold">Valid &amp; Ready</div>
                <div className="text-lg font-bold font-mono-num text-emerald-800">{validCount}</div>
              </div>
              <div className="rounded-xl border border-rose-200 bg-rose-50/70 px-3.5 py-2.5">
                <div className="text-[10px] uppercase text-rose-700 font-semibold">Rows with Errors</div>
                <div className="text-lg font-bold font-mono-num text-rose-800">{errCount}</div>
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-hidden max-h-64 overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-100 text-slate-600 uppercase text-[10px] sticky top-0">
                  <tr>
                    <th className="py-2 px-3">Row</th>
                    <th className="py-2 px-3">Record</th>
                    <th className="py-2 px-3">Details</th>
                    <th className="py-2 px-3">Validation Check</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {validated.map((row) => (
                    <tr key={`imp-row-${row.rowNumber}`} className={row.valid ? 'bg-white' : 'bg-rose-50/40'}>
                      <td className="py-2 px-3 font-mono-num text-slate-500">#{row.rowNumber}</td>
                      <td className="py-2 px-3 font-semibold text-slate-900">{row.label}</td>
                      <td className="py-2 px-3 text-slate-600 font-mono-num">{row.sublabel}</td>
                      <td className="py-2 px-3">
                        {row.valid ? (
                          <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Valid
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-rose-700 font-medium">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>{row.errors.join('; ')}</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Server-side Errors after Import */}
        {result?.errors?.length > 0 && (
          <div className="border border-amber-200 bg-amber-50/70 rounded-xl p-3 space-y-1.5 max-h-40 overflow-y-auto text-xs">
            <div className="font-bold text-amber-900">Server-side Skipped Rows:</div>
            {result.errors.map((errItem) => (
              <div key={`srv-err-${errItem.rowNumber}`} className="text-amber-800">
                Row #{errItem.rowNumber} ({errItem.label}): {(errItem.errors || []).join('; ')}
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-xl hover:bg-slate-50"
          >
            Close
          </button>
          <button
            type="button"
            disabled={importing || rawRows.length === 0}
            onClick={handleImport}
            className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl disabled:opacity-50"
          >
            <Upload className="w-4 h-4" />
            {importing ? 'Importing...' : `Import Valid Rows (${validCount})`}
          </button>
        </div>
      </div>
    </Modal>
  );
}
