// Strict Indian KYC & financial format validators (Plain JS - NO TypeScript)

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

export function verhoeffValidate(numStr) {
  const digits = String(numStr || '').replace(/\D/g, '');
  if (!/^\d{12}$/.test(digits)) return false;
  let c = 0;
  const reversed = digits.split('').reverse();
  for (let i = 0; i < reversed.length; i++) {
    c = VERHOEFF_D[c][VERHOEFF_P[i % 8][Number(reversed[i])]];
  }
  return c === 0;
}

export function cleanMobile(val) {
  return String(val || '').replace(/\D/g, '').slice(0, 10);
}

export function isValidMobile(val) {
  return /^[6-9]\d{9}$/.test(cleanMobile(val));
}

export function cleanAadhaar(val) {
  return String(val || '').replace(/\D/g, '').slice(0, 12);
}

export function formatAadhaar(val) {
  const digits = cleanAadhaar(val);
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
}

export function isValidAadhaar(val, required = false) {
  const digits = cleanAadhaar(val);
  if (!digits) return !required;
  if (!/^[2-9]\d{11}$/.test(digits)) return false;
  return verhoeffValidate(digits);
}

export function formatPan(val) {
  const raw = String(val || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (i < 5) {
      if (/[A-Z]/.test(ch)) out += ch;
    } else if (i < 9) {
      if (/[0-9]/.test(ch)) out += ch;
    } else if (i === 9) {
      if (/[A-Z]/.test(ch)) out += ch;
    }
  }
  return out;
}

export function isValidPan(val, required = false) {
  const pan = String(val || '').trim().toUpperCase();
  if (!pan) return !required;
  return /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(pan);
}

export function formatIfsc(val) {
  return String(val || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11);
}

export function isValidIfsc(val, required = false) {
  const ifsc = formatIfsc(val);
  if (!ifsc) return !required;
  return /^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc);
}

export function validateKycFields({
  mobile,
  mobileRequired = true,
  aadhaar,
  aadhaarRequired = false,
  pan,
  panRequired = false,
  label = 'Customer',
}) {
  const errors = [];
  if (mobileRequired && !cleanMobile(mobile)) {
    errors.push(`${label} Mobile number is required (10 digits starting with 6-9).`);
  } else if (cleanMobile(mobile) && !isValidMobile(mobile)) {
    errors.push(`${label} Mobile must be 10 digits starting with 6, 7, 8, or 9.`);
  }

  const aa = cleanAadhaar(aadhaar);
  if (aadhaarRequired && !aa) {
    errors.push(`${label} Aadhaar number is required (12 digits).`);
  } else if (aa && !isValidAadhaar(aa, true)) {
    errors.push(`${label} Aadhaar number is invalid (requires 12 digits passing Verhoeff checksum).`);
  }

  const pn = String(pan || '').trim().toUpperCase();
  if (panRequired && !pn) {
    errors.push(`${label} PAN number is required (e.g., ABCDE1234F).`);
  } else if (pn && !isValidPan(pn, true)) {
    errors.push(`${label} PAN must match AAAAA9999A format.`);
  }

  return errors;
}
