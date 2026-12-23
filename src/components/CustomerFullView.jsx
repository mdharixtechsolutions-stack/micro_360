import React, { useState } from 'react';
import {
  ArrowLeft, BookOpen, ArrowRightLeft, Pencil, Printer, ShieldCheck, User, Users, MapPin, Phone, CreditCard, FileText, X, ZoomIn
} from 'lucide-react';
import { formatINR } from '../utils/finance.js';
import { calculateAgeFromDob } from '../domain/loanMath.js';
import { buildErpHref } from '../utils/urlNav.js';
import { printElement } from '../utils/printUtils.js';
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

function MediaCard({ label, rawValue, onZoom }) {
  const src = resolveImageSrc(rawValue);
  const isPdf = src.startsWith('data:application/pdf');
  const isImage = Boolean(src) && !isPdf;

  return (
    <div className="border border-slate-200 rounded-xl bg-slate-50/70 p-3 flex flex-col justify-between gap-2">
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
          className="h-28 w-full bg-white rounded-lg border border-slate-200 overflow-hidden flex items-center justify-center p-1 hover:border-indigo-400 transition-colors"
        >
          <img src={src} alt={label} className="max-h-full max-w-full object-contain" />
        </button>
      ) : isPdf ? (
        <a
          href={src}
          download={`${label.toLowerCase().replace(/\s+/g, '_')}.pdf`}
          className="h-28 w-full bg-white rounded-lg border border-slate-200 flex flex-col items-center justify-center gap-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
        >
          <FileText className="w-6 h-6" />
          <span>Download PDF Document</span>
        </a>
      ) : (
        <div className="h-28 w-full bg-white/70 rounded-lg border border-dashed border-slate-200 flex items-center justify-center text-xs text-slate-400">
          Not captured
        </div>
      )}
    </div>
  );
}

