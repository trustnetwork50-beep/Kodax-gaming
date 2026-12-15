import { useEffect, useRef, useState } from 'react';
import { ZegoExpressEngine } from 'zego-express-engine-webrtc';
import {
  Mic,
  MicOff,
  MonitorUp,
  RefreshCw,
  SwitchCamera,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { auth } from '../firebase';
import { StreamSource } from '../types';
import { apiUrl } from '../utils/api';
import {
  isNativeAndroidScreenShareSupported,
  NativeScreenShareSession,
  startNativeScreenShareSession,
} from '../utils/nativeScreenShare';

interface ZegoLiveStageProps {
  roomId: string;
  isHost: boolean;
  userId: string;
  userName: string;
  streamSource?: StreamSource;
  initialMuted?: boolean;
  onStreamSourceChange?: (source: StreamSource) => void;
  onStatusChange?: (status: 'connecting' | 'connected' | 'unavailable', message?: string) => void;
  onViewerCountChange?: (count: number) => void;
  onLeaveRoom?: () => void;
}

export function ZegoLiveStage({
  roomId,
  isHost,
  userId,
  userName,
  streamSource = 'camera',
  initialMuted = false,
  onStreamSourceChange,
  onStatusChange,
  onViewerCountChange,
}: ZegoLiveStageProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const engineRef = useRef<ZegoExpressEngine | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const nativeScreenSessionRef = useRef<NativeScreenShareSession | null>(null);
  const publishedStreamIdRef = useRef<string | null>(null);
  const playingStreamIdRef = useRef<string | null>(null);

  const onStatusChangeRef = useRef(onStatusChange);
  const onViewerCountChangeRef = useRef(onViewerCountChange);
  onStatusChangeRef.current = onStatusChange;
  onViewerCountChangeRef.current = onViewerCountChange;

  const [activeSource, setActiveSource] = useState<StreamSource>(streamSource);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [micMuted, setMicMuted] = useState(initialMuted);
  const [camOff, setCamOff] = useState(false);
  const [audienceMuted, setAudienceMuted] = useState(false);
  const [hasActiveVideo, setHasActiveVideo] = useState(false);
  const [devicePrompt, setDevicePrompt] = useState<string | null>(null);
  const [reconnectTick, setReconnectTick] = useState(0);

  useEffect(() => {
    setActiveSource(streamSource);
  }, [streamSource, roomId]);

  useEffect(() => {
    setMicMuted(initialMuted);
  }, [initialMuted, roomId]);

  useEffect(() => {
    let cancelled = false;

    const cleanupEngine = async () => {
      const zg = engineRef.current;
      const localStream = localStreamRef.current;
      const nativeSession = nativeScreenSessionRef.current;
      const pubId = publishedStreamIdRef.current;
      const playId = playingStreamIdRef.current;

      publishedStreamIdRef.current = null;
      playingStreamIdRef.current = null;
      localStreamRef.current = null;
      nativeScreenSessionRef.current = null;
      engineRef.current = null;

      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }

      if (nativeSession) {
        try {
          await nativeSession.stop();
        } catch {
          // Ignore native screen share cleanup error
        }
      }

      if (zg) {
        try {
          if (pubId) zg.stopPublishingStream(pubId);
        } catch {
          // Ignore teardown error
        }
        try {
          if (playId) zg.stopPlayingStream(playId);
        } catch {
          // Ignore teardown error
        }
        try {
          if (localStream) zg.destroyStream(localStream);
        } catch {
          // Ignore teardown error
        }
        try {
          zg.logoutRoom(roomId);
        } catch {
          // Ignore teardown error
        }
        try {
          zg.destroyEngine();
        } catch {
          // Ignore teardown error
        }
      } else if (localStream) {
        localStream.getTracks().forEach((t) => t.stop());
      }
    };

    const startStage = async () => {
      const user = auth.currentUser;
      if (!user || !roomId) return;

      setDevicePrompt(null);
      setHasActiveVideo(false);
      onStatusChangeRef.current?.('connecting');

      try {
        const idToken = await user.getIdToken();
        const res = await fetch(apiUrl('/api/zego/token'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            roomId,
            role: isHost ? 'host' : 'audience',
          }),
        });

        const data = (await res.json()) as {
          appId?: number;
          token?: string;
          error?: string;
        };

        if (!res.ok || !data.appId || !data.token) {
          throw new Error('Live broadcast service is not ready yet.');
        }

        if (cancelled) return;

        const appId = data.appId;
        const servers = [
          `wss://webliveroom${appId}-api.zegocloud.com/ws`,
          `wss://webliveroom${appId}-api-bak.zegocloud.com/ws`,
        ];

        const zg = new ZegoExpressEngine(appId, servers, { scenario: 2 });
        engineRef.current = zg;

        try {
          zg.setLogConfig({ logLevel: 'disable' });
        } catch {
          // Ignore logger config error
        }

        const attachStreamToVideo = (stream: MediaStream, mutedPlayback: boolean) => {
          const el = videoRef.current;
          if (!el) return;
          el.srcObject = stream;
          el.muted = mutedPlayback;
          void el.play().catch(() => {
            if (!mutedPlayback && videoRef.current) {
              videoRef.current.muted = true;
              setAudienceMuted(true);
              void videoRef.current.play().catch(() => {});
            }
          });
          setHasActiveVideo(stream.getVideoTracks().length > 0);
        };

        zg.on('roomStateUpdate', (_rId, state, errorCode) => {
          if (cancelled) return;
          if (state === 'CONNECTED') {
            onStatusChangeRef.current?.('connected');
          } else if (state === 'CONNECTING') {
            onStatusChangeRef.current?.('connecting');
          } else if (state === 'DISCONNECTED' && errorCode !== 0) {
            onStatusChangeRef.current?.(
              'unavailable',
              'Connection interrupted. Tap Retry to reconnect.'
            );
          }
        });

        zg.on('roomOnlineUserCountUpdate', (_rId, count) => {
          if (!cancelled && typeof count === 'number' && count > 0) {
            onViewerCountChangeRef.current?.(count);
          }
        });

        if (!isHost) {
          zg.on('roomStreamUpdate', async (_rId, updateType, streamList) => {
            if (cancelled) return;
            if (updateType === 'ADD' && streamList.length > 0) {
              const targetStream = streamList[0];
              try {
                if (playingStreamIdRef.current && playingStreamIdRef.current !== targetStream.streamID) {
                  zg.stopPlayingStream(playingStreamIdRef.current);
                }
                const remoteStream = await zg.startPlayingStream(targetStream.streamID);
                if (cancelled) return;
                playingStreamIdRef.current = targetStream.streamID;
                setAudienceMuted(false);
                attachStreamToVideo(remoteStream, false);
                onStatusChangeRef.current?.('connected');
              } catch {
                if (!cancelled) {
                  onStatusChangeRef.current?.('unavailable', 'Unable to load live video stream.');
                }
              }
            } else if (updateType === 'DELETE') {
              const removedIds = new Set(streamList.map((s) => s.streamID));
              if (playingStreamIdRef.current && removedIds.has(playingStreamIdRef.current)) {
                playingStreamIdRef.current = null;
                setHasActiveVideo(false);
                if (videoRef.current) videoRef.current.srcObject = null;
              }
            }
          });
        }

        const loggedIn = await zg.loginRoom(
          roomId,
          data.token,
          { userID: userId, userName: userName || 'Player' },
          { userUpdate: true }
        );

        if (cancelled) {
          await cleanupEngine();
          return;
        }

        if (!loggedIn) {
          throw new Error('Could not join live room.');
        }

        if (isHost) {
          let localStream: MediaStream | null = null;
          let audioOnlyFallback = false;

          if (activeSource === 'screen') {
            if (isNativeAndroidScreenShareSupported()) {
              try {
                const session = await startNativeScreenShareSession({
                  includeAudio: !initialMuted,
                  onEnded: () => {
                    if (!cancelled) {
                      setDevicePrompt('Screen sharing stopped. Tap Retry or switch to camera.');
                      setHasActiveVideo(false);
                    }
                  },
                });
                if (cancelled) {
                  await session.stop();
                  return;
                }
                nativeScreenSessionRef.current = session;
                localStream = await zg.createStream({
                  custom: {
                    source: session.stream,
                    bitrate: 1500,
                    videoOptimizationMode: 'motion',
                  },
                });
              } catch {
                if (nativeScreenSessionRef.current) {
                  await nativeScreenSessionRef.current.stop();
                  nativeScreenSessionRef.current = null;
                }
                if (!cancelled) {
                  setDevicePrompt(
                    'Screen sharing permission was declined or cancelled. Tap Retry Screen Share to allow recording your screen, or switch to camera.'
                  );
                  onStatusChangeRef.current?.('connected');
                }
                return;
              }
            } else {
              try {
                localStream = await zg.createStream({
                  screen: {
                    audio: !initialMuted,
                    videoQuality: 2,
                  },
                });
              } catch {
                try {
                  localStream = await zg.createStream({
                    screen: {
                      audio: false,
                      videoQuality: 2,
                    },
                  });
                } catch {
                  if (!cancelled) {
                    setDevicePrompt(
                      'Screen sharing was cancelled or is unavailable on this browser. Allow screen capture or switch to camera.'
                    );
                    onStatusChangeRef.current?.('connected');
                  }
                  return;
                }
              }
            }
          } else {
            try {
              localStream = await zg.createStream({
                camera: {
                  video: true,
                  audio: true,
                  facingMode: 'user',
                  videoQuality: 3,
                },
              });
            } catch {
              // Try audio-only stream if camera isn't accessible or absent
              try {
                localStream = await zg.createStream({
                  camera: {
                    video: false,
                    audio: true,
                  },
                });
                audioOnlyFallback = true;
              } catch {
                if (!cancelled) {
                  setDevicePrompt(
                    'Allow camera and microphone access in your browser to stream live video.'
                  );
                  onStatusChangeRef.current?.('connected');
                }
                return;
              }
            }
          }

          if (cancelled || !localStream) {
            localStream?.getTracks().forEach((t) => t.stop());
            return;
          }

          localStreamRef.current = localStream;
          setCamOff(audioOnlyFallback);

          const hasAudio = localStream.getAudioTracks().length > 0;
          if (initialMuted && hasAudio) {
            try {
              zg.mutePublishStreamAudio(localStream, true);
            } catch {
              localStream.getAudioTracks().forEach((t) => {
                t.enabled = false;
              });
            }
            setMicMuted(true);
          } else {
            setMicMuted(!hasAudio);
          }

          if (activeSource === 'screen') {
            const screenVideoTrack = localStream.getVideoTracks()[0];
            if (screenVideoTrack) {
              screenVideoTrack.onended = () => {
                if (!cancelled) {
                  setDevicePrompt('Screen sharing stopped. Tap Retry or switch to camera.');
                  setHasActiveVideo(false);
                }
              };
            }
          }

          attachStreamToVideo(localStream, true);

          const publishStreamId = `${roomId}_${userId.slice(0, 12)}_${Date.now()}`;
          const started = zg.startPublishingStream(publishStreamId, localStream);
          if (started) {
            publishedStreamIdRef.current = publishStreamId;
            onStatusChangeRef.current?.('connected');
          } else {
            onStatusChangeRef.current?.(
              'unavailable',
              'Could not start live video broadcast. Tap Retry.'
            );
          }
        } else {
          onStatusChangeRef.current?.('connected');
        }
      } catch (err) {
        if (cancelled) return;
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'Unable to connect to live stream.';
        onStatusChangeRef.current?.('unavailable', msg);
      }
    };

    void startStage();

    return () => {
      cancelled = true;
      void cleanupEngine();
    };
  }, [roomId, isHost, userId, userName, activeSource, reconnectTick]);

  const handleToggleMic = () => {
    const zg = engineRef.current;
    const stream = localStreamRef.current;
    if (!zg || !stream) return;
    const next = !micMuted;
    zg.mutePublishStreamAudio(stream, next);
    setMicMuted(next);
  };

  const handleToggleCam = () => {
    const zg = engineRef.current;
    const stream = localStreamRef.current;
    if (!zg || !stream) return;
    const next = !camOff;
    zg.mutePublishStreamVideo(stream, next);
    setCamOff(next);
    setHasActiveVideo(!next && stream.getVideoTracks().length > 0);
  };

  const handleSwitchCamera = async () => {
    const zg = engineRef.current;
    const stream = localStreamRef.current;
    if (!zg || !stream) return;
    const nextFront = facingMode !== 'user';
    try {
      await zg.useFrontCamera(stream, nextFront);
      setFacingMode(nextFront ? 'user' : 'environment');
    } catch {
      // Fallback: ignore if device only has one camera
    }
  };

  const handleToggleAudienceAudio = () => {
    const el = videoRef.current;
    if (!el) return;
    const next = !audienceMuted;
    el.muted = next;
    setAudienceMuted(next);
    if (!next && el.paused) {
      void el.play().catch(() => {});
    }
  };

  const handleSwitchSource = (next: StreamSource) => {
    setActiveSource(next);
    onStreamSourceChange?.(next);
  };

  return (
    <div className="absolute inset-0 w-full h-full z-10 overflow-hidden bg-transparent">
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={isHost ? true : audienceMuted}
        className={`w-full h-full transition-opacity duration-300 ${
          activeSource === 'screen' ? 'object-contain bg-black' : 'object-cover'
        } ${hasActiveVideo ? 'opacity-100' : 'opacity-0 pointer-events-none'} ${
          isHost && activeSource === 'camera' && facingMode === 'user' ? 'scale-x-[-1]' : ''
        }`}
      />

      {/* Native Kodax Permission / Screen Share Prompt */}
      {isHost && devicePrompt && (
        <div className="absolute inset-0 z-20 flex items-center justify-center p-6 bg-black/55 backdrop-blur-md">
          <div className="max-w-sm w-full rounded-3xl bg-white text-[#0A0A0C] p-6 text-center space-y-4 shadow-2xl">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-[#0A0A0C] text-white flex items-center justify-center">
              {activeSource === 'screen' ? (
                <MonitorUp className="w-6 h-6" />
              ) : (
                <Video className="w-6 h-6" />
              )}
            </div>
            <div className="space-y-1.5">
              <h3 className="font-display text-lg font-bold">
                {activeSource === 'screen' ? 'Screen Share Access' : 'Camera & Mic Access'}
              </h3>
              <p className="text-sm text-zinc-600 leading-relaxed">{devicePrompt}</p>
            </div>
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setReconnectTick((t) => t + 1)}
                className="w-full min-h-[46px] rounded-full bg-[#0A0A0C] text-white text-sm font-bold inline-flex items-center justify-center gap-2 hover:bg-zinc-800 transition-colors"
              >
                <RefreshCw className="w-4 h-4" />
                <span>{activeSource === 'screen' ? 'Retry Screen Share' : 'Enable & Retry'}</span>
              </button>
              {activeSource === 'screen' && (
                <button
                  type="button"
                  onClick={() => handleSwitchSource('camera')}
                  className="w-full min-h-[44px] rounded-full bg-zinc-100 text-[#0A0A0C] text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-zinc-200 transition-colors"
                >
                  <Video className="w-4 h-4" />
                  <span>Use Camera Instead</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Host Broadcast Controls (compact non-overlapping bottom-right stack) */}
      {isHost && !devicePrompt && (
        <div className="absolute right-3 bottom-24 z-30 flex flex-col gap-2">
          <button
            type="button"
            onClick={handleToggleMic}
            aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
            className={`w-10 h-10 rounded-full backdrop-blur-xl border flex items-center justify-center transition-colors ${
              micMuted
                ? 'bg-red-600 border-red-400 text-white'
                : 'bg-black/50 border-white/20 text-white hover:bg-black/75'
            }`}
          >
            {micMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>

          {activeSource === 'camera' && (
            <button
              type="button"
              onClick={handleToggleCam}
              aria-label={camOff ? 'Turn camera on' : 'Turn camera off'}
              className={`w-10 h-10 rounded-full backdrop-blur-xl border flex items-center justify-center transition-colors ${
                camOff
                  ? 'bg-red-600 border-red-400 text-white'
                  : 'bg-black/50 border-white/20 text-white hover:bg-black/75'
              }`}
            >
              {camOff ? <VideoOff className="w-4 h-4" /> : <Video className="w-4 h-4" />}
            </button>
          )}

          {activeSource === 'camera' && (
            <button
              type="button"
              onClick={() => void handleSwitchCamera()}
              aria-label="Switch camera"
              className="w-10 h-10 rounded-full bg-black/50 backdrop-blur-xl border border-white/20 text-white flex items-center justify-center hover:bg-black/75 transition-colors"
            >
              <SwitchCamera className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={() => handleSwitchSource(activeSource === 'screen' ? 'camera' : 'screen')}
            aria-label={activeSource === 'screen' ? 'Switch to camera' : 'Share screen'}
            title={activeSource === 'screen' ? 'Switch to camera' : 'Share screen'}
            className={`w-10 h-10 rounded-full backdrop-blur-xl border flex items-center justify-center transition-colors ${
              activeSource === 'screen'
                ? 'bg-white border-white text-[#0A0A0C]'
                : 'bg-black/50 border-white/20 text-white hover:bg-black/75'
            }`}
          >
            {activeSource === 'screen' ? (
              <Video className="w-4 h-4" />
            ) : (
              <MonitorUp className="w-4 h-4" />
            )}
          </button>
        </div>
      )}

      {/* Audience Audio Pill */}
      {!isHost && hasActiveVideo && audienceMuted && (
        <div className="absolute top-16 left-3 z-30">
          <button
            type="button"
            onClick={handleToggleAudienceAudio}
            className="min-h-[36px] px-3 rounded-full bg-black/60 backdrop-blur-xl border border-white/20 text-white text-xs font-bold inline-flex items-center gap-1.5 hover:bg-black/85 transition-colors"
          >
            <VolumeX className="w-4 h-4" />
            <span>Tap for Sound</span>
          </button>
        </div>
      )}

      {!isHost && hasActiveVideo && !audienceMuted && (
        <button
          type="button"
          onClick={handleToggleAudienceAudio}
          aria-label="Mute stream audio"
          className="absolute right-3 bottom-24 z-30 w-10 h-10 rounded-full bg-black/50 backdrop-blur-xl border border-white/20 text-white flex items-center justify-center hover:bg-black/75 transition-colors"
        >
          <Volume2 className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}
