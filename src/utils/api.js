// Share the login token across tabs and reloads.
const AUTH_TOKEN_KEY = 'micro360_auth_token';
let authToken = (() => {
  try {
    if (typeof window === 'undefined') return null;
    const stored = window.localStorage.getItem(AUTH_TOKEN_KEY);
    if (stored) return stored;
    const legacy = window.sessionStorage.getItem(AUTH_TOKEN_KEY);
    if (legacy) {
      window.localStorage.setItem(AUTH_TOKEN_KEY, legacy);
      window.sessionStorage.removeItem(AUTH_TOKEN_KEY);
    }
    return legacy;
  } catch (_) {
    return null;
  }
})();

const CONFIGURED_BASE = (
  typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_API_BASE_URL
    ? String(import.meta.env.VITE_API_BASE_URL).trim().replace(/\/+$/, '')
    : ''
);
const LOCAL_BACKEND_BASE = 'http://localhost:4000/api';

export function setAuthToken(token) {
  authToken = token || null;
  try {
    if (typeof window !== 'undefined') {
      if (authToken) window.localStorage.setItem(AUTH_TOKEN_KEY, authToken);
      else window.localStorage.removeItem(AUTH_TOKEN_KEY);
      window.sessionStorage.removeItem(AUTH_TOKEN_KEY);
    }
  } catch (_) {
    // Keep the in-memory session usable if browser storage is unavailable.
  }
}

export function getAuthToken() {
  return authToken;
}

async function parseResponse(res) {
  const contentType = res.headers.get('content-type') || '';
  const text = await res.text();
  let data = {};
  let isJson = contentType.includes('application/json');

  if (text) {
    try {
      data = JSON.parse(text);
      isJson = true;
    } catch (_) {
      data = { error: text };
      isJson = false;
    }
  }
  return { data, isJson };
}

export async function apiFetch(path, options = {}) {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  const primaryBase = CONFIGURED_BASE || '/api';
  const candidates = [`${primaryBase}${normalizedPath}`];

  const isLocalPort4000 =
    typeof window !== 'undefined' &&
    window.location &&
    String(window.location.port) === '4000' &&
    !CONFIGURED_BASE;

  if (!isLocalPort4000 && !candidates.includes(`${LOCAL_BACKEND_BASE}${normalizedPath}`)) {
    candidates.push(`${LOCAL_BACKEND_BASE}${normalizedPath}`);
  }

  let lastError = null;
  for (let i = 0; i < candidates.length; i++) {
    const url = candidates[i];
    const hasFallback = i < candidates.length - 1;
    try {
      const res = await fetch(url, {
        ...options,
        headers
      });
      const { data, isJson } = await parseResponse(res);

      // If Vite/static server returned an HTML 404 or gateway error for /api, retry port 4000 fallback
      if (hasFallback && (!isJson || res.status === 502 || res.status === 503 || res.status === 504)) {
        continue;
      }

      if (!res.ok) {
        throw new Error(data.error || `Request failed (${res.status})`);
      }
      return data;
    } catch (err) {
      lastError = err;
      const isNetworkErr =
        err instanceof TypeError ||
        /failed to fetch|networkerror|load failed|connection refused/i.test(String(err?.message || ''));
      if (hasFallback && isNetworkErr) {
        continue;
      }
      if (isNetworkErr) {
        throw new Error('Unable to reach Micro360 backend on port 4000. Verify the server is running or check your connection.');
      }
      throw err;
    }
  }

  throw lastError || new Error('API request failed');
}
