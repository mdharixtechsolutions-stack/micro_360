/**
 * URL Navigation & Multi-Tab State Synchronization (Plain JS)
 * Enables "Open link in new tab", deep-linking, and browser Back/Forward sync.
 */

const SERIALIZABLE_KEYS = [
  'status',
  'category',
  'frequency',
  'scope',
  'dateFilter',
  'reportType',
  'loanType',
  'billingMode',
  'searchQuery',
  'viewLoanId',
  'viewCustomerId'
];

export function isModifiedClick(e) {
  return Boolean(e && (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button === 1));
}

export function buildErpHref(moduleKey = 'dashboard', subTabKey = '', context = null) {
  if (typeof window === 'undefined') return '/';
  const params = new URLSearchParams();
  if (moduleKey) params.set('module', String(moduleKey));
  if (subTabKey) params.set('sub', String(subTabKey));
  if (context && typeof context === 'object') {
    for (const k of SERIALIZABLE_KEYS) {
      const val = context[k];
      if (val !== undefined && val !== null && val !== '') {
        params.set(k, String(val));
      }
    }
  }
  const qs = params.toString();
  const basePath = window.location.pathname || '/';
  return qs ? `${basePath}?${qs}` : basePath;
}

export function parseErpLocation() {
  if (typeof window === 'undefined') {
    return { module: '', sub: '', context: null };
  }
  const rawSearch = window.location.search || (window.location.hash.includes('?') ? window.location.hash.split('?')[1] : '');
  const params = new URLSearchParams(rawSearch);
  const mod = params.get('module') || '';
  const sub = params.get('sub') || '';
  const ctx = {};
  let hasCtx = false;
  for (const k of SERIALIZABLE_KEYS) {
    if (params.has(k)) {
      const rawVal = params.get(k);
      ctx[k] = rawVal;
      hasCtx = true;
    }
  }
  return {
    module: mod,
    sub,
    context: hasCtx ? { ...ctx, module: mod, subTab: sub, ts: Date.now() } : null
  };
}

export function syncErpUrl(moduleKey, subTabKey = '', context = null, replace = false) {
  if (typeof window === 'undefined' || !window.history?.pushState) return;
  const nextUrl = buildErpHref(moduleKey, subTabKey, context);
  const currentUrl = `${window.location.pathname}${window.location.search}`;
  if (nextUrl === currentUrl) return;
  try {
    if (replace) {
      window.history.replaceState({ moduleKey, subTabKey }, '', nextUrl);
    } else {
      window.history.pushState({ moduleKey, subTabKey }, '', nextUrl);
    }
  } catch (_) {}
}

export function emitErpDataChanged(detail = {}) {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent('micro360:data-changed', { detail }));
  } catch (_) {}
}
