import React, { useEffect, useState } from 'react';
import { Printer, FileDown, X, BookOpen, User, Users, CalendarDays, RefreshCw } from 'lucide-react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { apiFetch } from '../utils/api.js';
import { formatINR } from '../domain/loanMath.js';
import { buildPassbookLedger, summarizePassbookTotals } from '../domain/ledgerEngine.js';
import { printElement } from '../utils/printUtils.js';
import { AlertBanner, StatusBadge } from './UiPrimitives.jsx';

function pdfCurrency(val) {
  return `INR ${Number(val || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function PassbookModal({ open, onClose, loanId = null, customerId = null }) {
  const [loading, setLoading] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [error, setError] = useState('');
  const [company, setCompany] = useState({});
  const [loansList, setLoansList] = useState([]);
  const [selectedLoanId, setSelectedLoanId] = useState(loanId ? String(loanId) : '');
  const [passbook, setPassbook] = useState(null);
  const [viewTab, setViewTab] = useState('ledger');

  useEffect(() => {
    if (!open) return;
    setSelectedLoanId(loanId ? String(loanId) : '');
    setViewTab('ledger');
  }, [open, loanId, customerId]);

  useEffect(() => {
    if (!open) return;
    if (!loanId && !customerId) return;
    let active = true;
    async function loadPassbook() {
      setLoading(true);
      setError('');
      try {
        if (loanId && !customerId) {
          const res = await apiFetch(`/loans/${loanId}/passbook`);
          if (!active) return;
          setCompany(res.company || {});
          setLoansList(res.loan ? [res.loan] : []);
          setPassbook(res);
        } else if (customerId) {
          const qs = selectedLoanId ? `?loanId=${encodeURIComponent(selectedLoanId)}` : '';
          const res = await apiFetch(`/customers/${customerId}/passbook${qs}`);
          if (!active) return;
          setCompany(res.company || {});
          setLoansList(res.loans || []);
          setPassbook(res.passbook || null);
          if (!selectedLoanId && res.passbook?.loan?.id) {
            setSelectedLoanId(String(res.passbook.loan.id));
          }
        }
      } catch (err) {
        if (active) setError(err.message);
      } finally {
        if (active) setLoading(false);
      }
    }
    loadPassbook();
    return () => {
      active = false;
    };
  }, [open, loanId, customerId, selectedLoanId, refreshTick]);

  if (!open) return null;

  const loan = passbook?.loan || null;
  const installments = passbook?.installments || [];
  const ledger = buildPassbookLedger({
    loan,
    ledger: passbook?.ledger || [],
    installments
  });
  const totals = summarizePassbookTotals(ledger, loan);

  const isMonthlyFlat = String(loan?.interest_basis || '').toUpperCase() === 'MONTHLY';
  const schemeDisplay = isMonthlyFlat
    ? 'Monthly Interest (Flat)'
    : `${loan?.scheme_name || 'Standard Scheme'} · ${loan?.installment_frequency || 'WEEKLY'}`;
  const rateDisplay = isMonthlyFlat
    ? `${Number(loan?.monthly_interest_rate || 0)}% / month (Flat on Sanctioned Principal)`
    : `${Number(loan?.interest_rate || 0)}% p.a. (${loan?.interest_type || 'FLAT'})`;

  function handleDownloadPdf() {
    if (!loan) return;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text(company.companyName || 'Micro360 Micro Finance Services', 14, 15);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(
      `Branch: ${loan.branch_name || '-'} ${company.phone ? `· Tel: ${company.phone}` : ''}`,
      14,
      20
    );
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('CUSTOMER PASSBOOK / REPAYMENT CARD', 14, 28);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    const metaLines = [
      `Customer: ${loan.customer_name} (${loan.customer_code})   |   Mobile: ${loan.customer_mobile || '-'}`,
      `Loan A/C: ${loan.loan_no}   |   Category: ${loan.loan_category}${loan.group_name ? ` (${loan.group_name})` : ''}`,
      `Scheme / Collection Type: ${schemeDisplay}   |   Interest: ${rateDisplay}`,
      `Sanctioned Principal: ${pdfCurrency(loan.principal_amount)}   |   Remaining Principal: ${pdfCurrency(loan.outstanding_principal)}   |   Loan / First Due: ${loan.loan_date} / ${loan.first_due_date || '-'}`
    ];
    let y = 34;
    metaLines.forEach((line) => {
      doc.text(line, 14, y);
      y += 4.8;
    });

    autoTable(doc, {
      startY: y + 2,
      head: [[
        'Inst / Date',
        'Receipt No',
        'Principal Paid',
        'Interest Paid',
        'Part-Principal',
        'Savings',
        'Total Paid',
        'Remaining Bal'
      ]],
      body: ledger.length > 0
        ? ledger.map((r) => [
            `${r.is_settlement ? 'CLOSE' : `#${r.due_installment_no || '-'}`} · ${r.collection_date}`,
            r.receipt_no,
            pdfCurrency(r.principal_paid),
            pdfCurrency(r.interest_paid),
            pdfCurrency(r.part_principal_paid),
            pdfCurrency(r.savings_paid),
            pdfCurrency(r.total_paid),
            pdfCurrency(r.remaining_principal_balance)
          ])
        : [['—', 'No repayments recorded yet', '-', '-', '-', '-', '-', pdfCurrency(loan.outstanding_principal)]],
      styles: { fontSize: 7.5, cellPadding: 2 },
      headStyles: { fillColor: [37, 99, 235] }
    });

    doc.save(`Passbook-${loan.loan_no}.pdf`);
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-start justify-center p-3 sm:p-6 overflow-y-auto a4-print-backdrop">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-[228mm] overflow-hidden a4-print-shell my-2">
        {/* Top Action Bar */}
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <BookOpen className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">Customer Passbook &amp; Repayment Card</h3>
              <p className="text-xs text-slate-500">
                {loan ? `Loan #${loan.loan_no} · ${loan.customer_name}` : 'Structured printable A4 / passbook repayment ledger'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {loansList.length > 1 && (
              <select
                value={selectedLoanId}
                onChange={(e) => setSelectedLoanId(e.target.value)}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-xl text-slate-800"
              >
                {loansList.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.loan_no} · {formatINR(l.principal_amount)} ({l.loan_status || l.status})
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => setRefreshTick((n) => n + 1)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-xl hover:bg-slate-100"
              title="Refresh Passbook Ledger"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => setViewTab(viewTab === 'ledger' ? 'schedule' : 'ledger')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-xl hover:bg-slate-100"
            >
              <CalendarDays className="w-3.5 h-3.5" />
              {viewTab === 'ledger' ? `Schedule (${installments.length})` : 'Repayment Ledger'}
            </button>
            {loan && (
              <>
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-xl hover:bg-blue-100"
                >
                  <FileDown className="w-4 h-4" /> Download PDF
                </button>
                <button
                  type="button"
                  onClick={() => printElement('.passbook-print-sheet', { title: 'Loan Passbook' })}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-xl hover:bg-blue-700 shadow-xs"
                >
                  <Printer className="w-4 h-4" /> Print Passbook
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-xl"
              aria-label="Close Passbook"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Sheet Content */}
        <div className="p-4 sm:p-6 bg-slate-100/70 flex justify-center">
          <div className="a4-print-sheet passbook-print-sheet bg-white border border-slate-300 shadow-sm w-full max-w-[210mm] p-5 sm:p-7 text-slate-900 text-xs space-y-5">
            {error && <AlertBanner message={error} onDismiss={() => setError('')} />}

            {loading ? (
              <div className="py-16 text-center text-sm text-slate-500">Loading customer passbook ledger...</div>
            ) : !loan ? (
              <div className="py-16 text-center text-sm text-slate-500">
                No loan accounts found for this customer to generate a passbook.
              </div>
            ) : (
              <>
                {/* Company & Branch Header */}
                <div className="border-b-2 border-slate-900 pb-3.5 flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="text-lg font-extrabold tracking-tight text-slate-900">
                      {company.companyName || 'Micro360 Micro Finance Services'}
                    </div>
                    <div className="text-[11px] text-slate-600">
                      Branch: <strong className="text-slate-900">{loan.branch_name || '-'}</strong>
                      {loan.branch_address || company.address ? ` · ${loan.branch_address || company.address}` : ''}
                      {loan.branch_contact || company.phone ? ` · Tel: ${loan.branch_contact || company.phone}` : ''}
                    </div>
                    {company.registrationNo && (
                      <div className="text-[10px] text-slate-500 font-mono-num">Reg. No: {company.registrationNo}</div>
                    )}
                  </div>
                  <div className="text-right space-y-1">
                    <div className="inline-block px-3 py-1 rounded-md bg-blue-50 border border-blue-200 text-blue-800 font-bold uppercase tracking-wide text-[11px]">
                      PASSBOOK &amp; REPAYMENT CARD
                    </div>
                    <div className="text-[11px] font-mono-num text-slate-500">
                      Printed: {new Date().toISOString().slice(0, 10)}
                    </div>
                  </div>
                </div>

                {/* Borrower Profile + Photo + Loan Specifications */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                  <div className="md:col-span-8 border border-slate-200 rounded-xl p-3.5 bg-slate-50/60 space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                          Borrower Account Holder
                        </div>
                        <div className="text-base font-bold text-slate-900">{loan.customer_name}</div>
                        <div className="text-[11px] text-slate-600 font-mono-num">
                          Customer ID: <strong className="text-slate-900">{loan.customer_code}</strong> · Mobile:{' '}
                          <strong className="text-slate-900">{loan.customer_mobile || '-'}</strong>
                        </div>
                      </div>
                      <StatusBadge status={loan.loan_status || loan.status || 'ACTIVE'} />
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-2 border-t border-slate-200">
                      <div>
                        <div className="text-[10px] uppercase text-slate-500">Loan ID</div>
                        <div className="font-mono-num font-bold text-blue-700">{loan.loan_no}</div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase text-slate-500">Loan Category</div>
                        <div className="font-semibold text-slate-900">
                          {loan.loan_category === 'GROUP' ? 'Group Loan (SHG/JLG)' : 'Individual Loan'}
                        </div>
                      </div>
                      {loan.loan_category === 'GROUP' && (
                        <div>
                          <div className="text-[10px] uppercase text-slate-500">Group Name</div>
                          <div className="font-semibold text-slate-900 inline-flex items-center gap-1">
                            <Users className="w-3 h-3 text-indigo-600" />
                            <span>{loan.group_name || '-'}</span>
                          </div>
                        </div>
                      )}
                      <div className="col-span-2 sm:col-span-2">
                        <div className="text-[10px] uppercase text-slate-500">Scheme / Collection Type</div>
                        <div className="font-semibold text-slate-900">{schemeDisplay}</div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase text-slate-500">Interest Rate</div>
                        <div className="font-mono-num font-semibold text-slate-900">{rateDisplay}</div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase text-slate-500">Sanctioned Amount</div>
                        <div className="font-mono-num font-bold text-slate-900">{formatINR(loan.principal_amount)}</div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase text-slate-500">Remaining Principal</div>
                        <div className="font-mono-num font-bold text-emerald-700">{formatINR(totals.remainingPrincipal)}</div>
                      </div>
                      <div>
                        <div className="text-[10px] uppercase text-slate-500">Loan / First Due Date</div>
                        <div className="font-mono-num text-slate-800">
                          {loan.loan_date} / {loan.first_due_date || '-'}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Customer Photo + Summary Card */}
                  <div className="md:col-span-4 border border-slate-200 rounded-xl p-3.5 bg-white flex flex-col justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-20 h-24 rounded-lg border border-slate-300 bg-slate-50 flex items-center justify-center overflow-hidden shrink-0">
                        {loan.customer_photo_data ? (
                          <img
                            src={loan.customer_photo_data}
                            alt={loan.customer_name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <User className="w-7 h-7 text-slate-400" />
                        )}
                      </div>
                      <div className="space-y-1.5 text-[11px]">
                        <div>
                          <div className="text-[10px] uppercase text-slate-500">Tenure / EMI</div>
                          <div className="font-mono-num font-bold text-slate-900">
                            {loan.tenure} terms · {formatINR(loan.installment_amount)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] uppercase text-slate-500">Total Repaid</div>
                          <div className="font-mono-num font-bold text-blue-700">{formatINR(totals.totalCollected)}</div>
                        </div>
                        <div>
                          <div className="text-[10px] uppercase text-slate-500">Savings Accumulated</div>
                          <div className="font-mono-num font-semibold text-teal-700">{formatINR(totals.totalSavingsPaid)}</div>
                        </div>
                      </div>
                    </div>
                    <div className="text-[10px] text-slate-500 border-t border-slate-100 pt-2">
                      Officer: <strong className="text-slate-800">{loan.staff_name || '-'}</strong>
                      {loan.customer_address ? ` · ${loan.customer_address}` : ''}
                    </div>
                  </div>
                </div>

                {/* Repayment Ledger Table */}
                {viewTab === 'ledger' ? (
                  <div className="border border-slate-300 rounded-xl overflow-hidden">
                    <div className="bg-slate-900 text-white px-3.5 py-2 flex items-center justify-between text-[11px] font-bold uppercase tracking-wider">
                      <span>Chronological Repayment Ledger</span>
                      <span className="font-mono-num font-normal text-slate-300">
                        {ledger.length} Entries{totals.pendingCount > 0 ? ` (${totals.pendingCount} Pending Approval)` : ''}
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-[11px]">
                        <thead className="bg-slate-100 text-slate-700 border-b border-slate-300 uppercase text-[10px]">
                          <tr>
                            <th className="py-2 px-2.5">Inst / Date</th>
                            <th className="py-2 px-2.5">Receipt No</th>
                            <th className="py-2 px-2.5 text-right">Principal Paid</th>
                            <th className="py-2 px-2.5 text-right">Interest Paid</th>
                            <th className="py-2 px-2.5 text-right">Part-Principal</th>
                            <th className="py-2 px-2.5 text-right">Savings</th>
                            <th className="py-2 px-2.5 text-right">Total Paid</th>
                            <th className="py-2 px-2.5 text-right">Rem. Principal</th>
                            <th className="py-2 px-2.5">Mode</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {ledger.length === 0 ? (
                            <tr>
                              <td colSpan={9} className="py-8 text-center text-slate-400">
                                No installment receipts recorded yet. Opening Principal Balance:{' '}
                                <strong className="font-mono-num text-slate-700">{formatINR(loan.principal_amount)}</strong>
                              </td>
                            </tr>
                          ) : (
                            ledger.map((row) => (
                              <tr key={`pb-led-${row.id || row.receipt_no}-${row.sno}`} className="hover:bg-slate-50">
                                <td className="py-2 px-2.5 font-mono-num whitespace-nowrap">
                                  {row.is_settlement ? 'CLOSE' : `#${row.due_installment_no || '-'}`} · {row.collection_date}
                                </td>
                                <td className="py-2 px-2.5 font-mono-num font-semibold text-blue-700 whitespace-nowrap">
                                  <span>{row.receipt_no}</span>
                                  {row.approval_status === 'PENDING' && (
                                    <span className="ml-1 text-[9px] uppercase text-amber-700 font-bold">(Pending)</span>
                                  )}
                                  {row.is_settlement && (
                                    <span className="ml-1 text-[9px] uppercase text-emerald-700 font-bold">(Settled)</span>
                                  )}
                                </td>
                                <td className="py-2 px-2.5 text-right font-mono-num">{formatINR(row.principal_paid)}</td>
                                <td className="py-2 px-2.5 text-right font-mono-num">{formatINR(row.interest_paid)}</td>
                                <td className="py-2 px-2.5 text-right font-mono-num text-indigo-700 font-semibold">
                                  {Number(row.part_principal_paid || 0) > 0 ? formatINR(row.part_principal_paid) : '—'}
                                </td>
                                <td className="py-2 px-2.5 text-right font-mono-num">{formatINR(row.savings_paid)}</td>
                                <td className="py-2 px-2.5 text-right font-mono-num font-bold text-slate-900">
                                  {formatINR(row.total_paid)}
                                </td>
                                <td className="py-2 px-2.5 text-right font-mono-num font-semibold text-emerald-700">
                                  {formatINR(row.remaining_principal_balance)}
                                </td>
                                <td className="py-2 px-2.5 whitespace-nowrap text-slate-600">{row.payment_mode}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                        {ledger.length > 0 && (
                          <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900">
                            <tr>
                              <td colSpan={2} className="py-2 px-2.5 uppercase text-[10px]">
                                Totals ({totals.receiptsCount} receipts)
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono-num">{formatINR(totals.totalPrincipalPaid)}</td>
                              <td className="py-2 px-2.5 text-right font-mono-num">{formatINR(totals.totalInterestPaid)}</td>
                              <td className="py-2 px-2.5 text-right font-mono-num text-indigo-700">{formatINR(totals.totalPartPrincipalPaid)}</td>
                              <td className="py-2 px-2.5 text-right font-mono-num">{formatINR(totals.totalSavingsPaid)}</td>
                              <td className="py-2 px-2.5 text-right font-mono-num text-blue-700">{formatINR(totals.totalCollected)}</td>
                              <td className="py-2 px-2.5 text-right font-mono-num text-emerald-700">
                                {formatINR(totals.remainingPrincipal)}
                              </td>
                              <td className="py-2 px-2.5" />
                            </tr>
                          </tfoot>
                        )}
                      </table>
                    </div>
                  </div>
                ) : (
                  <div className="border border-slate-300 rounded-xl overflow-hidden no-print">
                    <div className="bg-slate-800 text-white px-3.5 py-2 flex items-center justify-between text-[11px] font-bold uppercase tracking-wider">
                      <span>Installment Schedule</span>
                      <span className="font-mono-num font-normal text-slate-300">{installments.length} Terms</span>
                    </div>
                    <div className="overflow-x-auto max-h-80">
                      <table className="w-full text-left border-collapse text-[11px]">
                        <thead className="bg-slate-100 text-slate-700 border-b border-slate-300 uppercase text-[10px]">
                          <tr>
                            <th className="py-2 px-2.5">Inst #</th>
                            <th className="py-2 px-2.5">Due Date</th>
                            <th className="py-2 px-2.5 text-right">Principal Due</th>
                            <th className="py-2 px-2.5 text-right">Interest Due</th>
                            <th className="py-2 px-2.5 text-right">Savings</th>
                            <th className="py-2 px-2.5 text-right">Total Due</th>
                            <th className="py-2 px-2.5 text-right">Paid</th>
                            <th className="py-2 px-2.5">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {installments.map((inst) => (
                            <tr key={`pb-inst-${inst.id}`}>
                              <td className="py-2 px-2.5 font-mono-num font-semibold">#{inst.installment_no}</td>
                              <td className="py-2 px-2.5 font-mono-num">{inst.due_date}</td>
                              <td className="py-2 px-2.5 text-right font-mono-num">{formatINR(inst.principal_due)}</td>
                              <td className="py-2 px-2.5 text-right font-mono-num">{formatINR(inst.interest_due)}</td>
                              <td className="py-2 px-2.5 text-right font-mono-num">{formatINR(inst.savings_due)}</td>
                              <td className="py-2 px-2.5 text-right font-mono-num font-semibold">{formatINR(inst.total_due)}</td>
                              <td className="py-2 px-2.5 text-right font-mono-num text-emerald-700">{formatINR(inst.paid_amount)}</td>
                              <td className="py-2 px-2.5">
                                <StatusBadge status={inst.status} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* Passbook Signatures Footer */}
                <div className="pt-5 grid grid-cols-3 gap-6 text-[11px] text-slate-600">
                  <div>
                    <div className="border-t border-slate-400 pt-1.5 font-semibold text-slate-900">Borrower Signature</div>
                    <div className="text-[10px]">{loan.customer_name}</div>
                  </div>
                  <div className="text-center">
                    <div className="border-t border-slate-400 pt-1.5 font-semibold text-slate-900">Collection Officer</div>
                    <div className="text-[10px]">{loan.staff_name || '-'}</div>
                  </div>
                  <div className="text-right">
                    <div className="border-t border-slate-400 pt-1.5 font-semibold text-slate-900">Branch Manager Seal</div>
                    <div className="text-[10px]">{loan.branch_name || '-'}</div>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
