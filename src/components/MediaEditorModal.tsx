import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Crop,
  Pause,
  Play,
  RotateCw,
  Scissors,
  X,
  ZoomIn,
} from 'lucide-react';
import { motion } from 'motion/react';

type AspectPreset = 'free' | '1:1' | '4:5' | '16:9';

interface MediaEditorModalProps {
  mode: 'image' | 'video';
  sourceUrl: string;
  fileName?: string;
  initialTrimStart?: number;
  initialTrimEnd?: number;
  onClose: () => void;
  onApplyImage?: (result: { file: File; previewUrl: string }) => void;
  onApplyVideoTrim?: (result: {
    startTime: number;
    endTime: number;
    duration: number;
  }) => void;
}

function formatTrimSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00.0';
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  const whole = Math.floor(rem);
  const tenths = Math.floor((rem - whole) * 10);
  return `${mins}:${String(whole).padStart(2, '0')}.${tenths}`;
}

export function MediaEditorModal({
  mode,
  sourceUrl,
  fileName = 'kodax-media',
  initialTrimStart = 0,
  initialTrimEnd = 0,
  onClose,
  onApplyImage,
  onApplyVideoTrim,
}: MediaEditorModalProps) {
  // Image crop state
  const [aspect, setAspect] = useState<AspectPreset>('1:1');
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [naturalSize, setNaturalSize] = useState({ w: 1, h: 1 });
  const [exportingImage, setExportingImage] = useState(false);
  const [cropError, setCropError] = useState<string | null>(null);
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ active: false, startX: 0, startY: 0, origX: 0, origY: 0 });
  const frameRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  // Video trim state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoDuration, setVideoDuration] = useState(0);
  const [trimStart, setTrimStart] = useState(initialTrimStart);
  const [trimEnd, setTrimEnd] = useState(initialTrimEnd);
  const [currentTime, setCurrentTime] = useState(initialTrimStart);
  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(() => {
    setZoom(1);
    setRotation(0);
    setPan({ x: 0, y: 0 });
    setCropError(null);
  }, [sourceUrl, mode]);

  const effectiveNatural =
    rotation % 180 === 0
      ? naturalSize
      : { w: naturalSize.h, h: naturalSize.w };

  const targetRatio = (() => {
    if (aspect === '1:1') return 1;
    if (aspect === '4:5') return 4 / 5;
    if (aspect === '16:9') return 16 / 9;
    return Math.min(1.8, Math.max(0.6, effectiveNatural.w / effectiveNatural.h));
  })();

  const handleImagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
  };

  const handleImagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    const limit = 160 * zoom;
    setPan({
      x: Math.max(-limit, Math.min(limit, dragRef.current.origX + dx)),
      y: Math.max(-limit, Math.min(limit, dragRef.current.origY + dy)),
    });
  };

  const handleImagePointerUp = () => {
    dragRef.current.active = false;
  };

  const handleApplyCrop = async () => {
    if (!imgRef.current || !frameRef.current || !onApplyImage) return;
    setCropError(null);
    setExportingImage(true);

    try {
      const img = imgRef.current;
      const frameRect = frameRef.current.getBoundingClientRect();
      const fw = Math.max(1, frameRect.width);
      const fh = Math.max(1, frameRect.height);

      // Build rotated offscreen source canvas first so coordinates stay exact
      const rotCanvas = document.createElement('canvas');
      const rad = (rotation * Math.PI) / 180;
      const rotW = rotation % 180 === 0 ? img.naturalWidth : img.naturalHeight;
      const rotH = rotation % 180 === 0 ? img.naturalHeight : img.naturalWidth;
      rotCanvas.width = rotW;
      rotCanvas.height = rotH;
      const rCtx = rotCanvas.getContext('2d');
      if (!rCtx) throw new Error('Canvas unavailable');

      rCtx.translate(rotW / 2, rotH / 2);
      rCtx.rotate(rad);
      rCtx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);

      // Scale factor used to cover frame at zoom = 1
      const coverScale = Math.max(fw / rotW, fh / rotH) * zoom;
      const drawnW = rotW * coverScale;
      const drawnH = rotH * coverScale;

      const frameLeftInDrawn = (drawnW - fw) / 2 - pan.x;
      const frameTopInDrawn = (drawnH - fh) / 2 - pan.y;

      const sx = Math.max(0, Math.min(rotW - 1, frameLeftInDrawn / coverScale));
      const sy = Math.max(0, Math.min(rotH - 1, frameTopInDrawn / coverScale));
      const sw = Math.max(1, Math.min(rotW - sx, fw / coverScale));
      const sh = Math.max(1, Math.min(rotH - sy, fh / coverScale));

      const maxOut = 1280;
      const outScale = Math.min(1, maxOut / Math.max(sw, sh));
      const outW = Math.max(1, Math.round(sw * outScale));
      const outH = Math.max(1, Math.round(sh * outScale));

      const outCanvas = document.createElement('canvas');
      outCanvas.width = outW;
      outCanvas.height = outH;
      const oCtx = outCanvas.getContext('2d');
      if (!oCtx) throw new Error('Canvas unavailable');

      oCtx.fillStyle = '#FFFFFF';
      oCtx.fillRect(0, 0, outW, outH);
      oCtx.drawImage(rotCanvas, sx, sy, sw, sh, 0, 0, outW, outH);

      const blob = await new Promise<Blob | null>((resolve) =>
        outCanvas.toBlob(resolve, 'image/jpeg', 0.9)
      );
      if (!blob) {
        throw new Error('Could not export cropped photo.');
      }

      const cleanBase = fileName.replace(/\.[^.]+$/, '') || 'photo';
      const croppedFile = new File([blob], `${cleanBase}-crop.jpg`, {
        type: 'image/jpeg',
      });
      const previewUrl = URL.createObjectURL(blob);
      onApplyImage({ file: croppedFile, previewUrl });
    } catch {
      setCropError('Unable to crop this image URL directly. Try choosing a file from your device.');
    } finally {
      setExportingImage(false);
    }
  };

  // Video trim handlers
  const handleTogglePlay = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      if (vid.currentTime < trimStart || vid.currentTime >= trimEnd) {
        vid.currentTime = trimStart;
      }
      void vid.play().catch(() => {});
    } else {
      vid.pause();
    }
  };

  const handleStartChange = (nextVal: number) => {
    const maxStart = Math.max(0, trimEnd - 1);
    const clamped = Math.max(0, Math.min(maxStart, Number(nextVal.toFixed(1))));
    setTrimStart(clamped);
    if (videoRef.current) {
      videoRef.current.currentTime = clamped;
      setCurrentTime(clamped);
    }
  };

  const handleEndChange = (nextVal: number) => {
    const minEnd = Math.min(videoDuration, trimStart + 1);
    const clamped = Math.min(videoDuration, Math.max(minEnd, Number(nextVal.toFixed(1))));
    setTrimEnd(clamped);
    if (videoRef.current && videoRef.current.currentTime > clamped) {
      videoRef.current.currentTime = trimStart;
      setCurrentTime(trimStart);
    }
  };

  const applyPresetClip = (seconds: number) => {
    if (!videoDuration) return;
    const end = Math.min(videoDuration, seconds);
    setTrimStart(0);
    setTrimEnd(Number(end.toFixed(1)));
    if (videoRef.current) {
      videoRef.current.currentTime = 0;
      setCurrentTime(0);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[60] bg-[#0A0A0C] text-white flex flex-col w-full h-dvh overflow-hidden"
    >
      {/* Top Bar */}
      <div className="h-14 px-4 border-b border-white/10 flex items-center justify-between gap-3 shrink-0">
        <button
          type="button"
          onClick={onClose}
          aria-label="Cancel edit"
          className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-full hover:bg-white/10 text-white"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-2">
          {mode === 'image' ? <Crop className="w-4 h-4" /> : <Scissors className="w-4 h-4" />}
          <h2 className="font-display text-base font-bold">
            {mode === 'image' ? 'Crop Photo' : 'Trim Video'}
          </h2>
        </div>

        <button
          type="button"
          disabled={exportingImage || (mode === 'video' && videoDuration <= 0)}
          onClick={() => {
            if (mode === 'image') {
              void handleApplyCrop();
            } else {
              onApplyVideoTrim?.({
                startTime: trimStart,
                endTime: trimEnd || videoDuration,
                duration: videoDuration,
              });
            }
          }}
          className="min-h-[38px] px-4 rounded-full bg-white text-[#0A0A0C] text-sm font-bold flex items-center gap-1.5 hover:bg-zinc-200 disabled:opacity-45 transition-colors"
        >
          <Check className="w-4 h-4" />
          <span>{exportingImage ? 'Applying...' : 'Done'}</span>
        </button>
      </div>

      {/* Main Stage */}
      {mode === 'image' ? (
        <div className="flex-1 flex flex-col justify-between p-4 overflow-y-auto">
          <div className="flex-1 flex items-center justify-center py-2">
            <div
              ref={frameRef}
              onPointerDown={handleImagePointerDown}
              onPointerMove={handleImagePointerMove}
              onPointerUp={handleImagePointerUp}
              onPointerCancel={handleImagePointerUp}
              style={{
                aspectRatio: `${targetRatio}`,
                maxHeight: '52dvh',
                width: targetRatio >= 1 ? 'min(88vw, 380px)' : 'auto',
                height: targetRatio < 1 ? 'min(52dvh, 420px)' : 'auto',
              }}
              className="relative overflow-hidden rounded-2xl border-2 border-white/80 bg-zinc-950 touch-none cursor-grab active:cursor-grabbing select-none shadow-2xl"
            >
              <img
                ref={imgRef}
                src={sourceUrl}
                alt="Crop preview"
                crossOrigin="anonymous"
                onLoad={(e) => {
                  setNaturalSize({
                    w: e.currentTarget.naturalWidth || 1,
                    h: e.currentTarget.naturalHeight || 1,
                  });
                }}
                style={{
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg)`,
                }}
                draggable={false}
                className="w-full h-full object-cover pointer-events-none select-none transition-transform duration-75"
              />

              {/* Rule of Thirds Grid */}
              <div className="absolute inset-0 pointer-events-none grid grid-cols-3 grid-rows-3">
                {Array.from({ length: 9 }).map((_, idx) => (
                  <div key={idx} className="border border-white/15" />
                ))}
              </div>
            </div>
          </div>

          {cropError && (
            <p className="text-xs text-red-400 text-center mb-2">{cropError}</p>
          )}

          {/* Crop Controls */}
          <div className="max-w-md w-full mx-auto space-y-4 pb-[env(safe-area-inset-bottom)]">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 flex-1">
                <ZoomIn className="w-4 h-4 text-zinc-400 shrink-0" />
                <input
                  type="range"
                  min={1}
                  max={3}
                  step={0.05}
                  value={zoom}
                  onChange={(e) => setZoom(Number(e.target.value))}
                  aria-label="Zoom"
                  className="w-full accent-white"
                />
              </div>

              <button
                type="button"
                onClick={() => {
                  setRotation((r) => (r + 90) % 360);
                  setPan({ x: 0, y: 0 });
                }}
                className="min-h-[40px] px-3.5 rounded-full bg-white/10 hover:bg-white/20 text-xs font-semibold flex items-center gap-1.5 shrink-0"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>Rotate</span>
              </button>
            </div>

            <div className="grid grid-cols-4 gap-1.5 p-1 bg-white/10 rounded-2xl">
              {(
                [
                  { id: '1:1', label: '1:1' },
                  { id: '4:5', label: '4:5' },
                  { id: '16:9', label: '16:9' },
                  { id: 'free', label: 'Original' },
                ] as { id: AspectPreset; label: string }[]
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setAspect(preset.id);
                    setPan({ x: 0, y: 0 });
                  }}
                  className={`min-h-[38px] rounded-xl text-xs font-bold transition-colors ${
                    aspect === preset.id
                      ? 'bg-white text-[#0A0A0C]'
                      : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col justify-between p-4 overflow-y-auto">
          <div className="flex-1 flex items-center justify-center py-2">
            <div className="relative w-full max-w-md max-h-[48dvh] rounded-2xl overflow-hidden bg-black border border-white/15">
              <video
                ref={videoRef}
                src={sourceUrl}
                playsInline
                preload="metadata"
                onClick={handleTogglePlay}
                onLoadedMetadata={(e) => {
                  const dur = e.currentTarget.duration || 0;
                  setVideoDuration(dur);
                  const safeStart = Math.min(initialTrimStart || 0, Math.max(0, dur - 1));
                  const safeEnd =
                    initialTrimEnd > safeStart && initialTrimEnd <= dur
                      ? initialTrimEnd
                      : dur;
                  setTrimStart(Number(safeStart.toFixed(1)));
                  setTrimEnd(Number(safeEnd.toFixed(1)));
                  e.currentTarget.currentTime = safeStart;
                  setCurrentTime(safeStart);
                }}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onTimeUpdate={(e) => {
                  const vid = e.currentTarget;
                  if (trimEnd > 0 && vid.currentTime >= trimEnd) {
                    vid.currentTime = trimStart;
                  }
                  setCurrentTime(vid.currentTime);
                }}
                className="w-full max-h-[48dvh] object-contain"
              />
              <button
                type="button"
                onClick={handleTogglePlay}
                aria-label={isPlaying ? 'Pause preview' : 'Play trimmed preview'}
                className="absolute bottom-3 left-3 w-11 h-11 rounded-full bg-black/70 border border-white/20 text-white flex items-center justify-center"
              >
                {isPlaying ? (
                  <Pause className="w-5 h-5" fill="currentColor" />
                ) : (
                  <Play className="w-5 h-5 ml-0.5" fill="currentColor" />
                )}
              </button>
              <div className="absolute bottom-3 right-3 px-3 py-1.5 rounded-full bg-black/70 border border-white/15 text-xs font-bold font-mono-nums">
                {formatTrimSeconds(Math.max(0, (trimEnd || videoDuration) - trimStart))} clip
              </div>
            </div>
          </div>

          <div className="max-w-md w-full mx-auto space-y-4 pb-[env(safe-area-inset-bottom)]">
            {/* Visual Trim Timeline */}
            {videoDuration > 0 && (
              <div className="space-y-3 bg-white/5 border border-white/10 rounded-2xl p-4">
                <div className="relative h-3 rounded-full bg-white/15 overflow-hidden">
                  <div
                    className="absolute top-0 bottom-0 bg-[#4F5DFF]"
                    style={{
                      left: `${(trimStart / videoDuration) * 100}%`,
                      width: `${Math.max(2, ((trimEnd - trimStart) / videoDuration) * 100)}%`,
                    }}
                  />
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-white"
                    style={{
                      left: `${Math.min(100, (currentTime / videoDuration) * 100)}%`,
                    }}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <label className="space-y-1.5">
                    <div className="flex items-center justify-between text-zinc-300 font-semibold">
                      <span>Start</span>
                      <span className="font-mono-nums text-white">
                        {formatTrimSeconds(trimStart)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(0, Number((trimEnd - 1).toFixed(1)))}
                      step={0.1}
                      value={trimStart}
                      onChange={(e) => handleStartChange(Number(e.target.value))}
                      className="w-full accent-[#4F5DFF]"
                    />
                  </label>

                  <label className="space-y-1.5">
                    <div className="flex items-center justify-between text-zinc-300 font-semibold">
                      <span>End</span>
                      <span className="font-mono-nums text-white">
                        {formatTrimSeconds(trimEnd)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={Math.min(videoDuration, Number((trimStart + 1).toFixed(1)))}
                      max={Number(videoDuration.toFixed(1))}
                      step={0.1}
                      value={trimEnd}
                      onChange={(e) => handleEndChange(Number(e.target.value))}
                      className="w-full accent-[#4F5DFF]"
                    />
                  </label>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => applyPresetClip(videoDuration)}
                    className="flex-1 min-h-[34px] rounded-full bg-white/10 hover:bg-white/20 text-xs font-semibold"
                  >
                    Full
                  </button>
                  {videoDuration > 15 && (
                    <button
                      type="button"
                      onClick={() => applyPresetClip(15)}
                      className="flex-1 min-h-[34px] rounded-full bg-white/10 hover:bg-white/20 text-xs font-semibold"
                    >
                      15s
                    </button>
                  )}
                  {videoDuration > 30 && (
                    <button
                      type="button"
                      onClick={() => applyPresetClip(30)}
                      className="flex-1 min-h-[34px] rounded-full bg-white/10 hover:bg-white/20 text-xs font-semibold"
                    >
                      30s
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </motion.div>
  );
}
