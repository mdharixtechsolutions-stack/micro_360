/**
 * Pure Settings & Feature-Flag Domain Rules (Plain JS)
 * Controls Finance Type modes (Group | Individual | Both),
 * Individual Collection Type toggles, and Demand Sheet print layout defaults.
 */

export const FINANCE_TYPE_MODES = [
  { key: 'GROUP', label: 'Group Loan', description: 'Show Group Loans, Groups, GRT & Survey modules only' },
  { key: 'INDIVIDUAL', label: 'Individual Loan', description: 'Show Individual Loans, Individual Schemes & Billing only' },
  { key: 'BOTH', label: 'Both', description: 'Show both Group Loan and Individual Loan workflows' }
];

export const INDIVIDUAL_COLLECTION_TYPES = [
  { key: 'DAILY', label: 'Daily', short: 'D', schemeFreq: 'DAILY', reportFreq: 'DAILY' },
  { key: 'WEEKLY', label: 'Weekly', short: 'W', schemeFreq: 'WEEKLY', reportFreq: 'WEEKLY' },
  { key: 'BIWEEKLY', label: 'Bi-Weekly', short: 'BW', schemeFreq: 'BIWEEKLY', reportFreq: 'BIWEEKLY' },
  { key: 'MONTHLY', label: 'Monthly EMI', short: 'M', schemeFreq: 'MONTHLY', reportFreq: 'MONTHLY' },
  { key: 'MONTHLY_REDUCING', label: 'Monthly Interest (Flat)', short: 'MI', schemeFreq: 'MONTHLY_REDUCING', reportFreq: 'MONTHLY_REDUCING' }
];

export const DEFAULT_INDIVIDUAL_COLLECTION_TYPES = {
  DAILY: true,
  WEEKLY: true,
  BIWEEKLY: true,
  MONTHLY: true,
  MONTHLY_REDUCING: true
};

export const DEFAULT_DEMAND_SHEET_DESIGN = {
  sheetTitle: 'Center Collection & Demand Sheet',
  showCompanyHeader: true,
  showBranchAddress: true,
  showGstReg: true,
  showDenominationTable: true,
  showGroupLeaderSign: true,
  showCollectionStaffSign: true,
  showManagerSign: true,
  footerNote: 'Verify all collected cash & member signatures before closing the center demand sheet.',
  orientation: 'portrait',
  pageMarginMm: 10
};

export function normalizeCompanyProfile(settingsOrProfile = null) {
  const raw = settingsOrProfile?.company_profile || settingsOrProfile || {};
  const ft = String(raw.financeType || 'BOTH').toUpperCase();
  const financeType = ['GROUP', 'INDIVIDUAL', 'BOTH'].includes(ft) ? ft : 'BOTH';

  const rawTypes = raw.individualCollectionTypes || {};
  const individualCollectionTypes = {};
  for (const t of INDIVIDUAL_COLLECTION_TYPES) {
    individualCollectionTypes[t.key] = rawTypes[t.key] !== undefined ? Boolean(rawTypes[t.key]) : true;
  }
  const hasAny = INDIVIDUAL_COLLECTION_TYPES.some((t) => individualCollectionTypes[t.key]);
  if (!hasAny) {
    individualCollectionTypes.WEEKLY = true;
  }

  return {
    companyName: raw.companyName || 'Micro360 Micro Finance Services',
    registrationNo: raw.registrationNo || '',
    gstNo: raw.gstNo || raw.gstin || '',
    phone: raw.phone || '',
    email: raw.email || '',
    address: raw.address || '',
    logoData: raw.logoData || raw.logoUrl || '',
    financeType,
    individualCollectionTypes
  };
}

export function getFinanceType(settingsOrProfile = null) {
  return normalizeCompanyProfile(settingsOrProfile).financeType;
}

export function isGroupLoanEnabled(settingsOrProfile = null) {
  const ft = getFinanceType(settingsOrProfile);
  return ft === 'GROUP' || ft === 'BOTH';
}

export function isIndividualLoanEnabled(settingsOrProfile = null) {
  const ft = getFinanceType(settingsOrProfile);
  return ft === 'INDIVIDUAL' || ft === 'BOTH';
}

export function getEnabledIndividualCollectionTypes(settingsOrProfile = null) {
  const { individualCollectionTypes } = normalizeCompanyProfile(settingsOrProfile);
  return INDIVIDUAL_COLLECTION_TYPES.filter((item) => individualCollectionTypes[item.key]);
}

export function isIndividualCollectionTypeEnabled(freqKey, settingsOrProfile = null) {
  const { individualCollectionTypes } = normalizeCompanyProfile(settingsOrProfile);
  const norm = String(freqKey || '').toUpperCase();
  if (norm === 'MONTHLY_FLAT' || norm === 'MONTHLY_INTEREST') {
    return Boolean(individualCollectionTypes.MONTHLY_REDUCING);
  }
  if (norm in individualCollectionTypes) {
    return Boolean(individualCollectionTypes[norm]);
  }
  return true;
}

export function toggleIndividualCollectionTypeMap(currentMap = DEFAULT_INDIVIDUAL_COLLECTION_TYPES, key) {
  const normalized = { ...DEFAULT_INDIVIDUAL_COLLECTION_TYPES, ...(currentMap || {}) };
  const nextVal = !normalized[key];
  const candidate = { ...normalized, [key]: nextVal };
  const activeCount = INDIVIDUAL_COLLECTION_TYPES.filter((t) => candidate[t.key]).length;
  if (activeCount === 0) {
    return {
      ok: false,
      map: normalized,
      error: 'At least one Individual collection type must remain enabled.'
    };
  }
  return { ok: true, map: candidate, error: '' };
}

export function normalizeDemandSheetDesign(settingsOrDesign = null) {
  const raw = settingsOrDesign?.demand_sheet_design || settingsOrDesign || {};
  const orientation = String(raw.orientation || DEFAULT_DEMAND_SHEET_DESIGN.orientation).toLowerCase() === 'landscape'
    ? 'landscape'
    : 'portrait';
  const marginNum = Number(raw.pageMarginMm ?? DEFAULT_DEMAND_SHEET_DESIGN.pageMarginMm);
  const pageMarginMm = Math.min(25, Math.max(5, Number.isFinite(marginNum) ? marginNum : 10));
  return {
    ...DEFAULT_DEMAND_SHEET_DESIGN,
    ...raw,
    sheetTitle: raw.sheetTitle || DEFAULT_DEMAND_SHEET_DESIGN.sheetTitle,
    showCompanyHeader: raw.showCompanyHeader !== false,
    showBranchAddress: raw.showBranchAddress !== false,
    showGstReg: raw.showGstReg !== false,
    showDenominationTable: raw.showDenominationTable !== false,
    showGroupLeaderSign: raw.showGroupLeaderSign !== false,
    showCollectionStaffSign: raw.showCollectionStaffSign !== false,
    showManagerSign: raw.showManagerSign !== false,
    footerNote: raw.footerNote ?? DEFAULT_DEMAND_SHEET_DESIGN.footerNote,
    orientation,
    pageMarginMm
  };
}
