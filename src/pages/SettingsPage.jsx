import React, { useEffect, useState } from 'react';
import {
  Save, Download, Upload, Plus, KeyRound, Building2, Hash, Receipt, Languages, FileText, Check, Zap, FileSpreadsheet, RotateCcw, AlertTriangle, Image as ImageIcon, Trash2
} from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { downloadBulkSampleTemplate } from '../utils/exportUtils.js';
import { SUPPORTED_LANGUAGES, useLanguage } from '../utils/i18n.js';
import { emitErpDataChanged } from '../utils/urlNav.js';
import {
  DEFAULT_DEMAND_SHEET_DESIGN,
  DEFAULT_INDIVIDUAL_COLLECTION_TYPES,
  FINANCE_TYPE_MODES,
  INDIVIDUAL_COLLECTION_TYPES,
  normalizeCompanyProfile,
  normalizeDemandSheetDesign,
  toggleIndividualCollectionTypeMap
} from '../domain/settingsConfig.js';
import BulkImportModal from '../components/BulkImportModal.jsx';
import { OfficialDemandSheetDocument } from '../components/OfficialDemandSheet.jsx';
import { AlertBanner, Modal, StatusBadge } from '../components/UiPrimitives.jsx';

const DEFAULT_PREFIXES = {
  group: 'GRP-',
  customer: 'CUS-',
  groupLoan: 'GL-',
  individualLoan: 'IL-',
  location: 'LOC-',
  scheme: 'SCH-',
  survey: 'SRV-',
  receipt: 'RCP-',
  preclosureReceipt: 'STL-',
  voucher: 'VCH-',
  cashTransfer: 'TRF-',
  staff: 'EMP-',
  paddingDigits: 4,
  includeYear: false
};

const DEFAULT_RECEIPT = {
  headerTitle: 'Micro360 Official Payment Receipt',
  branchHeaderText: 'Empowering Growth Together · Microfinance Division',
  paperSize: '80MM',
  showPrincipalInterest: true,
  showSavings: true,
  showOutstandingBalance: true,
  showStaffName: true,
  footerNote: 'Thank you for your timely installment payment.'
};

const DEFAULT_LANGUAGE = {
  defaultLanguage: 'EN',
  allowUserSwitch: true
};

const DEFAULT_LOAN_APP = {
  formTitle: 'MICRO360 LOAN APPLICATION & SANCTION FORM',
  includeCoApplicant: true,
  includeGuarantor: true,
  includeNominee: true,
  includeKycChecklist: true,
  declarationText:
    'I hereby declare that the information provided above is true and complete to the best of my knowledge, and I agree to abide by the Micro360 repayment schedule and terms.',
  authorizedSignatoryLabel: 'Authorized Branch Manager'
};

const DEFAULT_API_INTEGRATIONS = {
  nachProvider: 'NPCI_SANDBOX',
  nachMode: 'SANDBOX',
  utilityCode: 'NACH00000000012345',
  corporateId: 'MICRO360CORP',
  autoGenerateBatch: true,
  whatsappProvider: 'WA_ME_LINK',
  smsGatewayEnabled: true,
  smsSenderId: 'MIC360'
};

const SUBVIEW_META = {
  company_branch: {
    titleKey: 'menu.settings.company_branch',
    fallbackTitle: 'Company & Branch',
    subtitle: 'Manage organization profile, lending policy rules, branches, JSON backup, and account security.',
    icon: Building2
  },
  prefix_settings: {
    titleKey: 'menu.settings.prefix_settings',
    fallbackTitle: 'Prefix Settings',
    subtitle: 'Customize auto-numbering prefixes, zero padding, and year tag applied immediately to newly created records.',
    icon: Hash
  },
  receipt_design: {
    titleKey: 'menu.settings.receipt_design',
    fallbackTitle: 'Receipt Design',
    subtitle: 'Configure thermal/A4 receipt layout, header branding, line items, and live printable preview.',
    icon: Receipt
  },
  demand_sheet_design: {
    titleKey: 'menu.settings.demand_sheet_design',
    fallbackTitle: 'Demand Sheet Design',
    subtitle: 'Configure A4 Company Demand Sheet header, Denomination Counter, 3-tier signatures, orientation, and footer.',
    icon: FileText
  },
  multi_language: {
    titleKey: 'menu.settings.multi_language',
    fallbackTitle: 'Multi-Language',
    subtitle: 'Choose default ERP language across English, Tamil, Hindi, Telugu, Malayalam, and Kannada.',
    icon: Languages
  },
  loan_application_design: {
    titleKey: 'menu.settings.loan_application_design',
    fallbackTitle: 'Loan Application Design',
    subtitle: 'Customize sections, borrower declaration, and signatory printed on Loan Application forms.',
    icon: FileText
  },
  api_integrations: {
    titleKey: 'menu.settings.api_integrations',
    fallbackTitle: 'API Integrations',
    subtitle: 'Configure NPCI e-NACH auto-debit mandates, WhatsApp receipt dispatch, and SMS alert gateway.',
    icon: Zap
  }
};

function previewCode(prefix, paddingDigits, includeYear) {
  const clean = String(prefix || '').trim() || 'ID-';
  const yr = includeYear ? `${new Date().getFullYear()}-` : '';
  const num = '1'.padStart(Math.min(6, Math.max(3, Number(paddingDigits || 4))), '0');
  return `${clean}${yr}${num}`;
}

