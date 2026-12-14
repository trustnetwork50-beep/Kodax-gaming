import React, { useCallback, useEffect, useRef, useState } from 'react';
import { collection, onSnapshot, orderBy, query } from 'firebase/firestore';
import { Film, Maximize2, Pause, Play, Volume2, VolumeX, X } from 'lucide-react';
import { db } from '../firebase';
import { optimizeMediaDeliveryUrl } from '../utils/cloudinary';

interface FeedVideoPlayerProps {
  postId: string;
  mediaUrl?: string;
  mediaChunkCount?: number;
  className?: string;
}

function formatVideoTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function FeedVideoPlayer({
  postId,
  mediaUrl,
  mediaChunkCount = 0,
  className = 'w-full h-full object-cover',
}: FeedVideoPlayerProps) {
  const optimizedInitial = mediaUrl ? optimizeMediaDeliveryUrl(mediaUrl, 'video') : '';
  const [resolvedSrc, setResolvedSrc] = useState<string>(optimizedInitial);
  const [loadingChunks, setLoadingChunks] = useState<boolean>(
    !mediaUrl && mediaChunkCount > 0
  );

  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [fullscreenOpen, setFullscreenOpen] = useState(false);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleAutoHide = useCallback(
    (playing: boolean) => {
      clearHideTimer();
      if (!playing) {
        setControlsVisible(true);
        return;
      }
      hideTimerRef.current = window.setTimeout(() => {
        setControlsVisible(false);
      }, 2200);
    },
    [clearHideTimer]
  );

  useEffect(() => {
    if (mediaUrl) {
      setResolvedSrc(optimizeMediaDeliveryUrl(mediaUrl, 'video'));
      setLoadingChunks(false);
      return;
    }
    if (!mediaChunkCount || mediaChunkCount <= 0) {
      setResolvedSrc('');
      setLoadingChunks(false);
      return;
    }

    let objectUrlToRevoke: string | null = null;
    setLoadingChunks(true);

    const chunksQuery = query(
      collection(db, 'posts', postId, 'mediaChunks'),
      orderBy('index', 'asc')
    );

    const unsub = onSnapshot(
      chunksQuery,
      async (snap) => {
        if (snap.size < mediaChunkCount) return;

        try {
          const ordered = snap.docs
            .map((d) => ({
              index: Number(d.data().index ?? 0),
              data: String(d.data().data || ''),
            }))
            .sort((a, b) => a.index - b.index);

          const fullDataUrl = ordered.map((c) => c.data).join('');
          const res = await fetch(fullDataUrl);
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          objectUrlToRevoke = url;
          setResolvedSrc(url);
        } catch {
          const ordered = snap.docs
            .map((d) => ({
              index: Number(d.data().index ?? 0),
              data: String(d.data().data || ''),
            }))
            .sort((a, b) => a.index - b.index);
          setResolvedSrc(ordered.map((c) => c.data).join(''));
        } finally {
          setLoadingChunks(false);
        }
      },
      () => {
        setLoadingChunks(false);
      }
    );

    return () => {
      unsub();
      if (objectUrlToRevoke) {
        URL.revokeObjectURL(objectUrlToRevoke);
      }
    };
  }, [postId, mediaUrl, mediaChunkCount]);

  // Auto-play muted when in viewport, pause when scrolled off
  useEffect(() => {
    const el = containerRef.current;
    const vid = videoRef.current;
    if (!el || !vid || !resolvedSrc) return;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!videoRef.current) return;
          if (entry.isIntersecting && entry.intersectionRatio >= 0.55) {
            void videoRef.current.play().catch(() => {});
          } else {
            videoRef.current.pause();
          }
        });
      },
      { threshold: [0.2, 0.55, 0.85] }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [resolvedSrc]);

  useEffect(() => {
    return () => clearHideTimer();
  }, [clearHideTimer]);

  const handleVideoSurfaceTap = () => {
    if (!controlsVisible) {
      setControlsVisible(true);
      scheduleAutoHide(isPlaying);
      return;
    }
    if (isPlaying) {
      clearHideTimer();
      setControlsVisible(false);
    } else {
      const vid = videoRef.current;
      if (vid) {
        void vid.play().catch(() => {});
      }
    }
  };

  const handleTogglePlayPause = (e: React.MouseEvent) => {
    e.stopPropagation();
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      void vid.play().catch(() => {});
      setControlsVisible(true);
      scheduleAutoHide(true);
    } else {
      vid.pause();
      clearHideTimer();
      setControlsVisible(true);
    }
  };

  const handleToggleMute = (e: React.MouseEvent) => {
    e.stopPropagation();
    const vid = videoRef.current;
    if (!vid) return;
    const nextMuted = !isMuted;
    vid.muted = nextMuted;
    setIsMuted(nextMuted);
    if (!nextMuted && vid.paused) {
      void vid.play().catch(() => {});
    }
    setControlsVisible(true);
    scheduleAutoHide(!vid.paused);
  };

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const vid = videoRef.current;
    if (!vid || !duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    vid.currentTime = ratio * duration;
    setCurrentTime(vid.currentTime);
    setControlsVisible(true);
    scheduleAutoHide(!vid.paused);
  };

  if (loadingChunks || !resolvedSrc) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-[#0A0A0C] text-zinc-400 gap-2">
        <Film className="w-7 h-7 animate-pulse" />
        <span className="text-xs font-medium">
          {loadingChunks ? 'Loading clip...' : 'Video unavailable'}
        </span>
      </div>
    );
  }

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const overlayShown = controlsVisible || !isPlaying;

  return (
    <>
      <div
        ref={containerRef}
        onClick={handleVideoSurfaceTap}
        className="relative w-full h-full bg-black overflow-hidden cursor-pointer select-none"
      >
        <video
          ref={videoRef}
          src={resolvedSrc}
          muted={isMuted}
          loop
          playsInline
          preload="metadata"
          onPlay={() => {
            setIsPlaying(true);
            scheduleAutoHide(true);
          }}
          onPause={() => {
            setIsPlaying(false);
            clearHideTimer();
            setControlsVisible(true);
          }}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
          className={className}
        />

        {/* Overlay Controls: Auto-hide cleanly while playing, reappear on touch/tap */}
        <div
          className={`transition-opacity duration-200 ${
            overlayShown ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/70 via-black/25 to-transparent pointer-events-none" />

          {/* Centered Play/Pause Button */}
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <button
              type="button"
              onClick={handleTogglePlayPause}
              aria-label={isPlaying ? 'Pause video' : 'Play video'}
              className="pointer-events-auto w-14 h-14 rounded-full bg-black/55 backdrop-blur-md border border-white/20 text-white flex items-center justify-center shadow-lg active:scale-95 transition-transform"
            >
              {isPlaying ? (
                <Pause className="w-6 h-6" fill="currentColor" />
              ) : (
                <Play className="w-6 h-6 ml-0.5" fill="currentColor" />
              )}
            </button>
          </div>

          {/* Bottom Time Pill + Mute + Fullscreen */}
          <div className="absolute inset-x-3 bottom-3.5 flex items-center justify-between gap-2 z-10">
            <div className="px-2.5 py-1 rounded-full bg-black/55 backdrop-blur-md border border-white/15 text-[11px] font-semibold text-white/95 font-mono-nums pointer-events-none">
              {formatVideoTime(currentTime)}
              {duration > 0 ? ` / ${formatVideoTime(duration)}` : ''}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleToggleMute}
                aria-label={isMuted ? 'Unmute video' : 'Mute video'}
                className="w-9 h-9 rounded-full bg-black/55 backdrop-blur-md border border-white/15 text-white flex items-center justify-center hover:bg-black/80 transition-colors"
              >
                {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  videoRef.current?.pause();
                  setFullscreenOpen(true);
                }}
                aria-label="Expand video"
                className="w-9 h-9 rounded-full bg-black/55 backdrop-blur-md border border-white/15 text-white flex items-center justify-center hover:bg-black/80 transition-colors"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Interactive Scrubber Bar */}
          <div
            onClick={handleSeek}
            role="slider"
            aria-label="Video progress"
            aria-valuenow={Math.round(progressPct)}
            aria-valuemin={0}
            aria-valuemax={100}
            className="absolute inset-x-0 bottom-0 h-3.5 flex items-end cursor-pointer z-20"
          >
            <div className="w-full h-[3px] bg-white/25 overflow-hidden">
              <div
                className="h-full bg-white transition-[width] duration-75"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Fullscreen Video Modal */}
      {fullscreenOpen && (
        <div
          onClick={() => setFullscreenOpen(false)}
          className="fixed inset-0 z-50 bg-black flex items-center justify-center p-2 sm:p-6"
        >
          <button
            type="button"
            onClick={() => setFullscreenOpen(false)}
            aria-label="Close fullscreen video"
            className="absolute top-4 right-4 z-10 w-11 h-11 rounded-full bg-white/15 backdrop-blur-md text-white flex items-center justify-center hover:bg-white/25"
          >
            <X className="w-5 h-5" />
          </button>
          <video
            src={resolvedSrc}
            autoPlay
            controls
            playsInline
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-full rounded-xl"
          />
        </div>
      )}
    </>
  );
}
