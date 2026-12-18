import React, { useEffect, useState } from 'react';
import {
  ArrowLeft, Sparkles, UserCheck, UserPlus, ShieldCheck, Upload, X, MapPin, ExternalLink,
  RefreshCw, CalendarClock, CheckCircle2, Layers, Printer, Landmark, ShieldAlert
} from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { computeNextSequenceCode } from '../domain/idGenerator.js';
import { getEnabledIndividualCollectionTypes } from '../domain/settingsConfig.js';
import {
  calculateAgeFromDob,
  calculateLoanSchedule,
  computeDefaultFirstDueDate,
  formatINR
} from '../utils/finance.js';
import { useLanguage } from '../utils/i18n.js';
import { captureCurrentGpsTag } from '../utils/geo.js';
import {
  cleanMobile,
  formatAadhaar,
  formatPan,
  formatIfsc,
  isValidIfsc,
  validateKycFields
} from '../utils/validators.js';
import { AlertBanner, StatusBadge } from '../components/UiPrimitives.jsx';
import SignaturePad from '../components/SignaturePad.jsx';
import A4LoanApplicationModal from '../components/A4LoanApplicationModal.jsx';

function readImageAsDataUrl(file, maxDim = 720) {
  return new Promise((resolve, reject) => {
    if (!file) return resolve('');
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = () => {
      const raw = String(reader.result || '');
      if (!raw.startsWith('data:image/')) return resolve(raw);
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width || maxDim, img.height || maxDim));
        if (scale >= 1) return resolve(raw);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => resolve(raw);
      img.src = raw;
    };
    reader.readAsDataURL(file);
  });
}

