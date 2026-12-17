// Shared backend audit logger and Indian KYC format validators (Plain ES Module JS)

const VERHOEFF_D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];

const VERHOEFF_P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

export function cleanMobile(val) {
  return String(val || '').replace(/\D/g, '').slice(0, 10);
}

export function isValidMobile(val, required = true) {
  const digits = String(val || '').replace(/\D/g, '');
  if (!digits) return !required;
  return /^[6-9]\d{9}$/.test(digits);
}

export function cleanAadhaar(val) {
  return String(val || '').replace(/\D/g, '').slice(0, 12);
}

export function verhoeffValidate(numStr) {
  const digits = cleanAadhaar(numStr);
  if (!/^\d{12}$/.test(digits)) return false;
  let c = 0;
  const reversed = digits.split('').reverse();
  for (let i = 0; i < reversed.length; i++) {
    c = VERHOEFF_D[c][VERHOEFF_P[i % 8][Number(reversed[i])]];
  }
  return c === 0;
}

export function isValidAadhaar(val, required = false) {
  const digits = cleanAadhaar(val);
  if (!digits) return !required;
  if (!/^[2-9]\d{11}$/.test(digits)) return false;
  return verhoeffValidate(digits);
}

export function isValidPan(val, required = false) {
  const pan = String(val || '').trim().toUpperCase();
  if (!pan) return !required;
  return /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(pan);
}

export function assertValidKycFields({
  mobile,
  mobileRequired = true,
  aadhaar,
  aadhaarRequired = false,
  pan,
  panRequired = false,
  label = 'Customer',
}) {
  if (mobileRequired && !String(mobile || '').replace(/\D/g, '')) {
    throw new Error(`${label} mobile number is required (10 digits starting with 6-9)`);
  }
  if (!isValidMobile(mobile, mobileRequired)) {
    throw new Error(`${label} mobile must be 10 digits starting with 6, 7, 8, or 9`);
  }
  if (!isValidAadhaar(aadhaar, aadhaarRequired)) {
    throw new Error(`${label} Aadhaar must be a valid 12-digit number (Verhoeff checksum failed)`);
  }
  if (!isValidPan(pan, panRequired)) {
    throw new Error(`${label} PAN must match AAAAA9999A format (e.g., ABCDE1234F)`);
  }
}

export function logAudit(conn, {
  actorId = null,
  actorName = 'System',
  actorRole = 'SYSTEM',
  branchId = null,
  moduleKey,
  actionType,
  entityType = '',
  entityId = '',
  summary = '',
  details = null,
}) {
  try {
    conn.prepare(`
      INSERT INTO audit_logs (
        actor_id, actor_name, actor_role, branch_id,
        module_key, action_type, entity_type, entity_id,
        summary, details_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      actorId ? Number(actorId) : null,
      String(actorName || 'System'),
      String(actorRole || 'SYSTEM'),
      branchId ? Number(branchId) : null,
      String(moduleKey || 'system'),
      String(actionType || 'UPDATE'),
      String(entityType || ''),
      String(entityId || ''),
      String(summary || ''),
      details ? JSON.stringify(details) : null
    );
  } catch {
    // Non-blocking audit logging
  }
}
