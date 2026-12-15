import { Capacitor, PluginListenerHandle, registerPlugin } from '@capacitor/core';

interface KodaxScreenSharePlugin {
  startScreenShare(): Promise<{ width: number; height: number }>;
  stopScreenShare(): Promise<void>;
  addListener(
    eventName: 'screenFrame',
    listenerFunc: (data: { dataUrl: string; width: number; height: number }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'screenStopped',
    listenerFunc: () => void
  ): Promise<PluginListenerHandle>;
}

const KodaxScreenShare = registerPlugin<KodaxScreenSharePlugin>('KodaxScreenShare');

export function isNativeAndroidScreenShareSupported(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export interface NativeScreenShareSession {
  stream: MediaStream;
  stop: () => Promise<void>;
}

export async function startNativeScreenShareSession(options: {
  includeAudio: boolean;
  onEnded?: () => void;
}): Promise<NativeScreenShareSession> {
  const { width, height } = await KodaxScreenShare.startScreenShare();

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(360, width || 720);
  canvas.height = Math.max(640, height || 1280);
  const ctx = canvas.getContext('2d');

  if (ctx) {
    ctx.fillStyle = '#0A0A0C';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  let decoding = false;
  let stopped = false;

  const frameListener = await KodaxScreenShare.addListener('screenFrame', (frame) => {
    if (stopped || decoding || !ctx || !frame?.dataUrl) return;
    decoding = true;
    const img = new Image();
    img.onload = () => {
      if (!stopped && ctx) {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      }
      decoding = false;
    };
    img.onerror = () => {
      decoding = false;
    };
    img.src = frame.dataUrl;
  });

  const stopListener = await KodaxScreenShare.addListener('screenStopped', () => {
    if (!stopped) {
      options.onEnded?.();
    }
  });

  const canvasStream = canvas.captureStream(15);
  let audioStream: MediaStream | null = null;

  if (options.includeAudio && navigator.mediaDevices?.getUserMedia) {
    try {
      audioStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: false,
      });
      audioStream.getAudioTracks().forEach((track) => {
        canvasStream.addTrack(track);
      });
    } catch {
      // Proceed with video-only screen share if microphone permission was declined
    }
  }

  const stop = async () => {
    if (stopped) return;
    stopped = true;
    try {
      await frameListener.remove();
    } catch {
      // Ignore cleanup error
    }
    try {
      await stopListener.remove();
    } catch {
      // Ignore cleanup error
    }
    canvasStream.getTracks().forEach((t) => t.stop());
    audioStream?.getTracks().forEach((t) => t.stop());
    try {
      await KodaxScreenShare.stopScreenShare();
    } catch {
      // Ignore stop error
    }
  };

  return { stream: canvasStream, stop };
}
