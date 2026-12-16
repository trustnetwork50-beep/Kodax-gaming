import { auth } from '../firebase';
import { apiUrl, hasPublicApiBackend } from './api';

export type CloudinaryFolder = 'kodax/posts' | 'kodax/profiles' | 'kodax/chats';
export type CloudinaryResourceType = 'image' | 'video' | 'auto';

export interface CloudinaryUploadResult {
  secureUrl: string;
  publicId: string;
  resourceType: string;
  bytes: number;
  mimeType?: string;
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
  authProxyBlocked?: boolean;
}

let cachedStatus: ServerIntegrationStatus | null = null;
let statusPromise: Promise<ServerIntegrationStatus> | null = null;

export function clearIntegrationStatusCache() {
  cachedStatus = null;
  statusPromise = null;
}

export async function getIntegrationStatus(forceRefresh = false): Promise<ServerIntegrationStatus> {
  if (cachedStatus && !forceRefresh) return cachedStatus;
  if (statusPromise && !forceRefresh) return statusPromise;

  statusPromise = fetch(apiUrl('/api/config/status'), {
    headers: { Accept: 'application/json' },
  })
    .then(async (res) => {
      const contentType = res.headers.get('content-type') || '';
      if (!res.ok || !contentType.includes('application/json')) {
        const blockedStatus: ServerIntegrationStatus = {
          cloudinary: { configured: false, cloudName: '', signed: false, hasPreset: false },
          zegocloud: { configured: false, appId: null },
          authProxyBlocked: true,
        };
        return blockedStatus;
      }
      const data = (await res.json()) as ServerIntegrationStatus;
      cachedStatus = data;
      return data;
    })
    .catch(() => ({
      cloudinary: { configured: false, cloudName: '', signed: false, hasPreset: false },
      zegocloud: { configured: false, appId: null },
      authProxyBlocked: !hasPublicApiBackend(),
    }))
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

async function maybeOptimizeImage(
  file: File,
  maxDimension = 1280
): Promise<{ blob: Blob; filename: string }> {
  const defaultResult = { blob: file, filename: file.name || 'image.jpg' };
  if (
    !file.type.startsWith('image/') ||
    file.type === 'image/gif' ||
    file.type === 'image/svg+xml' ||
    file.size <= 300 * 1024
  ) {
    return defaultResult;
  }

  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = async () => {
      try {
        if (typeof img.decode === 'function') {
          await img.decode().catch(() => {});
        }
        const natW = img.naturalWidth || img.width;
        const natH = img.naturalHeight || img.height;
        if (!natW || !natH) {
          resolve(defaultResult);
          return;
        }
        const scale = Math.min(1, maxDimension / Math.max(natW, natH));
        const width = Math.max(1, Math.round(natW * scale));
        const height = Math.max(1, Math.round(natH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(defaultResult);
          return;
        }

        const isPng = file.type === 'image/png';
        const targetMime = isPng ? 'image/png' : 'image/jpeg';
        if (!isPng) {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, width, height);
        }
        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob(
          (blob) => {
            if (blob && blob.size > 1024 && blob.size < file.size) {
              const baseName = (file.name || 'photo').replace(/\.[^.]+$/, '') || 'photo';
              const ext = isPng ? 'png' : 'jpg';
              resolve({ blob, filename: `${baseName}.${ext}` });
            } else {
              resolve(defaultResult);
            }
          },
          targetMime,
          isPng ? undefined : 0.88
        );
      } catch {
        resolve(defaultResult);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(defaultResult);
    };
    img.src = objectUrl;
  });
}

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read file data.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read selected file.'));
    reader.readAsDataURL(file);
  });
}

async function encodeImageWithinBudget(
  file: File,
  maxDataUrlChars: number,
  initialMaxDimension: number
): Promise<string> {
  if (file.type === 'image/svg+xml' || file.type === 'image/gif') {
    const direct = await readFileAsDataUrl(file);
    if (direct.length <= maxDataUrlChars) {
      return direct;
    }
  }

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = async () => {
      try {
        if (typeof img.decode === 'function') {
          await img.decode().catch(() => {});
        }
        const natW = img.naturalWidth || img.width;
        const natH = img.naturalHeight || img.height;
        if (!natW || !natH) {
          reject(new Error('Unable to read image dimensions.'));
          return;
        }

        const dimensionSteps = [initialMaxDimension, 960, 720, 540, 380];
        const qualitySteps = [0.84, 0.72, 0.6, 0.48, 0.36];

        for (const maxDim of dimensionSteps) {
          const scale = Math.min(1, maxDim / Math.max(natW, natH));
          const width = Math.max(1, Math.round(natW * scale));
          const height = Math.max(1, Math.round(natH * scale));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;

          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);

          for (const quality of qualitySteps) {
            const candidate = canvas.toDataURL('image/jpeg', quality);
            if (candidate.length <= maxDataUrlChars) {
              resolve(candidate);
              return;
            }
          }
        }

        reject(new Error('Image is too large. Please pick a smaller photo.'));
      } catch (err) {
        reject(err instanceof Error ? err : new Error('Failed to process image.'));
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Unable to load selected photo.'));
    };

    img.src = objectUrl;
  });
}