export default function SettingsPage({ subView = 'company_branch', perms, onSettingsSaved, onDataCleared }) {
  const { lang, setLang, t } = useLanguage();
  const activeSection = SUBVIEW_META[subView] ? subView : 'company_branch';
  const meta = SUBVIEW_META[activeSection];
  const HeaderIcon = meta.icon;

  const [branches, setBranches] = useState([]);
  const [locations, setLocations] = useState([]);
  const [bulkImportOpen, setBulkImportOpen] = useState(false);
  const [bulkImportMode, setBulkImportMode] = useState('customer');
  const [company, setCompany] = useState({
    companyName: '',
    registrationNo: '',
    phone: '',
    email: '',
    address: '',
    logoData: '',
    financeType: 'BOTH',
    individualCollectionTypes: { ...DEFAULT_INDIVIDUAL_COLLECTION_TYPES }
  });
  const [logoError, setLogoError] = useState('');
  const [collTypeMsg, setCollTypeMsg] = useState('');
  const [demandSheetCfg, setDemandSheetCfg] = useState(DEFAULT_DEMAND_SHEET_DESIGN);
  const [loanCfg, setLoanCfg] = useState({
    defaultLatePenaltyPct: 2,
    defaultPreclosurePct: 2,
    gracePeriodDays: 3,
    lateFeeType: 'PCT',
    lateFeeFlat: 100,
    requireKycForDisbursement: true
  });
  const [prefixCfg, setPrefixCfg] = useState(DEFAULT_PREFIXES);
  const [receiptCfg, setReceiptCfg] = useState(DEFAULT_RECEIPT);
  const [langCfg, setLangCfg] = useState(DEFAULT_LANGUAGE);
  const [loanAppCfg, setLoanAppCfg] = useState(DEFAULT_LOAN_APP);
  const [apiCfg, setApiCfg] = useState(DEFAULT_API_INTEGRATIONS);

  const [pwdForm, setPwdForm] = useState({ currentPassword: '', newPassword: '' });
  const [branchModalOpen, setBranchModalOpen] = useState(false);
  const [branchForm, setBranchForm] = useState({ branchName: '', address: '', contactNumber: '', managerName: '', receiptPrefix: 'M360' });
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetOpts, setResetOpts] = useState({ clearCustomersAndGroups: true, clearLocations: false });
  const [resetting, setResetting] = useState(false);
  const [banner, setBanner] = useState({ type: 'error', message: '' });

  async function load() {
    try {
      const [stg, brs, locs] = await Promise.all([
        apiFetch('/settings'),
        apiFetch('/master/branches'),
        apiFetch('/master/locations').catch(() => [])
      ]);
      if (stg.company_profile) setCompany(normalizeCompanyProfile(stg.company_profile));
      if (stg.demand_sheet_design) setDemandSheetCfg(normalizeDemandSheetDesign(stg.demand_sheet_design));
      if (stg.loan_settings) setLoanCfg((prev) => ({ ...prev, ...stg.loan_settings }));
      if (stg.prefix_settings) setPrefixCfg({ ...DEFAULT_PREFIXES, ...stg.prefix_settings });
      if (stg.receipt_design) setReceiptCfg({ ...DEFAULT_RECEIPT, ...stg.receipt_design });
      if (stg.language_settings) setLangCfg({ ...DEFAULT_LANGUAGE, ...stg.language_settings });
      if (stg.loan_application_design) setLoanAppCfg({ ...DEFAULT_LOAN_APP, ...stg.loan_application_design });
      if (stg.api_integrations) setApiCfg({ ...DEFAULT_API_INTEGRATIONS, ...stg.api_integrations });
      setBranches(brs);
      setLocations(locs);
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function saveKey(key, payload, okMsg = 'Settings saved successfully.') {
    try {
      await apiFetch(`/settings/${key}`, { method: 'PUT', body: JSON.stringify(payload) });
      setBanner({ type: 'success', message: okMsg });
      if (key === 'company_profile') {
        emitErpDataChanged({ type: 'SETTINGS_UPDATED', key });
      }
      onSettingsSaved?.();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  async function handleAddBranch(e) {
    e.preventDefault();
    try {
      await apiFetch('/master/branches', { method: 'POST', body: JSON.stringify(branchForm) });
      setBranchModalOpen(false);
      setBranchForm({ branchName: '', address: '', contactNumber: '', managerName: '', receiptPrefix: 'M360' });
      setBanner({ type: 'success', message: 'Branch created.' });
      await load();
      if (key === 'company_profile') {
        emitErpDataChanged({ type: 'SETTINGS_UPDATED', key });
      }
      onSettingsSaved?.();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  async function handleBackupDownload() {
    try {
      const snap = await apiFetch('/backup/export');
      const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `micro360-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  async function handleRestoreFile(file) {
    if (!file) return;
    try {
      const txt = await file.text();
      const parsed = JSON.parse(txt);
      await apiFetch('/backup/restore', { method: 'POST', body: JSON.stringify(parsed) });
      setBanner({ type: 'success', message: 'Database snapshot restored.' });
      if (key === 'company_profile') {
        emitErpDataChanged({ type: 'SETTINGS_UPDATED', key });
      }
      onSettingsSaved?.();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  async function handleChangePwd(e) {
    e.preventDefault();
    try {
      await apiFetch('/auth/change-password', { method: 'POST', body: JSON.stringify(pwdForm) });
      setPwdForm({ currentPassword: '', newPassword: '' });
      setBanner({ type: 'success', message: 'Password changed successfully.' });
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  async function handleResetDemoData(e) {
    e.preventDefault();
    if (resetConfirmText.trim().toUpperCase() !== 'RESET') {
      setBanner({ type: 'error', message: 'Type RESET to confirm clearing test data.' });
      return;
    }
    setResetting(true);
    try {
      const res = await apiFetch('/settings/reset-demo-data', {
        method: 'POST',
        body: JSON.stringify({
          confirmText: 'RESET',
          clearCustomersAndGroups: resetOpts.clearCustomersAndGroups,
          clearLocations: resetOpts.clearLocations
        })
      });
      setResetModalOpen(false);
      setResetConfirmText('');
      setBanner({
        type: 'success',
        message: `Test & demo data cleared cleanly (next IDs: ${res?.nextDefaultIds?.groupLoan || 'GL-0001'}, ${res?.nextDefaultIds?.individualLoan || 'IL-0001'}, ${res?.nextDefaultIds?.receipt || 'RCP-0001'}). Core roles, account groups, and prefixes preserved.`
      });
      await load();
      onDataCleared?.();
      emitErpDataChanged({ type: 'DEMO_DATA_CLEARED' });
    } catch (err) {
      setBanner({ type: 'error', message: err.message || 'Failed to clear test data.' });
    } finally {
      setResetting(false);
    }
  }

  const prefixFields = [
    { key: 'group', label: 'Group ID Prefix' },
    { key: 'customer', label: 'Customer ID Prefix' },
    { key: 'groupLoan', label: 'Group Loan ID Prefix' },
    { key: 'individualLoan', label: 'Individual Loan ID Prefix' },
    { key: 'location', label: 'Location / Center Prefix' },
    { key: 'scheme', label: 'Loan Scheme Prefix' },
    { key: 'survey', label: 'Survey Entry Prefix' },
    { key: 'receipt', label: 'EMI Receipt Prefix' },
    { key: 'preclosureReceipt', label: 'Pre-Closure Receipt Prefix' },
    { key: 'voucher', label: 'Voucher No Prefix' },
    { key: 'cashTransfer', label: 'Cash Transfer Prefix' },
    { key: 'staff', label: 'Staff ID Prefix' }
  ];

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-sm shadow-blue-600/20 shrink-0">
          <HeaderIcon className="w-5 h-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900">{t(meta.titleKey, meta.fallbackTitle)}</h1>
          <p className="text-sm text-slate-500">{meta.subtitle}</p>
        </div>
      </div>

      <AlertBanner type={banner.type} message={banner.message} onDismiss={() => setBanner({ type: 'error', message: '' })} />

      {/* 1. COMPANY & BRANCHES */}
      {activeSection === 'company_branch' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-xs">
            <h2 className="text-base font-bold text-slate-900">Company Profile</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Company Name</label>
                <input value={company.companyName || ''} onChange={(e) => setCompany({ ...company, companyName: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-lg" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Registration No</label>
                <input value={company.registrationNo || ''} onChange={(e) => setCompany({ ...company, registrationNo: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Phone</label>
                <input value={company.phone || ''} onChange={(e) => setCompany({ ...company, phone: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Email</label>
                <input value={company.email || ''} onChange={(e) => setCompany({ ...company, email: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-lg" />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Address</label>
                <input value={company.address || ''} onChange={(e) => setCompany({ ...company, address: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-lg" />
              </div>

              {/* Company Logo Upload (rendered on Login Page & Sidebar Header) */}
              <div className="sm:col-span-2 pt-2 border-t border-slate-100 space-y-2">
                <label className="block font-medium text-slate-700">Company Logo (Login Page &amp; Sidebar Header)</label>
                <div className="flex flex-wrap items-center gap-3">
                  {company.logoData ? (
                    <img
                      src={company.logoData}
                      alt="Company Logo Preview"
                      className="w-14 h-14 rounded-xl object-contain border border-slate-200 bg-white p-1 shrink-0"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-xl border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center text-slate-400 shrink-0">
                      <ImageIcon className="w-5 h-5" />
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg cursor-pointer hover:bg-indigo-100">
                      <Upload className="w-3.5 h-3.5" /> Upload Logo
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        className="hidden"
                        onChange={(e) => {
                          setLogoError('');
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (!file) return;
                          if (!file.type.startsWith('image/')) {
                            setLogoError('Please choose a valid PNG, JPG, WebP, or SVG image.');
                            return;
                          }
                          if (file.size > 1536 * 1024) {
                            setLogoError('Logo image must be 1.5 MB or smaller.');
                            return;
                          }
                          const reader = new FileReader();
                          reader.onload = () => {
                            if (typeof reader.result === 'string') {
                              setCompany((prev) => ({ ...prev, logoData: reader.result }));
                            }
                          };
                          reader.readAsDataURL(file);
                        }}
                      />
                    </label>
                    {company.logoData && (
                      <button
                        type="button"
                        onClick={() => {
                          setLogoError('');
                          setCompany((prev) => ({ ...prev, logoData: '' }));
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg hover:bg-rose-100"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Remove / Reset Logo
                      </button>
                    )}
                  </div>
                </div>
                {logoError ? (
                  <p className="text-xs font-medium text-rose-600">{logoError}</p>
                ) : (
                  <p className="text-[11px] text-slate-400">PNG, JPG, WebP, or SVG up to 1.5 MB. Click Save Profile to apply across Login &amp; Sidebar.</p>
                )}
              </div>

              {/* Finance Type Mode & Individual Collection Types Toggles */}
              <div className="sm:col-span-2 pt-3 border-t border-slate-100 space-y-3">
                <div>
                  <label className="block font-semibold text-slate-800 mb-1.5">Finance Type Mode</label>
                  <div className="grid grid-cols-3 gap-2">
                    {FINANCE_TYPE_MODES.map((m) => {
                      const active = (company.financeType || 'BOTH') === m.key;
                      return (
                        <button
                          key={m.key}
                          type="button"
                          onClick={() => setCompany((prev) => ({ ...prev, financeType: m.key }))}
                          className={`px-3 py-2 text-xs font-semibold rounded-xl border text-center transition-all ${
                            active
                              ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                          title={m.description}
                        >
                          {m.label}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Controls active dashboards, menus, approvals, reports, and lending forms across the ERP.
                  </p>
                </div>

                {company.financeType !== 'GROUP' && (
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800">Individual Collection Types</span>
                      <span className="text-[11px] text-slate-500">At least 1 type required</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {INDIVIDUAL_COLLECTION_TYPES.map((ct) => {
                        const enabled = Boolean((company.individualCollectionTypes || DEFAULT_INDIVIDUAL_COLLECTION_TYPES)[ct.key]);
                        return (
                          <label
                            key={ct.key}
                            className={`flex items-center justify-between px-3 py-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                              enabled ? 'bg-white border-indigo-200 text-slate-900 font-semibold' : 'bg-slate-100/80 border-slate-200 text-slate-400'
                            }`}
                          >
                            <span>{ct.label}</span>
                            <input
                              type="checkbox"
                              checked={enabled}
                              onChange={() => {
                                const res = toggleIndividualCollectionTypeMap(company.individualCollectionTypes, ct.key);
                                if (!res.ok) {
                                  setCollTypeMsg(res.error);
                                  return;
                                }
                                setCollTypeMsg('');
                                setCompany((prev) => ({ ...prev, individualCollectionTypes: res.map }));
                              }}
                              className="rounded border-slate-300 text-indigo-600"
                            />
                          </label>
                        );
                      })}
                    </div>
                    {collTypeMsg && <p className="text-xs font-medium text-amber-700">{collTypeMsg}</p>}
                  </div>
                )}
              </div>
            </div>
            {perms.edit && (
              <button type="button" onClick={() => saveKey('company_profile', company, 'Company profile saved.')} className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700">
                <Save className="w-4 h-4" /> Save Profile
              </button>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-xs">
            <h2 className="text-base font-bold text-slate-900">Loan & Overdue Penalty Policy Rules</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Default Late Penalty %</label>
                <input type="number" step="0.1" value={loanCfg.defaultLatePenaltyPct ?? 2} onChange={(e) => setLoanCfg({ ...loanCfg, defaultLatePenaltyPct: Number(e.target.value) })} className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Default Pre-Closure %</label>
                <input type="number" step="0.1" value={loanCfg.defaultPreclosurePct ?? 2} onChange={(e) => setLoanCfg({ ...loanCfg, defaultPreclosurePct: Number(e.target.value) })} className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Grace Period (Days)</label>
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={loanCfg.gracePeriodDays ?? 3}
                  onChange={(e) => setLoanCfg({ ...loanCfg, gracePeriodDays: Math.max(0, Number(e.target.value || 0)) })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Late Fee Type</label>
                <select
                  value={loanCfg.lateFeeType || 'PCT'}
                  onChange={(e) => setLoanCfg({ ...loanCfg, lateFeeType: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="PCT">Percentage (%) of Overdue</option>
                  <option value="FLAT">Flat Fee (₹) per Installment</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Flat Late Fee Amount (₹)</label>
                <input
                  type="number"
                  min={0}
                  value={loanCfg.lateFeeFlat ?? 100}
                  onChange={(e) => setLoanCfg({ ...loanCfg, lateFeeFlat: Math.max(0, Number(e.target.value || 0)) })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                />
              </div>
              <label className="sm:col-span-2 flex items-center gap-2.5 text-sm text-slate-700 pt-1">
                <input
                  type="checkbox"
                  checked={Boolean(loanCfg.requireKycForDisbursement)}
                  onChange={(e) => setLoanCfg({ ...loanCfg, requireKycForDisbursement: e.target.checked })}
                  className="rounded border-slate-300 text-indigo-600"
                />
                Require KYC verification before loan disbursement
              </label>
            </div>
            {perms.edit && (
              <button
                type="button"
                onClick={() => saveKey('loan_settings', loanCfg, 'Loan policy rules saved.')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700"
              >
                <Save className="w-4 h-4" /> Save Loan Rules
              </button>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 shadow-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-indigo-600" />
                <h2 className="text-base font-bold text-slate-900">Branches ({branches.length})</h2>
              </div>
              {perms.create && (
                <button type="button" onClick={() => setBranchModalOpen(true)} className="inline-flex items-center gap-1 px-3 py-1.5 text-sm font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg">
                  <Plus className="w-4 h-4" /> Add Branch
                </button>
              )}
            </div>
            <div className="divide-y divide-slate-100 text-sm border border-slate-200 rounded-xl">
              {branches.map((b) => (
                <div key={b.id} className="px-3.5 py-2.5 flex items-center justify-between">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {b.branch_name} <span className="font-mono-num text-indigo-600">({b.receipt_prefix})</span>
                    </div>
                    <div className="text-xs text-slate-500">{b.address} · {b.contact_number}</div>
                  </div>
                  <StatusBadge status={b.status} />
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-xs">
            <div className="space-y-2">
              <h2 className="text-base font-bold text-slate-900">Database Backup & Restore</h2>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={handleBackupDownload} className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50">
                  <Download className="w-4 h-4" /> Export JSON Snapshot
                </button>
                <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg cursor-pointer hover:bg-indigo-100">
                  <Upload className="w-4 h-4" /> Restore Snapshot
                  <input type="file" accept=".json" className="hidden" onChange={(e) => handleRestoreFile(e.target.files?.[0])} />
                </label>
              </div>
            </div>

            <form onSubmit={handleChangePwd} className="pt-3 border-t border-slate-100 space-y-2.5 text-sm">
              <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                <KeyRound className="w-4 h-4 text-indigo-600" /> Change My Password
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input required type="password" placeholder="Current password" value={pwdForm.currentPassword} onChange={(e) => setPwdForm({ ...pwdForm, currentPassword: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-lg" />
                <input required type="password" minLength={6} placeholder="New password (min 6)" value={pwdForm.newPassword} onChange={(e) => setPwdForm({ ...pwdForm, newPassword: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-lg" />
              </div>
              <button type="submit" className="px-4 py-2 text-sm font-semibold text-white bg-slate-800 rounded-lg hover:bg-slate-900">
                Update Password
              </button>
            </form>

            {perms.edit && (
              <div className="pt-3 border-t border-rose-100 space-y-2.5 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-semibold text-rose-800">
                    <RotateCcw className="w-4 h-4 text-rose-600" /> Clear Test Data / Reset Demo Data
                  </div>
                  <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded bg-rose-50 text-rose-700 border border-rose-200">
                    Admin Reset
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Clears sample loans, collections, passbook entries, surveys, vouchers, e-NACH debits, and attendance logs to zero while keeping core roles (Super Admin, Manager, Office Staff, Collection Agent), account groups (Asset, Bank, Liability, Equity, Capital, Income, Expense), and default ID prefix settings intact.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setResetConfirmText('');
                    setResetModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-rose-600 rounded-lg hover:bg-rose-700 shadow-xs transition-colors"
                >
                  <RotateCcw className="w-4 h-4" /> Clear Test Data / Reset Demo Data
                </button>
              </div>
            )}
          </div>

          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-5 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">Bulk Excel / CSV Data Import &amp; Templates</h2>
                <p className="text-xs text-slate-500">Download validated templates and import Customers or Lending Groups in bulk with strict KYC format checking.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadBulkSampleTemplate('customer', 'xlsx')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" /> Customer Sample (.xlsx)
                </button>
                <button
                  type="button"
                  onClick={() => downloadBulkSampleTemplate('group', 'xlsx')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" /> Group Sample (.xlsx)
                </button>
                {perms.create && (
                  <button
                    type="button"
                    onClick={() => {
                      setBulkImportMode('customer');
                      setBulkImportOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700"
                  >
                    <Upload className="w-3.5 h-3.5" /> Launch Bulk Import
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 2. PREFIX SETTINGS */}
      {activeSection === 'prefix_settings' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">Auto-Numbering Prefix Settings</h2>
              <p className="text-sm text-slate-500">Customize prefixes, digit padding, and year tag applied immediately to newly generated records.</p>
            </div>
            {perms.edit && (
              <button
                type="button"
                onClick={() => saveKey('prefix_settings', prefixCfg, 'Prefix numbering rules saved.')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700"
              >
                <Save className="w-4 h-4" /> Save Prefix Settings
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
            {prefixFields.map((f) => (
              <div key={f.key} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
                <label className="block font-semibold text-slate-700">{f.label}</label>
                <input
                  value={prefixCfg[f.key] || ''}
                  onChange={(e) => setPrefixCfg({ ...prefixCfg, [f.key]: e.target.value.toUpperCase() })}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg font-mono-num font-semibold text-slate-900"
                />
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>Preview:</span>
                  <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 font-mono-num font-bold">
                    {previewCode(prefixCfg[f.key], prefixCfg.paddingDigits, prefixCfg.includeYear)}
                  </span>
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100 text-sm">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Number Padding Digits (3 to 6)</label>
              <select
                value={prefixCfg.paddingDigits}
                onChange={(e) => setPrefixCfg({ ...prefixCfg, paddingDigits: Number(e.target.value) })}
                className="w-full sm:w-56 px-3 py-2 border border-slate-200 rounded-lg bg-white font-mono-num"
              >
                <option value={3}>3 Digits (001)</option>
                <option value={4}>4 Digits (0001)</option>
                <option value={5}>5 Digits (00001)</option>
                <option value={6}>6 Digits (000001)</option>
              </select>
            </div>
            <div className="flex items-center pt-5">
              <label className="inline-flex items-center gap-2.5 font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(prefixCfg.includeYear)}
                  onChange={(e) => setPrefixCfg({ ...prefixCfg, includeYear: e.target.checked })}
                  className="rounded border-slate-300 text-indigo-600"
                />
                Include Year Tag ({new Date().getFullYear()}-) in generated codes
              </label>
            </div>
          </div>
        </div>
      )}

      {/* 3. RECEIPT DESIGN */}
      {activeSection === 'receipt_design' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">Receipt Design & Format</h2>
                <p className="text-sm text-slate-500">Controls printable EMI and pre-closure settlement receipts across Billing.</p>
              </div>
              {perms.edit && (
                <button
                  type="button"
                  onClick={() => saveKey('receipt_design', receiptCfg, 'Receipt design saved.')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700"
                >
                  <Save className="w-4 h-4" /> Save Receipt Design
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Receipt Header Title</label>
                <input
                  value={receiptCfg.headerTitle || ''}
                  onChange={(e) => setReceiptCfg({ ...receiptCfg, headerTitle: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Branch / Organization Subtitle</label>
                <input
                  value={receiptCfg.branchHeaderText || ''}
                  onChange={(e) => setReceiptCfg({ ...receiptCfg, branchHeaderText: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Paper Format</label>
                <select
                  value={receiptCfg.paperSize || '80MM'}
                  onChange={(e) => setReceiptCfg({ ...receiptCfg, paperSize: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="54MM">54MM Thermal Roll</option>
                  <option value="58MM">58MM Thermal Roll</option>
                  <option value="80MM">80MM Thermal Roll</option>
                  <option value="A4">A4 Standard Voucher</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Footer Note</label>
                <input
                  value={receiptCfg.footerNote || ''}
                  onChange={(e) => setReceiptCfg({ ...receiptCfg, footerNote: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100 text-sm">
              {[
                { key: 'showPrincipalInterest', label: 'Show Principal / Interest Split' },
                { key: 'showSavings', label: 'Show Member Savings Amount' },
                { key: 'showOutstandingBalance', label: 'Show Remaining Balance' },
                { key: 'showStaffName', label: 'Show Collecting Staff Name' }
              ].map((opt) => (
                <label key={opt.key} className="flex items-center gap-2.5 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={receiptCfg[opt.key] !== false}
                    onChange={(e) => setReceiptCfg({ ...receiptCfg, [opt.key]: e.target.checked })}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  {opt.label}
                </label>
              ))}
            </div>
          </div>

          <div className="lg:col-span-5 bg-slate-100 border border-slate-200 rounded-2xl p-5 flex flex-col items-center justify-center">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
              Live Receipt Preview ({receiptCfg.paperSize || '80MM'})
            </div>
            <div
              className={`bg-white border border-slate-300 rounded-lg shadow-sm p-4 space-y-2.5 text-xs ${
                receiptCfg.paperSize === '58MM' ? 'w-64' : receiptCfg.paperSize === 'A4' ? 'w-full max-w-md' : 'w-80'
              }`}
            >
              <div className="text-center border-b border-dashed border-slate-300 pb-2">
                <div className="font-bold text-slate-900 text-sm">{receiptCfg.headerTitle || 'Payment Receipt'}</div>
                {receiptCfg.branchHeaderText && <div className="text-[11px] text-slate-500 mt-0.5">{receiptCfg.branchHeaderText}</div>}
                <div className="font-mono-num text-[11px] text-indigo-700 mt-1">
                  {previewCode(prefixCfg.receipt, prefixCfg.paddingDigits, prefixCfg.includeYear)} · {new Date().toISOString().slice(0, 10)}
                </div>
              </div>
              <div className="space-y-1">
                <div className="flex justify-between"><span className="text-slate-500">Customer</span><span className="font-semibold">Lakshmi Devi</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Loan No</span><span className="font-mono-num">{previewCode(prefixCfg.groupLoan, prefixCfg.paddingDigits, prefixCfg.includeYear)}</span></div>
                {receiptCfg.showPrincipalInterest !== false && (
                  <div className="flex justify-between"><span className="text-slate-500">Principal / Interest</span><span className="font-mono-num">₹1,250 / ₹210</span></div>
                )}
                {receiptCfg.showSavings !== false && (
                  <div className="flex justify-between"><span className="text-slate-500">Member Savings</span><span className="font-mono-num">₹50</span></div>
                )}
                <div className="flex justify-between border-t border-slate-200 pt-1.5 font-bold text-sm">
                  <span>{t('common.totalPaid', 'Total Paid')}</span><span className="font-mono-num text-emerald-700">₹1,510</span>
                </div>
                {receiptCfg.showOutstandingBalance !== false && (
                  <div className="flex justify-between"><span className="text-slate-500">{t('common.remainingBalance', 'Remaining Balance')}</span><span className="font-mono-num font-semibold">₹12,490</span></div>
                )}
                {receiptCfg.showStaffName !== false && (
                  <div className="flex justify-between"><span className="text-slate-500">Collected By</span><span>Kavitha S.</span></div>
                )}
              </div>
              <div className="text-center text-[11px] text-slate-500 border-t border-dashed border-slate-300 pt-2">
                {receiptCfg.footerNote || 'Thank you!'}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 4. 6-LANGUAGE MULTI-LANGUAGE SUPPORT */}
      {activeSection === 'multi_language' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5 shadow-xs max-w-4xl">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">Multi-Language Support (6 Languages)</h2>
              <p className="text-sm text-slate-500">
                Switch default application language across English, Tamil, Hindi, Telugu, Malayalam, and Kannada with instant UI translation.
              </p>
            </div>
            {perms.edit && (
              <button
                type="button"
                onClick={() => saveKey('language_settings', langCfg, 'Language preferences saved.')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700"
              >
                <Save className="w-4 h-4" /> Save Language Settings
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {SUPPORTED_LANGUAGES.map((item) => {
              const selected = (langCfg.defaultLanguage || lang) === item.code;
              return (
                <button
                  key={item.code}
                  type="button"
                  onClick={() => {
                    setLangCfg({ ...langCfg, defaultLanguage: item.code });
                    setLang(item.code);
                  }}
                  className={`p-4 rounded-xl border text-left transition-all flex items-start justify-between gap-3 ${
                    selected ? 'border-indigo-600 bg-indigo-50/70 ring-2 ring-indigo-500/20' : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div>
                    <div className="text-base font-bold text-slate-900">{item.native}</div>
                    <div className="text-xs font-semibold text-indigo-600 mt-0.5">{item.title} ({item.short})</div>
                    <div className="text-xs text-slate-500 mt-1">{item.desc}</div>
                  </div>
                  {selected && (
                    <span className="w-6 h-6 rounded-full bg-indigo-600 text-white flex items-center justify-center shrink-0">
                      <Check className="w-3.5 h-3.5" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <label className="flex items-center gap-2.5 text-sm text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={langCfg.allowUserSwitch !== false}
              onChange={(e) => setLangCfg({ ...langCfg, allowUserSwitch: e.target.checked })}
              className="rounded border-slate-300 text-indigo-600"
            />
            Allow staff to switch language directly from the top header bar
          </label>

          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5 text-sm">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Live UI Translation Preview ({lang})
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-semibold text-slate-800">
              <div className="bg-white p-2.5 rounded-lg border border-slate-200">{t('menu.dashboard')}</div>
              <div className="bg-white p-2.5 rounded-lg border border-slate-200">{t('menu.entry')}</div>
              <div className="bg-white p-2.5 rounded-lg border border-slate-200">{t('menu.billing.emi_collection')}</div>
              <div className="bg-white p-2.5 rounded-lg border border-slate-200">{t('common.nomineeDetails')}</div>
              <div className="bg-white p-2.5 rounded-lg border border-slate-200">{t('menu.approvals')}</div>
              <div className="bg-white p-2.5 rounded-lg border border-slate-200">{t('menu.staff_role.attendance')}</div>
              <div className="bg-white p-2.5 rounded-lg border border-slate-200">{t('menu.staff_role.salary_slip')}</div>
              <div className="bg-white p-2.5 rounded-lg border border-slate-200">{t('common.approve')} / {t('common.reject')}</div>
            </div>
          </div>
        </div>
      )}

      {/* 5. LOAN APPLICATION DESIGN */}
      {activeSection === 'loan_application_design' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">Loan Application Design</h2>
                <p className="text-sm text-slate-500">Customize sections, borrower declaration, and signatory printed on Loan Application forms.</p>
              </div>
              {perms.edit && (
                <button
                  type="button"
                  onClick={() => saveKey('loan_application_design', loanAppCfg, 'Loan application template saved.')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700"
                >
                  <Save className="w-4 h-4" /> Save Template
                </button>
              )}
            </div>

            <div className="space-y-3 text-sm">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Application Form Title</label>
                <input
                  value={loanAppCfg.formTitle || ''}
                  onChange={(e) => setLoanAppCfg({ ...loanAppCfg, formTitle: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                {[
                  { key: 'includeNominee', label: 'Include Nominee Section' },
                  { key: 'includeGuarantor', label: 'Include Guarantor Section' },
                  { key: 'includeCoApplicant', label: 'Include Co-Applicant Block' },
                  { key: 'includeKycChecklist', label: 'Include KYC Checklist' }
                ].map((opt) => (
                  <label key={opt.key} className="flex items-center gap-2 text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={loanAppCfg[opt.key] !== false}
                      onChange={(e) => setLoanAppCfg({ ...loanAppCfg, [opt.key]: e.target.checked })}
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    {opt.label}
                  </label>
                ))}
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Borrower Declaration Text</label>
                <textarea
                  rows={3}
                  value={loanAppCfg.declarationText || ''}
                  onChange={(e) => setLoanAppCfg({ ...loanAppCfg, declarationText: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Authorized Signatory Label</label>
                <input
                  value={loanAppCfg.authorizedSignatoryLabel || ''}
                  onChange={(e) => setLoanAppCfg({ ...loanAppCfg, authorizedSignatoryLabel: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg"
                />
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 bg-slate-100 border border-slate-200 rounded-2xl p-5">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
              Live Printable Application Preview
            </div>
            <div className="bg-white border border-slate-300 rounded-lg p-5 shadow-sm space-y-3 text-xs">
              <div className="text-center border-b border-slate-200 pb-2.5">
                <div className="text-sm font-bold text-slate-900">{loanAppCfg.formTitle || DEFAULT_LOAN_APP.formTitle}</div>
                <div className="text-[11px] text-slate-500">{company.companyName || 'Micro360 Micro Finance Services'}</div>
              </div>
              <div className="grid grid-cols-2 gap-2 bg-slate-50 p-2.5 rounded border border-slate-200">
                <div><strong>Applicant:</strong> Priya Lakshmi ({previewCode(prefixCfg.customer, prefixCfg.paddingDigits, prefixCfg.includeYear)})</div>
                <div><strong>Loan Ref:</strong> {previewCode(prefixCfg.individualLoan, prefixCfg.paddingDigits, prefixCfg.includeYear)}</div>
                <div><strong>Amount:</strong> ₹25,000 · 12 Months</div>
                <div><strong>Branch:</strong> Chennai Head Office</div>
              </div>
              {loanAppCfg.includeNominee !== false && (
                <div className="p-2.5 rounded border border-slate-200">
                  <div className="font-semibold text-slate-800 mb-1">Nominee Details</div>
                  <div className="text-slate-600">Selvam K. (Spouse, Age 36) · Mobile: 9876543210</div>
                </div>
              )}
              {loanAppCfg.includeGuarantor !== false && (
                <div className="p-2.5 rounded border border-slate-200">
                  <div className="font-semibold text-slate-800 mb-1">Guarantor Details</div>
                  <div className="text-slate-600">Meenakshi R. · Mobile: 9840011223</div>
                </div>
              )}
              {loanAppCfg.includeCoApplicant !== false && (
                <div className="p-2.5 rounded border border-slate-200">
                  <div className="font-semibold text-slate-800 mb-1">Co-Applicant / Household Member</div>
                  <div className="text-slate-600">Name & Signature: _______________________</div>
                </div>
              )}
              {loanAppCfg.includeKycChecklist !== false && (
                <div className="flex flex-wrap gap-3 text-[11px] text-slate-600">
                  <span>[✓] Aadhaar Verified</span>
                  <span>[✓] PAN / Voter ID</span>
                  <span>[✓] Photo Attached</span>
                </div>
              )}
              <div className="text-[11px] text-slate-600 italic border-t border-slate-200 pt-2">
                {loanAppCfg.declarationText}
              </div>
              <div className="flex justify-between pt-4 text-[11px] font-semibold text-slate-700">
                <span>Applicant Signature</span>
                <span>{loanAppCfg.authorizedSignatoryLabel || 'Authorized Branch Manager'}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 6. API INTEGRATIONS (e-NACH, WHATSAPP & SMS) */}
      {activeSection === 'api_integrations' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-6 space-y-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">NPCI e-NACH Auto-Debit Gateway</h2>
                <p className="text-sm text-slate-500">Configure mandate registration utility credentials and batch auto-generation.</p>
              </div>
              {perms.edit && (
                <button
                  type="button"
                  onClick={() => saveKey('api_integrations', apiCfg, 'API integration settings saved.')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700"
                >
                  <Save className="w-4 h-4" /> Save Integrations
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <label className="block font-medium text-slate-700 mb-1">e-NACH Provider</label>
                <select
                  value={apiCfg.nachProvider || 'NPCI_SANDBOX'}
                  onChange={(e) => setApiCfg({ ...apiCfg, nachProvider: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="NPCI_SANDBOX">NPCI NACH Sandbox</option>
                  <option value="RAZORPAY_ENACH">Razorpay e-NACH</option>
                  <option value="CASHFREE_NACH">Cashfree Subscriptions / NACH</option>
                  <option value="DIGIO_ENACH">Digio e-Mandate</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Environment Mode</label>
                <select
                  value={apiCfg.nachMode || 'SANDBOX'}
                  onChange={(e) => setApiCfg({ ...apiCfg, nachMode: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="SANDBOX">SANDBOX (Testing)</option>
                  <option value="PRODUCTION">PRODUCTION (Live Bank Clearing)</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">NPCI Utility Code</label>
                <input
                  value={apiCfg.utilityCode || ''}
                  onChange={(e) => setApiCfg({ ...apiCfg, utilityCode: e.target.value.toUpperCase() })}
                  placeholder="NACH00000000012345"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num uppercase"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Corporate Sponsor ID</label>
                <input
                  value={apiCfg.corporateId || ''}
                  onChange={(e) => setApiCfg({ ...apiCfg, corporateId: e.target.value.toUpperCase() })}
                  placeholder="MICRO360CORP"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num uppercase"
                />
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-sm text-slate-800 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={apiCfg.autoGenerateBatch !== false}
                onChange={(e) => setApiCfg({ ...apiCfg, autoGenerateBatch: e.target.checked })}
                className="rounded border-slate-300 text-indigo-600"
              />
              Auto-include active e-NACH mandates in daily EMI debit batch runs
            </label>
          </div>

          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 space-y-5 shadow-xs">
            <div className="border-b border-slate-100 pb-3">
              <h2 className="text-base font-bold text-slate-900">WhatsApp & SMS Alerts</h2>
              <p className="text-sm text-slate-500">Customer receipt sharing and overdue installment reminders.</p>
            </div>

            <div className="space-y-4 text-sm">
              <div>
                <label className="block font-medium text-slate-700 mb-1">WhatsApp Dispatch Channel</label>
                <select
                  value={apiCfg.whatsappProvider || 'WA_ME_LINK'}
                  onChange={(e) => setApiCfg({ ...apiCfg, whatsappProvider: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="WA_ME_LINK">Direct WhatsApp Web / Mobile Link (wa.me)</option>
                  <option value="WHATSAPP_CLOUD_API">Meta WhatsApp Business Cloud API</option>
                  <option value="DISABLED">Disabled</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">SMS DLT Sender ID</label>
                <input
                  maxLength={10}
                  value={apiCfg.smsSenderId || ''}
                  onChange={(e) => setApiCfg({ ...apiCfg, smsSenderId: e.target.value.toUpperCase() })}
                  placeholder="MIC360"
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num uppercase"
                />
              </div>

              <label className="flex items-center gap-2.5 text-sm text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={apiCfg.smsGatewayEnabled !== false}
                  onChange={(e) => setApiCfg({ ...apiCfg, smsGatewayEnabled: e.target.checked })}
                  className="rounded border-slate-300 text-indigo-600"
                />
                Enable SMS receipt & overdue alert logging
              </label>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1.5">
                <div className="font-bold text-slate-700">Active Gateway Status</div>
                <div className="flex justify-between">
                  <span className="text-slate-500">e-NACH Mode</span>
                  <span className="font-mono-num font-bold text-indigo-700">{apiCfg.nachProvider} ({apiCfg.nachMode})</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">WhatsApp Channel</span>
                  <span className="font-semibold text-emerald-700">{apiCfg.whatsappProvider || 'WA_ME_LINK'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">SMS Gateway</span>
                  <span className={`font-semibold ${apiCfg.smsGatewayEnabled !== false ? 'text-emerald-700' : 'text-slate-500'}`}>
                    {apiCfg.smsGatewayEnabled !== false ? `Enabled (${apiCfg.smsSenderId || 'MIC360'})` : 'Disabled'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 7. DEMAND SHEET DESIGN */}
      {activeSection === 'demand_sheet_design' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          <div className="xl:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 space-y-4 shadow-xs text-sm">
            <h2 className="text-base font-bold text-slate-900">A4 Demand Sheet Print Layout</h2>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Demand Sheet Title</label>
              <input
                value={demandSheetCfg.sheetTitle || ''}
                onChange={(e) => setDemandSheetCfg({ ...demandSheetCfg, sheetTitle: e.target.value })}
                placeholder="Center Collection & Demand Sheet"
                className="w-full px-3 py-2 border border-slate-200 rounded-lg"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">A4 Orientation</label>
                <select
                  value={demandSheetCfg.orientation || 'portrait'}
                  onChange={(e) => setDemandSheetCfg({ ...demandSheetCfg, orientation: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="portrait">A4 Portrait</option>
                  <option value="landscape">A4 Landscape</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Page Margin (mm)</label>
                <input
                  type="number"
                  min={5}
                  max={25}
                  value={demandSheetCfg.pageMarginMm ?? 10}
                  onChange={(e) => setDemandSheetCfg({ ...demandSheetCfg, pageMarginMm: Number(e.target.value || 10) })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num"
                />
              </div>
            </div>

            <div className="space-y-2 border border-slate-200 rounded-xl p-3 bg-slate-50/70">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500">Header &amp; Body Sections</div>
              {[
                ['showCompanyHeader', 'Show Company Name & Seal Header'],
                ['showBranchAddress', 'Show Branch Address & Contact'],
                ['showGstReg', 'Show Registration No / GSTIN'],
                ['showDenominationTable', 'Show Cash Denomination Counter Table (₹500–Coins)'],
                ['showGroupLeaderSign', 'Show Signature Block 1: Group Leader Sign'],
                ['showCollectionStaffSign', 'Show Signature Block 2: Collection Staff Sign'],
                ['showManagerSign', 'Show Signature Block 3: Manager Verification Sign']
              ].map(([k, lbl]) => (
                <label key={k} className="flex items-center gap-2.5 text-xs font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(demandSheetCfg[k])}
                    onChange={(e) => setDemandSheetCfg({ ...demandSheetCfg, [k]: e.target.checked })}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  <span>{lbl}</span>
                </label>
              ))}
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Custom Footer Note</label>
              <textarea
                rows={2}
                value={demandSheetCfg.footerNote || ''}
                onChange={(e) => setDemandSheetCfg({ ...demandSheetCfg, footerNote: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs"
              />
            </div>

            {perms.edit && (
              <button
                type="button"
                onClick={() => saveKey('demand_sheet_design', demandSheetCfg, 'Demand Sheet design saved.')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700"
              >
                <Save className="w-4 h-4" /> Save Demand Sheet Design
              </button>
            )}
          </div>

          <div className="xl:col-span-7 bg-slate-100 border border-slate-200 rounded-2xl p-4 overflow-x-auto">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
              Live A4 Demand Sheet Preview ({demandSheetCfg.orientation === 'landscape' ? 'Landscape' : 'Portrait'} · {demandSheetCfg.pageMarginMm || 10}mm margin)
            </div>
            <OfficialDemandSheetDocument
              company={company}
              design={demandSheetCfg}
              groups={[{
                group_id: 1,
                group_code: 'GRP-0001',
                group_name: 'Mahalir Shakthi JLG',
                branch_name: 'Head Office Branch',
                branch_code: 'BR-HO',
                branch_address: company.address || '42 Usman Road, Chennai',
                branch_contact: company.phone || '-',
                location_name: 'T. Nagar South',
                collection_type: 'WEEKLY',
                collection_day: 'Wednesday',
                next_collection_date: new Date().toISOString().slice(0, 10),
                staff_name: 'Aravind Raj',
                staff_code: 'EMP-0004',
                members: [
                  { loan_id: 1, customer_code: 'CUS-0001', customer_name: 'Lakshmi Sundaram', loan_no: 'GL-0001', inst_no: '1', principal_demand: 1000, interest_demand: 200, savings_demand: 50, arrears_due: 0, total_demand: 1250 },
                  { loan_id: 2, customer_code: 'CUS-0002', customer_name: 'Kavitha Ramesh', loan_no: 'GL-0002', inst_no: '1', principal_demand: 1000, interest_demand: 200, savings_demand: 50, arrears_due: 0, total_demand: 1250 }
                ]
              }]}
            />
          </div>
        </div>
      )}

      <Modal open={branchModalOpen} title="Add Branch" onClose={() => setBranchModalOpen(false)} maxWidth="max-w-md">
        <form onSubmit={handleAddBranch} className="space-y-3 text-sm">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Branch Name</label>
            <input required value={branchForm.branchName} onChange={(e) => setBranchForm({ ...branchForm, branchName: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-lg" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Contact Number</label>
              <input required value={branchForm.contactNumber} onChange={(e) => setBranchForm({ ...branchForm, contactNumber: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num" />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Receipt Prefix</label>
              <input required value={branchForm.receiptPrefix} onChange={(e) => setBranchForm({ ...branchForm, receiptPrefix: e.target.value.toUpperCase() })} className="w-full px-3 py-2 border border-slate-200 rounded-lg font-mono-num" />
            </div>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Manager Name</label>
            <input value={branchForm.managerName} onChange={(e) => setBranchForm({ ...branchForm, managerName: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-lg" />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Address</label>
            <input required value={branchForm.address} onChange={(e) => setBranchForm({ ...branchForm, address: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-lg" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setBranchModalOpen(false)} className="px-4 py-1.5 border border-slate-200 rounded-lg">Cancel</button>
            <button type="submit" className="px-4 py-1.5 bg-indigo-600 text-white font-semibold rounded-lg">Create Branch</button>
          </div>
        </form>
      </Modal>
      <BulkImportModal
        open={bulkImportOpen}
        mode={bulkImportMode}
        allowModeSwitch
        branches={branches}
        locations={locations}
        onClose={() => setBulkImportOpen(false)}
        onImported={(res) => {
          setBanner({ type: 'success', message: `Bulk import completed: ${res?.importedCount || 0} record(s) imported.` });
          if (key === 'company_profile') {
        emitErpDataChanged({ type: 'SETTINGS_UPDATED', key });
      }
      onSettingsSaved?.();
        }}
      />

      <Modal
        open={resetModalOpen}
        title="Clear Test Data / Reset Demo Data"
        subtitle="Reset operational & sample records to zero while preserving Roles, Account Groups, Ledgers, Staff, Branches, Schemes & ID Prefixes."
        onClose={() => !resetting && setResetModalOpen(false)}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleResetDemoData} className="space-y-4 text-sm">
          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 space-y-1.5">
            <div className="font-bold flex items-center gap-1.5 text-rose-800">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              This will permanently delete test &amp; sample data:
            </div>
            <ul className="list-disc pl-5 space-y-0.5">
              <li>All Loans (Group &amp; Individual), Installment Schedules, Receipts &amp; Passbooks</li>
              <li>All Field Surveys, Settlements, Penalty Waivers &amp; e-NACH Mandates / Debits</li>
              <li>All Vouchers, Day Book entries, Journal Lines, Cash Transfers &amp; Denomination Tallies</li>
              <li>All Staff Attendance &amp; Salary Slip logs (Ledgers &amp; Cash/Bank balances reset to ₹0.00)</li>
            </ul>
          </div>

          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-1">
            <div className="font-bold">Preserved Intact:</div>
            <p>
              Core Roles (Super Admin, Manager, Office Staff, Collection Agent), Staff logins, Branches, Schemes, Account Groups (Asset, Bank, Liability, Equity, Capital, Income, Expense), and Default ID Prefix Counters.
            </p>
          </div>

          <div className="space-y-2 border border-slate-200 rounded-xl p-3 bg-slate-50/60 text-xs">
            <label className="flex items-center gap-2.5 text-slate-800 font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={resetOpts.clearCustomersAndGroups}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setResetOpts((prev) => ({
                    ...prev,
                    clearCustomersAndGroups: checked,
                    clearLocations: checked ? prev.clearLocations : false
                  }));
                }}
                className="rounded border-slate-300 text-rose-600"
              />
              Also clear Sample Customers &amp; Lending Groups (reset IDs from CUS-0001 &amp; GRP-0001)
            </label>
            <label className={`flex items-center gap-2.5 pl-6 ${resetOpts.clearCustomersAndGroups ? 'text-slate-700 cursor-pointer' : 'text-slate-400 cursor-not-allowed'}`}>
              <input
                type="checkbox"
                disabled={!resetOpts.clearCustomersAndGroups}
                checked={resetOpts.clearLocations}
                onChange={(e) => setResetOpts((prev) => ({ ...prev, clearLocations: e.target.checked }))}
                className="rounded border-slate-300 text-rose-600"
              />
              Also clear Sample Locations / Centers (LOC-0001)
            </label>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Type <span className="font-mono-num font-bold text-rose-700">RESET</span> to confirm
            </label>
            <input
              required
              autoFocus
              value={resetConfirmText}
              onChange={(e) => setResetConfirmText(e.target.value)}
              placeholder="Type RESET"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono-num uppercase focus:outline-none focus:ring-2 focus:ring-rose-500/30"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={resetting}
              onClick={() => setResetModalOpen(false)}
              className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={resetting || resetConfirmText.trim().toUpperCase() !== 'RESET'}
              className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 rounded-lg hover:bg-rose-700 disabled:opacity-50"
            >
              {resetting ? 'Clearing Test Data...' : 'Confirm & Clear Test Data'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
