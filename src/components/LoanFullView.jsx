import React, { useState } from 'react';
import {
  ArrowLeft, Receipt, CheckCircle2, Share2, Copy, Check, Printer, BookOpen, FileCheck2, Pencil,
  Landmark, ShieldCheck, FileText, ZoomIn, X, Sparkles, User, Users, MapPin, ExternalLink
} from 'lucide-react';
import { computeSchemeDueSummary, formatINR, round2 } from '../domain/loanMath.js';
import { calculateFixedOverduePenalty } from '../domain/penalty.js';
import { StatusBadge } from './UiPrimitives.jsx';

function resolveImageSrc(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('data:') || trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('/')) {
    return trimmed;
  }
  return `data:image/jpeg;base64,${trimmed}`;
}

function LoanMediaCard({ label, rawValue, onZoom }) {
  const src = resolveImageSrc(rawValue);
  const isPdf = src.startsWith('data:application/pdf');
  const isImage = Boolean(src) && !isPdf;

  return (
    <div className="border border-slate-200 rounded-xl bg-slate-50/70 p-2.5 flex flex-col justify-between gap-2">
      <div className="flex items-center justify-between gap-1">
        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">{label}</span>
        {isImage && (
          <button
            type="button"
            onClick={() => onZoom({ label, src })}
            title="Enlarge image"
            className="p-1 rounded-md text-slate-400 hover:text-indigo-600 hover:bg-white transition-colors"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      {isImage ? (
        <button
          type="button"
          onClick={() => onZoom({ label, src })}
          className="h-24 w-full bg-white rounded-lg border border-slate-200 overflow-hidden flex items-center justify-center p-1 hover:border-indigo-400 transition-colors"
        >
          <img src={src} alt={label} className="max-h-full max-w-full object-contain" />
        </button>
      ) : isPdf ? (
        <a
          href={src}
          download={`${label.toLowerCase().replace(/\s+/g, '_')}.pdf`}
          className="h-24 w-full bg-white rounded-lg border border-slate-200 flex flex-col items-center justify-center gap-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
        >
          <FileText className="w-5 h-5" />
          <span>Download PDF</span>
        </a>
      ) : (
        <div className="h-24 w-full bg-white/70 rounded-lg border border-dashed border-slate-200 flex items-center justify-center text-xs text-slate-400">
          Not captured
        </div>
      )}
    </div>
  );
}

export default function LoanFullView({
  loan,
  installments = [],
  passbookData = null,
  isSupervisor = false,
  perms = {},
  onBack,
  onOpenReceipt,
  onApproveLoan,
  onOpenApplicationPrint,
  onOpenPassbook,
  onOpenStageDocs,
  onEditLoan,
  onCheckAddonEligibility,
  onNavigate
}) {
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [zoomMedia, setZoomMedia] = useState(null);

  if (!loan) return null;

  const dues = computeSchemeDueSummary(loan, installments);
  const penaltyAccrued = calculateFixedOverduePenalty(installments, loan.penalty_amount, new Date().toISOString().slice(0, 10));
  const feesDeducted = dues.feesDeducted;
  const netDisbursed = round2(Number(loan.net_disbursement ?? (Number(loan.principal_amount || 0) - feesDeducted)));
  const canCollectReceipt = loan.approval_status === 'APPROVED' && loan.loan_status !== 'CLOSED' && loan.loan_status !== 'REJECTED';

  const shareText = `Micro360 Loan Summary%0ALoan No: ${loan.loan_no}%0ACustomer: ${loan.customer_name} (${loan.customer_code})%0APrincipal: ${formatINR(loan.principal_amount)}%0ATotal Due: ${formatINR(dues.totalDue)} | Paid: ${formatINR(dues.paidDue)} | Unpaid: ${formatINR(dues.nonPaidDue)}%0ADue Count: ${dues.totalCount} / ${dues.paidCount}%0AStatus: ${loan.loan_status}`;
  const plainSummary = `Loan ${loan.loan_no} · ${loan.customer_name} | Principal ${formatINR(loan.principal_amount)} | Total Due ${formatINR(dues.totalDue)} | Paid ${formatINR(dues.paidDue)} | Unpaid ${formatINR(dues.nonPaidDue)} | Due Count ${dues.totalCount}/${dues.paidCount}`;
  const cleanWa = String(loan.customer_mobile || '').replace(/\D/g, '').slice(-10);
  const waHref = cleanWa.length === 10
    ? `https://wa.me/91${cleanWa}?text=${shareText}`
    : `https://wa.me/?text=${shareText}`;

  const customerPhoto = loan.customer_photo_data || loan.photo_data || passbookData?.loan?.customer_photo_data || '';
  const kycDoc = loan.customer_kyc_doc_data || loan.kyc_doc_data || '';
  const customerSign = loan.customer_signature_data || loan.profile_signature_data || '';
  const customerThumb = loan.customer_thumb_data || loan.profile_thumb_data || '';
  const nomineePhoto = loan.nominee_photo_data || '';
  const nomineeSign = loan.nominee_signature_data || loan.profile_nominee_signature_data || '';

  const customerPhotoSrc = resolveImageSrc(customerPhoto);
  const passbookEntries = Array.isArray(passbookData?.ledger) ? passbookData.ledger : [];

  return (
    <div className="space-y-5">
      {/* Dedicated Top Header & Action Controls */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors shrink-0"
          >
            <ArrowLeft className="w-4 h-4" /> Back to Loans
          </button>
          <div className="flex items-center gap-3 min-w-0">
            {customerPhotoSrc ? (
              <img
                src={customerPhotoSrc}
                alt={loan.customer_name}
                onClick={() => setZoomMedia({ label: 'Customer Photo', src: customerPhotoSrc })}
                className="w-12 h-12 rounded-xl object-cover border border-slate-200 cursor-pointer shrink-0"
              />
            ) : (
              <div className="w-12 h-12 rounded-xl bg-indigo-50 text-indigo-700 font-bold flex items-center justify-center text-base border border-indigo-200 shrink-0">
                {String(loan.customer_name || 'L').slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-bold text-slate-900 font-mono-num">Loan Full View · {loan.loan_no}</h1>
                <StatusBadge status={loan.loan_status} />
                <StatusBadge status={loan.approval_status || 'PENDING'} />
                <span className="px-2.5 py-0.5 rounded-lg bg-slate-100 border border-slate-200 text-xs font-mono-num font-bold text-slate-800">
                  DUE COUNT: {dues.totalCount} / {dues.paidCount}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                <span className="font-semibold text-slate-700">{loan.customer_name}</span> ({loan.customer_code})
                {' · '}{loan.scheme_name || 'Direct Loan'}
                {loan.group_name ? ` · Group: ${loan.group_code} (${loan.group_name})` : ''}
                {loan.staff_name ? ` · Officer: ${loan.staff_name}` : ''}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {canCollectReceipt && (
            <button
              type="button"
              onClick={() => onOpenReceipt?.(loan)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-xl hover:bg-indigo-700 shadow-xs"
            >
              <Receipt className="w-3.5 h-3.5" /> Receipt (Collect / Settle)
            </button>
          )}
          {isSupervisor && loan.approval_status === 'PENDING' && (
            <button
              type="button"
              onClick={() => onApproveLoan?.(loan, 'APPROVED')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-xl hover:bg-emerald-700 shadow-xs"
            >
              <CheckCircle2 className="w-3.5 h-3.5" /> Approve &amp; Disburse
            </button>
          )}
          <a
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl hover:bg-emerald-100"
          >
            <Share2 className="w-3.5 h-3.5" /> Share
          </a>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(plainSummary).catch(() => {});
              setCopiedSummary(true);
              setTimeout(() => setCopiedSummary(false), 1800);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50"
          >
            {copiedSummary ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedSummary ? 'Copied' : 'Copy'}
          </button>
          <button
            type="button"
            onClick={() => onOpenApplicationPrint?.(loan)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-xl hover:bg-indigo-100"
          >
            <Printer className="w-3.5 h-3.5" /> Loan Application
          </button>
          <button
            type="button"
            onClick={() => onOpenPassbook?.(loan.id)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-xl hover:bg-blue-100"
          >
            <BookOpen className="w-3.5 h-3.5" /> Passbook
          </button>
          <button
            type="button"
            onClick={() => onOpenStageDocs?.(loan)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl hover:bg-emerald-100"
          >
            <FileCheck2 className="w-3.5 h-3.5" /> Stage &amp; KYC Docs
          </button>
          <button
            type="button"
            onClick={() => onCheckAddonEligibility?.(loan)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-violet-700 bg-violet-50 border border-violet-200 rounded-xl hover:bg-violet-100"
          >
            <Sparkles className="w-3.5 h-3.5" /> Add-On Eligibility
          </button>
          {perms.edit && (
            <button
              type="button"
              onClick={() => onEditLoan?.(loan)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50"
            >
              <Pencil className="w-3.5 h-3.5" /> Edit
            </button>
          )}
        </div>
      </div>

      {/* 6 Executive KPI Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="p-3.5 rounded-xl bg-white border border-slate-200 shadow-xs">
          <div className="text-[11px] font-medium text-slate-500">Sanctioned Principal</div>
          <div className="font-mono-num font-bold text-slate-900 text-lg mt-1">{formatINR(loan.principal_amount)}</div>
        </div>
        <div className="p-3.5 rounded-xl bg-amber-50/80 border border-amber-200 shadow-xs">
          <div className="text-[11px] font-medium text-amber-800">Fees Deducted</div>
          <div className="font-mono-num font-bold text-amber-900 text-lg mt-1">{formatINR(feesDeducted)}</div>
        </div>
        <div className="p-3.5 rounded-xl bg-indigo-50/80 border border-indigo-200 shadow-xs">
          <div className="text-[11px] font-medium text-indigo-700">Net Disbursed</div>
          <div className="font-mono-num font-bold text-indigo-900 text-lg mt-1">{formatINR(netDisbursed)}</div>
        </div>
        <div className="p-3.5 rounded-xl bg-blue-50/80 border border-blue-200 shadow-xs">
          <div className="text-[11px] font-medium text-blue-700">Total Due</div>
          <div className="font-mono-num font-bold text-blue-900 text-lg mt-1">{formatINR(dues.totalDue)}</div>
        </div>
        <div className="p-3.5 rounded-xl bg-emerald-50/80 border border-emerald-200 shadow-xs">
          <div className="text-[11px] font-medium text-emerald-700">Paid Due (Collected)</div>
          <div className="font-mono-num font-bold text-emerald-800 text-lg mt-1">{formatINR(dues.paidDue)}</div>
        </div>
        <div className="p-3.5 rounded-xl bg-rose-50/80 border border-rose-200 shadow-xs">
          <div className="text-[11px] font-medium text-rose-700">Non-Paid Due</div>
          <div className="font-mono-num font-bold text-rose-700 text-lg mt-1">{formatINR(dues.nonPaidDue)}</div>
        </div>
      </div>

      {/* Borrower, Loan Terms, Nominee/Guarantor & e-NACH Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 text-xs">
        <div className="p-4 rounded-2xl border border-slate-200 bg-white shadow-xs space-y-1.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <User className="w-3.5 h-3.5 text-indigo-600" /> Borrower &amp; KYC Details
          </div>
          <div className="font-bold text-slate-900 text-sm">{loan.customer_name}</div>
          <div className="font-mono-num text-slate-600">{loan.customer_code} · {loan.customer_mobile || '-'}</div>
          <div className="text-slate-600">DOB: {loan.customer_dob || '-'} · {loan.customer_gender || '-'}</div>
          <div className="text-slate-600">Blood Relation: {loan.customer_blood_relation || '-'}</div>
          <div className="font-mono-num text-slate-600">Aadhaar: {loan.customer_aadhaar || '-'} · PAN: {loan.customer_pan || '-'}</div>
          <div className="text-slate-500 pt-1 border-t border-slate-100">{loan.customer_address || '-'}</div>
          {loan.gps_lat != null && loan.gps_lng != null && <a className="inline-flex items-center gap-1 text-xs text-blue-700 hover:underline" target="_blank" rel="noreferrer" href={`https://maps.google.com/?q=${loan.gps_lat},${loan.gps_lng}`}><MapPin className="w-3.5 h-3.5" /> View saved loan location{loan.location_address ? ` · ${loan.location_address}` : ''} <ExternalLink className="w-3 h-3" /></a>}
        </div>

        <div className="p-4 rounded-2xl border border-slate-200 bg-white shadow-xs space-y-1.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Loan Scheme &amp; Disbursement</div>
          <div className="font-bold text-slate-900">
            {loan.interest_basis === 'MONTHLY'
              ? `Monthly Interest (${loan.monthly_interest_rate}% Flat)`
              : `${loan.installment_frequency} · EMI ${formatINR(loan.installment_amount)}`}
          </div>
          <div className="text-slate-600">Scheme: {loan.scheme_name || 'Direct Loan'} · Tenure: {loan.tenure}</div>
          <div className="font-mono-num text-slate-600">Loan Date: {loan.loan_date} · First Due: {loan.first_due_date || '-'}</div>
          <div className="text-slate-600">Branch: {loan.branch_name || '-'} · Center: {loan.location_name || '-'}</div>
          <div className="text-amber-700 font-semibold">Accrued overdue penalty: {formatINR(penaltyAccrued)}</div>
          <div className="font-mono-num text-slate-500 pt-1 border-t border-slate-100">
            Proc. Fee: {formatINR(loan.processing_fee || 0)} · Ins.: {formatINR(loan.insurance_fee || 0)} · Mode: {loan.disbursement_mode || 'CASH'}
          </div>
        </div>

        <div className="p-4 rounded-2xl border border-slate-200 bg-white shadow-xs space-y-1.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-indigo-600" /> Nominee &amp; Guarantor
          </div>
          <div className="font-bold text-slate-900">
            {loan.nominee_name ? `${loan.nominee_name} (${loan.nominee_relation || 'Nominee'})` : 'Nominee not recorded'}
          </div>
          <div className="font-mono-num text-slate-600">Nominee Mobile: {loan.nominee_mobile || '-'} · Age: {loan.nominee_age || '-'}</div>
          <div className="font-mono-num text-slate-600">Nominee ID Ref: {loan.nominee_id_ref || '-'}</div>
          <div className="text-slate-600 pt-1 border-t border-slate-100">
            Guarantor: {loan.guarantor_name || '-'} {loan.guarantor_mobile ? `(${loan.guarantor_mobile})` : ''}
          </div>
          {loan.guarantor_address && <div className="text-slate-500">{loan.guarantor_address}</div>}
        </div>

        <div className="p-4 rounded-2xl border border-slate-200 bg-white shadow-xs space-y-1.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
            <Landmark className="w-3.5 h-3.5 text-sky-600" /> Bank &amp; e-NACH Mandate
          </div>
          {loan.mandate_code ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono-num font-bold text-slate-900">{loan.mandate_code}</span>
                <StatusBadge status={loan.mandate_status || 'ACTIVE'} />
              </div>
              <div className="text-slate-700 font-semibold">{loan.mandate_bank_name || '-'} ({loan.mandate_account_type || 'SAVINGS'})</div>
              <div className="font-mono-num text-slate-600">A/C: {loan.mandate_account_no || '-'} · IFSC: {loan.mandate_ifsc_code || '-'}</div>
              <div className="font-mono-num text-slate-600">UMRN: {loan.umrn || '-'} · Max Limit: {formatINR(loan.mandate_max_debit_limit || 0)}</div>
            </>
          ) : (
            <div className="text-slate-400 pt-2">No e-NACH mandate registered for this loan.</div>
          )}
        </div>
      </div>

      {/* Saved KYC Photos, Documents & Biometric Signatures */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            All Saved Photos, KYC Document, Thumb &amp; Digital Signatures
          </h2>
          <span className="text-xs text-slate-400">Click any image to view full size</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <LoanMediaCard label="Customer Photo" rawValue={customerPhoto} onZoom={setZoomMedia} />
          <LoanMediaCard label="KYC Document" rawValue={kycDoc} onZoom={setZoomMedia} />
          <LoanMediaCard label="Customer Signature" rawValue={customerSign} onZoom={setZoomMedia} />
          <LoanMediaCard label="Thumb Impression" rawValue={customerThumb} onZoom={setZoomMedia} />
          <LoanMediaCard label="Nominee Photo" rawValue={nomineePhoto} onZoom={setZoomMedia} />
          <LoanMediaCard label="Nominee Signature" rawValue={nomineeSign} onZoom={setZoomMedia} />
        </div>
      </div>

      {loan.interest_basis === 'MONTHLY' && (
        <div className="px-4 py-3 rounded-xl bg-violet-50 border border-violet-200 text-xs text-violet-900 flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>Monthly Interest (Flat):</strong> Flat interest = {formatINR(loan.principal_amount)} × {loan.monthly_interest_rate}% = <strong>{formatINR(Number(loan.outstanding_principal || 0) <= 0.01 ? 0 : Math.round(((Number(loan.principal_amount || 0) * Number(loan.monthly_interest_rate || 0)) / 100) * 100) / 100)}</strong> / mo until closure. Part-principal payments reduce remaining principal balance ({formatINR(loan.outstanding_principal)} left).
          </span>
          {onNavigate && loan.loan_status !== 'CLOSED' && (
            <button
              type="button"
              onClick={() => onNavigate('billing', 'emi_collection', { billingMode: 'INDIVIDUAL', frequency: 'MONTHLY_REDUCING', openCollectModal: true })}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg shrink-0"
            >
              Collect Int / Part-Principal
            </button>
          )}
        </div>
      )}

      {/* Installment-By-Installment (#1..#N) Schedule Table */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900">Installment-By-Installment Repayment Schedule (#1 – #{dues.totalCount})</h2>
          <span className="text-xs font-mono-num text-slate-500">
            Paid: {dues.paidCount} / {dues.totalCount} dues · Collected {formatINR(dues.paidDue)} of {formatINR(dues.totalDue)}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
              <tr>
                <th className="py-2.5 px-3">#</th>
                <th className="py-2.5 px-3">Due Date</th>
                <th className="py-2.5 px-3 text-right">Principal</th>
                <th className="py-2.5 px-3 text-right">Interest</th>
                <th className="py-2.5 px-3 text-right">Savings</th>
                <th className="py-2.5 px-3 text-right">Total Due</th>
                <th className="py-2.5 px-3 text-right">Paid</th>
                <th className="py-2.5 px-3 text-right">Due Part Balance</th>
                <th className="py-2.5 px-3 text-right">Overdue Penalty</th>
                <th className="py-2.5 px-3">Paid Date</th>
                <th className="py-2.5 px-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {installments.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-6 text-center text-slate-400">No installment schedule generated yet.</td>
                </tr>
              ) : (
                installments.map((inst) => {
                  const partBalance = round2(Math.max(0, Number(inst.total_due || 0) - Number(inst.paid_amount || 0)));
                  const paidOnTime = String(inst.status || '').toUpperCase() === 'PAID' && inst.paid_date && inst.paid_date <= inst.due_date;
                  const instPenalty = !paidOnTime && inst.due_date < new Date().toISOString().slice(0, 10)
                    ? round2(Math.max(0, Number(loan.penalty_amount || 0) - Number(inst.paid_penalty || 0)))
                    : 0;
                  const rawInstStatus = String(inst.status || '').toUpperCase();
                  const instStatus = loan.approval_status === 'PENDING' || !['PAID', 'PARTIAL'].includes(rawInstStatus)
                    ? 'UNPAID'
                    : rawInstStatus;
                  return (
                    <tr key={inst.id} className={instStatus === 'PAID' ? 'bg-emerald-50/40' : instStatus === 'PARTIAL' ? 'bg-amber-50/45' : ''}>
                      <td className="py-2 px-3 font-mono-num font-bold text-slate-800">#{inst.installment_no}</td>
                      <td className="py-2 px-3 font-mono-num">{inst.due_date}</td>
                      <td className="py-2 px-3 text-right font-mono-num">{formatINR(inst.principal_due)}</td>
                      <td className="py-2 px-3 text-right font-mono-num">{formatINR(inst.interest_due)}</td>
                      <td className="py-2 px-3 text-right font-mono-num">{formatINR(inst.savings_due)}</td>
                      <td className="py-2 px-3 text-right font-mono-num font-semibold">{formatINR(inst.total_due)}</td>
                      <td className="py-2 px-3 text-right font-mono-num font-semibold text-emerald-700">
                        {formatINR(loan.approval_status === 'PENDING' ? 0 : inst.paid_amount)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono-num font-bold text-rose-600">
                        {formatINR(loan.approval_status === 'PENDING' ? inst.total_due : partBalance)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono-num font-semibold text-amber-700">{formatINR(instPenalty)}</td>
                      <td className="py-2 px-3 font-mono-num text-slate-500">{inst.paid_date || '-'}</td>
                      <td className="py-2 px-3"><StatusBadge status={instStatus} /></td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Live Passbook & Receipt History Ledger */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-blue-600" /> Live Customer Passbook Ledger ({passbookEntries.length})
          </h2>
          <button
            type="button"
            onClick={() => onOpenPassbook?.(loan.id)}
            className="text-xs font-semibold text-indigo-700 hover:underline no-print"
          >
            Open Printable Passbook Card
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
              <tr>
                <th className="py-2.5 px-3">Date</th>
                <th className="py-2.5 px-3">Receipt / Ref</th>
                <th className="py-2.5 px-3">Particulars / Mode</th>
                <th className="py-2.5 px-3 text-right">Principal</th>
                <th className="py-2.5 px-3 text-right">Interest</th>
                <th className="py-2.5 px-3 text-right">Savings</th>
                <th className="py-2.5 px-3 text-right">Amount</th>
                <th className="py-2.5 px-3 text-right">Running Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {passbookEntries.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-slate-400">
                    No passbook entries recorded yet. Approve &amp; collect EMI to see live ledger entries.
                  </td>
                </tr>
              ) : (
                passbookEntries.map((ent, idx) => (
                  <tr key={`${ent.receipt_no || ent.collection_date}-${idx}`} className="hover:bg-slate-50">
                    <td className="py-2 px-3 font-mono-num">{ent.collection_date || '-'}</td>
                    <td className="py-2 px-3 font-mono-num font-semibold text-indigo-700">{ent.receipt_no || '-'}</td>
                    <td className="py-2 px-3">{ent.payment_mode || '-'} {ent.due_installment_no ? `· Due #${ent.due_installment_no}` : ''}</td>
                    <td className="py-2 px-3 text-right font-mono-num">{formatINR(ent.principal_amount || 0)}</td>
                    <td className="py-2 px-3 text-right font-mono-num">{formatINR(ent.interest_amount || 0)}</td>
                    <td className="py-2 px-3 text-right font-mono-num">{formatINR(ent.savings_amount || 0)}</td>
                    <td className="py-2 px-3 text-right font-mono-num font-bold text-emerald-700">{formatINR(ent.paid_amount || 0)}</td>
                    <td className="py-2 px-3 text-right font-mono-num font-semibold text-slate-900">{formatINR(ent.remaining_principal_balance ?? ent.balance_after ?? 0)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Image Lightbox */}
      {zoomMedia && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4 no-print"
          onClick={() => setZoomMedia(null)}
        >
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[calc(100dvh-2rem)] min-w-0 p-3 sm:p-4 space-y-3 shadow-2xl overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h4 className="font-bold text-sm text-slate-900">{zoomMedia.label}</h4>
              <button type="button" onClick={() => setZoomMedia(null)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex items-center justify-center bg-slate-50 rounded-xl p-3 max-h-[75vh] overflow-auto">
              <img src={zoomMedia.src} alt={zoomMedia.label} className="max-h-[68vh] max-w-full object-contain rounded-lg" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
