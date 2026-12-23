import React from 'react';
import { Printer, FileDown, X, User, CheckCircle2 } from 'lucide-react';
import { jsPDF } from 'jspdf';
import { calculateAgeFromDob, formatINR } from '../utils/finance.js';
import { printElement } from '../utils/printUtils.js';

function normalizeLoanApplicationData(src) {
  if (!src) return null;
  const isSnake = src.loan_no !== undefined || src.loan_category !== undefined || src.customer_name !== undefined;
  if (!isSnake) {
    const dob = src.customerDob || '';
    const nomDob = src.nomineeDob || '';
    return {
      loanNo: src.loanNo || 'DRAFT-APP',
      loanCategory: String(src.loanCategory || 'INDIVIDUAL').toUpperCase(),
      loanDate: src.loanDate || new Date().toISOString().slice(0, 10),
      firstDueDate: src.firstDueDate || '',
      branchName: src.branchName || '-',
      locationName: src.locationName || '-',
      staffName: src.staffName || '-',
      staffCode: src.staffCode || '-',
      customerCode: src.customerCode || 'NEW',
      customerName: src.customerName || '-',
      customerMobile: src.customerMobile || '-',
      customerDob: dob,
      customerAge: src.customerAge || calculateAgeFromDob(dob) || '-',
      customerBloodRelation: src.customerBloodRelation || '',
      customerGender: src.customerGender || '-',
      customerOccupation: src.customerOccupation || '-',
      customerAadhaar: src.customerAadhaar || '-',
      customerPan: src.customerPan || '-',
      customerKycStatus: src.customerKycStatus || 'VERIFIED',
      customerAddress: src.customerAddress || '-',
      customerPhotoData: src.customerPhotoData || '',
      customerThumbData: src.customerThumbData || '',
      customerSignatureData: src.customerSignatureData || '',
      nomineeName: src.nomineeName || '-',
      nomineeRelation: src.nomineeRelation || '-',
      nomineeDob: nomDob,
      nomineeAge: src.nomineeAge || calculateAgeFromDob(nomDob) || '-',
      nomineeMobile: src.nomineeMobile || '-',
      nomineeIdRef: src.nomineeIdRef || '-',
      nomineeAddress: src.nomineeAddress || '-',
      nomineePhotoData: src.nomineePhotoData || '',
      nomineeSignatureData: src.nomineeSignatureData || '',
      guarantorName: src.guarantorName || '',
      guarantorMobile: src.guarantorMobile || '',
      guarantorRelation: src.guarantorRelation || '',
      groupCode: src.groupCode || '',
      groupName: src.groupName || '',
      batchVoucherNo: src.batchVoucherNo || '',
      collectionDay: src.collectionDay || '',
      grtStage: src.grtStage || '',
      grtSpecialFlow: src.grtSpecialFlow || 'NO',
      schemeBased: src.schemeBased !== false,
      schemeName: src.schemeName || 'Direct / Custom Loan',
      principalAmount: Number(src.principalAmount || 0),
      interestBasis: String(src.interestBasis || 'ANNUAL').toUpperCase(),
      monthlyInterestRate: Number(src.monthlyInterestRate || 0),
      monthlyStyle: src.monthlyStyle || '',
      interestType: src.interestType || 'FLAT',
      interestMethod: src.interestMethod || 'POST',
      interestRate: Number(src.interestRate || 0),
      tenure: Number(src.tenure || 0),
      installmentFrequency: src.installmentFrequency || 'WEEKLY',
      installmentAmount: Number(src.installmentAmount || 0),
      processingFee: Number(src.processingFee || 0),
      insuranceFee: Number(src.insuranceFee || 0),
      extraFee: Number(src.extraFee || src.extraFees || 0),
      savingsPerTerm: Number(src.savingsPerTerm || 0),
      totalInterest: Number(src.totalInterest || 0),
      totalRepayable: Number(src.totalRepayable || 0),
      netDisbursement: Number(src.netDisbursement || 0),
      disbursementMode: src.disbursementMode || 'CASH'
    };
  }

  const dob = src.customer_dob || '';
  const nomDob = src.nominee_dob || '';
  return {
    loanNo: src.loan_no || '-',
    loanCategory: String(src.loan_category || 'INDIVIDUAL').toUpperCase(),
    loanDate: src.loan_date || '-',
    firstDueDate: src.first_due_date || '',
    branchName: src.branch_name || '-',
    locationName: src.location_name || '-',
    staffName: src.staff_name || '-',
    staffCode: src.staff_code || '-',
    customerCode: src.customer_code || '-',
    customerName: src.customer_name || '-',
    customerMobile: src.customer_mobile || '-',
    customerDob: dob,
    customerAge: calculateAgeFromDob(dob) || '-',
    customerBloodRelation: src.customer_blood_relation || '',
    customerGender: src.customer_gender || '-',
    customerOccupation: src.customer_occupation || '-',
    customerAadhaar: src.customer_aadhaar || '-',
    customerPan: src.customer_pan || '-',
    customerKycStatus: src.customer_kyc_status || 'VERIFIED',
    customerAddress: src.customer_address || '-',
    customerPhotoData: src.customer_photo_data || '',
    customerThumbData: src.customer_thumb_data || src.profile_thumb_data || '',
    customerSignatureData: src.customer_signature_data || src.profile_signature_data || '',
    nomineeName: src.nominee_name || '-',
    nomineeRelation: src.nominee_relation || '-',
    nomineeDob: nomDob,
    nomineeAge: calculateAgeFromDob(nomDob) || src.nominee_age || '-',
    nomineeMobile: src.nominee_mobile || '-',
    nomineeIdRef: src.nominee_id_ref || '-',
    nomineeAddress: src.nominee_address || '-',
    nomineePhotoData: src.nominee_photo_data || '',
    nomineeSignatureData: src.nominee_signature_data || src.profile_nominee_signature_data || '',
    guarantorName: src.guarantor_name || '',
    guarantorMobile: src.guarantor_mobile || '',
    guarantorRelation: src.guarantor_relation || '',
    groupCode: src.group_code || '',
    groupName: src.group_name || '',
    batchVoucherNo: src.batch_voucher_no || '',
    collectionDay: src.collection_day || '',
    grtStage: src.grt_stage || '',
    grtSpecialFlow: src.grt_special_flow || 'NO',
    schemeBased: Number(src.scheme_based ?? 1) === 1,
    schemeName: src.scheme_name || 'Direct / Custom Loan',
    principalAmount: Number(src.principal_amount || 0),
    interestBasis: String(src.interest_basis || 'ANNUAL').toUpperCase(),
    monthlyInterestRate: Number(src.monthly_interest_rate || 0),
    monthlyStyle: src.monthly_style || '',
    interestType: src.interest_type || 'FLAT',
    interestMethod: src.interest_method || 'POST',
    interestRate: Number(src.interest_rate || 0),
    tenure: Number(src.tenure || 0),
    installmentFrequency: src.installment_frequency || 'WEEKLY',
    installmentAmount: Number(src.installment_amount || 0),
    processingFee: Number(src.processing_fee || 0),
    insuranceFee: Number(src.insurance_fee || 0),
    extraFee: Number(src.extra_fee || 0),
    savingsPerTerm: Number(src.savings_per_term || 0),
    totalInterest: Number(src.total_interest || 0),
    totalRepayable: Number(src.total_repayable || 0),
    netDisbursement: Number(src.net_disbursement || src.principal_amount || 0),
    disbursementMode: src.disbursement_mode || 'CASH'
  };
}