function uploadBlobToCloudinaryXhr(
  endpoint: string,
  formData: FormData,
  resourceType: CloudinaryResourceType,
  fallbackSize: number,
  onProgress?: (percent: number) => void
): Promise<CloudinaryUploadResult> {
  return new Promise<CloudinaryUploadResult>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', endpoint);

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && onProgress) {
        const pct = Math.min(99, Math.round((evt.loaded / evt.total) * 100));
        onProgress(pct);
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
          onProgress?.(100);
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
            bytes: Number(parsed.bytes || fallbackSize),
          });
        } else {
          reject(
            new Error(parsed.error?.message || `Media upload failed (${xhr.status}).`)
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

/**
 * Fast direct media upload using server-authorized signature when available,
 * with automatic on-device optimization fallback for standalone APK installs.
 */
export async function uploadToCloudinary(
  file: File,
  options: {
    folder: CloudinaryFolder;
    resourceType?: CloudinaryResourceType;
    maxDataUrlLength?: number;
    onProgress?: (percent: number) => void;
  }
): Promise<CloudinaryUploadResult> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in before uploading media.');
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
  const maxDim = options.folder === 'kodax/profiles' ? 1280 : 1440;

  interface CloudinarySignPayload {
    error?: string;
    mode?: 'signed' | 'unsigned';
    cloudName?: string;
    apiKey?: string;
    timestamp?: number;
    signature?: string;
    uploadPreset?: string;
    folder?: string;
    resourceType?: string;
  }

  let signData: CloudinarySignPayload | null = null;
  let optimizedPayload: { blob: Blob; filename: string } | null = null;

  if (hasPublicApiBackend()) {
    try {
      const [signRes, payload] = await Promise.all([
        fetch(apiUrl('/api/cloudinary/sign'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            folder: options.folder,
            resourceType,
          }),
        }),
        resourceType === 'image'
          ? maybeOptimizeImage(file, maxDim)
          : Promise.resolve({ blob: file, filename: file.name || 'media' }),
      ]);
      optimizedPayload = payload;

      const contentType = signRes.headers.get('content-type') || '';
      if (signRes.ok && contentType.includes('application/json')) {
        const parsed = (await signRes.json()) as CloudinarySignPayload;
        if (parsed.cloudName) {
          signData = parsed;
        }
      }
    } catch {
      // Fall back cleanly below when running inside standalone APK without public server
    }
  }

  // Optional client-configured unsigned Cloudinary preset
  if (!signData) {
    const envCloud = (import.meta.env.VITE_CLOUDINARY_CLOUD_NAME || '').trim();
    const envPreset = (import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET || '').trim();
    if (envCloud && envPreset) {
      signData = {
        mode: 'unsigned',
        cloudName: envCloud,
        uploadPreset: envPreset,
        folder: options.folder,
        resourceType,
      };
      if (!optimizedPayload) {
        optimizedPayload =
          resourceType === 'image'
            ? await maybeOptimizeImage(file, maxDim)
            : { blob: file, filename: file.name || 'media' };
      }
    }
  }

  if (signData && signData.cloudName && optimizedPayload) {
    const formData = new FormData();
    formData.append('file', optimizedPayload.blob, optimizedPayload.filename);
    formData.append('folder', signData.folder || options.folder);

    if (signData.mode === 'signed' && signData.apiKey && signData.signature && signData.timestamp) {
      formData.append('api_key', signData.apiKey);
      formData.append('timestamp', String(signData.timestamp));
      formData.append('signature', signData.signature);
    } else if (signData.uploadPreset) {
      formData.append('upload_preset', signData.uploadPreset);
    }

    if (formData.has('signature') || formData.has('upload_preset')) {
      const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(signData.cloudName)}/${encodeURIComponent(signData.resourceType || resourceType)}/upload`;
      return uploadBlobToCloudinaryXhr(
        endpoint,
        formData,
        resourceType,
        file.size,
        options.onProgress
      );
    }
  }

  // Standalone APK fallback when Cloudinary signing server isn't reachable:
  if (resourceType === 'image') {
    const budget =
      options.maxDataUrlLength || (options.folder === 'kodax/posts' ? 720000 : 180000);
    const initialDim = budget <= 200000 ? 720 : 1280;
    const dataUrl = await encodeImageWithinBudget(file, budget, initialDim);
    options.onProgress?.(100);
    return {
      secureUrl: dataUrl,
      publicId: '',
      resourceType: 'image',
      bytes: dataUrl.length,
    };
  }

  if (resourceType === 'video' && options.folder === 'kodax/posts') {
    if (file.size > 5 * 1024 * 1024) {
      throw new Error(
        'Video uploads over 5 MB require a public backend URL configured in Admin Settings or a direct MP4 link.'
      );
    }
    const dataUrl = await readFileAsDataUrl(file);
    options.onProgress?.(100);
    return {
      secureUrl: dataUrl,
      publicId: '',
      resourceType: 'video',
      bytes: file.size,
      mimeType: file.type || 'video/mp4',
    };
  }

  throw new Error(
    'Media upload server is unavailable in this APK. Configure your public server URL in Admin Oversight.'
  );
}
