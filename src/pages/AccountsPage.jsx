import React, { useEffect, useState } from 'react';
import {
  Plus, Trash2, CheckCircle2, FileSpreadsheet, Printer, ArrowLeftRight, Vault, Banknote, XCircle, Search
} from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { formatINR, round2 } from '../utils/finance.js';
import { computeNextSequenceCode } from '../domain/idGenerator.js';
import { getFinanceType } from '../domain/settingsConfig.js';
import { exportToExcel } from '../utils/exportUtils.js';
import { printElement } from '../utils/printUtils.js';
import { AlertBanner, ConfirmDialog, Modal, RowActionMenu, StatusBadge } from '../components/UiPrimitives.jsx';

const ACCOUNT_GROUPS = [
  { value: 'ASSET', label: 'Asset' },
  { value: 'BANK_ACCOUNT', label: 'Bank Account' },
  { value: 'LIABILITY', label: 'Liability' },
  { value: 'EQUITY', label: 'Equity' },
  { value: 'CAPITAL_ACCOUNT', label: 'Capital Account' },
  { value: 'INCOME', label: 'Income' },
  { value: 'EXPENSE', label: 'Expense' }
];

const FALLBACK_BASE_CODES = {
  ASSET: 1003,
  BANK_ACCOUNT: 1021,
  LIABILITY: 2102,
  EQUITY: 3002,
  CAPITAL_ACCOUNT: 3101,
  INCOME: 4006,
  EXPENSE: 5003
};

function suggestNextLedgerCode(group, ledgers = [], serverNextMap = {}) {
  if (serverNextMap && serverNextMap[group]) {
    return String(serverNextMap[group]);
  }
  const used = new Set((ledgers || []).map((l) => String(l.ledger_code).trim().toUpperCase()));
  const startNum = FALLBACK_BASE_CODES[group] || 9001;
  let candidate = startNum;
  const numsInGrp = (ledgers || [])
    .filter((r) => r.account_group === group && /^\d+$/.test(String(r.ledger_code).trim()))
    .map((r) => Number(r.ledger_code));
  if (numsInGrp.length > 0) {
    const maxInRange = Math.max(...numsInGrp.filter((n) => n >= startNum && n < startNum + 800), startNum - 1);
    candidate = Math.max(startNum, maxInRange + 1);
  }
  while (used.has(String(candidate))) {
    candidate += 1;
  }
  return String(candidate);
}