function ImageUploadBox({ label, value, onChange, disabled = false }) {
  const [err, setErr] = useState('');

  async function handleFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setErr('');
    try {
      const dataUrl = await readImageAsDataUrl(file, 720);
      onChange(dataUrl);
    } catch (error) {
      setErr(error.message || 'Invalid image');
    }
  }

  return (
    <div className="space-y-1.5">
      <label className="block text-xs font-semibold text-slate-700">{label}</label>
      <div className="flex items-center gap-3 p-2.5 rounded-xl border border-slate-200 bg-white">
        {value ? (
          <div className="relative w-14 h-14 rounded-lg overflow-hidden border border-slate-200 shrink-0 bg-slate-100">
            <img src={value} alt={label} className="w-full h-full object-cover" />
            {!disabled && (
              <button
                type="button"
                onClick={() => onChange('')}
                title="Remove image"
                className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-slate-900/75 text-white flex items-center justify-center hover:bg-rose-600"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        ) : (
          <div className="w-14 h-14 rounded-lg border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center text-slate-400 shrink-0">
            <Upload className="w-4 h-4" />
          </div>
        )}
        <div className="flex-1 min-w-0">
          {!disabled ? (
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg cursor-pointer hover:bg-indigo-100">
              <Upload className="w-3.5 h-3.5" />
              <span>{value ? 'Replace Photo' : 'Upload Photo'}</span>
              <input type="file" accept="image/*" onChange={handleFile} className="hidden" />
            </label>
          ) : (
            <span className="text-xs text-slate-500">{value ? 'Saved on profile' : 'No image uploaded'}</span>
          )}
          <div className="text-[11px] text-slate-400 mt-1 truncate">JPG / PNG preview stored cleanly</div>
          {err && <div className="text-[11px] text-rose-600">{err}</div>}
        </div>
      </div>
    </div>
  );
}

const EMPTY_NEW_CUSTOMER = {
  customerCode: '',
  fullName: '',
  mobile: '',
  dob: '',
  bloodRelation: '',
  gender: 'FEMALE',
  occupation: '',
  aadhaarNo: '',
  panNo: '',
  address: '',
  photoData: '',
  kycDocData: ''
};

const EMPTY_NOMINEE = {
  nomineeName: '',
  nomineeRelation: '',
  nomineeDob: '',
  nomineeAge: '',
  nomineeMobile: '',
  nomineeIdRef: '',
  nomineeAddress: '',
  nomineePhotoData: ''
};

function nomineeFromCustomer(c) {
  if (!c) return { ...EMPTY_NOMINEE };
  const computedAge = c.nominee_dob ? calculateAgeFromDob(c.nominee_dob) : '';
  return {
    nomineeName: c.nominee_name || '',
    nomineeRelation: c.nominee_relation || '',
    nomineeDob: c.nominee_dob || '',
    nomineeAge: computedAge || c.nominee_age || '',
    nomineeMobile: c.nominee_mobile || '',
    nomineeIdRef: c.nominee_id_ref || '',
    nomineeAddress: c.nominee_address || '',
    nomineePhotoData: c.nominee_photo_data || ''
  };
}

export default function LoanEntryFormPage({
  initialCategory = 'GROUP',
  user,
  settings = {},
  branches = [],
  locations = [],
  groups = [],
  schemes = [],
  customers = [],
  staffOptions = [],
  preFillCustomer = null,
  preFillParentLoan = null,
  preFillRecommendedLimit = 0,
  preFillIsMonthlyReducing = false,
  preSelectGroupId = '',
  onBack,
  onSuccess
}) {
  const { t } = useLanguage();
  const isSupervisor = ['SUPER_ADMIN', 'MANAGER'].includes(String(user?.role_code || '').toUpperCase());

  const [loanCategory, setLoanCategory] = useState(initialCategory);
  const [customerMode, setCustomerMode] = useState(preFillCustomer ? 'EXISTING' : 'NEW'); // EXISTING | NEW
  const [loanNo, setLoanNo] = useState(() =>
    computeNextSequenceCode({
      prefixSettings: settings,
      typeKey: initialCategory === 'GROUP' ? 'groupLoan' : 'individualLoan',
      records: [],
      codeKey: 'loan_no'
    })
  );
  const [voucherNo, setVoucherNo] = useState(() =>
    computeNextSequenceCode({
      prefixSettings: settings,
      typeKey: 'voucher',
      records: [],
      codeKey: 'voucher_no'
    })
  );

  const [lookupInput, setLookupInput] = useState(preFillCustomer?.customer_code || '');
  const [matchedCustomer, setMatchedCustomer] = useState(preFillCustomer || null);
  const [newCustomer, setNewCustomer] = useState({ ...EMPTY_NEW_CUSTOMER });
  const [nomineeForm, setNomineeForm] = useState(() => nomineeFromCustomer(preFillCustomer));

  const [customerSignatureData, setCustomerSignatureData] = useState(preFillCustomer?.signature_data || '');
  const [customerThumbData, setCustomerThumbData] = useState(preFillCustomer?.thumb_data || '');
  const [nomineeSignatureData, setNomineeSignatureData] = useState(preFillCustomer?.nominee_signature_data || '');

  const today = new Date().toISOString().slice(0, 10);
  const enabledIndTypes = getEnabledIndividualCollectionTypes(settings);
  const firstEnabledIndFreq = enabledIndTypes[0]?.key || 'WEEKLY';
  const startAsMonthlyReducing = initialCategory === 'INDIVIDUAL'
    && preFillIsMonthlyReducing
    && enabledIndTypes.some((t) => t.key === 'MONTHLY_REDUCING');
  const defaultScheme = startAsMonthlyReducing ? null : (schemes.find((s) => s.loan_type === initialCategory) || schemes[0] || null);
  const rawInitFreq = startAsMonthlyReducing ? 'MONTHLY_REDUCING' : (defaultScheme?.installment_frequency || firstEnabledIndFreq);
  const initFreq = initialCategory === 'INDIVIDUAL' && !enabledIndTypes.some((t) => t.key === rawInitFreq)
    ? firstEnabledIndFreq
    : rawInitFreq;

  const [enach, setEnach] = useState({
    enabled: false,
    bankName: '',
    accountNo: '',
    ifscCode: '',
    accountType: 'SAVINGS',
    maxDebitLimit: '',
    frequency: initFreq === 'MONTHLY_REDUCING' ? 'MONTHLY' : initFreq,
    umrn: '',
    mandateStatus: 'ACTIVE'
  });

  const [schemeBased, setSchemeBased] = useState(!startAsMonthlyReducing);
  const [firstDueManual, setFirstDueManual] = useState(false);

  const [form, setForm] = useState({
    branchId: preFillCustomer?.branch_id
      ? String(preFillCustomer.branch_id)
      : (branches[0]?.id ? String(branches[0].id) : ''),
    locationId: preFillCustomer?.location_id
      ? String(preFillCustomer.location_id)
      : (locations[0]?.id ? String(locations[0].id) : ''),
    groupId: preFillCustomer?.group_id ? String(preFillCustomer.group_id) : '',
    schemeId: defaultScheme?.id ? String(defaultScheme.id) : '',
    staffId: staffOptions[0]?.id ? String(staffOptions[0].id) : '',
    loanDate: today,
    firstDueDate: computeDefaultFirstDueDate(today, initFreq === 'MONTHLY_REDUCING' ? 'MONTHLY' : initFreq),
    loanAmount: preFillRecommendedLimit > 0 ? preFillRecommendedLimit : (defaultScheme?.loan_amount || (startAsMonthlyReducing ? 100000 : 15000)),
    interestType: defaultScheme?.interest_type || 'FLAT',
    interestMethod: defaultScheme?.interest_method || 'POST',
    interestRate: startAsMonthlyReducing ? (preFillParentLoan?.monthly_interest_rate || 2) : (defaultScheme?.interest_rate ?? 18),
    tenure: defaultScheme?.tenure ?? 12,
    installmentFrequency: initFreq,
    processingFees: defaultScheme?.processing_fees || 0,
    insuranceFees: defaultScheme?.insurance_fees || 0,
    extraFees: defaultScheme?.extra_fees || 0,
    penaltyAmount: defaultScheme?.penalty_amount || 0,
    locationAddress: '',
    savingsEnabled: Boolean(defaultScheme?.savings_enabled),
    savingsAmount: defaultScheme?.savings_amount || 0,
    disbursementMode: 'CASH',
    disbursementRef: '',
    approvalStatus: isSupervisor ? 'APPROVED' : 'PENDING'
  });

  const [groupAllocations, setGroupAllocations] = useState(() => {
    if (initialCategory === 'GROUP' && preFillCustomer) {
      return [{
        customerId: preFillCustomer.id,
        customerCode: preFillCustomer.customer_code,
        fullName: preFillCustomer.full_name,
        loanAmount: preFillRecommendedLimit > 0 ? preFillRecommendedLimit : (defaultScheme?.loan_amount || 15000)
      }];
    }
    return [];
  });

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [previewA4Open, setPreviewA4Open] = useState(false);
  const [gpsPoint, setGpsPoint] = useState(null);
  const [gpsLoading, setGpsLoading] = useState(false);

  // Auto-prefill Loan ID, Group Batch Voucher ID, and Customer ID on load / category change
  async function loadNextIds(cat) {
    try {
      const [lnRes, custRes, batchRes] = await Promise.all([
        apiFetch(`/loans/next-id?category=${cat}`),
        apiFetch('/customers/next-id'),
        cat === 'GROUP' ? apiFetch('/loans/next-batch-id') : Promise.resolve(null)
      ]);
      if (lnRes?.loanNo) setLoanNo(lnRes.loanNo);
      if (custRes?.customerCode) {
        setNewCustomer((prev) => ({
          ...prev,
          customerCode: prev.customerCode || custRes.customerCode
        }));
      }
      if (batchRes?.voucherNo) setVoucherNo(batchRes.voucherNo);
    } catch (_) {}
  }

  async function captureLoanLocation() {
    setGpsLoading(true);
    try {
      setGpsPoint(await captureCurrentGpsTag());
    } catch (err) {
      setError(err.message);
    } finally {
      setGpsLoading(false);
    }
  }

  useEffect(() => {
    loadNextIds(loanCategory);
  }, [loanCategory]);

  useEffect(() => {
    if (preSelectGroupId && loanCategory === 'GROUP') {
      handleGroupSelection(String(preSelectGroupId));
    }
  }, [preSelectGroupId]);

  // Sync firstDueDate when loanDate or frequency changes unless manually edited
  useEffect(() => {
    if (!firstDueManual) {
      const schedFreq = form.installmentFrequency === 'MONTHLY_REDUCING' ? 'MONTHLY' : form.installmentFrequency;
      setForm((prev) => ({
        ...prev,
        firstDueDate: computeDefaultFirstDueDate(prev.loanDate, schedFreq)
      }));
    }
  }, [form.loanDate, form.installmentFrequency, firstDueManual]);

  function applySchemeToForm(sch, extra = {}) {
    if (!sch) {
      setForm((prev) => ({ ...prev, ...extra }));
      return;
    }
    const freq = sch.installment_frequency || 'WEEKLY';
    setForm((prev) => ({
      ...prev,
      ...extra,
      schemeId: String(sch.id),
      loanAmount: sch.loan_amount || sch.min_amount || 10000,
      interestType: sch.interest_type || 'FLAT',
      interestMethod: sch.interest_method || 'POST',
      interestRate: sch.interest_rate ?? 18,
      tenure: sch.tenure ?? 12,
      installmentFrequency: freq,
      processingFees: sch.processing_fees || 0,
      insuranceFees: sch.insurance_fees || 0,
      extraFees: sch.extra_fees || 0,
      penaltyAmount: sch.penalty_amount || 0,
      savingsEnabled: Boolean(sch.savings_enabled),
      savingsAmount: sch.savings_amount || 0,
      firstDueDate: firstDueManual ? prev.firstDueDate : computeDefaultFirstDueDate(prev.loanDate, freq)
    }));
  }

  async function handleGenerateCustomerId() {
    try {
      const res = await apiFetch('/customers/next-id');
      if (res?.customerCode) {
        setMatchedCustomer(null);
        setNewCustomer((prev) => ({ ...prev, customerCode: res.customerCode }));
      }
    } catch (_) {}
  }

  async function handleLookupCustomer(queryOverride) {
    const qVal = (queryOverride ?? lookupInput).trim();
    if (!qVal) return;
    try {
      const res = await apiFetch(`/customers/lookup?query=${encodeURIComponent(qVal)}`);
      if (res.found && res.customer) {
        const c = res.customer;
        setMatchedCustomer(c);
        setCustomerMode('EXISTING');
        setLookupInput(c.customer_code);
        setNomineeForm(nomineeFromCustomer(c));
        setCustomerSignatureData((prev) => prev || c.signature_data || '');
        setCustomerThumbData((prev) => prev || c.thumb_data || '');
        setNomineeSignatureData((prev) => prev || c.nominee_signature_data || '');
        setForm((prev) => ({
          ...prev,
          branchId: c.branch_id ? String(c.branch_id) : prev.branchId,
          locationId: c.location_id ? String(c.location_id) : prev.locationId,
          groupId: c.group_id ? String(c.group_id) : prev.groupId
        }));
      } else if (customerMode === 'EXISTING') {
        setMatchedCustomer(null);
      }
    } catch (_) {}
  }

  async function handleGroupSelection(gId) {
    const grp = groups.find((g) => String(g.id) === String(gId));
    const freq = grp?.collection_type || form.installmentFrequency;
    setForm((prev) => ({
      ...prev,
      groupId: gId,
      branchId: grp?.branch_id ? String(grp.branch_id) : prev.branchId,
      locationId: grp?.location_id ? String(grp.location_id) : prev.locationId,
      staffId: grp?.staff_id ? String(grp.staff_id) : prev.staffId,
      installmentFrequency: freq
    }));
    if (!gId) {
      setGroupAllocations([]);
      return;
    }
    try {
      const mems = await apiFetch(`/master/groups/${gId}/members`);
      const list = mems.map((m) => ({
        customerId: m.id,
        customerCode: m.customer_code,
        fullName: m.full_name,
        loanAmount: form.loanAmount || 10000
      }));
      if (matchedCustomer && !list.some((x) => x.customerId === matchedCustomer.id)) {
        list.unshift({
          customerId: matchedCustomer.id,
          customerCode: matchedCustomer.customer_code,
          fullName: matchedCustomer.full_name,
          loanAmount: form.loanAmount || 10000
        });
      }
      setGroupAllocations(list);
    } catch (_) {
      setGroupAllocations([]);
    }
  }

  function addCustomerToGroupAllocation(custId) {
    const c = customers.find((x) => String(x.id) === String(custId));
    if (!c) return;
    if (groupAllocations.some((a) => a.customerId === c.id)) return;
    setGroupAllocations((prev) => [
      ...prev,
      { customerId: c.id, customerCode: c.customer_code, fullName: c.full_name, loanAmount: form.loanAmount || 10000 }
    ]);
  }

  function handleCustomerDobChange(dob) {
    setNewCustomer((prev) => ({ ...prev, dob }));
  }

  function handleNomineeDobChange(nomineeDob) {
    const calcAge = calculateAgeFromDob(nomineeDob);
    setNomineeForm((prev) => ({
      ...prev,
      nomineeDob,
      nomineeAge: calcAge || prev.nomineeAge
    }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (customerMode === 'NEW' && newCustomer.dob && !calculateAgeFromDob(newCustomer.dob)) {
      setError('Customer DOB invalid or in the future. Please select a valid past date.');
      return;
    }
    setSaving(true);
    try {
      const effectiveApproval = isSupervisor ? form.approvalStatus : 'PENDING';
      const parentLoanId = preFillParentLoan?.id || null;
      const isAddonLoan = Boolean(parentLoanId);

      if (customerMode === 'NEW' && (loanCategory === 'INDIVIDUAL' || newCustomer.fullName.trim())) {
        const kycErrs = [
          ...validateKycFields({
            mobile: newCustomer.mobile,
            mobileRequired: true,
            aadhaar: newCustomer.aadhaarNo,
            pan: newCustomer.panNo,
            label: 'Customer'
          }),
          ...validateKycFields({ mobile: nomineeForm.nomineeMobile, label: 'Nominee' })
        ];
        if (kycErrs.length > 0) throw new Error(kycErrs.join(' · '));
      } else if (nomineeForm.nomineeMobile) {
        const nomErrs = validateKycFields({ mobile: nomineeForm.nomineeMobile, label: 'Nominee' });
        if (nomErrs.length > 0) throw new Error(nomErrs.join(' · '));
      }

      let enachPayload;
      if (enach.enabled) {
        if (!enach.bankName.trim() || !enach.accountNo.trim()) {
          throw new Error('e-NACH Bank Name and Account Number are required');
        }
        if (!isValidIfsc(enach.ifscCode, true)) {
          throw new Error('Invalid e-NACH IFSC Code format (e.g. SBIN0001234)');
        }
        enachPayload = {
          ...enach,
          maxDebitLimit: Number(enach.maxDebitLimit || (liveCalc.installmentAmount * 1.5)),
          frequency: enach.frequency || form.installmentFrequency
        };
      }

      const gps = gpsPoint || await captureCurrentGpsTag().catch(() => null);

      if (loanCategory === 'GROUP') {
        if (!form.groupId) throw new Error('Please select a Group');
        if (selectedGroupObj && String(selectedGroupObj.grt_stage || 'GRT_1').toUpperCase() !== 'GRT_DONE') {
          throw new Error(
            `Group "${selectedGroupObj.group_name}" is currently at ${String(selectedGroupObj.grt_stage || 'GRT_1').replace(/_/g, ' ')}. Complete GRT 1 → GRT 2 → GRT 3 → GRT Done in Group Master before disbursement.`
          );
        }
        if (!form.schemeId) throw new Error('Please select a Group Loan Scheme');

        let membersPayload = groupAllocations
          .filter((m) => Number(m.loanAmount) > 0)
          .map((m, idx) => ({
            ...m,
            loanNo: idx === 0 && loanNo ? loanNo : undefined,
            nominee: matchedCustomer && Number(m.customerId) === Number(matchedCustomer.id) ? nomineeForm : undefined,
            customerSignatureData: matchedCustomer && Number(m.customerId) === Number(matchedCustomer.id) ? customerSignatureData : '',
            customerThumbData: matchedCustomer && Number(m.customerId) === Number(matchedCustomer.id) ? customerThumbData : '',
            nomineeSignatureData: matchedCustomer && Number(m.customerId) === Number(matchedCustomer.id) ? nomineeSignatureData : '',
            parentLoanId: idx === 0 ? parentLoanId : null,
            isAddonLoan: idx === 0 ? isAddonLoan : false
          }));

        if (customerMode === 'NEW' && newCustomer.fullName && newCustomer.mobile) {
          membersPayload = [
            ...membersPayload,
            {
              newCustomer: { ...newCustomer, ...nomineeForm, gpsLat: gps?.lat ?? null, gpsLng: gps?.lng ?? null, gpsCapturedAt: gps?.capturedAt || '', locationAddress: form.locationAddress },
              nominee: nomineeForm,
              loanAmount: Number(form.loanAmount),
              loanNo: membersPayload.length === 0 ? loanNo : undefined,
              customerSignatureData,
              customerThumbData,
              nomineeSignatureData,
              parentLoanId,
              isAddonLoan
            }
          ];
        }

        if (membersPayload.length === 0) {
          throw new Error('Add at least one group member (or enter a New Member) with a positive loan amount');
        }

        const res = await apiFetch('/loans/group', {
          method: 'POST',
          body: JSON.stringify({
            groupId: Number(form.groupId),
            schemeId: Number(form.schemeId),
            staffId: form.staffId ? Number(form.staffId) : undefined,
            voucherNo,
            loanDate: form.loanDate,
            firstDueDate: form.firstDueDate,
            interestType: form.interestType,
            interestMethod: form.interestMethod,
            interestRate: Number(form.interestRate),
            tenure: Number(form.tenure),
            installmentFrequency: form.installmentFrequency,
            processingFees: Number(form.processingFees),
            insuranceFees: Number(form.insuranceFees),
            extraFees: Number(form.extraFees || 0),
            savingsEnabled: form.savingsEnabled,
            savingsAmount: Number(form.savingsAmount),
            penaltyAmount: Number(form.penaltyAmount || 0),
            approvalStatus: effectiveApproval,
            disbursementMode: form.disbursementMode,
            disbursementDate: form.loanDate,
            disbursementRef: form.disbursementRef,
            customerSignatureData,
            customerThumbData,
            nomineeSignatureData,
            gpsLat: gps?.lat ?? null,
            gpsLng: gps?.lng ?? null,
            gpsCapturedAt: gps?.capturedAt || '',
            locationAddress: form.locationAddress,
            parentLoanId,
            isAddonLoan,
            enachMandate: enachPayload,
            members: membersPayload
          })
        });
        onSuccess?.(`Group Loan Batch ${res.voucherNo} created (${res.createdLoans.length} member loan(s)).`);
      } else {
        if (customerMode === 'EXISTING' && !matchedCustomer) {
          throw new Error('Please select or search for an existing customer, or switch to New Customer');
        }
        if (schemeBased && !isMonthlyReducing && !form.schemeId) {
          throw new Error('Please select a Loan Scheme or switch Scheme Based to No');
        }
        const effectiveSchemeBased = !isMonthlyReducing && schemeBased;
        const payload = {
          customerId: customerMode === 'EXISTING' && matchedCustomer ? matchedCustomer.id : undefined,
          newCustomer: customerMode === 'NEW' ? { ...newCustomer, ...nomineeForm, gpsLat: gps?.lat ?? null, gpsLng: gps?.lng ?? null, gpsCapturedAt: gps?.capturedAt || '', locationAddress: form.locationAddress } : undefined,
          nominee: nomineeForm,
          branchId: form.branchId ? Number(form.branchId) : undefined,
          locationId: form.locationId ? Number(form.locationId) : undefined,
          schemeBased: effectiveSchemeBased,
          schemeId: effectiveSchemeBased && form.schemeId ? Number(form.schemeId) : null,
          staffId: form.staffId ? Number(form.staffId) : undefined,
          loanNo,
          loanDate: form.loanDate,
          firstDueDate: form.firstDueDate,
          loanAmount: Number(form.loanAmount),
          interestBasis: isMonthlyReducing ? 'MONTHLY' : 'ANNUAL',
          monthlyStyle: isMonthlyReducing ? 'MONTHLY_FLAT' : '',
          monthlyInterestRate: isMonthlyReducing ? Number(form.interestRate) : 0,
          interestType: isMonthlyReducing ? 'FLAT' : form.interestType,
          interestMethod: isMonthlyReducing ? 'POST' : form.interestMethod,
          interestRate: isMonthlyReducing ? Number(form.interestRate) : Number(form.interestRate),
          tenure: Number(form.tenure),
          installmentFrequency: isMonthlyReducing ? 'MONTHLY_REDUCING' : form.installmentFrequency,
          processingFees: Number(form.processingFees),
          insuranceFees: Number(form.insuranceFees),
          extraFees: Number(form.extraFees || 0),
          savingsEnabled: form.savingsEnabled,
          savingsAmount: Number(form.savingsAmount),
          penaltyAmount: Number(form.penaltyAmount || 0),
          approvalStatus: effectiveApproval,
          disbursementMode: form.disbursementMode,
          disbursementDate: form.loanDate,
          disbursementRef: form.disbursementRef,
          customerSignatureData,
          customerThumbData,
          nomineeSignatureData,
          gpsLat: gps?.lat ?? null,
          gpsLng: gps?.lng ?? null,
          gpsCapturedAt: gps?.capturedAt || '',
          locationAddress: form.locationAddress,
          parentLoanId,
          isAddonLoan,
          enachMandate: enachPayload
        };
        const created = await apiFetch('/loans/individual', { method: 'POST', body: JSON.stringify(payload) });
        onSuccess?.(
          `${isAddonLoan ? 'Add-On ' : ''}Individual Loan ${created.loan_no} created (${created.approval_status === 'APPROVED' ? 'Approved & Disbursed' : 'Sent for Approval'}).`
        );
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const customerDobValue = customerMode === 'EXISTING' && matchedCustomer ? (matchedCustomer.dob || '') : newCustomer.dob;
  const customerAge = calculateAgeFromDob(customerDobValue);
  const nomineeAgeComputed = calculateAgeFromDob(nomineeForm.nomineeDob);
  const customerIdReady =
    customerMode === 'NEW'
      ? Boolean(newCustomer.customerCode.trim())
      : Boolean(matchedCustomer);

  const isMonthlyReducing = loanCategory === 'INDIVIDUAL' && form.installmentFrequency === 'MONTHLY_REDUCING';
  const effectiveScheduleFreq = isMonthlyReducing ? 'MONTHLY' : form.installmentFrequency;

  const liveCalc = calculateLoanSchedule({
    principal: Number(form.loanAmount || 0),
    interestType: isMonthlyReducing ? 'FLAT' : form.interestType,
    interestMethod: isMonthlyReducing ? 'POST' : form.interestMethod,
    interestRate: Number(form.interestRate || 0),
    interestBasis: isMonthlyReducing ? 'MONTHLY' : 'ANNUAL',
    monthlyRate: isMonthlyReducing ? Number(form.interestRate || 0) : null,
    monthlyStyle: isMonthlyReducing ? 'MONTHLY_FLAT' : '',
    tenure: Number(form.tenure || 1),
    frequency: effectiveScheduleFreq,
    loanDate: form.loanDate,
    firstDueDate: form.firstDueDate,
    processingFees: Number(form.processingFees || 0),
    insuranceFees: Number(form.insuranceFees || 0),
    extraFees: Number(form.extraFees || 0),
    savingsEnabled: Boolean(form.savingsEnabled),
    savingsAmount: Number(form.savingsAmount || 0)
  });

  const defaultComputedDue = computeDefaultFirstDueDate(form.loanDate, effectiveScheduleFreq);

  const selectedGroupObj = groups.find((g) => String(g.id) === String(form.groupId));
  const selectedBranchObj = branches.find((b) => String(b.id) === String(form.branchId));
  const selectedLocationObj = locations.find((l) => String(l.id) === String(form.locationId));
  const selectedSchemeObj = schemes.find((s) => String(s.id) === String(form.schemeId));
  const selectedStaffObj = staffOptions.find((st) => String(st.id) === String(form.staffId));

  const liveA4Payload = {
    loanNo: loanNo || 'DRAFT-APP',
    loanCategory,
    loanDate: form.loanDate,
    firstDueDate: form.firstDueDate || liveCalc.firstDueDate,
    branchName: selectedBranchObj?.branch_name || '-',
    locationName: selectedLocationObj?.location_name || selectedGroupObj?.location_name || '-',
    staffName: selectedStaffObj?.full_name || user?.full_name || '-',
    staffCode: selectedStaffObj?.employee_code || user?.employee_code || '-',
    customerCode: customerMode === 'EXISTING' ? (matchedCustomer?.customer_code || '-') : (newCustomer.customerCode || 'NEW'),
    customerName: customerMode === 'EXISTING'
      ? (matchedCustomer?.full_name || groupAllocations[0]?.fullName || '-')
      : (newCustomer.fullName || '-'),
    customerMobile: customerMode === 'EXISTING' ? (matchedCustomer?.mobile || '-') : (newCustomer.mobile || '-'),
    customerDob: customerMode === 'EXISTING' ? (matchedCustomer?.dob || '') : (newCustomer.dob || ''),
    customerBloodRelation: customerMode === 'EXISTING' ? (matchedCustomer?.blood_relation || '') : (newCustomer.bloodRelation || ''),
    customerGender: customerMode === 'EXISTING' ? (matchedCustomer?.gender || '-') : (newCustomer.gender || '-'),
    customerOccupation: customerMode === 'EXISTING' ? (matchedCustomer?.occupation || '-') : (newCustomer.occupation || '-'),
    customerAadhaar: customerMode === 'EXISTING' ? (matchedCustomer?.aadhaar_no || '-') : (newCustomer.aadhaarNo || '-'),
    customerPan: customerMode === 'EXISTING' ? (matchedCustomer?.pan_no || '-') : (newCustomer.panNo || '-'),
    customerKycStatus: customerMode === 'EXISTING' ? (matchedCustomer?.kyc_status || 'VERIFIED') : 'PENDING_KYC',
    customerAddress: customerMode === 'EXISTING' ? (matchedCustomer?.address || '-') : (newCustomer.address || '-'),
    customerPhotoData: customerMode === 'EXISTING' ? (matchedCustomer?.photo_data || '') : (newCustomer.photoData || ''),
    customerThumbData: customerThumbData || '',
    customerSignatureData: customerSignatureData || '',
    nomineeName: nomineeForm.nomineeName || '-',
    nomineeRelation: nomineeForm.nomineeRelation || '-',
    nomineeDob: nomineeForm.nomineeDob || '',
    nomineeAge: nomineeAgeComputed || nomineeForm.nomineeAge || '-',
    nomineeMobile: nomineeForm.nomineeMobile || '-',
    nomineeIdRef: nomineeForm.nomineeIdRef || '-',
    nomineeAddress: nomineeForm.nomineeAddress || '-',
    nomineePhotoData: nomineeForm.nomineePhotoData || '',
    nomineeSignatureData: nomineeSignatureData || '',
    guarantorName: matchedCustomer?.guarantor_name || '',
    guarantorMobile: matchedCustomer?.guarantor_mobile || '',
    guarantorRelation: matchedCustomer?.guarantor_relation || '',
    groupCode: selectedGroupObj?.group_code || '',
    groupName: selectedGroupObj?.group_name || '',
    batchVoucherNo: voucherNo || '',
    grtStage: selectedGroupObj?.grt_stage || 'GRT_1',
    grtSpecialFlow: selectedGroupObj?.grt_special_flow || 'NO',
    schemeBased: loanCategory === 'GROUP' || (!isMonthlyReducing && schemeBased),
    schemeName: isMonthlyReducing
      ? 'Monthly Interest (Flat)'
      : ((loanCategory === 'GROUP' || schemeBased) ? (selectedSchemeObj?.scheme_name || '-') : 'Direct / Custom Loan'),
    principalAmount: Number(form.loanAmount || 0),
    interestBasis: isMonthlyReducing ? 'MONTHLY' : 'ANNUAL',
    monthlyInterestRate: isMonthlyReducing ? Number(form.interestRate || 0) : 0,
    interestType: isMonthlyReducing ? 'FLAT' : form.interestType,
    interestMethod: isMonthlyReducing ? 'POST' : form.interestMethod,
    interestRate: Number(form.interestRate || 0),
    tenure: Number(form.tenure || 0),
    installmentFrequency: isMonthlyReducing ? 'MONTHLY_REDUCING' : form.installmentFrequency,
    installmentAmount: liveCalc.installmentAmount,
    processingFee: Number(form.processingFees || 0),
    insuranceFee: Number(form.insuranceFees || 0),
    extraFee: Number(form.extraFees || 0),
    savingsPerTerm: form.savingsEnabled ? Number(form.savingsAmount || 0) : 0,
    totalInterest: liveCalc.totalInterest,
    totalRepayable: liveCalc.totalRepayable,
    netDisbursement: liveCalc.netDisbursement,
    disbursementMode: form.disbursementMode
  };

  return (
    <div className="space-y-5">
      {/* Full-Screen Page Top Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors"
          >
            <ArrowLeft className="w-4 h-4" /> Back to Loan List
          </button>
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl font-bold text-slate-900">
                {loanCategory === 'GROUP' ? 'Create Group Loan' : 'Create Individual Loan'}
              </h1>
              <span className="px-2.5 py-0.5 text-xs font-bold rounded-lg bg-indigo-100 text-indigo-700">
                {loanCategory}
              </span>
              {preFillParentLoan && (
                <span className="px-2.5 py-0.5 text-xs font-bold rounded-lg bg-emerald-100 text-emerald-800 border border-emerald-200 inline-flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5" /> Add-On Loan Linked · Ref: {preFillParentLoan.loan_no}
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Full-screen loan onboarding with auto-generated IDs, DOB age calculation, photo/KYC capture, signatures, e-NACH &amp; GPS geo-tagging.
            </p>
          </div>
        </div>

        {/* Auto-Generated Reference Badges */}
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <div className="px-3 py-2 rounded-xl bg-blue-50 border border-blue-200">
            <span className="text-slate-500 block text-[11px] font-medium">Auto Loan ID</span>
            <input
              value={loanNo}
              onChange={(e) => setLoanNo(e.target.value.toUpperCase())}
              className="font-mono-num font-bold text-blue-700 bg-transparent focus:outline-none w-28 text-sm"
            />
          </div>
          {loanCategory === 'GROUP' && (
            <div className="px-3 py-2 rounded-xl bg-violet-50 border border-violet-200">
              <span className="text-slate-500 block text-[11px] font-medium">Batch / Voucher ID</span>
              <input
                value={voucherNo}
                onChange={(e) => setVoucherNo(e.target.value.toUpperCase())}
                className="font-mono-num font-bold text-violet-700 bg-transparent focus:outline-none w-32 text-sm"
              />
            </div>
          )}
          <div className="inline-flex p-1 bg-slate-100 rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={() => setLoanCategory('GROUP')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                loanCategory === 'GROUP' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600'
              }`}
            >
              Group Loan
            </button>
            <button
              type="button"
              onClick={() => setLoanCategory('INDIVIDUAL')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                loanCategory === 'INDIVIDUAL' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600'
              }`}
            >
              Individual Loan
            </button>
          </div>
        </div>
      </div>

      <AlertBanner type="error" message={error} onDismiss={() => setError('')} />

      <form onSubmit={handleSubmit} className="space-y-5">
        {/* SECTION 1: CUSTOMER DETAILS WITH INLINE EXISTING / NEW TOGGLE */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
                <UserCheck className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  1. {t('common.customerDetails', 'Customer Details')}
                </h2>
                <p className="text-xs text-slate-500">
                  Select an existing borrower or register a new borrower inline with photo & KYC upload.
                </p>
              </div>
            </div>

            <div className="inline-flex p-1 bg-slate-100 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => setCustomerMode('EXISTING')}
                className={`inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                  customerMode === 'EXISTING' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <UserCheck className="w-3.5 h-3.5" /> {t('common.existing', 'Existing')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCustomerMode('NEW');
                  setMatchedCustomer(null);
                  if (!newCustomer.customerCode) handleGenerateCustomerId();
                }}
                className={`inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                  customerMode === 'NEW' ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <UserPlus className="w-3.5 h-3.5" /> {t('common.new', 'New')}
              </button>
            </div>
          </div>

          {customerMode === 'EXISTING' ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Select Existing Customer</label>
                  <select
                    value={matchedCustomer?.id || ''}
                    onChange={(e) => {
                      const c = customers.find((x) => String(x.id) === e.target.value);
                      if (c) {
                        setMatchedCustomer(c);
                        setLookupInput(c.customer_code);
                        setNomineeForm(nomineeFromCustomer(c));
                        setCustomerSignatureData((prev) => prev || c.signature_data || '');
                        setCustomerThumbData((prev) => prev || c.thumb_data || '');
                        setNomineeSignatureData((prev) => prev || c.nominee_signature_data || '');
                        setForm((prev) => ({
                          ...prev,
                          branchId: c.branch_id ? String(c.branch_id) : prev.branchId,
                          locationId: c.location_id ? String(c.location_id) : prev.locationId,
                          groupId: c.group_id ? String(c.group_id) : prev.groupId
                        }));
                        if (loanCategory === 'GROUP' && c.group_id) {
                          handleGroupSelection(String(c.group_id));
                        }
                      } else {
                        setMatchedCustomer(null);
                      }
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                  >
                    <option value="">Choose Existing Customer</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.customer_code} — {c.full_name} ({c.mobile})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex gap-2">
                  <input
                    value={lookupInput}
                    onChange={(e) => setLookupInput(e.target.value)}
                    onBlur={() => handleLookupCustomer()}
                    placeholder="Customer ID or Mobile..."
                    className="flex-1 px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono-num"
                  />
                  <button
                    type="button"
                    onClick={() => handleLookupCustomer()}
                    className="px-4 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-xl hover:bg-indigo-100"
                  >
                    Find
                  </button>
                </div>
              </div>

              {matchedCustomer && (
                <div className="p-4 rounded-xl bg-indigo-50/50 border border-indigo-200/80 grid grid-cols-2 sm:grid-cols-6 gap-3 text-xs items-center">
                  <div className="sm:col-span-2 flex items-center gap-3">
                    {matchedCustomer.photo_data ? (
                      <img src={matchedCustomer.photo_data} alt={matchedCustomer.full_name} className="w-12 h-12 rounded-xl object-cover border border-indigo-200" />
                    ) : (
                      <div className="w-12 h-12 rounded-xl bg-indigo-100 text-indigo-700 font-bold flex items-center justify-center text-base">
                        {matchedCustomer.full_name?.slice(0, 1)}
                      </div>
                    )}
                    <div>
                      <div className="font-bold text-slate-900 text-sm">{matchedCustomer.full_name}</div>
                      <div className="font-mono-num text-indigo-700 font-semibold">{matchedCustomer.customer_code}</div>
                    </div>
                  </div>
                  <div><span className="text-slate-500 block">Mobile</span><strong className="font-mono-num">{matchedCustomer.mobile}</strong></div>
                  <div><span className="text-slate-500 block">DOB / Age</span><strong className="font-mono-num">{matchedCustomer.dob || '-'} {customerAge ? `(${customerAge} yrs)` : ''}</strong></div>
                  <div><span className="text-slate-500 block">Aadhaar</span><strong className="font-mono-num">{matchedCustomer.aadhaar_no || '-'}</strong></div>
                  <div><span className="text-slate-500 block">KYC Status</span><strong className="text-emerald-700">{matchedCustomer.kyc_status}</strong></div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 text-sm">
                <div className="sm:col-span-4">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Customer ID (Auto-Generated) *</label>
                  <div className="flex gap-1.5">
                    <input
                      value={newCustomer.customerCode}
                      onChange={(e) => {
                        setMatchedCustomer(null);
                        setNewCustomer({ ...newCustomer, customerCode: e.target.value.toUpperCase() });
                      }}
                      placeholder="CUS-0001"
                      className="flex-1 px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono-num font-semibold text-blue-700 bg-blue-50/40"
                    />
                    <button
                      type="button"
                      onClick={handleGenerateCustomerId}
                      title="Regenerate Next Customer ID"
                      className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 border border-slate-200 rounded-xl hover:bg-slate-200 inline-flex items-center gap-1"
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> Auto ID
                    </button>
                  </div>
                </div>

                <div className="sm:col-span-4">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name *</label>
                  <input
                    required={loanCategory === 'INDIVIDUAL' && customerMode === 'NEW'}
                    value={newCustomer.fullName}
                    onChange={(e) => setNewCustomer({ ...newCustomer, fullName: e.target.value })}
                    placeholder="Borrower full name"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>

                <div className="sm:col-span-4">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Mobile *</label>
                  <input
                    required={loanCategory === 'INDIVIDUAL' && customerMode === 'NEW'}
                    maxLength={10}
                    value={newCustomer.mobile}
                    onBlur={() => handleLookupCustomer(newCustomer.mobile)}
                    onChange={(e) => setNewCustomer({ ...newCustomer, mobile: cleanMobile(e.target.value) })}
                    placeholder="10-digit mobile number"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono-num"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Date of Birth (DOB)</label>
                  <input
                    type="date"
                    max={new Date().toISOString().slice(0, 10)}
                    value={newCustomer.dob}
                    onChange={(e) => handleCustomerDobChange(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono-num"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Age (Auto)</label>
                  <input
                    readOnly
                    value={customerAge ? `${customerAge} yrs` : ''}
                    placeholder="Auto from DOB"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-slate-100 font-mono-num font-bold text-slate-700"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Blood Relation</label>
                  <select value={newCustomer.bloodRelation || ''} onChange={(e) => setNewCustomer({ ...newCustomer, bloodRelation: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white">
                    <option value="">Select relation</option>
                    {['Father', 'Mother', 'Husband', 'Wife', 'Son', 'Daughter', 'Brother', 'Sister', 'Guardian', 'Other'].map((relation) => <option key={relation} value={relation}>{relation}</option>)}
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Gender</label>
                  <select
                    value={newCustomer.gender}
                    onChange={(e) => setNewCustomer({ ...newCustomer, gender: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                  >
                    <option value="FEMALE">Female</option>
                    <option value="MALE">Male</option>
                    <option value="OTHER">Other</option>
                  </select>
                </div>

                <div className="sm:col-span-4">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Occupation</label>
                  <input
                    value={newCustomer.occupation}
                    onChange={(e) => setNewCustomer({ ...newCustomer, occupation: e.target.value })}
                    placeholder="e.g. Tailoring / Dairy / Retail"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Aadhaar No</label>
                  <input
                    maxLength={14}
                    value={newCustomer.aadhaarNo}
                    onChange={(e) => setNewCustomer({ ...newCustomer, aadhaarNo: formatAadhaar(e.target.value) })}
                    placeholder="1234 5678 9012"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono-num"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">PAN No</label>
                  <input
                    maxLength={10}
                    value={newCustomer.panNo}
                    onChange={(e) => setNewCustomer({ ...newCustomer, panNo: formatPan(e.target.value) })}
                    placeholder="ABCDE1234F"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono-num uppercase"
                  />
                </div>

                <div className="sm:col-span-6">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Residential Address *</label>
                  <input
                    required={loanCategory === 'INDIVIDUAL' && customerMode === 'NEW'}
                    value={newCustomer.address}
                    onChange={(e) => setNewCustomer({ ...newCustomer, address: e.target.value })}
                    placeholder="Door No, Street, Village / City, Pincode"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                <ImageUploadBox
                  label="Customer Photo Upload"
                  value={newCustomer.photoData}
                  onChange={(val) => setNewCustomer({ ...newCustomer, photoData: val })}
                />
                <ImageUploadBox
                  label="KYC Document Image Upload (Aadhaar / ID Proof)"
                  value={newCustomer.kycDocData}
                  onChange={(val) => setNewCustomer({ ...newCustomer, kycDocData: val })}
                />
              </div>
            </div>
          )}
        </div>

        {/* SECTION 2: NOMINEE DETAILS */}
        <div className={`bg-white border rounded-2xl p-5 shadow-xs space-y-4 ${customerIdReady ? 'border-indigo-200' : 'border-dashed border-slate-300 opacity-75'}`}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  2. {t('common.nomineeDetails', 'Nominee Details')}
                </h2>
                <p className="text-xs text-slate-500">
                  Capture nominee DOB (auto-calculates age), relationship, ID reference, and nominee photo / ID proof.
                </p>
              </div>
            </div>
            {!customerIdReady && (
              <span className="text-xs font-medium text-amber-700 bg-amber-50 px-3 py-1 rounded-lg border border-amber-200">
                Select or enter Customer ID above to enable Nominee Details
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 text-sm">
            <div className="sm:col-span-4">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nominee Full Name</label>
              <input
                disabled={!customerIdReady}
                value={nomineeForm.nomineeName}
                onChange={(e) => setNomineeForm({ ...nomineeForm, nomineeName: e.target.value })}
                placeholder="Nominee full name"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white disabled:bg-slate-100"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Relationship</label>
              <input
                disabled={!customerIdReady}
                value={nomineeForm.nomineeRelation}
                onChange={(e) => setNomineeForm({ ...nomineeForm, nomineeRelation: e.target.value })}
                placeholder="Spouse / Parent / Child"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white disabled:bg-slate-100"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nominee DOB</label>
              <input
                type="date"
                disabled={!customerIdReady}
                value={nomineeForm.nomineeDob}
                onChange={(e) => handleNomineeDobChange(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono-num bg-white disabled:bg-slate-100"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Age (Auto)</label>
              <input
                disabled={!customerIdReady}
                readOnly={Boolean(nomineeForm.nomineeDob)}
                value={nomineeAgeComputed || nomineeForm.nomineeAge}
                onChange={(e) => setNomineeForm({ ...nomineeForm, nomineeAge: e.target.value })}
                placeholder="Auto"
                className={`w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono-num font-bold ${
                  nomineeForm.nomineeDob ? 'bg-slate-100 text-slate-700' : 'bg-white'
                }`}
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nominee Mobile</label>
              <input
                disabled={!customerIdReady}
                maxLength={10}
                value={nomineeForm.nomineeMobile}
                onChange={(e) => setNomineeForm({ ...nomineeForm, nomineeMobile: cleanMobile(e.target.value) })}
                placeholder="10-digit mobile"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono-num bg-white disabled:bg-slate-100"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nominee ID / Aadhaar Ref</label>
              <input
                disabled={!customerIdReady}
                value={nomineeForm.nomineeIdRef}
                onChange={(e) => setNomineeForm({ ...nomineeForm, nomineeIdRef: e.target.value })}
                placeholder="ID Reference"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono-num bg-white disabled:bg-slate-100"
              />
            </div>

            <div className="sm:col-span-6">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nominee Address</label>
              <input
                disabled={!customerIdReady}
                value={nomineeForm.nomineeAddress}
                onChange={(e) => setNomineeForm({ ...nomineeForm, nomineeAddress: e.target.value })}
                placeholder="Nominee residential address"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white disabled:bg-slate-100"
              />
            </div>

            <div className="sm:col-span-6">
              <ImageUploadBox
                label="Nominee Photo / ID Image Upload"
                value={nomineeForm.nomineePhotoData}
                disabled={!customerIdReady}
                onChange={(val) => setNomineeForm({ ...nomineeForm, nomineePhotoData: val })}
              />
            </div>
          </div>
        </div>

        {/* SECTION 3: LOAN PARAMETERS, SCHEME BASED TOGGLE & EDITABLE FIRST DUE DATE */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <Layers className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  3. {t('common.loanDetails', 'Loan Parameters')} & Schedule Dates
                </h2>
                <p className="text-xs text-slate-500">
                  Configure branch, scheme/direct terms, Loan Date, and editable First Due Date.
                </p>
              </div>
            </div>

            {loanCategory === 'INDIVIDUAL' && !isMonthlyReducing && (
              <div className="flex items-center gap-2 bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs">
                <span className="px-2 font-semibold text-slate-600">Scheme Based:</span>
                <button
                  type="button"
                  onClick={() => {
                    setSchemeBased(true);
                    const matched = schemes.find((s) => s.loan_type === 'INDIVIDUAL') || schemes[0];
                    if (matched) applySchemeToForm(matched);
                  }}
                  className={`px-3 py-1.5 rounded-lg font-semibold transition-all ${
                    schemeBased ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Yes (Use Scheme)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSchemeBased(false);
                    setForm((prev) => ({ ...prev, schemeId: '' }));
                  }}
                  className={`px-3 py-1.5 rounded-lg font-semibold transition-all ${
                    !schemeBased ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600'
                  }`}
                >
                  No (Direct Custom)
                </button>
              </div>
            )}
            {isMonthlyReducing && (
              <span className="px-3 py-1.5 rounded-xl bg-violet-50 border border-violet-200 text-xs font-semibold text-violet-800">
                Monthly Interest (Flat)
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5 text-sm">
            {loanCategory === 'GROUP' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Select Group *</label>
                <select
                  required
                  value={form.groupId}
                  onChange={(e) => handleGroupSelection(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                >
                  <option value="">Choose Group</option>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.group_name} ({g.location_name}) · {String(g.grt_stage || 'GRT_1').replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
                {selectedGroupObj && (
                  <div className="mt-1.5 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <StatusBadge status={selectedGroupObj.grt_stage || 'GRT_1'} />
                      {selectedGroupObj.grt_special_flow === 'YES' && <StatusBadge status="SPECIAL FLOW" />}
                    </div>
                    {String(selectedGroupObj.grt_stage || 'GRT_1').toUpperCase() !== 'GRT_DONE' && (
                      <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-800 font-medium flex items-start gap-1.5">
                        <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                        <span>GRT is not completed yet. Finish GRT 1 → 2 → 3 → GRT Done in Group Master to disburse.</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Branch *</label>
              <select
                required
                value={form.branchId}
                onChange={(e) => setForm({ ...form, branchId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
              >
                <option value="">Select Branch</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>{b.branch_name}</option>
                ))}
              </select>
            </div>

            {loanCategory === 'INDIVIDUAL' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Area / Location</label>
                <select
                  value={form.locationId}
                  onChange={(e) => setForm({ ...form, locationId: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                >
                  <option value="">Select Location</option>
                  {locations.map((loc) => (
                    <option key={loc.id} value={loc.id}>{loc.location_name}</option>
                  ))}
                </select>
              </div>
            )}

            {(loanCategory === 'GROUP' || (schemeBased && !isMonthlyReducing)) && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Loan Scheme *</label>
                <select
                  required={loanCategory === 'GROUP' || (schemeBased && !isMonthlyReducing)}
                  value={form.schemeId}
                  onChange={(e) => {
                    const sch = schemes.find((s) => String(s.id) === e.target.value);
                    applySchemeToForm(sch);
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
                >
                  <option value="">Select Scheme</option>
                  {schemes.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.scheme_name} ({s.loan_type})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">{t('common.staff', 'Handling Staff')}</label>
              <select
                value={form.staffId}
                onChange={(e) => setForm({ ...form, staffId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
              >
                <option value="">Current / Unassigned</option>
                {staffOptions.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.full_name} ({st.employee_code})
                  </option>
                ))}
              </select>
            </div>

            <div className="lg:col-span-5 rounded-xl border border-sky-100 bg-sky-50/60 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"><MapPin className="w-3.5 h-3.5 text-sky-700" /> Loan Geo Location</span>
                <button type="button" onClick={captureLoanLocation} disabled={gpsLoading} className="text-xs font-semibold text-sky-700 hover:underline disabled:opacity-50">{gpsLoading ? 'Capturing…' : 'Capture Current Location'}</button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input type="number" step="any" value={gpsPoint?.lat ?? ''} onChange={(e) => setGpsPoint((prev) => ({ ...(prev || {}), lat: e.target.value, lng: prev?.lng || '', capturedAt: prev?.capturedAt || new Date().toISOString() }))} placeholder="Latitude" className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white" />
                <input type="number" step="any" value={gpsPoint?.lng ?? ''} onChange={(e) => setGpsPoint((prev) => ({ ...(prev || {}), lat: prev?.lat || '', lng: e.target.value, capturedAt: prev?.capturedAt || new Date().toISOString() }))} placeholder="Longitude" className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white" />
                <input value={form.locationAddress} onChange={(e) => setForm({ ...form, locationAddress: e.target.value })} placeholder="Location / address (optional)" className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white" />
              </div>
              {gpsPoint?.lat && gpsPoint?.lng && <a className="inline-flex items-center gap-1 text-xs text-blue-700 hover:underline" target="_blank" rel="noreferrer" href={`https://maps.google.com/?q=${gpsPoint.lat},${gpsPoint.lng}`}><ExternalLink className="w-3 h-3" /> View on Map</a>}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Loan Date *</label>
              <input
                type="date"
                required
                value={form.loanDate}
                onChange={(e) => setForm({ ...form, loanDate: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono-num"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-slate-700">First Due Date *</label>
                {firstDueManual && form.firstDueDate !== defaultComputedDue && (
                  <button
                    type="button"
                    onClick={() => {
                      setFirstDueManual(false);
                      setForm((prev) => ({ ...prev, firstDueDate: defaultComputedDue }));
                    }}
                    className="text-[11px] font-semibold text-indigo-600 hover:underline"
                  >
                    Reset Auto
                  </button>
                )}
              </div>
              <input
                type="date"
                required
                value={form.firstDueDate}
                onChange={(e) => {
                  setFirstDueManual(true);
                  setForm({ ...form, firstDueDate: e.target.value });
                }}
                className="w-full px-3 py-2 text-sm border border-indigo-200 bg-indigo-50/30 rounded-xl font-mono-num font-semibold text-indigo-900"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-7 gap-3.5 text-sm">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Loan Amount (₹) *</label>
              <input
                type="number"
                required
                min={100}
                value={form.loanAmount}
                onChange={(e) => setForm({ ...form, loanAmount: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono-num font-bold"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Interest Type</label>
              <select
                disabled={isMonthlyReducing}
                value={isMonthlyReducing ? 'FLAT' : form.interestType}
                onChange={(e) => setForm({ ...form, interestType: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white disabled:bg-slate-100"
              >
                <option value="FLAT">Flat</option>
                <option value="IRR">IRR (Reducing)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Method</label>
              <select
                disabled={isMonthlyReducing}
                value={isMonthlyReducing ? 'POST' : form.interestMethod}
                onChange={(e) => setForm({ ...form, interestMethod: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white disabled:bg-slate-100"
              >
                <option value="POST">Post</option>
                <option value="PRE">Pre (Upfront)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {isMonthlyReducing ? 'Monthly Interest % *' : 'Interest % (Annual)'}
              </label>
              <input
                type="number"
                step="0.01"
                value={form.interestRate}
                onChange={(e) => setForm({ ...form, interestRate: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono-num font-semibold"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                {isMonthlyReducing ? 'Expected Months' : 'Total Terms'}
              </label>
              <input
                type="number"
                min={1}
                value={form.tenure}
                onChange={(e) => setForm({ ...form, tenure: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono-num"
              />
            </div>
            {loanCategory === 'INDIVIDUAL' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Penalty per overdue due (₹)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.penaltyAmount}
                  onChange={(e) => setForm({ ...form, penaltyAmount: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono-num"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Collection Type</label>
              <select
                value={form.installmentFrequency}
                onChange={(e) => {
                  const nextFreq = e.target.value;
                  if (nextFreq === 'MONTHLY_REDUCING') {
                    setSchemeBased(false);
                    setForm((prev) => ({
                      ...prev,
                      schemeId: '',
                      installmentFrequency: 'MONTHLY_REDUCING',
                      interestType: 'FLAT',
                      interestMethod: 'POST',
                      interestRate: Number(prev.interestRate) === 18 || !prev.interestRate ? 2 : prev.interestRate
                    }));
                  } else {
                    setForm((prev) => ({
                      ...prev,
                      installmentFrequency: nextFreq,
                      interestRate: prev.installmentFrequency === 'MONTHLY_REDUCING' && Number(prev.interestRate) === 2 ? 18 : prev.interestRate
                    }));
                  }
                }}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white font-semibold"
              >
                {(loanCategory === 'INDIVIDUAL'
                  ? enabledIndTypes
                  : [
                      { key: 'DAILY', label: 'Daily' },
                      { key: 'WEEKLY', label: 'Weekly' },
                      { key: 'BIWEEKLY', label: 'Bi-Weekly' },
                      { key: 'MONTHLY', label: 'Monthly' }
                    ]
                ).map((opt) => (
                  <option key={opt.key} value={opt.key}>{opt.label}</option>
                ))}
              </select>
            </div>
          </div>

          {isMonthlyReducing && (
            <div className="px-4 py-3 rounded-xl bg-violet-50 border border-violet-200 text-xs text-violet-950 flex flex-wrap items-center justify-between gap-2">
              <span>
                <strong>Flat Monthly Interest Formula:</strong> Monthly Interest = Original Sanctioned Principal × {Number(form.interestRate || 0)}% ={' '}
                <strong className="font-mono-num text-violet-800">{formatINR(liveCalc.monthlyInterestAmount)}</strong> / month. Part-principal payments reduce remaining principal balance until full closure while monthly interest stays flat.
              </span>
              <span className="font-mono-num font-bold text-violet-700">
                Monthly Flat Interest: {formatINR(liveCalc.monthlyInterestAmount)}
              </span>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-6 gap-3.5 text-sm">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Processing Fee</label>
              <input
                type="number"
                min={0}
                value={form.processingFees}
                onChange={(e) => setForm({ ...form, processingFees: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Insurance Fee</label>
              <input
                type="number"
                min={0}
                value={form.insuranceFees}
                onChange={(e) => setForm({ ...form, insuranceFees: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Documentation / Extra Fee</label>
              <input type="number" min="0" step="0.01" value={form.extraFees} onChange={(e) => setForm({ ...form, extraFees: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono-num" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Savings / Term</label>
              <input
                type="number"
                min={0}
                value={form.savingsEnabled ? form.savingsAmount : 0}
                onChange={(e) => setForm({ ...form, savingsEnabled: Number(e.target.value) > 0, savingsAmount: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Disbursement Mode</label>
              <select
                value={form.disbursementMode}
                onChange={(e) => setForm({ ...form, disbursementMode: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white"
              >
                <option value="CASH">Cash</option>
                <option value="BANK">Bank Transfer</option>
                <option value="UPI">UPI</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Approval Workflow</label>
              {isSupervisor ? (
                <select
                  value={form.approvalStatus}
                  onChange={(e) => setForm({ ...form, approvalStatus: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-xl bg-white font-semibold"
                >
                  <option value="APPROVED">Approve & Disburse Now</option>
                  <option value="PENDING">Send for Manager Approval</option>
                </select>
              ) : (
                <div className="px-3 py-2 text-xs font-semibold bg-amber-50 border border-amber-200 text-amber-800 rounded-xl">
                  Pending Manager Approval
                </div>
              )}
            </div>
          </div>

          {loanCategory === 'GROUP' && (
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-slate-800">Group Member Loan Allocations ({groupAllocations.length})</span>
                <select
                  value=""
                  onChange={(e) => addCustomerToGroupAllocation(e.target.value)}
                  className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                >
                  <option value="">+ Add Existing Customer to Group</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>{c.customer_code} · {c.full_name}</option>
                  ))}
                </select>
              </div>
              {groupAllocations.length === 0 ? (
                <div className="py-5 text-center text-xs text-slate-400">
                  Select a Group above or enter a New Customer above to allocate member loans.
                </div>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                    <tr>
                      <th className="py-2 px-3">Customer ID</th>
                      <th className="py-2 px-3">Member Name</th>
                      <th className="py-2 px-3">Loan Amount (₹)</th>
                      <th className="py-2 px-3 text-right">Remove</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {groupAllocations.map((m, i) => (
                      <tr key={m.customerId}>
                        <td className="py-2 px-3 font-mono-num text-indigo-700 font-semibold">{m.customerCode}</td>
                        <td className="py-2 px-3 font-medium text-slate-900">{m.fullName}</td>
                        <td className="py-2 px-3">
                          <input
                            type="number"
                            min={0}
                            value={m.loanAmount}
                            onChange={(e) => {
                              const val = e.target.value;
                              setGroupAllocations((prev) => prev.map((row, idx) => (idx === i ? { ...row, loanAmount: val } : row)));
                            }}
                            className="w-36 px-2.5 py-1 text-sm border border-slate-200 rounded-lg font-mono-num"
                          />
                        </td>
                        <td className="py-2 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => setGroupAllocations((prev) => prev.filter((_, idx) => idx !== i))}
                            className="text-rose-600 hover:underline text-xs font-semibold"
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>

        {/* SECTION 3B: DIGITAL SIGNATURES, THUMB IMPRESSION & OPTIONAL e-NACH MANDATE */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                3B. Digital Signatures, Thumb Impression &amp; e-NACH Mandate
              </h2>
              <p className="text-xs text-slate-500">
                Signatures and Left Thumb Impression automatically populate into the A4 Loan Application PDF.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <SignaturePad
              label="Customer Digital Signature"
              value={customerSignatureData}
              onChange={setCustomerSignatureData}
              height={120}
            />
            <ImageUploadBox
              label="Customer Left Thumb Impression"
              value={customerThumbData}
              onChange={setCustomerThumbData}
            />
            <SignaturePad
              label="Nominee Digital Signature"
              value={nomineeSignatureData}
              onChange={setNomineeSignatureData}
              height={120}
            />
          </div>

          {/* Optional e-NACH Mandate Registration */}
          <div className="p-4 rounded-xl border border-indigo-200/80 bg-indigo-50/30 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Landmark className="w-4 h-4 text-indigo-600" />
                <span className="text-sm font-bold text-slate-900">Register e-NACH Auto-Debit Mandate</span>
                <span className="text-xs text-slate-500">(Optional NPCI recurring bank debit)</span>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-indigo-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={enach.enabled}
                  onChange={(e) => setEnach((prev) => ({
                    ...prev,
                    enabled: e.target.checked,
                    maxDebitLimit: prev.maxDebitLimit || Math.ceil(liveCalc.installmentAmount * 1.5),
                    frequency: form.installmentFrequency
                  }))}
                  className="rounded border-slate-300 text-indigo-600"
                />
                Enable e-NACH Mandate
              </label>
            </div>

            {enach.enabled && (
              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs pt-1">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Bank Name *</label>
                  <input
                    value={enach.bankName}
                    onChange={(e) => setEnach({ ...enach, bankName: e.target.value })}
                    placeholder="e.g. State Bank of India"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Account No *</label>
                  <input
                    value={enach.accountNo}
                    onChange={(e) => setEnach({ ...enach, accountNo: e.target.value.replace(/\s+/g, '') })}
                    placeholder="Bank Account No"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">IFSC Code *</label>
                  <input
                    maxLength={11}
                    value={enach.ifscCode}
                    onChange={(e) => setEnach({ ...enach, ifscCode: formatIfsc(e.target.value) })}
                    placeholder="SBIN0001234"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-mono-num uppercase"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Account Type</label>
                  <select
                    value={enach.accountType}
                    onChange={(e) => setEnach({ ...enach, accountType: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white"
                  >
                    <option value="SAVINGS">Savings</option>
                    <option value="CURRENT">Current</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Max Debit Limit (₹)</label>
                  <input
                    type="number"
                    min={1}
                    value={enach.maxDebitLimit}
                    onChange={(e) => setEnach({ ...enach, maxDebitLimit: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">UMRN (Optional)</label>
                  <input
                    value={enach.umrn}
                    onChange={(e) => setEnach({ ...enach, umrn: e.target.value.toUpperCase() })}
                    placeholder="Auto-generated if blank"
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-mono-num"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* SECTION 4: LIVE CALCULATION SUMMARY & SCHEDULE PREVIEW */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900 inline-flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-indigo-600" /> 4. Live Disbursement & EMI Schedule Preview
            </h2>
            <span className="text-xs font-mono-num font-semibold text-indigo-700 bg-indigo-50 px-3 py-1 rounded-lg border border-indigo-100">
              First Due Date: {liveCalc.firstDueDate}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 bg-gradient-to-r from-indigo-600 to-blue-600 text-white rounded-xl p-4">
            <div>
              <span className="text-xs text-indigo-100">Net Disbursement</span>
              <div className="font-mono-num font-extrabold text-xl">{formatINR(liveCalc.netDisbursement)}</div>
            </div>
            <div>
              <span className="text-xs text-indigo-100">Installment (EMI)</span>
              <div className="font-mono-num font-extrabold text-xl">{formatINR(liveCalc.installmentAmount)}</div>
            </div>
            <div>
              <span className="text-xs text-indigo-100">Total Interest</span>
              <div className="font-mono-num font-bold text-lg">{formatINR(liveCalc.computedTotalInterest)}</div>
            </div>
            <div>
              <span className="text-xs text-indigo-100">Total Savings</span>
              <div className="font-mono-num font-bold text-lg">{formatINR(liveCalc.totalSavings)}</div>
            </div>
            <div>
              <span className="text-xs text-indigo-100">Total Repayable</span>
              <div className="font-mono-num font-extrabold text-xl">{formatINR(liveCalc.totalRepayable)}</div>
            </div>
          </div>

          <div className="max-h-64 overflow-y-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 sticky top-0 border-b border-slate-200 text-slate-500 uppercase">
                <tr>
                  <th className="py-2 px-3">#</th>
                  <th className="py-2 px-3">Due Date</th>
                  <th className="py-2 px-3 text-right">Principal</th>
                  <th className="py-2 px-3 text-right">Interest</th>
                  <th className="py-2 px-3 text-right">Savings</th>
                  <th className="py-2 px-3 text-right">Total EMI</th>
                  <th className="py-2 px-3 text-right">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {liveCalc.schedule.map((row) => (
                  <tr key={row.installmentNo} className="hover:bg-slate-50">
                    <td className="py-2 px-3 font-mono-num font-semibold">#{row.installmentNo}</td>
                    <td className="py-2 px-3 font-mono-num text-indigo-700 font-semibold">{row.dueDate}</td>
                    <td className="py-2 px-3 text-right font-mono-num">{formatINR(row.principal)}</td>
                    <td className="py-2 px-3 text-right font-mono-num">{formatINR(row.interest)}</td>
                    <td className="py-2 px-3 text-right font-mono-num">{formatINR(row.savings)}</td>
                    <td className="py-2 px-3 text-right font-mono-num font-bold text-slate-900">{formatINR(row.totalEmi)}</td>
                    <td className="py-2 px-3 text-right font-mono-num text-slate-600">{formatINR(row.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setPreviewA4Open(true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-xl hover:bg-indigo-100"
            >
              <Printer className="w-4 h-4" /> Preview / Print A4 Application
            </button>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onBack}
                className="px-5 py-2.5 text-sm font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50"
              >
                {t('common.cancel', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-6 py-2.5 text-sm font-bold text-white bg-gradient-to-r from-blue-600 to-indigo-600 rounded-xl hover:from-blue-700 hover:to-indigo-700 shadow-sm shadow-blue-600/25 disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                {saving ? 'Creating Loan...' : 'Confirm & Create Loan'}
              </button>
            </div>
          </div>
        </div>
      </form>

      {previewA4Open && (
        <A4LoanApplicationModal
          application={liveA4Payload}
          settings={settings}
          onClose={() => setPreviewA4Open(false)}
        />
      )}
    </div>
  );
}
