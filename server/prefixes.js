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

export function getPrefixSettings(db) {
  try {
    const row = db.prepare("SELECT setting_value FROM app_settings WHERE setting_key = 'prefix_settings'").get();
    if (!row) return { ...DEFAULT_PREFIX_SETTINGS };
    const parsed = JSON.parse(row.setting_value);
    return {
      ...DEFAULT_PREFIX_SETTINGS,
      ...parsed,
      paddingDigits: Math.min(6, Math.max(3, Number(parsed.paddingDigits || DEFAULT_PREFIX_SETTINGS.paddingDigits))),
      includeYear: Boolean(parsed.includeYear)
    };
  } catch (_) {
    return { ...DEFAULT_PREFIX_SETTINGS };
  }
}

export function formatCodeWithPrefix(prefixRaw, seqNum, paddingDigits = 4, includeYear = false) {
  const cleanPrefix = String(prefixRaw || '').trim() || 'ID-';
  const yearPart = includeYear ? `${new Date().getFullYear()}-` : '';
  const numPart = String(Math.max(1, Number(seqNum || 1))).padStart(paddingDigits, '0');
  return `${cleanPrefix}${yearPart}${numPart}`;
}

export function generatePrefixedCode(db, typeKey, table, column, extraTag = '') {
  const cfg = getPrefixSettings(db);
  const basePrefix = String(cfg[typeKey] ?? DEFAULT_PREFIX_SETTINGS[typeKey] ?? 'ID-').trim();
  const fullPrefix = extraTag ? `${basePrefix}${extraTag}-` : basePrefix;

  const maxRow = db.prepare(`SELECT COALESCE(MAX(id), 0) AS max_id, COUNT(*) AS total_cnt FROM ${table}`).get();
  let seq = Math.max(Number(maxRow?.max_id || 0), Number(maxRow?.total_cnt || 0)) + 1;

  const matchingRows = db.prepare(`SELECT ${column} AS code FROM ${table} WHERE ${column} LIKE ?`).all(`${fullPrefix}%`);
  for (const r of matchingRows) {
    const m = String(r.code || '').match(/(\d+)$/);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n >= seq) seq = n + 1;
    }
  }

  for (let attempt = 0; attempt < 500; attempt++) {
    const candidate = formatCodeWithPrefix(fullPrefix, seq + attempt, cfg.paddingDigits, cfg.includeYear);
    const exists = db.prepare(`SELECT 1 FROM ${table} WHERE ${column} = ? LIMIT 1`).get(candidate);
    if (!exists) return candidate;
  }

  return `${fullPrefix}${Date.now().toString().slice(-6)}`;
}
