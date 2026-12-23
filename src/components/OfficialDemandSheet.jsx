import React, { useState } from 'react';
import { Printer, X, FileText } from 'lucide-react';
import { formatINR, round2 } from '../utils/finance.js';
import { normalizeDemandSheetDesign } from '../domain/settingsConfig.js';
import { printElements } from '../utils/printUtils.js';

const DENOMINATIONS = [
  { label: '₹500', key: '500' },
  { label: '₹200', key: '200' },
  { label: '₹100', key: '100' },
  { label: '₹50', key: '50' },
  { label: '₹20', key: '20' },
  { label: '₹10', key: '10' }
];

function CompanySealLogo({ logoData }) {
  if (logoData) {
    return (
      <img
        src={logoData}
        alt="Company Logo"
        referrerPolicy="no-referrer"
        className="w-12 h-12 rounded-lg object-contain border border-slate-300 bg-white p-0.5 shrink-0"
      />
    );
  }
  return (
    <div className="w-12 h-12 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0 border border-slate-800">
      <svg viewBox="0 0 64 64" className="w-8 h-8" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <path d="M10 24L32 11L54 24H10Z" fill="#FFFFFF" fillOpacity="0.2" stroke="#FFFFFF" strokeWidth="2.4" strokeLinejoin="round" />
        <rect x="14" y="24" width="36" height="24" rx="4" fill="#FFFFFF" fillOpacity="0.12" stroke="#FFFFFF" strokeWidth="2.2" />
        <rect x="10" y="48" width="44" height="5" rx="2.5" fill="#FFFFFF" />
        <circle cx="32" cy="36" r="9" fill="#1E293B" stroke="#FFFFFF" strokeWidth="2" />
        <path
          d="M28.5 31.5H35.5M28.5 34.5H35.5M32.8 31.5C34 31.5 34.6 32.3 34.6 33.1C34.6 34.3 33.5 35.1 31.8 35.1H28.8L34.2 41"
          stroke="#FFFFFF"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

export function OfficialDemandSheetDocument({
  groups = [],
  company = {},
  design = null,
  fromDate = '',
  toDate = '',
  nextCollectionDate = '',
  collectionDay = ''
}) {
  const cfg = normalizeDemandSheetDesign(design);
  const isLandscape = cfg.orientation === 'landscape';
  const today = new Date().toISOString().slice(0, 10);
  const demandPeriod = nextCollectionDate
    ? nextCollectionDate
    : fromDate && toDate
    ? (fromDate === toDate ? fromDate : `${fromDate} to ${toDate}`)
    : (fromDate || toDate || today);
  const regLabel = [
    company.registrationNo ? `Reg No: ${company.registrationNo}` : '',
    (company.gstNo || company.gstin) ? `GSTIN: ${company.gstNo || company.gstin}` : ''
  ].filter(Boolean).join(' · ');

  if (!groups || groups.length === 0) {
    return (
      <div className={`a4-print-sheet bg-white border border-slate-300 w-full ${isLandscape ? 'max-w-[297mm]' : 'max-w-[210mm]'} p-8 text-center text-sm text-slate-500`}>
        No group demand records match the selected filters.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <style media="print">{`@page { size: A4 ${cfg.orientation}; margin: ${cfg.pageMarginMm}mm; }`}</style>
      {groups.map((grp, gIdx) => {
        const members = grp.members || [];
        const sumPrincipal = round2(members.reduce((s, m) => s + Number(m.principal_demand || 0), 0));
        const sumInterest = round2(members.reduce((s, m) => s + Number(m.interest_demand || 0), 0));
        const sumSavings = round2(members.reduce((s, m) => s + Number(m.savings_demand || 0), 0));
        const sumArrears = round2(members.reduce((s, m) => s + Number(m.arrears_due || 0), 0));
        const sumPenalty = round2(members.reduce((s, m) => s + Number(m.penalty_demand || 0), 0));
        const sumDemand = round2(members.reduce((s, m) => s + Number(m.total_demand || 0), 0));

        return (
          <div
            key={`official-demand-${grp.group_id ?? grp.group_code ?? gIdx}`}
            className={`a4-print-sheet ${isLandscape ? 'a4-landscape' : ''} a4-demand-page bg-white border border-slate-400 shadow-sm w-full ${isLandscape ? 'max-w-[297mm]' : 'max-w-[210mm]'} mx-auto p-4 sm:p-5 text-slate-900 text-[11px] space-y-3`}
          >
            {/* 1. TOP COMPANY & BRANCH HEADER */}
            <div className="border-b-2 border-slate-900 pb-3 flex items-start justify-between gap-4">
              {cfg.showCompanyHeader ? (
                <div className="flex items-start gap-3">
                  <CompanySealLogo logoData={company.logoData || company.logoUrl} />
                  <div className="space-y-0.5">
                    <div className="text-base font-extrabold tracking-tight text-slate-900 uppercase">
                      {company.companyName || 'Micro360 Micro Finance Services'}
                    </div>
                    <div className="text-[11px] font-bold text-slate-800">
                      Branch: {grp.branch_name || '-'} ({grp.branch_code || '-'})
                    </div>
                    {cfg.showBranchAddress && (
                      <>
                        <div className="text-[10px] text-slate-600">
                          {grp.branch_address || company.address || 'Head Office · Microfinance Division'}
                        </div>
                        <div className="text-[10px] text-slate-600 font-mono-num">
                          Ph: {grp.branch_contact || company.phone || '-'} · Email: {company.email || '-'}
                        </div>
                      </>
                    )}
                    {cfg.showGstReg && regLabel && (
                      <div className="text-[10px] font-semibold text-slate-700 font-mono-num">
                        {regLabel}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="text-[11px] font-bold text-slate-800">
                  Branch: {grp.branch_name || '-'} ({grp.branch_code || '-'})
                </div>
              )}

              <div className="text-right shrink-0 space-y-1">
                <div className="border border-slate-900 bg-slate-900 text-white px-2.5 py-1 text-[10px] font-extrabold tracking-wider uppercase">
                  {cfg.sheetTitle || 'Center Collection & Demand Sheet'}
                </div>
                <div className="text-[10px] font-mono-num text-slate-700">
                  Demand Date: <span className="font-bold text-slate-900">{demandPeriod}</span>
                </div>
                <div className="text-[10px] font-mono-num text-slate-700">
                  Next Coll. Date: <span className="font-bold text-slate-900">{nextCollectionDate || grp.next_collection_date || demandPeriod}</span>
                </div>
                <div className="text-[10px] font-mono-num text-slate-600">
                  Generated: {today}
                </div>
              </div>
            </div>

            {/* CENTER / GROUP / ASSIGNED STAFF METADATA STRIP */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 border border-slate-300 bg-slate-50/70 p-2.5 text-[10px]">
              <div>
                <div className="uppercase tracking-wider text-slate-500 font-semibold">Group ID &amp; Name</div>
                <div className="font-bold text-slate-900 text-[11px] mt-0.5">
                  <span className="font-mono-num">{grp.group_code}</span> — {grp.group_name}
                </div>
              </div>
              <div>
                <div className="uppercase tracking-wider text-slate-500 font-semibold">Center / Location</div>
                <div className="font-bold text-slate-900 text-[11px] mt-0.5">
                  {grp.location_name || grp.branch_name || '-'}
                </div>
              </div>
              <div>
                <div className="uppercase tracking-wider text-slate-500 font-semibold">Collection Schedule &amp; Day</div>
                <div className="font-bold text-slate-900 text-[11px] mt-0.5">
                  {grp.collection_type || '-'} · {grp.collection_day || collectionDay || '-'}
                </div>
              </div>
              <div>
                <div className="uppercase tracking-wider text-slate-500 font-semibold">Collection Staff Name &amp; ID</div>
                <div className="font-bold text-slate-900 text-[11px] mt-0.5">
                  {grp.staff_name || '-'} {grp.staff_code ? <span className="font-mono-num text-slate-700">({grp.staff_code})</span> : ''}
                </div>
              </div>
            </div>

            {/* 2. CUSTOMER & LOAN DETAILS TABLE */}
            <div className="border border-slate-400 overflow-x-auto print:overflow-visible">
              <table className="w-full border-collapse text-[9.5px] print:text-[8.5px]">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-400 text-slate-800 uppercase tracking-tight">
                    <th className="py-1 px-1 border-r border-slate-300 text-center w-6">S.No</th>
                    <th className="py-1 px-1 border-r border-slate-300 text-left">Cust ID</th>
                    <th className="py-1 px-1 border-r border-slate-300 text-left">Member Name</th>
                    <th className="py-1 px-1 border-r border-slate-300 text-left">Loan ID</th>
                    <th className="py-1 px-1 border-r border-slate-300 text-center">Inst</th>
                    <th className="py-1 px-1 border-r border-slate-300 text-right">Prin Due</th>
                    <th className="py-1 px-1 border-r border-slate-300 text-right">Int Due</th>
                    <th className="py-1 px-1 border-r border-slate-300 text-right">Savings</th>
                    <th className="py-1 px-1 border-r border-slate-300 text-right">Arrears</th>
                    <th className="py-1 px-1 border-r border-slate-300 text-right">Penalty</th>
                    <th className="py-1 px-1 border-r border-slate-300 text-right">Total Due</th>
                    <th className="py-1 px-1 border-r border-slate-300 text-center w-16">Collected</th>
                    <th className="py-1 px-1 text-center w-16">Sign</th>
                  </tr>
                </thead>
                <tbody>
                  {members.length === 0 ? (
                    <tr>
                      <td colSpan={13} className="py-5 text-center text-slate-500">
                        No active member loan installments due for this group in the selected window.
                      </td>
                    </tr>
                  ) : (
                    members.map((m, idx) => (
                      <tr key={`sheet-row-${grp.group_id}-${m.loan_id}-${idx}`} className="border-b border-slate-300">
                        <td className="py-2 px-1.5 border-r border-slate-300 text-center font-mono-num">{idx + 1}</td>
                        <td className="py-2 px-1.5 border-r border-slate-300 font-mono-num font-semibold">{m.customer_code}</td>
                        <td className="py-2 px-1.5 border-r border-slate-300 font-semibold text-slate-900">{m.customer_name}</td>
                        <td className="py-2 px-1.5 border-r border-slate-300 font-mono-num font-semibold">{m.loan_no}</td>
                        <td className="py-2 px-1.5 border-r border-slate-300 text-center font-mono-num">
                          {m.inst_no || m.installments_count || '-'}
                        </td>
                        <td className="py-2 px-1.5 border-r border-slate-300 text-right font-mono-num">{formatINR(m.principal_demand)}</td>
                        <td className="py-2 px-1.5 border-r border-slate-300 text-right font-mono-num">{formatINR(m.interest_demand)}</td>
                        <td className="py-2 px-1.5 border-r border-slate-300 text-right font-mono-num">{formatINR(m.savings_demand)}</td>
                        <td className="py-2 px-1.5 border-r border-slate-300 text-right font-mono-num">{formatINR(m.arrears_due || 0)}</td>
                        <td className="py-2 px-1.5 border-r border-slate-300 text-right font-mono-num text-amber-700">{formatINR(m.penalty_demand || 0)}</td>
                        <td className="py-2 px-1.5 border-r border-slate-300 text-right font-mono-num font-bold text-slate-900">
                          {formatINR(m.total_demand)}
                        </td>
                        <td className="py-2 px-1.5 border-r border-slate-300 align-bottom">
                          <div className="border-b border-slate-500 h-4 w-full" />
                        </td>
                        <td className="py-2 px-1.5 align-bottom">
                          <div className="border-b border-slate-400 h-4 w-full" />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-100 border-t-2 border-slate-800 font-bold text-slate-900">
                    <td colSpan={5} className="py-2 px-2 border-r border-slate-300 text-right uppercase text-[10px]">
                      Group Summary Totals ({members.length} Member{members.length === 1 ? '' : 's'})
                    </td>
                    <td className="py-2 px-1.5 border-r border-slate-300 text-right font-mono-num">{formatINR(sumPrincipal)}</td>
                    <td className="py-2 px-1.5 border-r border-slate-300 text-right font-mono-num">{formatINR(sumInterest)}</td>
                    <td className="py-2 px-1.5 border-r border-slate-300 text-right font-mono-num">{formatINR(sumSavings)}</td>
                    <td className="py-2 px-1.5 border-r border-slate-300 text-right font-mono-num">{formatINR(sumArrears)}</td>
                    <td className="py-2 px-1.5 border-r border-slate-300 text-right font-mono-num text-amber-700">{formatINR(sumPenalty)}</td>
                    <td className="py-2 px-1.5 border-r border-slate-300 text-right font-mono-num">{formatINR(sumDemand)}</td>
                    <td className="py-2 px-1.5 border-r border-slate-300 text-right font-mono-num">
                      ₹ ________
                    </td>
                    <td className="py-2 px-1.5" />
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* 3. CASH DENOMINATION COUNTER TABLE */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-stretch">
              {cfg.showDenominationTable && (
                <div className="sm:col-span-7 border border-slate-400">
                  <div className="bg-slate-100 border-b border-slate-400 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-800">
                    Cash Denomination Counter (Center Collection Verification)
                  </div>
                  <table className="w-full border-collapse text-[10px] font-mono-num">
                    <tbody>
                      {DENOMINATIONS.map((d) => (
                        <tr key={d.key} className="border-b border-slate-300">
                          <td className="py-1 px-2.5 font-bold text-slate-900 w-20 border-r border-slate-200">{d.label}</td>
                          <td className="py-1 px-2 text-slate-600 w-28 border-r border-slate-200">
                            x ________
                          </td>
                          <td className="py-1 px-2 text-right text-slate-700">
                            = ₹ ______________
                          </td>
                        </tr>
                      ))}
                      <tr className="border-b border-slate-300">
                        <td className="py-1 px-2.5 font-bold text-slate-900 border-r border-slate-200">Coins</td>
                        <td className="py-1 px-2 text-slate-500 border-r border-slate-200">—</td>
                        <td className="py-1 px-2 text-right text-slate-700">
                          = ₹ ______________
                        </td>
                      </tr>
                      <tr className="bg-slate-100 font-bold text-slate-900">
                        <td colSpan={2} className="py-1.5 px-2.5 uppercase text-[10px] font-sans border-r border-slate-300">
                          Total Collected Cash
                        </td>
                        <td className="py-1.5 px-2 text-right font-mono-num text-[11px]">
                          = ₹ ______________
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}

              <div className={`${cfg.showDenominationTable ? 'sm:col-span-5' : 'sm:col-span-12'} border border-slate-400 p-2.5 flex flex-col justify-between bg-slate-50/50 text-[10px]`}>
                <div className="space-y-1.5">
                  <div className="font-bold uppercase tracking-wider text-slate-800 border-b border-slate-300 pb-1">
                    Field Collection Summary Notes
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Total Group Demand:</span>
                    <span className="font-mono-num font-bold text-slate-900">{formatINR(sumDemand)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Recorded System Paid:</span>
                    <span className="font-mono-num font-semibold text-slate-800">{formatINR(grp.total_collected || 0)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">System Balance Due:</span>
                    <span className="font-mono-num font-semibold text-slate-900">{formatINR(grp.balance_due || 0)}</span>
                  </div>
                </div>
                <div className="pt-3 space-y-2">
                  <div className="text-slate-600">UPI / Bank Ref (if any): _______________________</div>
                  <div className="text-slate-600">Center Remarks: _______________________________</div>
                </div>
              </div>
            </div>

            {/* 4. SIGNATURE FOOTER BLOCK */}
            {(cfg.showGroupLeaderSign || cfg.showCollectionStaffSign || cfg.showManagerSign) && (
              <div className="grid grid-cols-3 gap-4 pt-6 border-t border-slate-300 text-[10px] text-slate-800">
                {cfg.showGroupLeaderSign ? (
                  <div className="text-center space-y-1">
                    <div className="h-9 border-b border-slate-500 mx-2" />
                    <div className="font-bold uppercase tracking-wide">Group Leader Signature</div>
                    <div className="text-slate-600 font-mono-num">Date: ____ / ____ / 20____</div>
                  </div>
                ) : <div />}
                {cfg.showCollectionStaffSign ? (
                  <div className="text-center space-y-1">
                    <div className="h-9 border-b border-slate-500 mx-2" />
                    <div className="font-bold uppercase tracking-wide">Collection Staff Signature</div>
                    <div className="text-slate-600 font-mono-num">
                      {grp.staff_code ? `${grp.staff_code} · ` : ''}Date: ____ / ____ / 20____
                    </div>
                  </div>
                ) : <div />}
                {cfg.showManagerSign ? (
                  <div className="text-center space-y-1">
                    <div className="h-9 border-b border-slate-500 mx-2" />
                    <div className="font-bold uppercase tracking-wide">Manager Signature</div>
                    <div className="text-slate-600 font-mono-num">Date: ____ / ____ / 20____</div>
                  </div>
                ) : <div />}
              </div>
            )}
            {cfg.footerNote && (
              <div className="pt-1.5 border-t border-slate-200 text-center text-[9.5px] text-slate-600">
                {cfg.footerNote}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default function OfficialDemandSheetModal({
  open,
  onClose,
  groups = [],
  initialGroupId = '',
  company = {},
  design = null,
  fromDate = '',
  toDate = '',
  nextCollectionDate = '',
  collectionDay = ''
}) {
  const [selectedGroupId, setSelectedGroupId] = useState(initialGroupId ? String(initialGroupId) : '');

  if (!open) return null;

  const activeGroupId = selectedGroupId || (initialGroupId ? String(initialGroupId) : '');
  const filteredGroups = activeGroupId
    ? groups.filter((g) => String(g.group_id) === String(activeGroupId))
    : groups;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs overflow-y-auto p-3 sm:p-6 a4-print-backdrop">
      <div className="max-w-5xl mx-auto bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden a4-print-shell">
        {/* Preview Modal Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center">
              <FileText className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Official Company Demand Sheet (A4 Print)</h2>
              <p className="text-xs text-slate-500">
                Center collection document with Denomination Counter &amp; 3-Tier Signatures ({filteredGroups.length} group sheet{filteredGroups.length === 1 ? '' : 's'})
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={activeGroupId}
              onChange={(e) => setSelectedGroupId(e.target.value)}
              className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-xl bg-white"
            >
              <option value="">All Filtered Groups ({groups.length})</option>
              {groups.map((g) => (
                <option key={g.group_id} value={String(g.group_id)}>
                  {g.group_code} — {g.group_name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => printElements(document.querySelectorAll('.a4-demand-page'), { pageSize: 'A4 landscape', title: 'Official Demand Sheet' })}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-xs"
            >
              <Printer className="w-4 h-4" /> Print A4 Demand Sheet
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Demand Sheet Preview"
              className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-xl"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable A4 Sheet(s) */}
        <div className="p-4 sm:p-6 bg-slate-100/70 print:p-0 print:bg-white">
          <OfficialDemandSheetDocument
            groups={filteredGroups}
            company={company}
            design={design}
            fromDate={fromDate}
            toDate={toDate}
            nextCollectionDate={nextCollectionDate}
            collectionDay={collectionDay}
          />
        </div>
      </div>
    </div>
  );
}
