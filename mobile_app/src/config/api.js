import AsyncStorage from '@react-native-async-storage/async-storage';

export const PACKAGE_ID = 'com.micro360.mobile';
export const LOCAL_EMULATOR_SERVER_URL = 'http://10.0.2.2:4000';
export const LOCAL_HOST_SERVER_URL = 'http://localhost:4000';
export const CLOUD_SERVER_URL =
  'https://ais-dev-fzwr4jwkri3cs5dznwegek-971325433271.asia-east1.run.app';
export const DEFAULT_SERVER_URL = LOCAL_EMULATOR_SERVER_URL;
export const DEFAULT_API_BASE_URL = `${DEFAULT_SERVER_URL}/api`;

const STORAGE_BASE_URL = 'micro360_api_base_url';
const STORAGE_TOKEN = 'micro360_auth_token';

let cachedToken = null;
let cachedBaseUrl = null;

export function normalizeApiUrl(input) {
  const trimmed = String(input || DEFAULT_SERVER_URL).trim().replace(/\/+$/, '');
  if (!trimmed) return DEFAULT_API_BASE_URL;
  return trimmed.endsWith('/api') ? trimmed : `${trimmed}/api`;
}

export async function getServerUrl() {
  const apiUrl = await getApiBaseUrl();
  return apiUrl.replace(/\/api$/, '');
}

export async function getApiBaseUrl() {
  if (cachedBaseUrl) return cachedBaseUrl;
  const saved = await AsyncStorage.getItem(STORAGE_BASE_URL);
  cachedBaseUrl = normalizeApiUrl(saved || DEFAULT_SERVER_URL);
  return cachedBaseUrl;
}

export async function setApiBaseUrl(url) {
  cachedBaseUrl = normalizeApiUrl(url);
  await AsyncStorage.setItem(STORAGE_BASE_URL, cachedBaseUrl);
  return cachedBaseUrl;
}

export async function getAuthToken() {
  if (cachedToken) return cachedToken;
  cachedToken = await AsyncStorage.getItem(STORAGE_TOKEN);
  return cachedToken;
}

export async function setAuthToken(token) {
  cachedToken = token || null;
  if (token) {
    await AsyncStorage.setItem(STORAGE_TOKEN, token);
  } else {
    await AsyncStorage.removeItem(STORAGE_TOKEN);
  }
}

export async function apiFetch(path, options = {}) {
  const baseUrl = await getApiBaseUrl();
  const token = await getAuthToken();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const headers = {
    'Content-Type': 'application/json',
    'X-App-Package': PACKAGE_ID,
    ...(options.headers || {})
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const controller = new AbortController();
  const timeoutMs = Number(options.timeoutMs || 15000);
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${baseUrl}${normalizedPath}`, {
      ...options,
      signal: options.signal || controller.signal,
      headers
    });

    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: text || 'Invalid server response' };
    }

    if (!res.ok) {
      const err = new Error(data?.error || data?.message || `HTTP ${res.status}`);
      err.status = res.status;
      err.payload = data;
      throw err;
    }

    return data;
  } finally {
    clearTimeout(timer);
  }
}