function pdfCurrency(val) {
  return `INR ${Number(val || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export default function A4LoanApplicationModal({ application, settings, onClose }) {
  const data = normalizeLoanApplicationData(application);
  if (!data) return null;

  const tpl = settings?.loan_application_design || {};
  const company = settings?.company_profile || {};
  const isGroup = data.loanCategory === 'GROUP';

  const rateDisplay = data.interestBasis === 'MONTHLY'
    ? `${data.monthlyInterestRate}% / month (${data.interestRate}% p.a. · ${String(data.monthlyStyle || 'MONTHLY_FLAT').replace(/_/g, ' ')})`
    : `${data.interestRate}% p.a. (${data.interestType} · ${data.interestMethod})`;

  function handleExportPdf() {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const left = 14;
    const width = 182;
    let y = 14;

    doc.setDrawColor(180, 195, 220);
    doc.rect(10, 10, 190, 277);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text(company.companyName || 'Micro360 Micro Finance Services', 105, y, { align: 'center' });
    y += 5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(`${company.address || ''} ${company.phone ? `· Tel: ${company.phone}` : ''}`, 105, y, { align: 'center' });
    y += 6;

    doc.setFillColor(240, 245, 255);
    doc.rect(left, y - 4, width, 8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(tpl.formTitle || 'MICRO360 LOAN APPLICATION & SANCTION FORM', 105, y + 1.5, { align: 'center' });
    y += 10;

    // Header Meta
    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.text(`Application No: ${data.loanNo}`, left, y);
    doc.text(`Date: ${data.loanDate}`, 110, y);
    y += 5;
    doc.setFont('helvetica', 'normal');
    doc.text(`Branch: ${data.branchName}`, left, y);
    doc.text(`Staff: ${data.staffName} (${data.staffCode || '-'})`, 110, y);
    y += 7;

    // Customer Details + Photo Box
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text('1. Customer Details', left, y);
    y += 2;
    doc.line(left, y, left + width, y);
    y += 5;

    // Photo box on right
    doc.rect(162, y - 2, 30, 34);
    if (data.customerPhotoData && data.customerPhotoData.startsWith('data:image/')) {
      try {
        const fmt = data.customerPhotoData.includes('image/png') ? 'PNG' : 'JPEG';
        doc.addImage(data.customerPhotoData, fmt, 163, y - 1, 28, 32);
      } catch (_) {
        doc.setFontSize(7);
        doc.text('Customer Photo', 177, y + 15, { align: 'center' });
      }
    } else {
      doc.setFontSize(7.5);
      doc.setFont('helvetica', 'normal');
      doc.text('Applicant', 177, y + 13, { align: 'center' });
      doc.text('Photo', 177, y + 17, { align: 'center' });
    }

    doc.setFontSize(8.8);
    const custLines = [
      `Customer ID: ${data.customerCode}   |   Name: ${data.customerName}`,
      `Mobile: ${data.customerMobile}   |   Gender: ${data.customerGender}   |   DOB / Age: ${data.customerDob || '-'} (${data.customerAge} yrs)   |   Blood Relation: ${data.customerBloodRelation || '-'}`,
      `Occupation: ${data.customerOccupation || '-'}   |   KYC Status: ${data.customerKycStatus}`,
      `Aadhaar: ${data.customerAadhaar || '-'}   |   PAN: ${data.customerPan || '-'}`,
      `Address: ${data.customerAddress}`
    ];
    custLines.forEach((line) => {
      const wrapped = doc.splitTextToSize(line, 144);
      doc.text(wrapped, left, y);
      y += wrapped.length * 4.8;
    });
    y = Math.max(y + 4, 88);

    // Nominee Details
    if (tpl.includeNominee !== false) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.text('2. Nominee Details', left, y);
      y += 2;
      doc.line(left, y, left + width, y);
      y += 5;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.8);
      doc.text(`Nominee Name: ${data.nomineeName}   |   Relation: ${data.nomineeRelation}   |   Age: ${data.nomineeAge}`, left, y);
      y += 5;
      doc.text(`Mobile: ${data.nomineeMobile}   |   ID Ref: ${data.nomineeIdRef}`, left, y);
      y += 5;
      doc.text(`Address: ${data.nomineeAddress}`, left, y);
      y += 7;
    }

    // Loan Details (Focused on the Active Loan Category)
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text(isGroup ? '3. Group Loan Details' : '3. Individual Loan Details', left, y);
    y += 2;
    doc.line(left, y, left + width, y);
    y += 5;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    if (isGroup) {
      doc.text(`Group: ${data.groupName || '-'} (${data.groupCode || '-'})   |   Batch Voucher: ${data.batchVoucherNo || '-'}   |   GRT: ${data.grtStage || 'GRT 1'}`, left, y);
      y += 4.5;
      doc.text(`Scheme: ${data.schemeName}   |   Principal: ${pdfCurrency(data.principalAmount)}   |   Fees: ${pdfCurrency(data.processingFee + data.insuranceFee + data.extraFee)}   |   Net Disbursed: ${pdfCurrency(data.netDisbursement)}`, left, y);
      y += 4.5;
      doc.text(`Rate: ${rateDisplay}   |   Tenure: ${data.tenure} (${data.installmentFrequency})   |   EMI: ${pdfCurrency(data.installmentAmount)}   |   First Due: ${data.firstDueDate || '-'}`, left, y);
      y += 7;
    } else {
      const modeLabel = data.interestBasis === 'MONTHLY' ? 'Monthly Interest Based' : (data.schemeBased ? 'Scheme Based' : 'Direct / Custom');
      doc.text(`Mode: ${modeLabel}   |   Scheme: ${data.schemeName}   |   Location: ${data.locationName}`, left, y);
      y += 4.5;
      doc.text(`Principal: ${pdfCurrency(data.principalAmount)}   |   Fees (Proc + Ins + Other): ${pdfCurrency(data.processingFee + data.insuranceFee + data.extraFee)}   |   Net Disbursed: ${pdfCurrency(data.netDisbursement)}`, left, y);
      y += 4.5;
      doc.text(`Rate: ${rateDisplay}   |   Tenure: ${data.tenure} (${data.installmentFrequency})   |   EMI: ${pdfCurrency(data.installmentAmount)}   |   First Due: ${data.firstDueDate || '-'}`, left, y);
      y += 7;
    }

    if (tpl.includeGuarantor !== false) {
      doc.setFontSize(8.8);
      doc.setFont('helvetica', 'bold');
      doc.text('Guarantor Details:', left, y);
      doc.setFont('helvetica', 'normal');
      doc.text(`${data.guarantorName || 'Not Recorded'} ${data.guarantorMobile ? `· Mobile: ${data.guarantorMobile}` : ''}`, left + 33, y);
      y += 6;
    }

    // Terms & Conditions
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text('4. Terms, Conditions & Declaration', left, y);
    y += 2;
    doc.line(left, y, left + width, y);
    y += 5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    const terms = [
      '1. Repayment installments must be remitted on scheduled due dates at the center meeting or branch counter.',
      '2. Processing fee, insurance charges, and applicable taxes are deducted prior to net disbursement.',
      '3. Late payment penalties or pre-closure charges apply as per approved branch policy.',
      tpl.declarationText || 'I hereby declare that the information provided above is true and complete.'
    ];
    terms.forEach((line) => {
      const wrapped = doc.splitTextToSize(line, width);
      doc.text(wrapped, left, y);
      y += wrapped.length * 4.2 + 1;
    });

    // Signatures & Thumb Impression at bottom
    const sigY = Math.max(y + 22, 248);
    const sigBoxY = sigY - 16;

    const addSigImg = (dataUrl, x, boxY, w, h) => {
      if (!dataUrl || !dataUrl.startsWith('data:image/')) return;
      try {
        const fmt = dataUrl.includes('image/png') ? 'PNG' : 'JPEG';
        doc.addImage(dataUrl, fmt, x, boxY, w, h);
      } catch (_) {}
    };

    addSigImg(data.customerSignatureData, left, sigBoxY, 38, 14);
    addSigImg(data.customerThumbData, 62, sigBoxY, 22, 14);
    addSigImg(data.nomineeSignatureData, 102, sigBoxY, 38, 14);

    doc.setDrawColor(130, 140, 155);
    doc.line(left, sigY, left + 40, sigY);
    doc.line(60, sigY, 92, sigY);
    doc.line(100, sigY, 142, sigY);
    doc.line(150, sigY, 195, sigY);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text('Customer Signature', left, sigY + 4.5);
    doc.text('Thumb Impression', 60, sigY + 4.5);
    doc.text('Nominee Signature', 100, sigY + 4.5);
    doc.text(tpl.authorizedSignatoryLabel || 'Authorized Signatory', 150, sigY + 4.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text(`Date: ${data.loanDate} · Branch: ${data.branchName}`, left, sigY + 9.5);

    doc.save(`Loan-Application-${data.loanNo}.pdf`);
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-start justify-center p-3 sm:p-6 overflow-y-auto a4-print-backdrop">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-[224mm] overflow-hidden a4-print-shell my-2">
        {/* Top Action Bar (hidden on print) */}
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 no-print">
          <div>
            <h3 className="text-sm font-bold text-slate-900">A4 Printable Loan Application Form</h3>
            <p className="text-xs text-slate-500">
              Application #{data.loanNo} · Formatted cleanly for A4 portrait printing & PDF export
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-xl hover:bg-indigo-100"
            >
              <FileDown className="w-4 h-4" /> Export A4 PDF
            </button>
            <button
              type="button"
              onClick={() => printElement('.loan-application-print-sheet', { title: 'Loan Application' })}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-xl hover:bg-indigo-700 shadow-xs"
            >
              <Printer className="w-4 h-4" /> Print A4
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-xl"
              aria-label="Close A4 Application"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable A4 Sheet */}
        <div className="p-4 sm:p-8 bg-slate-100/70 flex justify-center">
          <div className="a4-print-sheet loan-application-print-sheet bg-white border border-slate-300 shadow-sm w-full max-w-[210mm] p-6 sm:p-8 text-slate-900 text-xs space-y-5">
            {/* Document Header */}
            <div className="border-b-2 border-slate-800 pb-3.5 flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="text-lg font-extrabold tracking-tight text-slate-900">
                  {company.companyName || 'Micro360 Micro Finance Services'}
                </div>
                <div className="text-[11px] text-slate-600">
                  {company.address || 'Head Office · Microfinance Division'} {company.phone ? `· Tel: ${company.phone}` : ''}
                </div>
                {company.registrationNo && (
                  <div className="text-[11px] text-slate-500 font-mono-num">Reg. No: {company.registrationNo}</div>
                )}
              </div>
              <div className="text-right">
                <span className="inline-block px-3 py-1 rounded-md bg-indigo-50 border border-indigo-200 text-indigo-800 font-bold uppercase tracking-wide text-[11px]">
                  {tpl.formTitle || 'LOAN APPLICATION FORM'}
                </span>
              </div>
            </div>

            {/* Application Meta Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3">
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Application No</div>
                <div className="font-mono-num font-bold text-indigo-700 text-sm">{data.loanNo}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Application Date</div>
                <div className="font-mono-num font-semibold text-slate-900 text-sm">{data.loanDate}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Branch</div>
                <div className="font-semibold text-slate-900 text-sm">{data.branchName}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Staff Name & ID</div>
                <div className="font-semibold text-slate-900 text-sm">
                  {data.staffName} <span className="font-mono-num text-xs text-slate-500">({data.staffCode || '-'})</span>
                </div>
              </div>
            </div>

            {/* Section 1: Customer Details + Customer Photo Box */}
            <div className="border border-slate-300 rounded-lg overflow-hidden">
              <div className="bg-slate-100 px-3.5 py-2 border-b border-slate-300 flex items-center justify-between">
                <span className="font-bold uppercase tracking-wider text-slate-800 text-[11px]">
                  1. Customer / Applicant Details
                </span>
                <span className="font-mono-num font-semibold text-indigo-700 text-[11px]">
                  Customer ID: {data.customerCode}
                </span>
              </div>
              <div className="p-3.5 flex flex-col sm:flex-row gap-4 items-start">
                <div className="flex-1 grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2.5 w-full">
                  <div>
                    <div className="text-[10px] text-slate-500 uppercase">Full Name</div>
                    <div className="font-bold text-slate-900 text-sm">{data.customerName}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 uppercase">Mobile Number</div>
                    <div className="font-mono-num font-semibold text-slate-900">{data.customerMobile}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 uppercase">DOB / Age</div>
                    <div className="font-mono-num text-slate-900">{data.customerDob || '-'} ({data.customerAge} yrs)</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 uppercase">Blood Relation</div>
                    <div className="text-slate-900">{data.customerBloodRelation || '-'}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 uppercase">Gender / Occupation</div>
                    <div className="text-slate-900">{data.customerGender} · {data.customerOccupation || '-'}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 uppercase">Aadhaar / PAN</div>
                    <div className="font-mono-num text-slate-900">{data.customerAadhaar} {data.customerPan && data.customerPan !== '-' ? `/ ${data.customerPan}` : ''}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500 uppercase">KYC / Location</div>
                    <div className="text-slate-900">{data.customerKycStatus} · {data.locationName}</div>
                  </div>
                  <div className="col-span-2 sm:col-span-3">
                    <div className="text-[10px] text-slate-500 uppercase">Residential Address</div>
                    <div className="text-slate-800">{data.customerAddress}</div>
                  </div>
                </div>

                {/* Customer Photo Preview Box */}
                <div className="shrink-0 flex flex-col items-center">
                  <div className="w-28 h-32 rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 flex flex-col items-center justify-center overflow-hidden p-1">
                    {data.customerPhotoData ? (
                      <img src={data.customerPhotoData} alt={data.customerName} className="w-full h-full object-cover rounded" />
                    ) : (
                      <div className="text-center text-slate-400 space-y-1 px-2">
                        <User className="w-6 h-6 mx-auto opacity-60" />
                        <div className="text-[10px] font-semibold leading-tight">Customer Photo</div>
                      </div>
                    )}
                  </div>
                  <span className="text-[10px] text-slate-500 mt-1 font-medium">Applicant Photo</span>
                </div>
              </div>
            </div>

            {/* Section 2: Nominee Details */}
            {tpl.includeNominee !== false && (
              <div className="border border-slate-300 rounded-lg overflow-hidden">
                <div className="bg-slate-100 px-3.5 py-2 border-b border-slate-300 font-bold uppercase tracking-wider text-slate-800 text-[11px]">
                  2. Nominee Details
                </div>
                <div className="p-3.5 flex items-start justify-between gap-4">
                  <div className="flex-1 grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2">
                    <div>
                      <div className="text-[10px] text-slate-500 uppercase">Nominee Name</div>
                      <div className="font-bold text-slate-900">{data.nomineeName}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500 uppercase">Relationship</div>
                      <div className="text-slate-900">{data.nomineeRelation}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500 uppercase">Age / DOB</div>
                      <div className="font-mono-num text-slate-900">{data.nomineeAge} yrs {data.nomineeDob ? `(${data.nomineeDob})` : ''}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500 uppercase">Mobile</div>
                      <div className="font-mono-num text-slate-900">{data.nomineeMobile}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500 uppercase">Nominee ID Ref</div>
                      <div className="font-mono-num text-slate-900">{data.nomineeIdRef}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500 uppercase">Nominee Address</div>
                      <div className="text-slate-800">{data.nomineeAddress}</div>
                    </div>
                  </div>
                  {data.nomineePhotoData && (
                    <div className="shrink-0 w-16 h-20 rounded border border-slate-300 overflow-hidden">
                      <img src={data.nomineePhotoData} alt="Nominee" className="w-full h-full object-cover" />
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Section 3: Focused Loan Details (Group Loan OR Individual Loan) */}
            <div className="space-y-2.5">
              <div className="font-bold uppercase tracking-wider text-slate-800 text-[11px] border-b border-slate-300 pb-1">
                {isGroup ? '3. Group Loan Details' : '3. Individual Loan Details'}
              </div>

              {isGroup ? (
                <div className="border border-indigo-400 bg-indigo-50/20 rounded-lg overflow-hidden">
                  <div className="px-3 py-2 border-b bg-indigo-50 border-indigo-200 text-indigo-900 flex items-center justify-between text-[11px] font-bold uppercase">
                    <span>Group Loan Summary (JLG / SHG)</span>
                    <span className="px-2 py-0.5 rounded text-[10px] bg-indigo-600 text-white">GROUP LOAN</span>
                  </div>
                  <div className="p-3 grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <div className="text-[10px] text-slate-500">Group Name / Code</div>
                      <div className="font-bold text-slate-900">{data.groupName || '-'} {data.groupCode ? `(${data.groupCode})` : ''}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Batch Voucher / GRT</div>
                      <div className="font-mono-num text-slate-900">{data.batchVoucherNo || '-'} · {String(data.grtStage || 'GRT_1').replace(/_/g, ' ')}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Group Scheme</div>
                      <div className="font-semibold text-slate-900">{data.schemeName}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Loan Sanctioned</div>
                      <div className="font-mono-num font-bold text-slate-900">{formatINR(data.principalAmount)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Tenure & Frequency</div>
                      <div className="font-mono-num">{data.tenure} · {data.installmentFrequency}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">EMI / Installment</div>
                      <div className="font-mono-num font-bold text-indigo-700">{formatINR(data.installmentAmount)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Interest & Fees</div>
                      <div className="font-mono-num">{rateDisplay} · Fees {formatINR(data.processingFee + data.insuranceFee + data.extraFee)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Net Disbursement</div>
                      <div className="font-mono-num font-bold text-emerald-700">{formatINR(data.netDisbursement)}</div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="border border-blue-400 bg-blue-50/20 rounded-lg overflow-hidden">
                  <div className="px-3 py-2 border-b bg-blue-50 border-blue-200 text-blue-900 flex items-center justify-between text-[11px] font-bold uppercase">
                    <span>Individual Loan Summary</span>
                    <span className="px-2 py-0.5 rounded text-[10px] bg-blue-600 text-white">INDIVIDUAL LOAN</span>
                  </div>
                  <div className="p-3 grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <div className="text-[10px] text-slate-500">Loan Mode</div>
                      <div className="font-bold text-slate-900">
                        {data.interestBasis === 'MONTHLY'
                          ? 'Monthly Interest Based'
                          : (data.schemeBased ? 'Scheme Based' : 'Direct / Custom')}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Scheme / Plan</div>
                      <div className="font-semibold text-slate-900">{data.schemeName}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Loan Sanctioned</div>
                      <div className="font-mono-num font-bold text-slate-900">{formatINR(data.principalAmount)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Net Disbursement</div>
                      <div className="font-mono-num font-bold text-emerald-700">{formatINR(data.netDisbursement)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Interest Terms</div>
                      <div className="font-mono-num">{rateDisplay}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Tenure & Frequency</div>
                      <div className="font-mono-num">{data.tenure} · {data.installmentFrequency}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">EMI / Monthly Due</div>
                      <div className="font-mono-num font-bold text-blue-700">{formatINR(data.installmentAmount)}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">Fees & First Due</div>
                      <div className="font-mono-num">{formatINR(data.processingFee + data.insuranceFee + data.extraFee)} · {data.firstDueDate || '-'}</div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Optional Guarantor, Co-Applicant, KYC Checklist */}
            {(tpl.includeGuarantor !== false || tpl.includeCoApplicant !== false || tpl.includeKycChecklist !== false) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {tpl.includeGuarantor !== false && (
                  <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                    <div className="text-[10px] font-bold uppercase text-slate-600 mb-1">Guarantor Details</div>
                    <div className="text-xs text-slate-800">
                      {data.guarantorName || 'Not Recorded'}{' '}
                      {data.guarantorRelation ? `(${data.guarantorRelation})` : ''}{' '}
                      {data.guarantorMobile ? `· ${data.guarantorMobile}` : ''}
                    </div>
                  </div>
                )}
                {tpl.includeCoApplicant !== false && (
                  <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70">
                    <div className="text-[10px] font-bold uppercase text-slate-600 mb-1">Co-Applicant Confirmation</div>
                    <div className="text-xs text-slate-600">
                      Name & Relation: _______________________ · Sign: _____________
                    </div>
                  </div>
                )}
                {tpl.includeKycChecklist !== false && (
                  <div className="sm:col-span-2 flex flex-wrap gap-4 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700">
                    <span className="inline-flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Aadhaar / ID Proof Verified</span>
                    <span className="inline-flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Address Proof Verified</span>
                    <span className="inline-flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Nominee Consent Recorded</span>
                    <span className="inline-flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Schedule & Charges Explained</span>
                  </div>
                )}
              </div>
            )}

            {/* Section 4: Terms & Conditions */}
            <div className="border border-slate-300 rounded-lg p-3.5 space-y-1.5 bg-slate-50/40">
              <div className="font-bold uppercase tracking-wider text-slate-800 text-[11px]">
                4. Terms, Conditions & Borrower Declaration
              </div>
              <ol className="list-decimal list-inside space-y-1 text-[11px] text-slate-700">
                <li>Installment payments (principal, interest, and applicable member savings) must be paid on the scheduled due dates.</li>
                <li>Upfront processing fees, insurance fees, and pre-interest (where applicable) are deducted at loan disbursement.</li>
                <li>Delayed installments attract late payment penalties, and early settlement is governed by branch pre-closure rules.</li>
              </ol>
              <p className="text-[11px] text-slate-700 italic pt-1 border-t border-slate-200">
                {tpl.declarationText || 'I hereby declare that the information provided above is true and complete to the best of my knowledge, and I agree to abide by the Micro360 repayment schedule and terms.'}
              </p>
            </div>

            {/* Section 5: Digital Signatures & Thumb Impression Blocks */}
            <div className="pt-4 pb-2 grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs items-end">
              <div className="flex flex-col">
                <div className="h-16 mb-1.5 border border-dashed border-slate-300 rounded-lg bg-slate-50/70 flex items-center justify-center p-1 overflow-hidden">
                  {data.customerSignatureData ? (
                    <img src={data.customerSignatureData} alt="Customer Signature" className="max-h-full max-w-full object-contain" />
                  ) : (
                    <span className="text-[10px] text-slate-400">Signature Box</span>
                  )}
                </div>
                <div className="border-t border-slate-700 pt-1.5 font-bold text-slate-900">
                  Customer Signature
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5 truncate">
                  {data.customerName}
                </div>
              </div>

              <div className="flex flex-col">
                <div className="h-16 mb-1.5 border border-dashed border-slate-300 rounded-lg bg-slate-50/70 flex items-center justify-center p-1 overflow-hidden">
                  {data.customerThumbData ? (
                    <img src={data.customerThumbData} alt="Thumb Impression" className="max-h-full max-w-full object-contain" />
                  ) : (
                    <span className="text-[10px] text-slate-400">Left Thumb</span>
                  )}
                </div>
                <div className="border-t border-slate-700 pt-1.5 font-bold text-slate-900">
                  Thumb Impression
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5">
                  Biometric / LTI
                </div>
              </div>

              <div className="flex flex-col">
                <div className="h-16 mb-1.5 border border-dashed border-slate-300 rounded-lg bg-slate-50/70 flex items-center justify-center p-1 overflow-hidden">
                  {data.nomineeSignatureData ? (
                    <img src={data.nomineeSignatureData} alt="Nominee Signature" className="max-h-full max-w-full object-contain" />
                  ) : (
                    <span className="text-[10px] text-slate-400">Nominee Sign</span>
                  )}
                </div>
                <div className="border-t border-slate-700 pt-1.5 font-bold text-slate-900">
                  Nominee Signature
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5 truncate">
                  {data.nomineeName}
                </div>
              </div>

              <div className="flex flex-col text-right">
                <div className="h-16 mb-1.5 flex items-end justify-end pb-1">
                  <span className="text-[10px] text-slate-400 italic">Seal &amp; Sign</span>
                </div>
                <div className="border-t border-slate-700 pt-1.5 font-bold text-slate-900">
                  {tpl.authorizedSignatoryLabel || 'Authorized Branch Manager'}
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5 truncate">
                  {data.branchName} · {data.loanDate}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
