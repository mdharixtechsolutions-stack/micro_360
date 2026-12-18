import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, AlertTriangle, MoreVertical } from 'lucide-react';
import ThermalReceiptModal from './ThermalReceiptModal.jsx';

export function Modal({ open, title, subtitle, onClose, maxWidth = 'max-w-lg', children }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto overscroll-contain">
      <div className={`bg-white border border-slate-200 rounded-xl w-full min-w-0 ${maxWidth} max-h-[calc(100dvh-1.5rem)] flex flex-col p-4 sm:p-6 shadow-xl`}>
        <div className="flex shrink-0 items-start justify-between gap-3 sm:gap-4 border-b border-slate-100 pb-3.5 mb-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900 break-words">{title}</h3>
            {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain">
          {children}
        </div>
      </div>
    </div>
  );
}

export function ConfirmDialog({ open, title, message, confirmLabel = 'Confirm', danger = false, onConfirm, onCancel }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto overscroll-contain">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-sm min-w-0 p-4 sm:p-5 space-y-4 shadow-xl">
        <div className="flex items-start gap-3">
          <AlertTriangle className={`w-5 h-5 shrink-0 mt-0.5 ${danger ? 'text-rose-600' : 'text-amber-600'}`} />
          <div>
            <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
            <p className="text-xs text-slate-600 mt-1">{message}</p>
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-3.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`px-3.5 py-1.5 text-xs font-medium text-white rounded-lg ${
              danger ? 'bg-rose-600 hover:bg-rose-700' : 'bg-indigo-600 hover:bg-indigo-700'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function RowActionMenu({ actions = [] }) {
  const visibleActions = actions.filter((a) => a && !a.hidden);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);

  function updatePosition() {
    const trigger = triggerRef.current;
    if (!trigger || typeof window === 'undefined') return;
    const rect = trigger.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const width = Math.min(192, Math.max(0, viewportWidth - 16));
    const maxHeight = Math.min(320, Math.max(0, viewportHeight - 16), visibleActions.length * 36 + 8);
    const spaceBelow = viewportHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openBelow = spaceBelow >= maxHeight + 8 || spaceBelow >= spaceAbove;
    const top = Math.max(8, Math.min(
      openBelow ? rect.bottom + 4 : rect.top - maxHeight - 4,
      viewportHeight - maxHeight - 8
    ));
    const left = Math.max(8, Math.min(rect.right - width, viewportWidth - width - 8));
    setPosition({ top, left, width, maxHeight });
  }

  useEffect(() => {
    if (!open) return;
    function onDocClick(e) {
      if (!triggerRef.current?.contains(e.target) && !menuRef.current?.contains(e.target)) {
        setOpen(false);
      }
    }
    function onKey(e) {
      if (e.key === 'Escape') setOpen(false);
    }
    updatePosition();
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, visibleActions.length]);

  if (visibleActions.length === 0) return null;

  return (
    <div className="relative inline-block text-left">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          if (open) {
            setOpen(false);
          } else {
            updatePosition();
            setOpen(true);
          }
        }}
        className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
        aria-label="Row actions"
        aria-expanded={open}
      >
        <MoreVertical className="w-4 h-4" />
      </button>
      {open && position && createPortal(
        <div
          ref={menuRef}
          className="fixed overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-xl py-1 z-[100]"
          style={{ top: position.top, left: position.left, width: position.width, maxHeight: position.maxHeight }}
        >
          {visibleActions.map((act, idx) => {
            const Icon = act.icon;
            return (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  setOpen(false);
                  act.onClick?.();
                }}
                className={`w-full flex items-center gap-2 px-3 py-2 text-xs text-left transition-colors ${
                  act.danger
                    ? 'text-rose-600 hover:bg-rose-50'
                    : act.highlight
                    ? 'text-indigo-700 font-medium hover:bg-indigo-50'
                    : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                {Icon && <Icon className="w-3.5 h-3.5 shrink-0" />}
                <span className="truncate">{act.label}</span>
              </button>
            );
          })}
        </div>,
        document.body
      )}
    </div>
  );
}

export function Pagination({ page, pageSize, total, onPageChange }) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;
  return (
    <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between text-xs text-slate-600">
      <span className="tabular-nums">
        Showing {Math.min((page - 1) * pageSize + 1, total)}–{Math.min(page * pageSize, total)} of {total}
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="px-2.5 py-1 border border-slate-200 bg-white rounded-md disabled:opacity-40 hover:bg-slate-100"
        >
          Previous
        </button>
        <span className="px-2 tabular-nums">
          Page {page} / {totalPages}
        </span>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="px-2.5 py-1 border border-slate-200 bg-white rounded-md disabled:opacity-40 hover:bg-slate-100"
        >
          Next
        </button>
      </div>
    </div>
  );
}

export function StatusBadge({ status }) {
  const s = String(status || '').toUpperCase();
  let cls = 'bg-slate-100 text-slate-700 border-slate-200';
  if (['ACTIVE', 'APPROVED', 'DISBURSED', 'VERIFIED', 'PAID', 'PRESENT', 'CLOSED', 'GRT_DONE', 'GRT DONE', 'CONVERTED'].includes(s)) {
    cls = 'bg-emerald-50 text-emerald-700 border-emerald-200';
  } else if (['PENDING', 'PARTIAL', 'HALF_DAY', 'LATE', 'DUE_TODAY', 'GRT_2', 'GRT 2', 'GRT_3', 'GRT 3', 'VISITED'].includes(s)) {
    cls = 'bg-amber-50 text-amber-700 border-amber-200';
  } else if (['INACTIVE', 'REJECTED', 'OVERDUE', 'ABSENT', 'UNPAID'].includes(s)) {
    cls = 'bg-rose-50 text-rose-700 border-rose-200';
  } else if (['SPECIAL FLOW', 'SPECIAL_FLOW', 'YES', 'CAPITAL_ACCOUNT', 'CAPITAL ACCOUNT'].includes(s)) {
    cls = 'bg-violet-50 text-violet-700 border-violet-200';
  } else if (['UPCOMING', 'GROUP', 'INDIVIDUAL', 'FLAT', 'IRR', 'BANK_ACCOUNT', 'BANK ACCOUNT', 'CONFIRMED', 'GRT_1', 'GRT 1', 'MONTHLY'].includes(s)) {
    cls = 'bg-indigo-50 text-indigo-700 border-indigo-200';
  }
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 text-[11px] font-semibold rounded-md border ${cls}`}>
      {String(status || '').replace(/_/g, ' ')}
    </span>
  );
}

export function StatusText({ status }) {
  return <StatusBadge status={status} />;
}

export function AlertBanner({ type = 'error', message, onDismiss }) {
  if (!message) return null;
  const isSuccess = type === 'success';
  return (
    <div
      className={`px-4 py-2.5 rounded-lg border text-xs flex items-center justify-between gap-3 ${
        isSuccess
          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
          : 'bg-rose-50 border-rose-200 text-rose-800'
      }`}
    >
      <span>{message}</span>
      {onDismiss && (
        <button type="button" onClick={onDismiss} className="font-semibold hover:opacity-70">
          Dismiss
        </button>
      )}
    </div>
  );
}

export function PrintableReceiptModal({ receipt, receiptSettings, companyProfile, onClose }) {
  return (
    <ThermalReceiptModal
      receipt={receipt}
      receiptSettings={receiptSettings}
      companyProfile={companyProfile}
      onClose={onClose}
    />
  );
}
