import { auth } from '../firebase';
import { apiUrl } from './api';

export type CloudinaryFolder = 'kodax/posts' | 'kodax/profiles' | 'kodax/chats';
export type CloudinaryResourceType = 'image' | 'video' | 'auto';

export interface CloudinaryUploadResult {
  secureUrl: string;
  publicId: string;
  resourceType: string;
  bytes: number;
}

export interface ServerIntegrationStatus {
  cloudinary: {
    configured: boolean;
    cloudName: string;
    signed: boolean;
    hasPreset: boolean;
  };
  zegocloud: {
    configured: boolean;
    appId: number | null;
  };
}

let cachedStatus: ServerIntegrationStatus | null = null;
let statusPromise: Promise<ServerIntegrationStatus> | null = null;

export async function getIntegrationStatus(forceRefresh = false): Promise<ServerIntegrationStatus> {
  if (cachedStatus && !forceRefresh) return cachedStatus;
  if (statusPromise && !forceRefresh) return statusPromise;

  statusPromise = fetch(apiUrl('/api/config/status'))
    .then(async (res) => {
      if (!res.ok) {
        throw new Error('Unable to check service status.');
      }
      const data = (await res.json()) as ServerIntegrationStatus;
      cachedStatus = data;
      return data;
    })
    .finally(() => {
      statusPromise = null;
    });

  return statusPromise;
}

/**
 * Enhances uploaded CDN image/video URLs with adaptive auto-format and auto-quality
 * parameters so Home feed clips and photos load almost instantaneously.
 */
export function optimizeMediaDeliveryUrl(
  url: string,
  kind: 'image' | 'video'
): string {
  if (!url || !url.startsWith('https://res.cloudinary.com/')) {
    return url;
  }
  const marker = kind === 'video' ? '/video/upload/' : '/image/upload/';
  if (!url.includes(marker)) return url;

  const afterMarker = url.split(marker)[1] || '';
  if (
    afterMarker.startsWith('f_auto') ||
    afterMarker.startsWith('q_auto') ||
    afterMarker.startsWith('so_')
  ) {
    return url;
  }
  const transform = kind === 'video' ? 'q_auto:good,vc_auto/' : 'f_auto,q_auto/';
  return url.replace(marker, `${marker}${transform}`);
}

/**
 * Applies start/end trim timestamps to a Cloudinary or direct video URL.
 */
export function applyVideoTrimToUrl(
  url: string,
  startSec?: number,
  endSec?: number
): string {
  if (!url) return url;
  const start = typeof startSec === 'number' && startSec >= 0 ? Number(startSec.toFixed(1)) : 0;
  const end = typeof endSec === 'number' && endSec > start ? Number(endSec.toFixed(1)) : 0;
  if (!end && start <= 0) return url;

  if (url.startsWith('https://res.cloudinary.com/') && url.includes('/video/upload/')) {
    const [prefix, rest] = url.split('/video/upload/');
    const stripped = rest
      .replace(/^so_[^/,]+,eo_[^/,]+,?/i, '')
      .replace(/^q_auto(:good)?,vc_auto\//i, '');
    const trimPart = end > start ? `so_${start},eo_${end},` : `so_${start},`;
    return `${prefix}/video/upload/${trimPart}q_auto:good,vc_auto/${stripped}`;
  }

  const base = url.split('#')[0];
  return end > start ? `${base}#t=${start},${end}` : `${base}#t=${start}`;
}

/**
 * Generates a fast JPEG thumbnail URL from a hosted video URL for 3-column grid tiles.
 */
export function getVideoPosterUrl(url?: string): string | null {
  if (!url || !url.startsWith('https://res.cloudinary.com/') || !url.includes('/video/upload/')) {
    return null;
  }
  const [prefix, rest] = url.split('/video/upload/');
  const cleanedRest = rest
    .replace(/^so_[^/,]+,eo_[^/,]+,?/i, '')
    .replace(/^so_[^/,]+,?/i, '')
    .replace(/^q_auto(:good)?,vc_auto\//i, '');
  const cleanBase = `${prefix}/video/upload/so_0,f_jpg,q_auto,w_480/${cleanedRest}`;
  return cleanBase.replace(/\.(mp4|mov|webm|mkv|avi)(\?.*)?$/i, '.jpg$2');
}

/**
 * Fast on-device image optimization for files > 300 KB so mobile uploads finish
 * rapidly without visible quality loss.
 */
async function maybeOptimizeImage(file: File, maxDimension = 1280): Promise<Blob> {
  if (
    !file.type.startsWith('image/') ||
    file.type === 'image/gif' ||
    file.type === 'image/svg+xml' ||
    file.size <= 300 * 1024
  ) {
    return file;
  }

  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(file);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            if (blob && blob.size < file.size) {
              resolve(blob);
            } else {
              resolve(file);
            }
          },
          'image/webp',
          0.8
        );
      } catch {
        resolve(file);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };
    img.src = objectUrl;
  });
}

