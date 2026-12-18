import React, { useEffect, useMemo, useState } from 'react';
import { Upload, Download, CheckCircle2, AlertTriangle, FileSpreadsheet } from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { formatINR, round2 } from '../domain/loanMath.js';
import { validateAndPreviewLoanImportRow } from '../domain/loanImport.js';
import { downloadLoanImportTemplate, parseSpreadsheetFile } from '../utils/exportUtils.js';
import { Modal, AlertBanner } from './UiPrimitives.jsx';

export default function LoanBulkImportModal({
  open,
  onClose,
  loanCategory = 'INDIVIDUAL',
  branches = [],
  locations = [],
  groups = [],
  schemes = [],
  customers = [],
  onImported
}) {
  const isGroup = String(loanCategory || 'INDIVIDUAL').toUpperCase() === 'GROUP';
  const [branchId, setBranchId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [groupId, setGroupId] = useState('');
  const [schemeId, setSchemeId] = useState('');
  const [fileName, setFileName] = useState('');
  const [rawRows, setRawRows] = useState([]);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  const grtReadyGroups = useMemo(
    () => groups.filter((g) => String(g.grt_stage || '').toUpperCase() === 'GRT_DONE'),
    [groups]
  );

  const filteredSchemes = useMemo(
    () => schemes.filter((s) => !s.loan_type || s.loan_type === (isGroup ? 'GROUP' : 'INDIVIDUAL')),
    [schemes, isGroup]
  );

  useEffect(() => {
    if (!open) return;
    setBranchId(branches[0]?.id ? String(branches[0].id) : '');
    setLocationId(locations[0]?.id ? String(locations[0].id) : '');
    setGroupId(isGroup && grtReadyGroups[0]?.id ? String(grtReadyGroups[0].id) : '');
    setSchemeId(filteredSchemes[0]?.id ? String(filteredSchemes[0].id) : '');
    setFileName('');
    setRawRows([]);
    setResult(null);
    setError('');
  }, [open, loanCategory]);

  const validated = useMemo(() => {
    if (rawRows.length === 0) return [];
    return rawRows.map((raw) =>
      validateAndPreviewLoanImportRow(raw, {
        loanCategory,
        schemes,
        groups,
        customers,
        defaultGroupId: groupId,
        defaultSchemeId: schemeId
      })
    );
  }, [rawRows, loanCategory, schemes, groups, customers, groupId, schemeId]);

  const validItems = validated.filter((r) => r.valid);
  const invalidCount = validated.length - validItems.length;

  const totals = useMemo(() => {
    return validItems.reduce(
      (acc, r) => ({
        principal: round2(acc.principal + Number(r.principal || 0)),
        totalDue: round2(acc.totalDue + Number(r.totalDue || 0)),
        paidDue: round2(acc.paidDue + Number(r.paidDue || 0)),
        nonPaidDue: round2(acc.nonPaidDue + Number(r.nonPaidDue || 0))
      }),
      { principal: 0, totalDue: 0, paidDue: 0, nonPaidDue: 0 }
    );
  }, [validItems]);

  async function handleFileSelect(file) {
    if (!file) return;
    setError('');
    setResult(null);
    try {
      const parsed = await parseSpreadsheetFile(file);
      if (!parsed.rows || parsed.rows.length === 0) {
        setError('Uploaded spreadsheet is empty or could not be parsed.');
        return;
      }
      setFileName(file.name);
      setRawRows(parsed.rows);
    } catch (err) {
      setError(`Could not parse spreadsheet: ${err.message}`);
    }
  }

  async function handleImport() {
    if (validItems.length === 0) return;
    setImporting(true);
    setError('');
    setResult(null);
    try {
      const validRawRows = rawRows.filter((_, idx) => validated[idx]?.valid);
      const res = await apiFetch('/loans/bulk-import', {
        method: 'POST',
        body: JSON.stringify({
          loanCategory,
          defaultBranchId: branchId ? Number(branchId) : null,
          defaultLocationId: locationId ? Number(locationId) : null,
          defaultGroupId: isGroup && groupId ? Number(groupId) : null,
          defaultSchemeId: schemeId ? Number(schemeId) : null,
          rows: validRawRows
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

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Bulk ${isGroup ? 'Group Loan' : 'Individual Loan'} Import`}
      subtitle="Upload CSV/Excel to preview Scheme-based Total Due, Paid Due & Non-Paid Due before importing into active loans."
      maxWidth="max-w-5xl"
    >
      <div className="space-y-4 text-xs">
        <AlertBanner type="error" message={error} onDismiss={() => setError('')} />

        {result && (
          <div className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-900 space-y-1.5">
            <div className="font-bold flex items-center gap-1.5 text-sm">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              Imported {result.importedCount} {isGroup ? 'Group' : 'Individual'} loan(s)
              {result.skippedCount > 0 ? ` (${result.skippedCount} skipped)` : ''}
            </div>
            {Array.isArray(result.errors) && result.errors.length > 0 && (
              <div className="max-h-24 overflow-y-auto text-[11px] text-rose-700 space-y-0.5 pt-1">
                {result.errors.map((e, i) => (
                  <div key={i}>Row {e.rowNumber}: {e.message}</div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Default Branch</label>
            <select
              value={branchId}
              onChange={(e) => setBranchId(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg"
            >
              <option value="">Auto from Row</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.branch_name}</option>)}
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Default Location</label>
            <select
              value={locationId}
              onChange={(e) => setLocationId(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg"
            >
              <option value="">Auto from Row</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.location_name} ({l.location_code})</option>)}
            </select>
          </div>
          {isGroup && (
            <div>
              <label className="block font-medium text-slate-700 mb-1">Default Group (GRT Done)</label>
              <select
                value={groupId}
                onChange={(e) => setGroupId(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg"
              >
                <option value="">From Sheet Column</option>
                {grtReadyGroups.map((g) => (
                  <option key={g.id} value={g.id}>{g.group_code} · {g.group_name}</option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="block font-medium text-slate-700 mb-1">Default Loan Scheme</label>
            <select
              value={schemeId}
              onChange={(e) => setSchemeId(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg"
            >
              <option value="">{isGroup ? 'Select Group Scheme' : 'From Sheet / Custom'}</option>
              {filteredSchemes.map((s) => (
                <option key={s.id} value={s.id}>{s.scheme_code} · {s.scheme_name}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => downloadLoanImportTemplate(loanCategory, 'csv')}
              className="inline-flex items-center gap-1.5 px-3 py-2 font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100"
            >
              <Download className="w-3.5 h-3.5" /> Sample CSV Template
            </button>
            <button
              type="button"
              onClick={() => downloadLoanImportTemplate(loanCategory, 'xlsx')}
              className="inline-flex items-center gap-1.5 px-3 py-2 font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" /> Sample Excel (.xlsx)
            </button>
          </div>

          <label className="inline-flex items-center gap-1.5 px-4 py-2 font-semibold text-white bg-indigo-600 rounded-lg cursor-pointer hover:bg-indigo-700 shadow-xs">
            <Upload className="w-3.5 h-3.5" />
            <span>{fileName ? `Replace File (${fileName})` : 'Upload CSV / Excel'}</span>
            <input
              type="file"
              accept=".csv,.xlsx,.xls"
              onChange={(e) => {
                handleFileSelect(e.target.files?.[0]);
                e.target.value = '';
              }}
              className="hidden"
            />
          </label>
        </div>

        {validated.length > 0 && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50">
                <div className="text-[11px] text-slate-500">Valid / Invalid</div>
                <div className="font-mono-num font-bold text-sm text-slate-900">
                  <span className="text-emerald-700">{validItems.length}</span>
                  {' / '}
                  <span className={invalidCount > 0 ? 'text-rose-600' : 'text-slate-400'}>{invalidCount}</span>
                </div>
              </div>
              <div className="p-2.5 rounded-xl border border-indigo-200 bg-indigo-50/70">
                <div className="text-[11px] text-indigo-700 font-medium">Total Principal</div>
                <div className="font-mono-num font-bold text-sm text-indigo-950">{formatINR(totals.principal)}</div>
              </div>
              <div className="p-2.5 rounded-xl border border-blue-200 bg-blue-50/70">
                <div className="text-[11px] text-blue-700 font-medium">Scheme Total Due</div>
                <div className="font-mono-num font-bold text-sm text-blue-950">{formatINR(totals.totalDue)}</div>
              </div>
              <div className="p-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70">
                <div className="text-[11px] text-emerald-700 font-medium">Paid Due</div>
                <div className="font-mono-num font-bold text-sm text-emerald-950">{formatINR(totals.paidDue)}</div>
              </div>
              <div className="p-2.5 rounded-xl border border-amber-200 bg-amber-50/70">
                <div className="text-[11px] text-amber-800 font-medium">Non-Paid Due</div>
                <div className="font-mono-num font-bold text-sm text-amber-950">{formatINR(totals.nonPaidDue)}</div>
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="max-h-64 overflow-y-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-50 sticky top-0 border-b border-slate-200 text-slate-500 uppercase">
                    <tr>
                      <th className="py-2 px-2.5">Row</th>
                      <th className="py-2 px-2.5">Customer {isGroup ? '/ Group' : ''}</th>
                      <th className="py-2 px-2.5">Scheme &amp; Terms</th>
                      <th className="py-2 px-2.5 text-right">Principal</th>
                      <th className="py-2 px-2.5 text-right">Total Due</th>
                      <th className="py-2 px-2.5 text-right">Paid Due</th>
                      <th className="py-2 px-2.5 text-right">Non-Paid Due</th>
                      <th className="py-2 px-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {validated.map((r) => (
                      <tr key={r.rowNumber} className={r.valid ? 'hover:bg-slate-50' : 'bg-rose-50/50'}>
                        <td className="py-2 px-2.5 font-mono-num text-slate-500">{r.rowNumber}</td>
                        <td className="py-2 px-2.5">
                          <div className="font-semibold text-slate-900">{r.customerName}</div>
                          <div className="text-[10px] text-slate-500 font-mono-num">
                            {r.customerCode || r.mobile}
                            {r.groupLabel ? ` · ${r.groupLabel}` : ''}
                          </div>
                        </td>
                        <td className="py-2 px-2.5">
                          <div className="font-medium text-slate-800">{r.schemeLabel}</div>
                          <div className="text-[10px] text-slate-500 font-mono-num">
                            {r.tenure} × {r.frequency} @ {r.interestRate}%
                          </div>
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono-num font-semibold text-slate-900">{formatINR(r.principal)}</td>
                        <td className="py-2 px-2.5 text-right font-mono-num font-bold text-blue-800">{formatINR(r.totalDue)}</td>
                        <td className="py-2 px-2.5 text-right font-mono-num font-bold text-emerald-700">{formatINR(r.paidDue)}</td>
                        <td className="py-2 px-2.5 text-right font-mono-num font-bold text-rose-600">{formatINR(r.nonPaidDue)}</td>
                        <td className="py-2 px-2.5">
                          {r.valid ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold">
                              <CheckCircle2 className="w-3 h-3" /> Valid
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-rose-700 font-medium">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              <span>{r.errors.join(' · ')}</span>
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
          <button type="button" onClick={onClose} className="px-4 py-2 border border-slate-200 rounded-lg text-slate-700">
            Close
          </button>
          <button
            type="button"
            disabled={importing || validItems.length === 0}
            onClick={handleImport}
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 text-white font-semibold rounded-lg hover:bg-indigo-700 disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5" />
            {importing ? 'Importing Loans...' : `Import ${validItems.length} Valid Loan(s)`}
          </button>
        </div>
      </div>
    </Modal>
  );
}