export default function CustomerFullView({
  customer,
  history,
  perms = {},
  onBack,
  onOpenPassbook,
  onEdit,
  onConvertToLoan,
  onOpenLoanFullView
}) {
  const [zoomMedia, setZoomMedia] = useState(null);
  if (!customer) return null;

  const profile = { ...customer, ...(history?.customer || {}) };
  const loans = Array.isArray(history?.loans) ? history.loans : [];
  const receipts = Array.isArray(history?.receipts) ? history.receipts : [];
  const photoSrc = resolveImageSrc(profile.photo_data);
  const totalBorrowed = loans.reduce((s, l) => s + Number(l.principal_amount || 0), 0);
  const totalOutstanding = loans.reduce((s, l) => s + Number(l.outstanding_principal || 0), 0);
  const totalPaid = receipts.reduce((s, r) => s + Number(r.paid_amount || 0), 0);

  return (
    <div className="space-y-5 customer-profile-print">
      {/* Sticky Top Action Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors shrink-0"
          >
            <ArrowLeft className="w-4 h-4" /> Back to Customers
          </button>
          <div className="flex items-center gap-3 min-w-0">
            {photoSrc ? (
              <img
                src={photoSrc}
                alt={profile.full_name}
                onClick={() => setZoomMedia({ label: 'Customer Photo', src: photoSrc })}
                className="w-12 h-12 rounded-xl object-cover border border-slate-200 cursor-pointer shrink-0"
              />
            ) : (
              <div className="w-12 h-12 rounded-xl bg-indigo-50 text-indigo-700 font-bold flex items-center justify-center text-base border border-indigo-200 shrink-0">
                {String(profile.full_name || 'C').slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-bold text-slate-900 truncate">{profile.full_name}</h1>
                <span className="px-2 py-0.5 text-xs font-mono-num font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-lg">
                  {profile.customer_code}
                </span>
                <StatusBadge status={profile.loan_type || 'INDIVIDUAL'} />
                <StatusBadge status={profile.kyc_status || 'VERIFIED'} />
              </div>
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                Mobile: <span className="font-mono-num font-semibold text-slate-700">{profile.mobile || '-'}</span>
                {' · '}Branch: {profile.branch_name || '-'}
                {profile.location_name ? ` · Location: ${profile.location_name}` : ''}
                {profile.group_name ? ` · Group: ${profile.group_name}` : ''}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenPassbook?.(profile.id)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-xl hover:bg-blue-100"
          >
            <BookOpen className="w-3.5 h-3.5" /> Passbook / Card
          </button>
          <button
            type="button"
            onClick={() => onConvertToLoan?.(profile)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-xl hover:bg-indigo-700 shadow-xs"
          >
            <ArrowRightLeft className="w-3.5 h-3.5" /> Convert to Loan
          </button>
          {perms.edit && (
            <button
              type="button"
              onClick={() => onEdit?.(profile)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50"
            >
              <Pencil className="w-3.5 h-3.5" /> Edit Customer
            </button>
          )}
          <button
            type="button"
            onClick={() => printElement('.customer-profile-print', { title: 'Customer Profile' })}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50"
          >
            <Printer className="w-3.5 h-3.5" /> Print Profile
          </button>
        </div>
      </div>

      {/* KPI Summary Row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
          <div className="text-xs text-slate-500">Total Loans</div>
          <div className="text-xl font-bold font-mono-num text-slate-900 mt-1">{loans.length}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
          <div className="text-xs text-slate-500">Total Sanctioned</div>
          <div className="text-xl font-bold font-mono-num text-indigo-700 mt-1">{formatINR(totalBorrowed)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
          <div className="text-xs text-slate-500">Total Collected Receipts</div>
          <div className="text-xl font-bold font-mono-num text-emerald-700 mt-1">{formatINR(totalPaid)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs">
          <div className="text-xs text-slate-500">Principal Outstanding</div>
          <div className="text-xl font-bold font-mono-num text-rose-600 mt-1">{formatINR(totalOutstanding)}</div>
        </div>
      </div>

      {/* Saved KYC Photos, Documents & Biometric Signatures */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            Customer KYC Photos, Documents, Thumb &amp; Digital Signatures
          </h2>
          <span className="text-xs text-slate-400">Click any captured image to zoom</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <MediaCard label="Customer Photo" rawValue={profile.photo_data} onZoom={setZoomMedia} />
          <MediaCard label="KYC Document" rawValue={profile.kyc_doc_data} onZoom={setZoomMedia} />
          <MediaCard label="Customer Signature" rawValue={profile.signature_data} onZoom={setZoomMedia} />
          <MediaCard label="Thumb Impression" rawValue={profile.thumb_data} onZoom={setZoomMedia} />
          <MediaCard label="Nominee Photo" rawValue={profile.nominee_photo_data} onZoom={setZoomMedia} />
          <MediaCard label="Nominee Signature" rawValue={profile.nominee_signature_data} onZoom={setZoomMedia} />
        </div>
      </div>

      {/* Structured Personal, KYC, Nominee & Guarantor Details */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-2.5 text-xs">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
            <User className="w-3.5 h-3.5 text-indigo-600" /> Personal &amp; Contact Information
          </h3>
          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <div><span className="text-slate-400 block">DOB / Age</span><span className="font-semibold text-slate-900">{profile.dob || '-'}{calculateAgeFromDob(profile.dob) ? ` · ${calculateAgeFromDob(profile.dob)} yrs` : ''}</span></div>
            <div><span className="text-slate-400 block">Gender / Blood Relation</span><span className="font-semibold text-slate-900">{profile.gender || '-'} · {profile.blood_relation || '-'}</span></div>
            <div><span className="text-slate-400 block">Occupation</span><span className="font-semibold text-slate-900">{profile.occupation || '-'}</span></div>
            <div><span className="text-slate-400 block">Aadhaar No</span><span className="font-mono-num font-semibold text-slate-900">{profile.aadhaar_no || profile.id_proof_number || '-'}</span></div>
            <div><span className="text-slate-400 block">PAN No</span><span className="font-mono-num font-semibold text-slate-900">{profile.pan_no || '-'}</span></div>
          </div>
          <div className="pt-1 border-t border-slate-100">
            <span className="text-slate-400 block">Residential Address</span>
            <span className="font-medium text-slate-800">{profile.address || '-'}</span>
            {profile.gps_lat != null && profile.gps_lng != null && <a className="mt-1 inline-flex items-center gap-1 text-xs text-blue-700 hover:underline" target="_blank" rel="noreferrer" href={`https://maps.google.com/?q=${profile.gps_lat},${profile.gps_lng}`}><MapPin className="w-3 h-3" /> View saved location{profile.location_address ? ` · ${profile.location_address}` : ''}</a>}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-2.5 text-xs">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-indigo-600" /> Branch, Center &amp; Group Assignment
          </h3>
          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <div><span className="text-slate-400 block">Branch</span><span className="font-semibold text-slate-900">{profile.branch_name || '-'}</span></div>
            <div><span className="text-slate-400 block">Center / Area</span><span className="font-semibold text-slate-900">{profile.location_name || '-'}</span></div>
            <div><span className="text-slate-400 block">Group</span><span className="font-semibold text-slate-900">{profile.group_name ? `${profile.group_code || ''} ${profile.group_name}` : 'Individual (No Group)'}</span></div>
            <div><span className="text-slate-400 block">Status</span><StatusBadge status={profile.status || 'ACTIVE'} /></div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-2.5 text-xs">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-indigo-600" /> Nominee &amp; Guarantor Details
          </h3>
          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <div><span className="text-slate-400 block">Nominee Name</span><span className="font-semibold text-slate-900">{profile.nominee_name || '-'}</span></div>
            <div><span className="text-slate-400 block">Relation / Age</span><span className="font-semibold text-slate-900">{profile.nominee_relation || '-'}{profile.nominee_age ? ` · ${profile.nominee_age} yrs` : ''}</span></div>
            <div><span className="text-slate-400 block">Nominee Mobile</span><span className="font-mono-num font-semibold text-slate-900">{profile.nominee_mobile || '-'}</span></div>
            <div><span className="text-slate-400 block">Nominee ID Ref</span><span className="font-mono-num font-semibold text-slate-900">{profile.nominee_id_ref || '-'}</span></div>
            <div><span className="text-slate-400 block">Guarantor Name</span><span className="font-semibold text-slate-900">{profile.guarantor_name || '-'}</span></div>
            <div><span className="text-slate-400 block">Guarantor Mobile</span><span className="font-mono-num font-semibold text-slate-900">{profile.guarantor_mobile || '-'}</span></div>
          </div>
        </div>
      </div>

      {/* Customer Loans & Receipts Tables */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-indigo-600" /> Loan History ({loans.length})
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                <tr>
                  <th className="py-2.5 px-3">Loan No</th>
                  <th className="py-2.5 px-3">Category / Scheme</th>
                  <th className="py-2.5 px-3 text-right">Principal</th>
                  <th className="py-2.5 px-3 text-right">Outstanding</th>
                  <th className="py-2.5 px-3 text-right">Overdue Penalty</th>
                  <th className="py-2.5 px-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loans.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-400">No loans recorded for this customer.</td>
                  </tr>
                ) : (
                  loans.map((l) => {
                    const subTab = l.loan_category === 'GROUP' ? 'group_loan' : 'individual_loan';
                    const loanHref = buildErpHref('entry', subTab, { viewLoanId: l.id });
                    return (
                      <tr key={l.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 font-mono-num font-bold text-indigo-700">
                          <a
                            href={loanHref}
                            onClick={(e) => {
                              if (onOpenLoanFullView && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
                                e.preventDefault();
                                onOpenLoanFullView(l);
                              }
                            }}
                            className="hover:underline"
                          >
                            {l.loan_no}
                          </a>
                          <div className="text-[10px] font-normal text-slate-400">{l.loan_date}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-800">{l.scheme_name || l.installment_frequency}</div>
                          <div className="text-[11px] text-slate-400">{l.loan_category}{l.group_name ? ` · ${l.group_name}` : ''}</div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num font-semibold">{formatINR(l.principal_amount)}</td>
                        <td className="py-2.5 px-3 text-right font-mono-num text-rose-600 font-semibold">{formatINR(l.outstanding_principal)}</td>
                        <td className="py-2.5 px-3 text-right font-mono-num text-amber-700 font-semibold">{formatINR(l.penalty_due || 0)}</td>
                        <td className="py-2.5 px-3"><StatusBadge status={l.loan_status} /></td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Phone className="w-4 h-4 text-emerald-600" /> Collection Receipts ({receipts.length})
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                <tr>
                  <th className="py-2.5 px-3">Receipt No</th>
                  <th className="py-2.5 px-3">Date / Loan</th>
                  <th className="py-2.5 px-3">Mode</th>
                  <th className="py-2.5 px-3 text-right">Paid</th>
                  <th className="py-2.5 px-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {receipts.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-slate-400">No collection receipts recorded yet.</td>
                  </tr>
                ) : (
                  receipts.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 font-mono-num font-semibold text-slate-800">{r.receipt_no}</td>
                      <td className="py-2.5 px-3">
                        <div className="font-mono-num text-slate-700">{r.collection_date}</div>
                        <div className="text-[11px] font-mono-num text-indigo-600">{r.loan_no} · Inst #{r.due_installment_no || '-'}</div>
                      </td>
                      <td className="py-2.5 px-3">{r.payment_mode}</td>
                      <td className="py-2.5 px-3 text-right font-mono-num font-bold text-emerald-700">{formatINR(r.paid_amount)}</td>
                      <td className="py-2.5 px-3"><StatusBadge status={r.approval_status || 'APPROVED'} /></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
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
