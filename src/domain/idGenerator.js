/**
 * Pure Master-Driven Default ID & Code Sequence Engine (Plain JS)
 * Computes next sequential codes using Master prefix settings + existing records.
 */

export const DEFAULT_PREFIX_SETTINGS = {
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

export function normalizePrefixSettings(settingsObj = null) {
  const raw = settingsObj?.prefix_settings || settingsObj || {};
  const padRaw = Number(raw.paddingDigits ?? DEFAULT_PREFIX_SETTINGS.paddingDigits);
  return {
    ...DEFAULT_PREFIX_SETTINGS,
    ...raw,
    paddingDigits: Math.min(6, Math.max(3, Number.isFinite(padRaw) ? padRaw : 4)),
    includeYear: Boolean(raw.includeYear)
  };
}

export function formatCodeWithPrefix(prefixRaw, seqNum, paddingDigits = 4, includeYear = false) {
  const cleanPrefix = String(prefixRaw || '').trim() || 'ID-';
  const yearPart = includeYear ? `${new Date().getFullYear()}-` : '';
  const numPart = String(Math.max(1, Number(seqNum || 1))).padStart(paddingDigits, '0');
  return `${cleanPrefix}${yearPart}${numPart}`;
}

export function computeNextSequenceCode({
  prefixSettings = null,
  typeKey = 'customer',
  records = [],
  codeKey = 'code',
  extraTag = ''
} = {}) {
  const cfg = normalizePrefixSettings(prefixSettings);
  const basePrefix = String(cfg[typeKey] ?? DEFAULT_PREFIX_SETTINGS[typeKey] ?? 'ID-').trim();
  const fullPrefix = extraTag ? `${basePrefix}${extraTag}-` : basePrefix;
  const existingList = Array.isArray(records) ? records : [];
  const existingSet = new Set();
  let maxSeq = 0;

  for (const item of existingList) {
    const rawCode = typeof item === 'string' ? item : item?.[codeKey];
    const codeStr = String(rawCode || '').trim().toUpperCase();
    if (!codeStr) continue;
    existingSet.add(codeStr);
    const match = codeStr.match(/(\d+)$/);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxSeq && codeStr.startsWith(fullPrefix.toUpperCase())) {
        maxSeq = n;
      }
    }
  }

  let seq = Math.max(maxSeq, existingList.length) + 1;
  for (let attempt = 0; attempt < 500; attempt++) {
    const candidate = formatCodeWithPrefix(fullPrefix, seq + attempt, cfg.paddingDigits, cfg.includeYear);
    if (!existingSet.has(candidate.toUpperCase())) {
      return candidate;
    }
  }
  return formatCodeWithPrefix(fullPrefix, seq + 501, cfg.paddingDigits, cfg.includeYear);
}