/**
 * Fast direct media upload using server-authorized signature with live progress.
 */
export async function uploadToCloudinary(
  file: File,
  options: {
    folder: CloudinaryFolder;
    resourceType?: CloudinaryResourceType;
    onProgress?: (percent: number) => void;
  }
): Promise<CloudinaryUploadResult> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with Google before uploading media.');
  }

  const maxBytes = options.resourceType === 'video' ? 100 * 1024 * 1024 : 20 * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new Error(
      options.resourceType === 'video'
        ? 'Video must be 100 MB or smaller.'
        : 'Image must be 20 MB or smaller.'
    );
  }

  const resourceType: CloudinaryResourceType =
    options.resourceType ||
    (file.type.startsWith('video/')
      ? 'video'
      : file.type.startsWith('image/')
        ? 'image'
        : 'auto');

  const idToken = await user.getIdToken();
  const maxDim = options.folder === 'kodax/profiles' ? 960 : 1280;

  const [signRes, payloadBlob] = await Promise.all([
    fetch(apiUrl('/api/cloudinary/sign'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        folder: options.folder,
        resourceType,
      }),
    }),
    resourceType === 'image' ? maybeOptimizeImage(file, maxDim) : Promise.resolve(file),
  ]);

  const signData = (await signRes.json()) as {
    error?: string;
    mode?: 'signed' | 'unsigned';
    cloudName?: string;
    apiKey?: string;
    timestamp?: number;
    signature?: string;
    uploadPreset?: string;
    folder?: string;
    resourceType?: string;
  };

  if (!signRes.ok || !signData.cloudName) {
    throw new Error(
      signData.error?.toLowerCase().includes('cloudinary')
        ? 'Media upload service is currently unavailable.'
        : signData.error || 'Media upload service is currently unavailable.'
    );
  }

  const formData = new FormData();
  formData.append('file', payloadBlob, file.name);
  formData.append('folder', signData.folder || options.folder);

  if (signData.mode === 'signed' && signData.apiKey && signData.signature && signData.timestamp) {
    formData.append('api_key', signData.apiKey);
    formData.append('timestamp', String(signData.timestamp));
    formData.append('signature', signData.signature);
  } else if (signData.uploadPreset) {
    formData.append('upload_preset', signData.uploadPreset);
  } else {
    throw new Error('Media upload configuration is incomplete.');
  }

  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(signData.cloudName)}/${encodeURIComponent(signData.resourceType || resourceType)}/upload`;

  return new Promise<CloudinaryUploadResult>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', endpoint);

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && options.onProgress) {
        const pct = Math.min(99, Math.round((evt.loaded / evt.total) * 100));
        options.onProgress(pct);
      }
    };

    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText || '{}') as {
          secure_url?: string;
          public_id?: string;
          resource_type?: string;
          bytes?: number;
          error?: { message?: string };
        };
        if (xhr.status >= 200 && xhr.status < 300 && parsed.secure_url) {
          options.onProgress?.(100);
          const optimizedUrl =
            resourceType === 'video' || parsed.resource_type === 'video'
              ? optimizeMediaDeliveryUrl(parsed.secure_url, 'video')
              : resourceType === 'image' || parsed.resource_type === 'image'
                ? optimizeMediaDeliveryUrl(parsed.secure_url, 'image')
                : parsed.secure_url;
          resolve({
            secureUrl: optimizedUrl,
            publicId: parsed.public_id || '',
            resourceType: parsed.resource_type || resourceType,
            bytes: Number(parsed.bytes || file.size),
          });
        } else {
          reject(
            new Error(
              parsed.error?.message || `Media upload failed (${xhr.status}).`
            )
          );
        }
      } catch {
        reject(new Error('Unexpected response while uploading media.'));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network error while uploading media. Please try again.'));
    };

    xhr.send(formData);
  });
}
