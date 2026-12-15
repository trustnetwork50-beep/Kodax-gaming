import { Capacitor } from '@capacitor/core';

const DEFAULT_NATIVE_API_BASE_URL =
  'https://ais-pre-2sd34pu73oc65hpv3ow4sr-472359029752.europe-west3.run.app';

export function getApiBaseUrl(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
  if (configured) {
    return configured;
  }

  try {
    if (Capacitor.isNativePlatform()) {
      return DEFAULT_NATIVE_API_BASE_URL;
    }
  } catch {
    // Fallback to relative web paths
  }

  return '';
}

export function apiUrl(path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = getApiBaseUrl();
  return base ? `${base}${normalizedPath}` : normalizedPath;
}
