export const COLORS = {
  bg: '#F4F7FB',
  surface: '#FFFFFF',
  surfaceAlt: '#F8FAFC',
  border: '#E2E8F0',
  primary: '#2563EB',
  primaryDark: '#1E40AF',
  primarySoft: '#EFF6FF',
  indigo: '#4F46E5',
  indigoSoft: '#EEF2FF',
  emerald: '#059669',
  emeraldSoft: '#ECFDF5',
  amber: '#D97706',
  amberSoft: '#FFFBEB',
  rose: '#E11D48',
  roseSoft: '#FFF1F2',
  slate900: '#0F172A',
  slate700: '#334155',
  slate500: '#64748B',
  slate400: '#94A3B8',
  white: '#FFFFFF'
};

export function round2(val) {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function formatINR(val) {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return '₹0.00';
  const sign = num < 0 ? '-' : '';
  const abs = Math.abs(num);
  return `${sign}₹${abs.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
}

export function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

export function computeFlatMonthlyInterest(originalPrincipal, monthlyRatePct, remainingPrincipal) {
  const rem = Number(remainingPrincipal ?? originalPrincipal ?? 0);
  if (rem <= 0.01) return 0;
  const orig = Number(originalPrincipal || rem || 0);
  const rate = Number(monthlyRatePct || 0);
  return round2((orig * rate) / 100);
}

export function scopeLabel(scope) {
  const s = String(scope || 'BRANCH').toUpperCase();
  if (s === 'ALL_BRANCHES') return 'All Branches';
  if (s === 'OWN') return 'Own Records Only';
  return 'Own Branch';
}
