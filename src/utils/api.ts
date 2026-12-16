import { Capacitor } from '@capacitor/core';

const DEFAULT_NATIVE_API_BASE_URL =
  'https://ais-pre-2sd34pu73oc65hpv3ow4sr-472359029752.europe-west3.run.app';
const RUNTIME_API_BASE_URL_KEY = 'kodax_runtime_api_base_url_v1';

let memoryRuntimeApiBaseUrl = '';

export function isPrivatePreviewProxyUrl(url: string): boolean {
  const trimmed = url.trim().toLowerCase();
  if (!trimmed) return false;
  return (
    trimmed.includes('ais-dev-') ||
    trimmed.includes('ais-pre-')
  );
}

export function normalizeApiBaseUrl(raw?: string | null): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return '';
    }
    return parsed.origin;
  } catch {
    return '';
  }
}

export function isNativeCapacitorApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function getRuntimeApiBaseUrl(): string {
  if (memoryRuntimeApiBaseUrl) return memoryRuntimeApiBaseUrl;
  try {
    const stored = window.localStorage.getItem(RUNTIME_API_BASE_URL_KEY);
    const normalized = normalizeApiBaseUrl(stored);
    if (normalized) {
      memoryRuntimeApiBaseUrl = normalized;
      return normalized;
    }
  } catch {
    // Ignore storage errors
  }
  return '';
}

export function setRuntimeApiBaseUrl(raw?: string | null): string {
  const normalized = normalizeApiBaseUrl(raw);
  memoryRuntimeApiBaseUrl = normalized;
  try {
    if (normalized) {
      window.localStorage.setItem(RUNTIME_API_BASE_URL_KEY, normalized);
    } else {
      window.localStorage.removeItem(RUNTIME_API_BASE_URL_KEY);
    }
  } catch {
    // Ignore storage errors
  }
  return normalized;
}

export function getApiBaseUrl(): string {
  const runtime = getRuntimeApiBaseUrl();
  if (runtime && !isPrivatePreviewProxyUrl(runtime)) {
    return runtime;
  }

  const configured = normalizeApiBaseUrl(import.meta.env.VITE_API_BASE_URL);
  if (configured) {
    return configured;
  }

  if (runtime) {
    return runtime;
  }

  if (isNativeCapacitorApp()) {
    return DEFAULT_NATIVE_API_BASE_URL;
  }

  return '';
}

export function hasPublicApiBackend(): boolean {
  if (!isNativeCapacitorApp()) {
    return true;
  }
  const base = getApiBaseUrl();
  return Boolean(base) && !isPrivatePreviewProxyUrl(base);
}

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = getApiBaseUrl();
  return base ? `${base}${normalizedPath}` : normalizedPath;
}
