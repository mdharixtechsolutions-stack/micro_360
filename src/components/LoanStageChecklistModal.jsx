import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  FileCheck2,
  Upload,
  Eye,
  ShieldCheck,
  XCircle,
  ArrowRightCircle
} from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { formatINR } from '../utils/finance.js';
import { Modal, AlertBanner, StatusBadge } from './UiPrimitives.jsx';

const DEFAULT_STAGE_STEPS = [
  { key: 'SURVEY_DRAFT', label: 'Survey / Draft' },
  { key: 'GRT_KYC_CHECK', label: 'GRT / KYC Check' },
  { key: 'PENDING_APPROVAL', label: 'Pending Approval' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'DISBURSED', label: 'Disbursed' },
  { key: 'ACTIVE', label: 'Active' },
  { key: 'CLOSED', label: 'Closed' }
];

export default function LoanStageChecklistModal({
  open,
  onClose,
  loanId,
  canVerify = true,
  onUpdated
}) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [data, setData] = useState({ loan: null, stageSteps: DEFAULT_STAGE_STEPS, stages: [], documents: [] });
  const [nextStage, setNextStage] = useState('GRT_KYC_CHECK');
  const [stageRemarks, setStageRemarks] = useState('');
  const [docRemarks, setDocRemarks] = useState('');
  const [previewDoc, setPreviewDoc] = useState(null);

  async function loadData() {
    if (!open || !loanId) return;
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch(`/loans/${loanId}/stages-docs`);
      setData(res);
      const steps = res.stageSteps || DEFAULT_STAGE_STEPS;
      const curKey = res.loan?.stage_status || 'ACTIVE';
      const curIdx = steps.findIndex((s) => s.key === curKey);
      const suggested = curIdx >= 0 && curIdx < steps.length - 1 ? steps[curIdx + 1].key : curKey;
      setNextStage(suggested);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, [open, loanId]);

  async function handleUpdateStage(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await apiFetch(`/loans/${loanId}/stages`, {
        method: 'POST',
        body: JSON.stringify({ stageKey: nextStage, remarks: stageRemarks })
      });
      setStageRemarks('');
      setNotice('Loan stage updated cleanly.');
      await loadData();
      onUpdated?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  function handleUploadFile(doc, file) {
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      setError('Document file must be smaller than 3 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => {
      setError('Unable to read the selected file.');
    };
    reader.onload = async () => {
      setSaving(true);
      setError('');
      try {
        await apiFetch(`/loans/${loanId}/documents`, {
          method: 'POST',
          body: JSON.stringify({
            docType: doc.doc_type,
            docLabel: doc.doc_label,
            status: 'UPLOADED',
            fileData: String(reader.result || ''),
            remarks: `Uploaded ${file.name}`
          })
        });
        setNotice(`${doc.doc_label} uploaded and queued for verification.`);
        await loadData();
        onUpdated?.();
      } catch (err) {
        setError(err.message);
      } finally {
        setSaving(false);
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleDocDecision(doc, status) {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await apiFetch(`/loans/${loanId}/documents`, {
        method: 'POST',
        body: JSON.stringify({
          docType: doc.doc_type,
          docLabel: doc.doc_label,
          status,
          remarks: docRemarks || (status === 'VERIFIED' ? 'Document verified by officer' : 'Document rejected — re-upload required')
        })
      });
      setDocRemarks('');
      setNotice(`${doc.doc_label} marked as ${status}.`);
      await loadData();
      onUpdated?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const loan = data.loan;
  const steps = data.stageSteps || DEFAULT_STAGE_STEPS;
  const stages = data.stages || [];
  const documents = data.documents || [];
  const curStageKey = String(loan?.stage_status || 'ACTIVE').toUpperCase();
  const curStageIdx = steps.findIndex((s) => s.key === curStageKey);
  const stageLogByKey = stages.reduce((map, row) => {
    map[row.stage_key] = row;
    return map;
  }, {});

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={loan ? `Loan Stage Tracker & Document Checklist — ${loan.loan_no}` : 'Loan Stage & KYC Checklist'}
      subtitle={loan ? `${loan.customer_name} · Sanctioned ${formatINR(loan.principal_amount)} · ${loan.branch_name || ''}` : 'Track disbursement stages and KYC document verification'}
      maxWidth="max-w-4xl"
    >
      <div className="space-y-5">
        {error && <AlertBanner message={error} onDismiss={() => setError('')} />}
        {notice && <AlertBanner type="success" message={notice} onDismiss={() => setNotice('')} />}

        {loading && !loan ? (
          <div className="py-12 text-center text-sm text-slate-500">Loading stage timeline and KYC checklist...</div>
        ) : (
          <>
            {/* Section 1: Visual 7-Step Stage Tracker */}
            <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                    1. Visual Loan Stage Progress
                  </h4>
                  <p className="text-[11px] text-slate-500">
                    End-to-end lifecycle from Survey / Draft through GRT, Approval, Disbursement &amp; Closure
                  </p>
                </div>
                <StatusBadge status={curStageKey} />
              </div>

              {curStageKey === 'REJECTED' && (
                <div className="px-3 py-2 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium">
                  This loan application was rejected at approval stage.
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
                {steps.map((step, idx) => {
                  const logEntry = stageLogByKey[step.key];
                  const isDone = Boolean(logEntry) || (curStageIdx >= 0 && idx < curStageIdx);
                  const isCurrent = curStageKey === step.key;
                  return (
                    <div
                      key={step.key}
                      className={`rounded-xl border p-2.5 flex flex-col justify-between gap-1.5 transition-colors ${
                        isCurrent
                          ? 'bg-blue-50 border-blue-400 ring-1 ring-blue-200'
                          : isDone
                          ? 'bg-emerald-50/70 border-emerald-200'
                          : 'bg-white border-slate-200 opacity-75'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[10px] font-mono-num font-bold text-slate-500">0{idx + 1}</span>
                        {isCurrent ? (
                          <ArrowRightCircle className="w-4 h-4 text-blue-600 shrink-0" />
                        ) : isDone ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        ) : (
                          <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        )}
                      </div>
                      <div className="text-[11px] font-bold text-slate-900 leading-tight">{step.label}</div>
                      <div className="text-[10px] text-slate-500 leading-tight">
                        {logEntry ? (
                          <>
                            <div className="font-mono-num text-slate-700">{String(logEntry.created_at || logEntry.event_time || '').slice(0, 16)}</div>
                            <div className="truncate">{logEntry.acted_by_name || logEntry.updated_by_name || 'System'}</div>
                          </>
                        ) : (
                          <span>Pending</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {canVerify && (
                <form onSubmit={handleUpdateStage} className="pt-2 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                  <div className="sm:col-span-4">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Transition Stage To</label>
                    <select
                      value={nextStage}
                      onChange={(e) => setNextStage(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
                    >
                      {steps.map((s) => (
                        <option key={s.key} value={s.key}>
                          {s.label}
                        </option>
                      ))}
                      <option value="REJECTED">Rejected</option>
                    </select>
                  </div>
                  <div className="sm:col-span-5">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Stage Audit Remarks</label>
                    <input
                      type="text"
                      value={stageRemarks}
                      onChange={(e) => setStageRemarks(e.target.value)}
                      placeholder="Verification or disbursement note..."
                      className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <button
                      type="submit"
                      disabled={saving}
                      className="w-full px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50"
                    >
                      {saving ? 'Updating...' : 'Record Stage'}
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Section 2: KYC & Loan Document Checklist */}
            <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FileCheck2 className="w-4 h-4 text-blue-600" />
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                    2. KYC &amp; Loan Document Checklist
                  </h4>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-mono-num text-slate-600">
                    Verified: <strong>{documents.filter((d) => d.status === 'VERIFIED').length}</strong> / {documents.length}
                  </span>
                </div>
              </div>

              {canVerify && (
                <div className="px-4 py-2 bg-slate-50/50 border-b border-slate-100 flex items-center gap-2">
                  <input
                    type="text"
                    value={docRemarks}
                    onChange={(e) => setDocRemarks(e.target.value)}
                    placeholder="Optional verification / rejection note applied when verifying or rejecting a document..."
                    className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-800"
                  />
                </div>
              )}

              <div className="divide-y divide-slate-100">
                {documents.map((doc) => (
                  <div key={doc.doc_type} className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50/70">
                    <div className="space-y-0.5 min-w-[200px]">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-slate-900">{doc.doc_label}</span>
                        <StatusBadge status={doc.status} />
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {doc.verified_by_name ? `Updated by ${doc.verified_by_name}` : 'Awaiting upload'}
                        {doc.verified_at ? ` · ${String(doc.verified_at).slice(0, 16)}` : ''}
                        {doc.remarks ? ` · ${doc.remarks}` : ''}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {doc.file_data && (
                        <button
                          type="button"
                          onClick={() => setPreviewDoc(doc)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                        >
                          <Eye className="w-3.5 h-3.5" /> Preview
                        </button>
                      )}
                      <label className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer">
                        <Upload className="w-3.5 h-3.5" /> Upload
                        <input
                          type="file"
                          accept="image/*,application/pdf"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleUploadFile(doc, f);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      {canVerify && (
                        <>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleDocDecision(doc, 'VERIFIED')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" /> Verify
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleDocDecision(doc, 'REJECTED')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg"
                          >
                            <XCircle className="w-3.5 h-3.5" /> Reject
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Inline Document Preview Lightbox */}
            {previewDoc && (
              <div className="border border-blue-200 rounded-xl p-3 bg-blue-50/30 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900">Document Preview: {previewDoc.doc_label}</span>
                  <button
                    type="button"
                    onClick={() => setPreviewDoc(null)}
                    className="text-xs font-semibold text-slate-600 hover:text-slate-900"
                  >
                    Close Preview
                  </button>
                </div>
                {String(previewDoc.file_data || '').startsWith('data:application/pdf') ? (
                  <iframe
                    src={previewDoc.file_data}
                    title={previewDoc.doc_label}
                    className="w-full h-72 rounded-lg border border-slate-200 bg-white"
                  />
                ) : (
                  <img
                    src={previewDoc.file_data}
                    alt={previewDoc.doc_label}
                    className="max-h-72 rounded-lg border border-slate-200 mx-auto bg-white"
                  />
                )}
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