export default function AccountsPage({ subView = 'ledger_create', perms, settings, navContext, user, activeBranchId = '', syncTick = 0, onDataChanged }) {
  const isSupervisor = ['SUPER_ADMIN', 'MANAGER'].includes(String(user?.role_code || '').toUpperCase());
  const financeType = getFinanceType(settings);
  const todayStr = new Date().toISOString().slice(0, 10);

  const [data, setData] = useState(null);
  const [q, setQ] = useState('');
  const [branches, setBranches] = useState([]);
  const [cashTransfers, setCashTransfers] = useState([]);
  const [denomInfo, setDenomInfo] = useState({ systemCashBalance: 0, branchId: 'ALL', history: [] });
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState({ type: 'error', message: '' });

  // Branch Cash Transfer Modal / Form
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [transferForm, setTransferForm] = useState({
    transferNo: '',
    transferDate: todayStr,
    transferType: 'VAULT_TO_CASHIER',
    fromBranchId: '',
    toBranchId: '',
    amount: '',
    remarks: '',
    autoApprove: true
  });

  // EOD Physical Cash Denomination Tally
  const [denomForm, setDenomForm] = useState({
    tallyDate: todayStr,
    branchId: '',
    d500: '',
    d200: '',
    d100: '',
    d50: '',
    d20: '',
    d10: '',
    coins: '',
    remarks: ''
  });

  // Create Ledger Modal
  const [ledgerModalOpen, setLedgerModalOpen] = useState(false);
  const [ledgerForm, setLedgerForm] = useState({
    ledgerCode: '',
    ledgerName: '',
    accountGroup: 'EXPENSE',
    openingBalance: 0
  });
  const [codeManuallyEdited, setCodeManuallyEdited] = useState(false);
  const [deleteLedgerTarget, setDeleteLedgerTarget] = useState(null);

  // Create Voucher Modal
  const [voucherModalOpen, setVoucherModalOpen] = useState(false);
  const [voucherForm, setVoucherForm] = useState({
    voucherNo: '',
    voucherType: 'PAYMENT',
    voucherDate: todayStr,
    branchId: '',
    debitLedgerCode: '',
    creditLedgerCode: '1001',
    amount: '',
    narration: ''
  });
  const [saving, setSaving] = useState(false);

  async function load(overrides = null) {
    setLoading(true);
    setBanner((prev) => (prev.type === 'error' ? { type: 'error', message: '' } : prev));
    try {
      const fVal = overrides && typeof overrides.from === 'string' ? overrides.from : from;
      const tVal = overrides && typeof overrides.to === 'string' ? overrides.to : to;
      const params = new URLSearchParams({ from: fVal, to: tVal });
      const brParam = activeBranchId ? `?branchId=${encodeURIComponent(activeBranchId)}` : '';
      const [ov, brs, trfs, dnm] = await Promise.all([
        apiFetch(`/accounts/overview?${params.toString()}`),
        apiFetch('/master/branches'),
        apiFetch(`/accounts/cash-transfers${brParam}`).catch(() => []),
        apiFetch(`/accounts/cash-denominations${brParam}`).catch(() => ({ systemCashBalance: 0, branchId: 'ALL', history: [] }))
      ]);
      setData(ov);
      setBranches(Array.isArray(brs) ? brs : []);
      setCashTransfers(Array.isArray(trfs) ? trfs : []);
      setDenomInfo(dnm || { systemCashBalance: 0, branchId: 'ALL', history: [] });

      const defBrId = activeBranchId || (user?.branch_id ? String(user.branch_id) : (brs[0]?.id ? String(brs[0].id) : ''));
      setTransferForm((prev) => ({
        ...prev,
        fromBranchId: prev.fromBranchId || defBrId,
        toBranchId: prev.toBranchId || defBrId
      }));
      setDenomForm((prev) => ({
        ...prev,
        branchId: prev.branchId || defBrId
      }));
    } catch (err) {
      setBanner({ type: 'error', message: err.message || 'Unable to load accounting books.' });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (navContext?.dateFilter) {
      setFrom(navContext.dateFilter);
      setTo(navContext.dateFilter);
      load({ from: navContext.dateFilter, to: navContext.dateFilter });
    } else {
      load();
    }
  }, [subView, activeBranchId, navContext?.ts, syncTick]);

  useEffect(() => {
    const onChanged = () => load();
    window.addEventListener('micro360:data-changed', onChanged);
    return () => window.removeEventListener('micro360:data-changed', onChanged);
  }, [subView, activeBranchId]);

  function openCreateLedgerModal(defaultGroup = 'BANK_ACCOUNT') {
    const nextCode = suggestNextLedgerCode(defaultGroup, data?.ledgers, data?.nextLedgerCodes);
    setLedgerForm({
      ledgerCode: nextCode,
      ledgerName: '',
      accountGroup: defaultGroup,
      openingBalance: 0
    });
    setCodeManuallyEdited(false);
    setLedgerModalOpen(true);
  }

  function handleLedgerGroupChange(nextGroup) {
    setLedgerForm((prev) => {
      const suggested = suggestNextLedgerCode(nextGroup, data?.ledgers, data?.nextLedgerCodes);
      return {
        ...prev,
        accountGroup: nextGroup,
        ledgerCode: codeManuallyEdited ? prev.ledgerCode : suggested
      };
    });
  }

  async function handleCreateLedger(e) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/accounts/ledgers', { method: 'POST', body: JSON.stringify(ledgerForm) });
      setLedgerModalOpen(false);
      setLedgerForm({ ledgerCode: '', ledgerName: '', accountGroup: 'EXPENSE', openingBalance: 0 });
      setCodeManuallyEdited(false);
      setBanner({ type: 'success', message: 'Ledger account created.' });
      await load();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSaving(false);
    }
  }

  async function confirmDeleteLedger() {
    if (!deleteLedgerTarget) return;
    try {
      await apiFetch(`/accounts/ledgers/${deleteLedgerTarget.id}`, { method: 'DELETE' });
      setBanner({ type: 'success', message: 'Ledger deleted.' });
      setDeleteLedgerTarget(null);
      await load();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
      setDeleteLedgerTarget(null);
    }
  }

  function openCreateVoucherModal(voucherType = 'PAYMENT') {
    const fallbackVch = data?.nextVoucherNo || computeNextSequenceCode({
      typeKey: 'voucher',
      records: data?.vouchers || [],
      codeKey: 'voucher_no'
    });
    const cashLedger = data?.ledgers?.find((l) => l.ledger_code === '1001')?.ledger_code || '1001';
    const bankLedger = data?.ledgers?.find((l) => l.ledger_code === '1002')?.ledger_code || '1002';
    const capitalLedger = data?.ledgers?.find((l) => l.ledger_code === '3101')?.ledger_code
      || data?.ledgers?.find((l) => l.ledger_code === '3001')?.ledger_code
      || data?.ledgers?.find((l) => l.account_group === 'INCOME')?.ledger_code || '';
    const expenseLedger = data?.ledgers?.find((l) => l.ledger_code === '5001')?.ledger_code
      || data?.ledgers?.find((l) => l.account_group === 'EXPENSE')?.ledger_code || '';
    const direction = voucherType === 'RECEIPT'
      ? { debitLedgerCode: cashLedger, creditLedgerCode: capitalLedger }
      : voucherType === 'CONTRA'
        ? { debitLedgerCode: bankLedger, creditLedgerCode: cashLedger }
        : { debitLedgerCode: expenseLedger, creditLedgerCode: cashLedger };
    setVoucherForm((prev) => ({
      ...prev,
      voucherNo: fallbackVch,
      voucherType,
      ...direction,
      voucherDate: prev.voucherDate || todayStr
    }));
    setVoucherModalOpen(true);
    apiFetch('/accounts/vouchers/next-id')
      .then((res) => {
        if (res?.voucherNo) {
          setVoucherForm((prev) => ({
            ...prev,
            voucherNo: prev.voucherNo === fallbackVch || !prev.voucherNo ? res.voucherNo : prev.voucherNo
          }));
        }
      })
      .catch(() => {});
  }

  function openCreateTransferModal() {
    const fallbackTrf = data?.nextTransferNo || computeNextSequenceCode({
      typeKey: 'cashTransfer',
      records: cashTransfers,
      codeKey: 'transfer_no'
    });
    setTransferForm((prev) => ({
      ...prev,
      transferNo: fallbackTrf,
      transferDate: prev.transferDate || todayStr
    }));
    setTransferModalOpen(true);
    apiFetch('/accounts/cash-transfers/next-id')
      .then((res) => {
        if (res?.transferNo) {
          setTransferForm((prev) => ({
            ...prev,
            transferNo: prev.transferNo === fallbackTrf || !prev.transferNo ? res.transferNo : prev.transferNo
          }));
        }
      })
      .catch(() => {});
  }

  async function handleCreateVoucher(e) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/accounts/vouchers', { method: 'POST', body: JSON.stringify(voucherForm) });
      setVoucherModalOpen(false);
      setVoucherForm({
        voucherNo: '',
        voucherType: 'PAYMENT',
        voucherDate: new Date().toISOString().slice(0, 10),
        branchId: '',
        debitLedgerCode: '',
        creditLedgerCode: '1001',
        amount: '',
        narration: ''
      });
      setBanner({ type: 'success', message: 'Double-entry voucher posted to Day Book.' });
      await load();
      onDataChanged?.({ type: 'VOUCHER_POSTED' });
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateCashTransfer(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...transferForm,
        fromBranchId: transferForm.fromBranchId ? Number(transferForm.fromBranchId) : undefined,
        toBranchId: transferForm.transferType === 'BRANCH_TRANSFER'
          ? (transferForm.toBranchId ? Number(transferForm.toBranchId) : undefined)
          : (transferForm.fromBranchId ? Number(transferForm.fromBranchId) : undefined),
        amount: Number(transferForm.amount)
      };
      const created = await apiFetch('/accounts/cash-transfers', { method: 'POST', body: JSON.stringify(payload) });
      setTransferModalOpen(false);
      setTransferForm((prev) => ({ ...prev, amount: '', remarks: '' }));
      setBanner({
        type: 'success',
        message: `Cash transfer ${created.transfer_no} saved (${created.approval_status}).`
      });
      await load();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSaving(false);
    }
  }

  async function handleApproveCashTransfer(id, decision) {
    setSaving(true);
    try {
      await apiFetch(`/accounts/cash-transfers/${id}/approve`, {
        method: 'POST',
        body: JSON.stringify({ decision })
      });
      setBanner({ type: 'success', message: `Cash transfer ${decision.toLowerCase()}.` });
      await load();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveDenominationTally(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const saved = await apiFetch('/accounts/cash-denominations', {
        method: 'POST',
        body: JSON.stringify({
          tallyDate: denomForm.tallyDate,
          branchId: denomForm.branchId ? Number(denomForm.branchId) : undefined,
          d500: Number(denomForm.d500 || 0),
          d200: Number(denomForm.d200 || 0),
          d100: Number(denomForm.d100 || 0),
          d50: Number(denomForm.d50 || 0),
          d20: Number(denomForm.d20 || 0),
          d10: Number(denomForm.d10 || 0),
          coins: Number(denomForm.coins || 0),
          remarks: denomForm.remarks
        })
      });
      setBanner({
        type: 'success',
        message: `EOD Cash Tally saved (${saved.status}: Physical ${formatINR(saved.physical_total)} vs System ${formatINR(saved.system_cash_balance)}).`
      });
      setDenomForm((prev) => ({ ...prev, remarks: '' }));
      await load();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    } finally {
      setSaving(false);
    }
  }

  if (!data) {
    if (!loading && banner.message) {
      return (
        <div className="space-y-3">
          <AlertBanner type={banner.type} message={banner.message} onClose={() => setBanner({ type: 'error', message: '' })} />
          <button
            type="button"
            onClick={() => load()}
            className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700"
          >
            Retry Loading Accounts
          </button>
        </div>
      );
    }
    return <div className="py-12 text-center text-xs text-slate-500">Loading double-entry accounting books...</div>;
  }

  const TITLES = {
    ledger_create: ['Chart of Accounts & Ledgers', 'Create and manage double-entry ledgers across Assets, Bank Accounts, Liabilities, Equity, Capital Accounts, Income, and Expenses.'],
    voucher: ['Voucher Entry Register', 'Post Payment, Receipt, Contra, and Journal vouchers with automatic Day Book balancing.'],
    day_book: ['Day Book', 'Chronological register of all disbursements, EMI collections, settlements, and manual vouchers.'],
    cash_book: ['Cash Book (1001)', 'Running Cash-in-Hand register of all cash inflows and outflows.'],
    bank_book: ['Bank Book (1002 & Bank Accounts)', 'Running Bank account register of UPI, NEFT, and all Bank Account ledgers.'],
    trial_balance: ['Trial Balance', 'Ledger-wise debit and credit verification ensuring double-entry integrity.'],
    profit_loss: ['Profit & Loss Statement', 'Operating income vs expense statement computed from posted journal lines.'],
    balance_sheet: ['Balance Sheet', 'Live statement of Assets, Bank Accounts, Liabilities, Equity, Capital Accounts, and Retained Earnings.']
  };
  const [title, subtitle] = TITLES[subView] || TITLES.ledger_create;

  function renderBookTable(entries = [], opening = 0) {
    const safeEntries = Array.isArray(entries) ? entries : [];
    let running = Number(opening || 0);
    const chronologicalAll = [...safeEntries].reverse().map((e) => {
      running = round2(running + Number(e.debit_amount || 0) - Number(e.credit_amount || 0));
      return { ...e, running_balance: running };
    }).reverse();
    const kw = q.trim().toLowerCase();
    const chronological = kw
      ? chronologicalAll.filter((e) =>
          [e.entry_date, e.voucher_no, e.narration, e.ledger_name, e.ledger_code, e.source_type]
            .some((v) => String(v || '').toLowerCase().includes(kw))
        )
      : chronologicalAll;

    return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden accounts-book-print">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-700">{chronological.length} posted entries</span>
          <span className="font-mono-num font-bold text-indigo-700">Closing Balance: {formatINR(running)}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500 uppercase">
              <tr>
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Voucher #</th>
                <th className="py-3 px-4">Narration</th>
                <th className="py-3 px-4 text-right">Sanctioned</th>
                <th className="py-3 px-4 text-right">Net Cash Out</th>
                <th className="py-3 px-4 text-right">Scheme Fee / Deduction</th>
                <th className="py-3 px-4 text-right">Debit (In)</th>
                <th className="py-3 px-4 text-right">Credit (Out)</th>
                <th className="py-3 px-4 text-right">Running Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {chronological.length === 0 ? (
                <tr><td colSpan={9} className="py-10 text-center text-slate-400">No entries posted yet.</td></tr>
              ) : (
                chronological.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/80">
                    <td className="py-2.5 px-4 font-mono-num text-slate-600">{row.entry_date}</td>
                    <td className="py-2.5 px-4 font-mono-num text-indigo-700 font-medium">{row.voucher_no}</td>
                    <td className="py-2.5 px-4 text-slate-800">{row.narration}</td>
                    <td className="py-2.5 px-4 text-right font-mono-num">{row.source_type === 'LOAN_DISBURSEMENT' ? formatINR(row.sanctioned_amount) : '-'}</td>
                    <td className="py-2.5 px-4 text-right font-mono-num text-rose-700">{row.source_type === 'LOAN_DISBURSEMENT' ? formatINR(row.net_cash_out) : '-'}</td>
                    <td className="py-2.5 px-4 text-right font-mono-num text-amber-700">{row.source_type === 'LOAN_DISBURSEMENT' ? formatINR(row.scheme_deduction_amount) : '-'}</td>
                    <td className="py-2.5 px-4 text-right font-mono-num text-emerald-700">{row.debit_amount > 0 ? formatINR(row.debit_amount) : '-'}</td>
                    <td className="py-2.5 px-4 text-right font-mono-num text-rose-700">{row.credit_amount > 0 ? formatINR(row.credit_amount) : '-'}</td>
                    <td className="py-2.5 px-4 text-right font-mono-num font-semibold text-slate-900">{formatINR(row.running_balance)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  const kwAcc = q.trim().toLowerCase();
  const matchSearch = (obj, fields) => {
    if (!kwAcc) return true;
    return fields.some((f) => String(obj?.[f] ?? '').toLowerCase().includes(kwAcc));
  };

  const filteredLedgers = (Array.isArray(data?.ledgers) ? data.ledgers : []).filter((l) => matchSearch(l, ['ledger_code', 'ledger_name', 'account_group']));
  const filteredVouchers = (Array.isArray(data?.vouchers) ? data.vouchers : []).filter((v) => matchSearch(v, ['voucher_no', 'voucher_type', 'voucher_date', 'debit_ledger_name', 'credit_ledger_name', 'narration']));
  const filteredTransfers = (Array.isArray(cashTransfers) ? cashTransfers : []).filter((tr) => matchSearch(tr, ['transfer_no', 'transfer_date', 'transfer_type', 'from_branch_name', 'to_branch_name', 'remarks', 'approval_status']));
  const filteredDayBook = (Array.isArray(data?.dayBook) ? data.dayBook : []).filter((d) => matchSearch(d, ['entry_date', 'voucher_no', 'source_type', 'branch_name', 'narration']));
  const incomeRows = (Array.isArray(data?.profitLoss?.incomeRows) ? data.profitLoss.incomeRows : []).filter((r) => matchSearch(r, ['ledger_code', 'ledger_name']));
  const expenseRows = (Array.isArray(data?.profitLoss?.expenseRows) ? data.profitLoss.expenseRows : []).filter((r) => matchSearch(r, ['ledger_code', 'ledger_name']));
  const assetRows = (Array.isArray(data?.balanceSheet?.assetRows) ? data.balanceSheet.assetRows : []).filter((r) => matchSearch(r, ['ledger_code', 'ledger_name', 'account_group']));
  const liabilityEquityRows = [
    ...(Array.isArray(data?.balanceSheet?.liabilityRows) ? data.balanceSheet.liabilityRows : []),
    ...(Array.isArray(data?.balanceSheet?.equityRows) ? data.balanceSheet.equityRows : [])
  ].filter((r) => matchSearch(r, ['ledger_code', 'ledger_name', 'account_group']));

  const trialBalanceRows = (Array.isArray(data.trialBalance) ? data.trialBalance : []).filter((r) => matchSearch(r, ['ledger_code', 'ledger_name', 'account_group']));
  const totalTbDr = round2(trialBalanceRows.reduce((s, r) => s + Number(r.total_debit || 0), 0));
  const totalTbCr = round2(trialBalanceRows.reduce((s, r) => s + Number(r.total_credit || 0), 0));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div>
          <h1 className="text-lg font-bold text-slate-900">{title}</h1>
          <p className="text-xs text-slate-500">{subtitle}</p>
        </div>
        <div className="flex items-center gap-2">
          {subView === 'ledger_create' && perms.create && (
            <button
              type="button"
              onClick={() => openCreateLedgerModal('BANK_ACCOUNT')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 shadow-sm shadow-indigo-600/20"
            >
              <Plus className="w-4 h-4" /> Create Ledger
            </button>
          )}
          {subView === 'voucher' && perms.create && (
            <>
              <button
                type="button"
                onClick={openCreateTransferModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" /> Cash / Vault Transfer
              </button>
              <button
                type="button"
                onClick={openCreateVoucherModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 shadow-sm shadow-indigo-600/20"
              >
                <Plus className="w-4 h-4" /> Create Voucher
              </button>
            </>
          )}
          {subView === 'cash_book' && perms.create && (
            <button
              type="button"
              onClick={openCreateTransferModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 shadow-sm shadow-indigo-600/20"
            >
              <Vault className="w-4 h-4" /> Vault / Branch Cash Transfer
            </button>
          )}
          {subView === 'day_book' && (
            <button
              type="button"
              onClick={() => openCreateVoucherModal('RECEIPT')}
              disabled={!perms.create}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" /> Create Receipt / Deposit
            </button>
          )}
          {subView === 'day_book' && (
            <button
              type="button"
              onClick={() => exportToExcel('Micro360_Day_Book', 'DayBook', [
                { key: 'entry_date', label: 'Date' },
                { key: 'voucher_no', label: 'Voucher #' },
                { key: 'source_type', label: 'Type' },
                { key: 'narration', label: 'Narration' },
                { key: 'total_amount', label: 'Amount' }
              ], data.dayBook)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" /> Export Excel
            </button>
          )}
          <button
            type="button"
            onClick={() => printElement(subView === 'bank_book' ? '.accounts-book-print' : `.accounts-print-${subView}`, { title })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
          >
            <Printer className="w-3.5 h-3.5" /> Print
          </button>
        </div>
      </div>

      <AlertBanner type={banner.type} message={banner.message} onDismiss={() => setBanner({ type: 'error', message: '' })} />

      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 no-print shadow-xs">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search ledger, voucher #, narration, branch..."
            className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
        </div>
        <span className="text-[11px] font-medium text-slate-500">
          Mode: <strong className="text-slate-700">{financeType === 'GROUP' ? 'Group Loan' : financeType === 'INDIVIDUAL' ? 'Individual Loan' : 'Group & Individual'}</strong>
        </span>
      </div>

      {subView === 'ledger_create' && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden accounts-print-ledger_create">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500 uppercase">
                <tr>
                  <th className="py-3 px-4">Code</th>
                  <th className="py-3 px-4">Ledger Name</th>
                  <th className="py-3 px-4">Account Group</th>
                  <th className="py-3 px-4 text-right">Opening</th>
                  <th className="py-3 px-4 text-right">Total Debit</th>
                  <th className="py-3 px-4 text-right">Total Credit</th>
                  <th className="py-3 px-4 text-right">Closing Balance</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredLedgers.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50/80">
                    <td className="py-2.5 px-4 font-mono-num font-semibold text-indigo-700">{l.ledger_code}</td>
                    <td className="py-2.5 px-4 font-medium text-slate-900">{l.ledger_name}</td>
                    <td className="py-2.5 px-4"><StatusBadge status={l.account_group} /></td>
                    <td className="py-2.5 px-4 text-right font-mono-num">{formatINR(l.opening_balance)}</td>
                    <td className="py-2.5 px-4 text-right font-mono-num">{formatINR(l.total_debit)}</td>
                    <td className="py-2.5 px-4 text-right font-mono-num">{formatINR(l.total_credit)}</td>
                    <td className="py-2.5 px-4 text-right font-mono-num font-bold text-slate-900">{formatINR(l.closing_balance)}</td>
                    <td className="py-2.5 px-4 text-right">
                      {!l.is_system && perms.delete ? (
                        <RowActionMenu actions={[{ label: 'Delete', icon: Trash2, danger: true, onClick: () => setDeleteLedgerTarget(l) }]} />
                      ) : (
                        <span className="text-[11px] text-slate-400">System</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subView === 'voucher' && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden accounts-print-voucher">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500 uppercase">
                <tr>
                  <th className="py-3 px-4">Voucher #</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Debit Ledger</th>
                  <th className="py-3 px-4">Credit Ledger</th>
                  <th className="py-3 px-4">Narration</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredVouchers.length === 0 ? (
                  <tr><td colSpan={7} className="py-10 text-center text-slate-400">No vouchers matching filter. Click &quot;+ Create Voucher&quot; to post one.</td></tr>
                ) : (
                  filteredVouchers.map((v) => (
                    <tr key={v.id} className="hover:bg-slate-50/80">
                      <td className="py-2.5 px-4 font-mono-num font-semibold text-indigo-700">{v.voucher_no}</td>
                      <td className="py-2.5 px-4"><StatusBadge status={v.voucher_type} /></td>
                      <td className="py-2.5 px-4 font-mono-num text-slate-600">{v.voucher_date}</td>
                      <td className="py-2.5 px-4 text-slate-800">{v.debit_ledger_name}</td>
                      <td className="py-2.5 px-4 text-slate-800">{v.credit_ledger_name}</td>
                      <td className="py-2.5 px-4 text-slate-600">{v.narration}</td>
                      <td className="py-2.5 px-4 text-right font-mono-num font-bold text-slate-900">{formatINR(v.amount)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subView === 'day_book' && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden accounts-print-day_book">
          <div className="p-3.5 border-b border-slate-100 flex flex-wrap items-center gap-3 no-print">
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono-num" />
            <span className="text-xs text-slate-400">to</span>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg font-mono-num" />
            <button type="button" onClick={() => load()} className="px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 rounded-lg">Filter</button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500 uppercase">
                <tr>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Voucher #</th>
                  <th className="py-3 px-4">Source</th>
                  <th className="py-3 px-4">Branch</th>
                  <th className="py-3 px-4">Narration</th>
                  <th className="py-3 px-4 text-right">Total Amount</th>
                  <th className="py-3 px-4 text-right">Sanctioned</th>
                  <th className="py-3 px-4 text-right">Net Cash Out</th>
                  <th className="py-3 px-4 text-right">Scheme Fee / Deduction</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredDayBook.length === 0 ? (
                  <tr><td colSpan={9} className="py-10 text-center text-slate-400">No Day Book entries posted yet.</td></tr>
                ) : (
                  filteredDayBook.map((d) => (
                    <tr key={d.id} className="hover:bg-slate-50/80">
                      <td className="py-2.5 px-4 font-mono-num text-slate-600">{d.entry_date}</td>
                      <td className="py-2.5 px-4 font-mono-num font-semibold text-indigo-700">{d.voucher_no}</td>
                      <td className="py-2.5 px-4"><StatusBadge status={d.source_type} /></td>
                      <td className="py-2.5 px-4 text-slate-600">{d.branch_name || 'HO'}</td>
                      <td className="py-2.5 px-4 text-slate-800">{d.narration}</td>
                      <td className="py-2.5 px-4 text-right font-mono-num font-bold text-slate-900">{formatINR(d.total_amount)}</td>
                      <td className="py-2.5 px-4 text-right font-mono-num">{d.source_type === 'LOAN_DISBURSEMENT' ? formatINR(d.sanctioned_amount) : '-'}</td>
                      <td className="py-2.5 px-4 text-right font-mono-num text-rose-700">{d.source_type === 'LOAN_DISBURSEMENT' ? formatINR(d.net_cash_out) : '-'}</td>
                      <td className="py-2.5 px-4 text-right font-mono-num text-amber-700">{d.source_type === 'LOAN_DISBURSEMENT' ? formatINR(d.scheme_deduction_amount) : '-'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subView === 'voucher' && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden mt-4">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="font-bold text-slate-900 flex items-center gap-1.5">
              <ArrowLeftRight className="w-4 h-4 text-indigo-600" />
              Branch &amp; Vault Cash Transfers (Ledger 1001 ↔ 1003)
            </div>
            {perms.create && (
              <button
                type="button"
                onClick={openCreateTransferModal}
                className="px-3 py-1 text-[11px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100"
              >
                + New Cash Transfer
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500 uppercase">
                <tr>
                  <th className="py-2.5 px-4">Transfer #</th>
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4">Type</th>
                  <th className="py-2.5 px-4">From → To Branch</th>
                  <th className="py-2.5 px-4">Remarks</th>
                  <th className="py-2.5 px-4 text-right">Amount</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTransfers.length === 0 ? (
                  <tr><td colSpan={8} className="py-6 text-center text-slate-400">No cash or vault transfers recorded yet.</td></tr>
                ) : (
                  filteredTransfers.map((tr) => (
                    <tr key={tr.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono-num font-bold text-indigo-700">{tr.transfer_no}</td>
                      <td className="py-2.5 px-4 font-mono-num text-slate-600">{tr.transfer_date}</td>
                      <td className="py-2.5 px-4 font-semibold text-slate-800">{String(tr.transfer_type || '').replace(/_/g, ' ')}</td>
                      <td className="py-2.5 px-4 text-slate-700">
                        {tr.from_branch_name || '-'} → {tr.to_branch_name || '-'}
                      </td>
                      <td className="py-2.5 px-4 text-slate-500">{tr.remarks || '-'}</td>
                      <td className="py-2.5 px-4 text-right font-mono-num font-bold text-slate-900">{formatINR(tr.amount)}</td>
                      <td className="py-2.5 px-4"><StatusBadge status={tr.approval_status} /></td>
                      <td className="py-2.5 px-4 text-right">
                        {tr.approval_status === 'PENDING' && isSupervisor ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => handleApproveCashTransfer(tr.id, 'APPROVED')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-600 rounded-md hover:bg-emerald-700"
                            >
                              <CheckCircle2 className="w-3 h-3" /> Approve
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => handleApproveCashTransfer(tr.id, 'REJECTED')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-md hover:bg-rose-100"
                            >
                              <XCircle className="w-3 h-3" /> Reject
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">{tr.approved_by_name || tr.approval_status}</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subView === 'cash_book' && (
        <div className="space-y-5 accounts-print-cash_book">
          {renderBookTable(data.cashBook, data.ledgers.find((l) => l.ledger_code === '1001')?.opening_balance || 0)}

          {/* Branch Cash Transfer / Vault Register */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden no-print">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-bold text-slate-900 flex items-center gap-1.5">
                <Vault className="w-4 h-4 text-indigo-600" />
                Branch Cash Transfer &amp; Vault Register (1001 ↔ 1003)
              </div>
              {perms.create && (
                <button
                  type="button"
                  onClick={openCreateTransferModal}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700"
                >
                  <Plus className="w-3.5 h-3.5" /> Record Transfer
                </button>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500 uppercase">
                  <tr>
                    <th className="py-2.5 px-4">Transfer #</th>
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-4">Type</th>
                    <th className="py-2.5 px-4">From → To</th>
                    <th className="py-2.5 px-4">Remarks</th>
                    <th className="py-2.5 px-4 text-right">Amount</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cashTransfers.length === 0 ? (
                    <tr><td colSpan={8} className="py-6 text-center text-slate-400">No cash transfers recorded yet.</td></tr>
                  ) : (
                    cashTransfers.map((tr) => (
                      <tr key={tr.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-mono-num font-bold text-indigo-700">{tr.transfer_no}</td>
                        <td className="py-2.5 px-4 font-mono-num text-slate-600">{tr.transfer_date}</td>
                        <td className="py-2.5 px-4 font-semibold text-slate-800">{String(tr.transfer_type || '').replace(/_/g, ' ')}</td>
                        <td className="py-2.5 px-4 text-slate-700">{tr.from_branch_name || '-'} → {tr.to_branch_name || '-'}</td>
                        <td className="py-2.5 px-4 text-slate-500">{tr.remarks || '-'}</td>
                        <td className="py-2.5 px-4 text-right font-mono-num font-bold text-slate-900">{formatINR(tr.amount)}</td>
                        <td className="py-2.5 px-4"><StatusBadge status={tr.approval_status} /></td>
                        <td className="py-2.5 px-4 text-right">
                          {tr.approval_status === 'PENDING' && isSupervisor ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => handleApproveCashTransfer(tr.id, 'APPROVED')}
                                className="px-2.5 py-1 text-[11px] font-semibold text-white bg-emerald-600 rounded-md hover:bg-emerald-700"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => handleApproveCashTransfer(tr.id, 'REJECTED')}
                                className="px-2.5 py-1 text-[11px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-md hover:bg-rose-100"
                              >
                                Reject
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">{tr.approved_by_name || tr.approval_status}</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* End-of-Day Physical Cash Denomination Calculator & Tally */}
          {(() => {
            const notes = [
              { key: 'd500', label: '₹500 Notes', mult: 500 },
              { key: 'd200', label: '₹200 Notes', mult: 200 },
              { key: 'd100', label: '₹100 Notes', mult: 100 },
              { key: 'd50', label: '₹50 Notes', mult: 50 },
              { key: 'd20', label: '₹20 Notes', mult: 20 },
              { key: 'd10', label: '₹10 Notes', mult: 10 }
            ];
            const physicalTotal = round2(
              notes.reduce((sum, n) => sum + Math.max(0, Math.floor(Number(denomForm[n.key] || 0))) * n.mult, 0) +
              Math.max(0, Number(denomForm.coins || 0))
            );
            const sysCash = Number(denomInfo.systemCashBalance || 0);
            const variance = round2(physicalTotal - sysCash);
            const tallyStatus = Math.abs(variance) < 0.01 ? 'MATCHED' : (variance > 0 ? 'EXCESS' : 'SHORTAGE');
            return (
              <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden no-print">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="font-bold text-slate-900 flex items-center gap-1.5">
                    <Banknote className="w-4 h-4 text-emerald-600" />
                    End-of-Day Physical Cash Denomination Calculator &amp; Tally
                  </div>
                  <div className="font-mono-num font-bold text-slate-700">
                    System Closing Cash (1001): <span className="text-indigo-700">{formatINR(sysCash)}</span>
                  </div>
                </div>

                <form onSubmit={handleSaveDenominationTally} className="p-4 space-y-4 text-xs">
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                    <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {notes.map((n) => {
                        const qty = Math.max(0, Math.floor(Number(denomForm[n.key] || 0)));
                        const sub = qty * n.mult;
                        return (
                          <div key={n.key} className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/70">
                            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700 mb-1">
                              <span>{n.label}</span>
                              <span className="font-mono-num text-indigo-700">{formatINR(sub)}</span>
                            </div>
                            <input
                              type="number"
                              min={0}
                              placeholder="0"
                              value={denomForm[n.key]}
                              onChange={(e) => setDenomForm({ ...denomForm, [n.key]: e.target.value })}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono-num font-bold"
                            />
                          </div>
                        );
                      })}
                      <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/70 sm:col-span-2">
                        <div className="flex items-center justify-between text-[11px] font-semibold text-slate-700 mb-1">
                          <span>Coins / Loose Cash (₹)</span>
                          <span className="font-mono-num text-indigo-700">{formatINR(Number(denomForm.coins || 0))}</span>
                        </div>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          placeholder="0.00"
                          value={denomForm.coins}
                          onChange={(e) => setDenomForm({ ...denomForm, coins: e.target.value })}
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono-num font-bold"
                        />
                      </div>
                    </div>

                    <div className="lg:col-span-5 space-y-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Tally Date</label>
                          <input
                            type="date"
                            required
                            value={denomForm.tallyDate}
                            onChange={(e) => setDenomForm({ ...denomForm, tallyDate: e.target.value })}
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg font-mono-num"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Branch</label>
                          <select
                            value={denomForm.branchId}
                            onChange={(e) => setDenomForm({ ...denomForm, branchId: e.target.value })}
                            className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg"
                          >
                            {branches.map((b) => <option key={b.id} value={b.id}>{b.branch_name}</option>)}
                          </select>
                        </div>
                      </div>

                      <div className={`p-3 rounded-lg border space-y-1.5 ${
                        tallyStatus === 'MATCHED'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                          : 'bg-amber-50 border-amber-200 text-amber-950'
                      }`}>
                        <div className="flex items-center justify-between">
                          <span className="font-semibold">Physical Cash Counted</span>
                          <span className="font-mono-num font-extrabold text-sm">{formatINR(physicalTotal)}</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="font-semibold">System Cash Balance</span>
                          <span className="font-mono-num font-bold">{formatINR(sysCash)}</span>
                        </div>
                        <div className="pt-1.5 border-t border-black/10 flex items-center justify-between">
                          <span className="font-bold">
                            {tallyStatus === 'MATCHED' ? 'MATCHED' : (tallyStatus === 'EXCESS' ? 'EXCESS CASH' : 'SHORTAGE DIFFERENCE')}
                          </span>
                          <span className="font-mono-num font-extrabold">
                            {variance >= 0 ? '+' : ''}{formatINR(variance)}
                          </span>
                        </div>
                      </div>

                      <input
                        value={denomForm.remarks}
                        onChange={(e) => setDenomForm({ ...denomForm, remarks: e.target.value })}
                        placeholder="EOD Cashier remarks / vault handover note"
                        className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg"
                      />

                      <button
                        type="submit"
                        disabled={saving}
                        className="w-full py-2 font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-50"
                      >
                        {saving ? 'Saving Tally...' : 'Save End-of-Day Cash Tally'}
                      </button>
                    </div>
                  </div>

                  {denomInfo.history?.length > 0 && (
                    <div className="border border-slate-200 rounded-lg overflow-hidden">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500 uppercase">
                          <tr>
                            <th className="py-2 px-3">Tally Date</th>
                            <th className="py-2 px-3">Branch</th>
                            <th className="py-2 px-3">Cashier / Staff</th>
                            <th className="py-2 px-3 text-right">Physical</th>
                            <th className="py-2 px-3 text-right">System</th>
                            <th className="py-2 px-3 text-right">Variance</th>
                            <th className="py-2 px-3">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {denomInfo.history.map((h) => (
                            <tr key={h.id}>
                              <td className="py-2 px-3 font-mono-num">{h.tally_date}</td>
                              <td className="py-2 px-3">{h.branch_name || '-'}</td>
                              <td className="py-2 px-3">{h.staff_name || '-'}</td>
                              <td className="py-2 px-3 text-right font-mono-num font-semibold">{formatINR(h.physical_total)}</td>
                              <td className="py-2 px-3 text-right font-mono-num">{formatINR(h.system_cash_balance)}</td>
                              <td className="py-2 px-3 text-right font-mono-num font-bold">
                                {Number(h.variance_amount) >= 0 ? '+' : ''}{formatINR(h.variance_amount)}
                              </td>
                              <td className="py-2 px-3"><StatusBadge status={h.status} /></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </form>
              </div>
            );
          })()}
        </div>
      )}

      {subView === 'bank_book' && renderBookTable(
        data.bankBook,
        data.ledgers
          .filter((l) => l.ledger_code === '1002' || l.account_group === 'BANK_ACCOUNT')
          .reduce((s, l) => round2(s + Number(l.opening_balance || 0)), 0)
      )}

      {subView === 'trial_balance' && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden accounts-print-trial_balance">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-800">Trial Balance Verification</span>
            <span className={`font-semibold flex items-center gap-1.5 ${Math.abs(totalTbDr - totalTbCr) < 0.05 ? 'text-emerald-700' : 'text-rose-700'}`}>
              <CheckCircle2 className="w-4 h-4" />
              Dr: {formatINR(totalTbDr)} = Cr: {formatINR(totalTbCr)}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500 uppercase">
                <tr>
                  <th className="py-3 px-4">Code</th>
                  <th className="py-3 px-4">Ledger Name</th>
                  <th className="py-3 px-4">Group</th>
                  <th className="py-3 px-4 text-right">Total Debit</th>
                  <th className="py-3 px-4 text-right">Total Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {trialBalanceRows.map((r) => (
                  <tr key={r.ledger_code}>
                    <td className="py-2.5 px-4 font-mono-num text-indigo-700">{r.ledger_code}</td>
                    <td className="py-2.5 px-4 font-medium text-slate-900">{r.ledger_name}</td>
                    <td className="py-2.5 px-4"><StatusBadge status={r.account_group} /></td>
                    <td className="py-2.5 px-4 text-right font-mono-num">{formatINR(r.total_debit)}</td>
                    <td className="py-2.5 px-4 text-right font-mono-num">{formatINR(r.total_credit)}</td>
                  </tr>
                ))}
                <tr className="bg-slate-50 font-bold">
                  <td colSpan={3} className="py-3 px-4 text-slate-900">Grand Total</td>
                  <td className="py-3 px-4 text-right font-mono-num text-indigo-700">{formatINR(totalTbDr)}</td>
                  <td className="py-3 px-4 text-right font-mono-num text-indigo-700">{formatINR(totalTbCr)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subView === 'profit_loss' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 accounts-print-profit_loss">
          <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
            <div className="px-4 py-3 bg-emerald-50/70 border-b border-slate-200 flex justify-between text-xs font-semibold text-emerald-900">
              <span>Operating Income</span>
              <span className="font-mono-num">{formatINR(data?.profitLoss?.totalIncome ?? 0)}</span>
            </div>
            <table className="w-full text-xs">
              <tbody className="divide-y divide-slate-100">
                {incomeRows.map((r) => (
                  <tr key={r.ledger_code}>
                    <td className="py-2.5 px-4 font-mono-num text-slate-500 w-20">{r.ledger_code}</td>
                    <td className="py-2.5 px-4 text-slate-900 font-medium">{r.ledger_name}</td>
                    <td className="py-2.5 px-4 text-right font-mono-num font-semibold text-emerald-700">{formatINR(r.closing_balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
            <div className="px-4 py-3 bg-rose-50/70 border-b border-slate-200 flex justify-between text-xs font-semibold text-rose-900">
              <span>Operating Expenses</span>
              <span className="font-mono-num">{formatINR(data?.profitLoss?.totalExpense ?? 0)}</span>
            </div>
            <table className="w-full text-xs">
              <tbody className="divide-y divide-slate-100">
                {expenseRows.map((r) => (
                  <tr key={r.ledger_code}>
                    <td className="py-2.5 px-4 font-mono-num text-slate-500 w-20">{r.ledger_code}</td>
                    <td className="py-2.5 px-4 text-slate-900 font-medium">{r.ledger_name}</td>
                    <td className="py-2.5 px-4 text-right font-mono-num font-semibold text-rose-700">{formatINR(r.closing_balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between">
            <span className="text-sm font-bold text-slate-900">Net Profit / (Loss)</span>
            <span className={`text-xl font-bold font-mono-num ${(data?.profitLoss?.netProfit ?? 0) >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
              {formatINR(data?.profitLoss?.netProfit ?? 0)}
            </span>
          </div>
        </div>
      )}

      {subView === 'balance_sheet' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 accounts-print-balance_sheet">
          <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex justify-between text-xs font-semibold text-slate-900">
              <span>Assets &amp; Bank Accounts</span>
              <span className="font-mono-num text-indigo-700">{formatINR(data?.balanceSheet?.totalAssets ?? 0)}</span>
            </div>
            <table className="w-full text-xs">
              <tbody className="divide-y divide-slate-100">
                {assetRows.map((r) => (
                  <tr key={r.ledger_code}>
                    <td className="py-2.5 px-4 font-mono-num text-slate-500 w-20">{r.ledger_code}</td>
                    <td className="py-2.5 px-4 text-slate-900 font-medium">
                      {r.ledger_name}
                      {r.account_group === 'BANK_ACCOUNT' && (
                        <span className="ml-2 text-[10px] font-semibold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded">Bank A/C</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono-num font-semibold text-slate-900">{formatINR(r.closing_balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex justify-between text-xs font-semibold text-slate-900">
              <span>Liabilities, Equity &amp; Capital Accounts</span>
              <span className="font-mono-num text-indigo-700">{formatINR(data?.balanceSheet?.totalLiabilitiesAndEquity ?? 0)}</span>
            </div>
            <table className="w-full text-xs">
              <tbody className="divide-y divide-slate-100">
                {liabilityEquityRows.map((r) => (
                  <tr key={r.ledger_code}>
                    <td className="py-2.5 px-4 font-mono-num text-slate-500 w-20">{r.ledger_code}</td>
                    <td className="py-2.5 px-4 text-slate-900 font-medium">
                      {r.ledger_name}
                      {r.account_group === 'CAPITAL_ACCOUNT' && (
                        <span className="ml-2 text-[10px] font-semibold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded">Capital</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono-num font-semibold text-slate-900">{formatINR(r.closing_balance)}</td>
                  </tr>
                ))}
                <tr className="bg-indigo-50/40">
                  <td className="py-2.5 px-4 font-mono-num text-slate-500">P&L</td>
                  <td className="py-2.5 px-4 text-slate-900 font-semibold">Current Period Net Profit / (Loss)</td>
                  <td className="py-2.5 px-4 text-right font-mono-num font-bold text-indigo-700">{formatINR(data?.balanceSheet?.netProfit ?? 0)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div className={`lg:col-span-2 rounded-xl border px-4 py-3 text-sm font-semibold flex flex-wrap justify-between gap-2 ${data?.accountingChecks?.balanceSheetBalanced ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-rose-200 bg-rose-50 text-rose-900'}`}>
            <span>Assets = Liabilities + Equity</span>
            <span>{formatINR(data?.accountingChecks?.totalAssets ?? data?.balanceSheet?.totalAssets ?? 0)} = {formatINR(data?.accountingChecks?.totalLiabilitiesAndEquity ?? data?.balanceSheet?.totalLiabilitiesAndEquity ?? 0)} · {data?.accountingChecks?.balanceSheetBalanced ? 'Balanced' : `Difference ${formatINR(data?.accountingChecks?.balanceSheetDifference || 0)}`}</span>
          </div>
        </div>
      )}

      {/* Create Ledger Modal */}
      <Modal
        open={ledgerModalOpen}
        title="Create Ledger Account"
        subtitle="Add a new Asset, Bank Account, Liability, Equity, Capital Account, Income, or Expense ledger."
        onClose={() => setLedgerModalOpen(false)}
      >
        <form onSubmit={handleCreateLedger} className="space-y-3.5 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Account Group</label>
              <select
                value={ledgerForm.accountGroup}
                onChange={(e) => handleLedgerGroupChange(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                {ACCOUNT_GROUPS.map((g) => (
                  <option key={g.value} value={g.value}>{g.label}</option>
                ))}
              </select>
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block font-medium text-slate-700">Ledger Code</label>
                <button
                  type="button"
                  onClick={() => {
                    setCodeManuallyEdited(false);
                    setLedgerForm((prev) => ({
                      ...prev,
                      ledgerCode: suggestNextLedgerCode(prev.accountGroup, data?.ledgers, data?.nextLedgerCodes)
                    }));
                  }}
                  className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800"
                >
                  Auto ID
                </button>
              </div>
              <input
                required
                value={ledgerForm.ledgerCode}
                onChange={(e) => {
                  setCodeManuallyEdited(true);
                  setLedgerForm({ ...ledgerForm, ledgerCode: e.target.value.toUpperCase() });
                }}
                placeholder="e.g. 1021"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Ledger Name</label>
            <input
              required
              value={ledgerForm.ledgerName}
              onChange={(e) => setLedgerForm({ ...ledgerForm, ledgerName: e.target.value })}
              placeholder={ledgerForm.accountGroup === 'BANK_ACCOUNT'
                ? 'e.g. HDFC Main Current A/C'
                : ledgerForm.accountGroup === 'CAPITAL_ACCOUNT'
                  ? 'e.g. Promoter Share Capital'
                  : 'e.g. Branch Rent & Utilities'}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Opening Balance (INR)</label>
            <input
              type="number"
              step="0.01"
              value={ledgerForm.openingBalance}
              onChange={(e) => setLedgerForm({ ...ledgerForm, openingBalance: e.target.value })}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setLedgerModalOpen(false)} className="px-4 py-2 border border-slate-200 rounded-lg">Cancel</button>
            <button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-600 text-white font-semibold rounded-lg">
              {saving ? 'Saving...' : 'Save Ledger'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Create Voucher Modal */}
      <Modal
        open={voucherModalOpen}
        title="Post Double-Entry Voucher"
        subtitle="Posts directly to Day Book, Cash/Bank Book, Trial Balance, and P&L."
        onClose={() => setVoucherModalOpen(false)}
      >
        <form onSubmit={handleCreateVoucher} className="space-y-3.5 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Voucher No</label>
              <input
                value={voucherForm.voucherNo}
                onChange={(e) => setVoucherForm({ ...voucherForm, voucherNo: e.target.value.toUpperCase() })}
                placeholder="VCH-0001"
                className="w-full px-2.5 py-2 border border-slate-200 rounded-lg font-mono-num font-semibold text-indigo-700"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Voucher Type</label>
              <select
                value={voucherForm.voucherType}
                onChange={(e) => {
                  const type = e.target.value;
                  const cash = data.ledgers.find((l) => l.ledger_code === '1001')?.ledger_code || '1001';
                  const bank = data.ledgers.find((l) => l.ledger_code === '1002')?.ledger_code || '1002';
                  const capital = data.ledgers.find((l) => l.ledger_code === '3101')?.ledger_code || data.ledgers.find((l) => l.ledger_code === '3001')?.ledger_code || data.ledgers.find((l) => l.account_group === 'INCOME')?.ledger_code || '';
                  const expense = data.ledgers.find((l) => l.ledger_code === '5001')?.ledger_code || data.ledgers.find((l) => l.account_group === 'EXPENSE')?.ledger_code || '';
                  const defaults = type === 'RECEIPT'
                    ? { debitLedgerCode: cash, creditLedgerCode: capital }
                    : type === 'CONTRA'
                      ? { debitLedgerCode: bank, creditLedgerCode: cash }
                      : type === 'PAYMENT'
                        ? { debitLedgerCode: expense, creditLedgerCode: cash }
                        : {};
                  setVoucherForm((prev) => ({ ...prev, voucherType: type, ...defaults }));
                }}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="PAYMENT">Payment</option>
                <option value="RECEIPT">Receipt</option>
                <option value="CONTRA">Contra (Cash/Bank)</option>
                <option value="JOURNAL">Journal</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Date</label>
              <input
                type="date"
                required
                value={voucherForm.voucherDate}
                onChange={(e) => setVoucherForm({ ...voucherForm, voucherDate: e.target.value })}
                className="w-full px-2.5 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Branch</label>
              <select
                value={voucherForm.branchId}
                onChange={(e) => setVoucherForm({ ...voucherForm, branchId: e.target.value })}
                className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="">Head Office</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.branch_name}</option>)}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Debit Ledger (Dr)</label>
              <select
                required
                value={voucherForm.debitLedgerCode}
                onChange={(e) => setVoucherForm({ ...voucherForm, debitLedgerCode: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="">Select Debit Ledger</option>
                {data.ledgers.map((l) => <option key={l.ledger_code} value={l.ledger_code}>{l.ledger_code} · {l.ledger_name}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Credit Ledger (Cr)</label>
              <select
                required
                value={voucherForm.creditLedgerCode}
                onChange={(e) => setVoucherForm({ ...voucherForm, creditLedgerCode: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="">Select Credit Ledger</option>
                {data.ledgers.map((l) => <option key={l.ledger_code} value={l.ledger_code}>{l.ledger_code} · {l.ledger_name}</option>)}
              </select>
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Amount (INR)</label>
            <input
              type="number"
              required
              min={1}
              step="0.01"
              value={voucherForm.amount}
              onChange={(e) => setVoucherForm({ ...voucherForm, amount: e.target.value })}
              className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Narration</label>
            <input
              required
              value={voucherForm.narration}
              onChange={(e) => setVoucherForm({ ...voucherForm, narration: e.target.value })}
              placeholder="e.g. Monthly office rent paid from cash drawer"
              className="w-full px-3 py-2 border border-slate-200 rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setVoucherModalOpen(false)} className="px-4 py-2 border border-slate-200 rounded-lg">Cancel</button>
            <button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-600 text-white font-semibold rounded-lg">
              {saving ? 'Posting...' : 'Post Voucher'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Branch Cash Transfer / Vault Modal */}
      <Modal
        open={transferModalOpen}
        title="Branch Cash Transfer / Vault Entry"
        subtitle="Posts balanced Ledger 1001 (Cash Drawer) ↔ 1003 (Branch Vault) accounting upon approval."
        onClose={() => setTransferModalOpen(false)}
      >
        <form onSubmit={handleCreateCashTransfer} className="space-y-3.5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Transfer No</label>
              <input
                value={transferForm.transferNo || ''}
                onChange={(e) => setTransferForm({ ...transferForm, transferNo: e.target.value.toUpperCase() })}
                placeholder="TRF-0001"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num font-semibold text-indigo-700"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Transfer Type</label>
              <select
                value={transferForm.transferType}
                onChange={(e) => setTransferForm({ ...transferForm, transferType: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="VAULT_TO_CASHIER">Vault → Cashier Drawer (1003 → 1001)</option>
                <option value="CASHIER_TO_VAULT">Cashier Drawer → Vault (1001 → 1003)</option>
                <option value="BRANCH_TRANSFER">Branch-to-Branch Transfer</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Date</label>
              <input
                type="date"
                required
                value={transferForm.transferDate}
                onChange={(e) => setTransferForm({ ...transferForm, transferDate: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                {transferForm.transferType === 'BRANCH_TRANSFER' ? 'Sender Branch' : 'Branch'}
              </label>
              <select
                required
                value={transferForm.fromBranchId}
                onChange={(e) => setTransferForm({ ...transferForm, fromBranchId: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
              >
                <option value="">Select Branch</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.branch_name}</option>)}
              </select>
            </div>
            {transferForm.transferType === 'BRANCH_TRANSFER' && (
              <div>
                <label className="block font-medium text-slate-700 mb-1">Receiver Branch</label>
                <select
                  required
                  value={transferForm.toBranchId}
                  onChange={(e) => setTransferForm({ ...transferForm, toBranchId: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="">Select Receiver Branch</option>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.branch_name}</option>)}
                </select>
              </div>
            )}
            <div className={transferForm.transferType === 'BRANCH_TRANSFER' ? 'col-span-2' : ''}>
              <label className="block font-medium text-slate-700 mb-1">Amount (INR) *</label>
              <input
                type="number"
                required
                min={1}
                step="0.01"
                value={transferForm.amount}
                onChange={(e) => setTransferForm({ ...transferForm, amount: e.target.value })}
                placeholder="e.g. 50000"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num font-bold"
              />
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Remarks</label>
            <input
              value={transferForm.remarks}
              onChange={(e) => setTransferForm({ ...transferForm, remarks: e.target.value })}
              placeholder="e.g. Morning counter float from safe vault"
              className="w-full px-3 py-2 border border-slate-200 rounded-lg"
            />
          </div>

          {isSupervisor && (
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(transferForm.autoApprove)}
                onChange={(e) => setTransferForm({ ...transferForm, autoApprove: e.target.checked })}
                className="rounded border-slate-300 text-indigo-600"
              />
              Approve and post journal entries immediately
            </label>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setTransferModalOpen(false)} className="px-4 py-2 border border-slate-200 rounded-lg">Cancel</button>
            <button type="submit" disabled={saving} className="px-4 py-2 bg-indigo-600 text-white font-semibold rounded-lg">
              {saving ? 'Saving...' : 'Submit Transfer'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteLedgerTarget)}
        title="Delete Ledger"
        message={`Delete ledger "${deleteLedgerTarget?.ledger_name}"?`}
        confirmLabel="Delete"
        danger
        onConfirm={confirmDeleteLedger}
        onCancel={() => setDeleteLedgerTarget(null)}
      />
    </div>
  );
}
