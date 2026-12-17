import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { getLoanImportTemplateSpec } from '../domain/loanImport.js';

export function exportToExcel(filename, sheetName, columns, rows) {
  const data = rows.map((row) => {
    const obj = {};
    columns.forEach((col) => {
      obj[col.label] = row[col.key] ?? '';
    });
    return obj;
  });
  const ws = XLSX.utils.json_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
}

export function exportToPdf(filename, title, columns, rows) {
  const doc = new jsPDF({ orientation: columns.length > 6 ? 'landscape' : 'portrait' });
  doc.setFontSize(14);
  doc.text(`Micro360 — ${title}`, 14, 16);
  doc.setFontSize(9);
  doc.text(`Generated: ${new Date().toLocaleString()}`, 14, 22);

  autoTable(doc, {
    startY: 27,
    head: [columns.map((c) => c.label)],
    body: rows.map((r) => columns.map((c) => String(r[c.key] ?? ''))),
    styles: { fontSize: 8, cellPadding: 2.5 },
    headStyles: { fillColor: [79, 70, 229] }
  });

  doc.save(filename.endsWith('.pdf') ? filename : `${filename}.pdf`);
}

function escapeCsvCell(val) {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function exportToCsv(filename, columns, rows) {
  const header = columns.map((c) => escapeCsvCell(c.label)).join(',');
  const lines = rows.map((row) => columns.map((c) => escapeCsvCell(row[c.key] ?? '')).join(','));
  const csv = [header, ...lines].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function parseSpreadsheetFile(file) {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) return { headers: [], rows: [] };
  const sheet = wb.Sheets[sheetName];
  const rawRows = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });
  const headers = rawRows.length > 0 ? Object.keys(rawRows[0]) : [];
  const rows = rawRows.map((r, idx) => ({ ...r, _rowNum: idx + 2 }));
  return { headers, rows };
}

export function downloadBulkSampleTemplate(mode = 'customer', format = 'csv') {
  const isGroup = String(mode).toLowerCase() === 'group';
  const columns = isGroup
    ? [
        { key: 'groupName', label: 'Group Name' },
        { key: 'branch', label: 'Branch' },
        { key: 'location', label: 'Location' },
        { key: 'collectionType', label: 'Collection Type' },
        { key: 'collectionDay', label: 'Collection Day' },
        { key: 'meetingPlace', label: 'Meeting Place' },
        { key: 'grtStage', label: 'GRT Stage' },
        { key: 'staff', label: 'Staff' }
      ]
    : [
        { key: 'fullName', label: 'Full Name' },
        { key: 'mobile', label: 'Mobile' },
        { key: 'address', label: 'Address' },
        { key: 'loanType', label: 'Loan Type' },
        { key: 'gender', label: 'Gender' },
        { key: 'dob', label: 'DOB' },
        { key: 'occupation', label: 'Occupation' },
        { key: 'aadhaarNo', label: 'Aadhaar No' },
        { key: 'panNo', label: 'PAN No' },
        { key: 'nomineeName', label: 'Nominee Name' },
        { key: 'nomineeRelation', label: 'Nominee Relation' },
        { key: 'nomineeMobile', label: 'Nominee Mobile' },
        { key: 'branch', label: 'Branch' },
        { key: 'location', label: 'Location' }
      ];

  const rows = isGroup
    ? [
        {
          groupName: 'Kaveri Mahila Sangam',
          branch: '',
          location: '',
          collectionType: 'WEEKLY',
          collectionDay: 'Wednesday',
          meetingPlace: 'Ward 4 Community Hall',
          grtStage: 'GRT_1',
          staff: ''
        },
        {
          groupName: 'Narmada Self Help Group',
          branch: '',
          location: '',
          collectionType: 'MONTHLY',
          collectionDay: 'Friday',
          meetingPlace: 'Panchayat Kendra',
          grtStage: 'GRT_DONE',
          staff: ''
        }
      ]
    : [
        {
          fullName: 'Meenakshi Sundaram',
          mobile: '9840123456',
          address: '14 Gandhi Nagar Main Rd, Trichy',
          loanType: 'INDIVIDUAL',
          gender: 'FEMALE',
          dob: '1991-05-14',
          occupation: 'Tailoring Unit',
          aadhaarNo: '234512345678',
          panNo: 'ABCDE1234F',
          nomineeName: 'Sundaram R',
          nomineeRelation: 'Spouse',
          nomineeMobile: '9840123457',
          branch: '',
          location: ''
        },
        {
          fullName: 'Kavitha Murugan',
          mobile: '9789012345',
          address: '22 Temple Street, Madurai',
          loanType: 'GROUP',
          gender: 'FEMALE',
          dob: '1988-11-20',
          occupation: 'Dairy Farming',
          aadhaarNo: '345623456789',
          panNo: 'BCDEF2345G',
          nomineeName: 'Murugan S',
          nomineeRelation: 'Spouse',
          nomineeMobile: '9789012346',
          branch: '',
          location: ''
        }
      ];

  const baseName = isGroup ? 'micro360-group-import-template' : 'micro360-customer-import-template';
  if (format === 'xlsx') {
    exportToExcel(baseName, isGroup ? 'Groups' : 'Customers', columns, rows);
  } else {
    exportToCsv(baseName, columns, rows);
  }
}

export function downloadLoanImportTemplate(loanCategory = 'INDIVIDUAL', format = 'csv') {
  const { columns, rows } = getLoanImportTemplateSpec(loanCategory);
  const isGroup = String(loanCategory || '').toUpperCase() === 'GROUP';
  const baseName = isGroup ? 'micro360-group-loan-import-template' : 'micro360-individual-loan-import-template';
  if (format === 'xlsx') {
    exportToExcel(baseName, isGroup ? 'GroupLoans' : 'IndividualLoans', columns, rows);
  } else {
    exportToCsv(baseName, columns, rows);
  }
}

export function buildWhatsappReceiptPayload({
  receiptNo = '',
  customerName = '',
  loanNo = '',
  amountPaid = 0,
  paymentMode = 'CASH',
  balanceAfter = 0
} = {}) {
  const amt = Number(amountPaid || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  const bal = Number(balanceAfter || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  const text = [
    `Receipt No: ${receiptNo}`,
    `Customer: ${customerName}`,
    `Loan A/C: ${loanNo}`,
    `Amount Paid: Rs.${amt} (${paymentMode})`,
    `Balance After: Rs.${bal}`,
    'Thank you for your payment.'
  ].join('\n');
  return {
    text,
    shareUrl: `https://wa.me/?text=${encodeURIComponent(text)}`
  };
}
