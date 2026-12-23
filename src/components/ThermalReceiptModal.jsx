import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, Copy, Share2, MessageSquare, CheckCircle2, X } from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { formatINR } from '../domain/loanMath.js';
import { normalizeReceiptRecord } from '../domain/ledgerEngine.js';
import { buildWhatsappReceiptPayload } from '../utils/exportUtils.js';
import { useLanguage } from '../utils/i18n.js';

export default function ThermalReceiptModal({
  receipt,
  receiptSettings = null,
  companyProfile = null,
  onClose
}) {
  const { t } = useLanguage();
  const defaultWidth = ['54MM', '58MM'].includes(String(receiptSettings?.paperSize || '').toUpperCase())
    ? '54mm'
    : '80mm';
  const [paperWidth, setPaperWidth] = useState(defaultWidth);
  const [copied, setCopied] = useState(false);
  const [smsSent, setSmsSent] = useState(false);
  const receiptPrintRef = useRef(null);

  useEffect(() => {
    setPaperWidth(defaultWidth);
  }, [defaultWidth, receipt?.receipt_no]);

  useEffect(() => {
    if (!receipt || typeof document === 'undefined') return undefined;
    document.body.classList.add('thermal-receipt-printing');
    return () => document.body.classList.remove('thermal-receipt-printing');
  }, [receipt]);

  if (!receipt) return null;

  const norm = normalizeReceiptRecord(receipt, {
    company: companyProfile,
    receiptSettings,
    isReprint: Boolean(receipt.isReprint || receipt._openedAsReprint)
  });

  const wa = buildWhatsappReceiptPayload({
    receiptNo: norm.receiptNo,
    customerName: norm.customerName,
    loanNo: norm.loanNo,
    amountPaid: norm.grandTotalPaid,
    paymentMode: norm.paymentMode,
    balanceAfter: norm.balanceAfter
  });
  const cleanPhone = String(norm.customerMobile || '').replace(/\D/g, '').slice(-10);
  const waHref = cleanPhone.length === 10
    ? `https://wa.me/91${cleanPhone}?text=${encodeURIComponent(wa.text)}`
    : wa.shareUrl;

  function logNotification(channel) {
    apiFetch('/notifications/log', {
      method: 'POST',
      body: JSON.stringify({
        channel,
        recipientMobile: cleanPhone || norm.customerMobile || '0000000000',
        recipientName: norm.customerName,
        loanNo: norm.loanNo,
        message: wa.text
      })
    }).catch(() => {});
  }

  function printReceiptOnly() {
    const receiptMarkup = receiptPrintRef.current?.outerHTML;
    if (!receiptMarkup) return;
    const printWindow = window.open('', '_blank', 'width=480,height=720');
    if (!printWindow) {
      window.alert('Please allow pop-ups to print the receipt.');
      return;
    }
    const stylesheets = Array.from(document.querySelectorAll('link[rel="stylesheet"]'))
      .map((link) => `<link rel="stylesheet" href="${link.href}">`)
      .join('');
    const inlineStyles = Array.from(document.querySelectorAll('style'))
      .map((style) => style.outerHTML)
      .join('');
    printWindow.document.open();
    printWindow.document.write(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${stylesheets}${inlineStyles}<style>
      @page { size: ${paperWidth} auto; margin: 0; }
      html, body { width: ${paperWidth}; min-width: ${paperWidth}; margin: 0 !important; padding: 0 !important; background: #fff !important; }
      body { display: block !important; }
      .receipt-print-copy { box-sizing: border-box !important; width: ${paperWidth} !important; max-width: ${paperWidth} !important; margin: 0 !important; padding: ${paperWidth === '54mm' ? '2mm' : '3mm'} !important; border: 0 !important; box-shadow: none !important; color: #111827 !important; }
      * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    </style></head><body>${receiptMarkup.replace('thermal-receipt-54mm', 'thermal-receipt-54mm receipt-print-copy').replace('thermal-receipt-80mm', 'thermal-receipt-80mm receipt-print-copy')}</body></html>`);
    printWindow.document.close();
    printWindow.onload = () => {
      printWindow.focus();
      printWindow.print();
      printWindow.onafterprint = () => printWindow.close();
    };
  }

  const showPI = receiptSettings?.showPrincipalInterest !== false;
  const showSav = receiptSettings?.showSavings !== false;
  const showBal = receiptSettings?.showOutstandingBalance !== false;
  const showStaff = receiptSettings?.showStaffName !== false;

  const isCompact = paperWidth === '54mm';

  return createPortal((
    <>
      <style media="print">{`@page { size: ${paperWidth} auto; margin: 0; }`}</style>
      <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-start justify-center p-3 sm:p-6 overflow-y-auto a4-print-backdrop thermal-receipt-print-root">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md overflow-hidden a4-print-shell thermal-receipt-wrapper my-4">
        {/* Screen-only Header Bar with 54mm / 80mm Switcher */}
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 no-print">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <div>
              <div className="text-xs font-bold text-slate-900">
                {norm.isSettlement ? 'Full Settlement Receipt' : 'Thermal Payment Receipt'}
                {norm.isReprint && (
                  <span className="ml-2 text-amber-700 font-extrabold uppercase tracking-wide">
                    [REPRINT{norm.reprintCount > 0 ? ` #${norm.reprintCount}` : ''}]
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-500 font-mono-num">
                {norm.receiptNo} · {norm.collectionDate}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setPaperWidth('54mm')}
                className={`px-2 py-1 rounded-md transition-colors ${
                  paperWidth === '54mm' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                54mm
              </button>
              <button
                type="button"
                onClick={() => setPaperWidth('80mm')}
                className={`px-2 py-1 rounded-md transition-colors ${
                  paperWidth === '80mm' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                80mm
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-200/70"
              aria-label="Close Receipt"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Thermal Receipt Body (Exact 54mm / 80mm Preview & @media print width) */}
        <div className="p-4 bg-slate-100/70 flex justify-center a4-print-backdrop">
          <div
            ref={receiptPrintRef}
            className={`bg-white border border-slate-300 text-slate-900 shadow-xs ${
              isCompact
                ? 'thermal-receipt-54mm w-[54mm] p-2.5 text-[10px]'
                : 'thermal-receipt-80mm w-[80mm] p-4 text-[11px]'
            }`}
          >
            {/* Company & Branch Header */}
            <div className="text-center border-b border-dashed border-slate-400 pb-2 mb-2 space-y-0.5">
              <div className={`font-extrabold tracking-tight text-slate-900 ${isCompact ? 'text-xs' : 'text-sm'}`}>
                {norm.companyHeader.companyName}
              </div>
              <div className="font-semibold text-slate-800">{norm.companyHeader.branchName}</div>
              {norm.companyHeader.branchAddress && (
                <div className="text-[9.5px] text-slate-600 leading-tight">{norm.companyHeader.branchAddress}</div>
              )}
              {(norm.companyHeader.contact || norm.companyHeader.registrationNo) && (
                <div className="text-[9.5px] text-slate-600 font-mono-num">
                  {norm.companyHeader.contact ? `Tel: ${norm.companyHeader.contact}` : ''}
                  {norm.companyHeader.contact && norm.companyHeader.registrationNo ? ' · ' : ''}
                  {norm.companyHeader.registrationNo ? `Reg: ${norm.companyHeader.registrationNo}` : ''}
                </div>
              )}
              {norm.companyHeader.tagline && (
                <div className="text-[9px] text-slate-500 pt-0.5">{norm.companyHeader.tagline}</div>
              )}
            </div>

            {/* Reprint or Settlement Notice Strip */}
            {(norm.isReprint || norm.isSettlement) && (
              <div className="text-center border border-slate-800 py-0.5 px-1 mb-2 font-extrabold uppercase tracking-widest text-[10px]">
                {norm.isReprint ? `*** REPRINT${norm.reprintCount > 0 ? ` (#${norm.reprintCount})` : ''} ***` : ''}
                {norm.isReprint && norm.isSettlement ? ' · ' : ''}
                {norm.isSettlement ? 'FULL SETTLEMENT' : ''}
              </div>
            )}

            {/* Receipt Metadata */}
            <div className="space-y-1 border-b border-dashed border-slate-400 pb-2 mb-2">
              <div className="flex justify-between gap-2">
                <span className="text-slate-600">Receipt No</span>
                <span className="font-mono-num font-bold">{norm.receiptNo}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-600">Date</span>
                <span className="font-mono-num font-semibold">{norm.collectionDate}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-600">Customer</span>
                <span className="font-bold text-right">{norm.customerName}</span>
              </div>
              {norm.groupName && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-600">Group</span>
                  <span className="text-right font-medium">{norm.groupName}</span>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <span className="text-slate-600">Loan A/C</span>
                <span className="font-mono-num font-semibold">{norm.loanNo}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-600">Term / Mode</span>
                <span className="font-mono-num">
                  {norm.isSettlement ? 'CLOSE' : `#${norm.installmentNo}`} · {norm.paymentMode}
                </span>
              </div>
              {norm.paymentRef && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-600">Ref / UTR</span>
                  <span className="font-mono-num truncate">{norm.paymentRef}</span>
                </div>
              )}
            </div>

            {/* Amount Breakdown */}
            <div className="space-y-1 border-b border-dashed border-slate-400 pb-2 mb-2">
              {showPI && (
                <>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-600">Principal Paid</span>
                    <span className="font-mono-num">{formatINR(norm.principalPaid)}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-600">Interest Paid</span>
                    <span className="font-mono-num">{formatINR(norm.interestPaid)}</span>
                  </div>
                </>
              )}
              {showSav && norm.savingsPaid > 0 && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-600">Member Savings</span>
                  <span className="font-mono-num">{formatINR(norm.savingsPaid)}</span>
                </div>
              )}
              {norm.penaltyPaid > 0 && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-600">{norm.isSettlement ? 'Charges / Penalty' : 'Penalty'}</span>
                  <span className="font-mono-num">{formatINR(norm.penaltyPaid)}</span>
                </div>
              )}
              <div className={`flex justify-between gap-2 pt-1.5 mt-1 border-t border-slate-300 font-extrabold ${isCompact ? 'text-xs' : 'text-sm'}`}>
                <span>{t('common.totalPaid', 'TOTAL PAID')}</span>
                <span className="font-mono-num">{formatINR(norm.grandTotalPaid)}</span>
              </div>
              {showBal && (
                <div className="flex justify-between gap-2 text-[10px]">
                  <span className="text-slate-600">Balance After</span>
                  <span className="font-mono-num font-bold">{formatINR(norm.balanceAfter)}</span>
                </div>
              )}
            </div>

            {/* Staff & Footer */}
            <div className="text-center space-y-1 text-[9.5px] text-slate-600">
              {showStaff && (
                <div>
                  Collected By: <strong className="text-slate-900">{norm.staffName}</strong>
                  {norm.approvalStatus === 'PENDING' ? ' (Pending Approval)' : ''}
                </div>
              )}
              <div className="pt-0.5 text-slate-500">
                {receiptSettings?.footerNote || t('common.thankYou', 'Thank you for your timely installment payment.')}
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Actions */}
        <div className="px-4 py-3 bg-white border-t border-slate-200 flex flex-wrap justify-end gap-2 no-print">
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(wa.text);
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
          >
            <Copy className="w-3.5 h-3.5" /> {copied ? 'Copied' : 'Copy'}
          </button>
          <button
            type="button"
            onClick={() => {
              logNotification('SMS');
              setSmsSent(true);
              setTimeout(() => setSmsSent(false), 2200);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-sky-700 bg-sky-50 border border-sky-200 rounded-lg hover:bg-sky-100"
          >
            <MessageSquare className="w-3.5 h-3.5" /> {smsSent ? 'SMS Logged' : 'SMS'}
          </button>
          <a
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => logNotification('WHATSAPP')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100"
          >
            <Share2 className="w-3.5 h-3.5" /> WhatsApp
          </a>
          <button
            type="button"
            onClick={printReceiptOnly}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700"
          >
            <Printer className="w-3.5 h-3.5" /> Print ({paperWidth})
          </button>
        </div>
      </div>
      </div>
    </>
  ), document.body);
}
