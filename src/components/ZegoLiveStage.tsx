import { useEffect, useRef, useState } from 'react';
import { ZegoExpressEngine } from 'zego-express-engine-webrtc';
import {
  Columns2,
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

  // Split-screen refs so camera flip & cam mute update live canvas without dropping game screen
  const splitExtraCleanupRef = useRef<(() => void) | null>(null);
  const splitCamStreamRef = useRef<MediaStream | null>(null);
  const splitCamVideoRef = useRef<HTMLVideoElement | null>(null);
  const splitCamOffRef = useRef(false);
  const splitFacingRef = useRef<'user' | 'environment'>('user');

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
    splitCamOffRef.current = camOff;
  }, [camOff]);

  useEffect(() => {
    splitFacingRef.current = facingMode;
  }, [facingMode]);

  useEffect(() => {
    let cancelled = false;

    const cleanupEngine = async () => {
      const zg = engineRef.current;
      const localStream = localStreamRef.current;
      const nativeSession = nativeScreenSessionRef.current;
      const pubId = publishedStreamIdRef.current;
      const playId = playingStreamIdRef.current;
      const extraCleanup = splitExtraCleanupRef.current;

      publishedStreamIdRef.current = null;
      playingStreamIdRef.current = null;
      localStreamRef.current = null;
      nativeScreenSessionRef.current = null;
      engineRef.current = null;
      splitExtraCleanupRef.current = null;
      splitCamStreamRef.current = null;
      splitCamVideoRef.current = null;

      if (extraCleanup) {
        try {
          extraCleanup();
        } catch {
          // Ignore split cleanup error
        }
      }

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
      if (!user || !roomId || !userId) return;

      setDevicePrompt(null);
      setHasActiveVideo(false);
      onStatusChangeRef.current?.('connecting');

      try {
        const idToken = await user.getIdToken();
        const res = await fetch(apiUrl('/api/zego/token'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            roomId,
            role: isHost ? 'host' : 'audience',
          }),
        });

        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
          throw new Error(
            'This APK cannot reach the private preview server for Live tokens. Set your public deployed URL in Admin Oversight -> APK Server.'
          );
        }

        const data = (await res.json().catch(() => ({}))) as {
          appId?: number;
          token?: string;
          error?: string;
        };

        if (!res.ok || !data.appId || !data.token) {
          throw new Error(data.error || 'Live broadcast service is not ready yet.');
        }

        if (cancelled) return;

        const appId = data.appId;
        const servers = [
          `wss://webliveroom${appId}-api.zegocloud.com/ws`,
          `wss://webliveroom${appId}-api-bak.zegocloud.com/ws`,
        ];

        try {
          ZegoExpressEngine.presetLogConfig({
            logLevel: 'disable',
            remoteLogLevel: 'disable',
          });
        } catch {
          // Ignore pre-init logger config error
        }

        // ZegoScenario.Broadcast = 8 (valid live streaming scenario in v3.13.0)
        const zg = new ZegoExpressEngine(appId, servers, { scenario: 8 });
        engineRef.current = zg;

        try {
          zg.setLogConfig({
            logLevel: 'disable',
            remoteLogLevel: 'disable',
          });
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

          if (activeSource === 'split') {
            // Optional 50/50 Split-Screen: Top half = Camera, Bottom half = Game / Screen
            let camStream: MediaStream | null = null;
            let micStream: MediaStream | null = null;
            let screenStream: MediaStream | null = null;
            let splitInterval: number | null = null;
            let audioCtx: AudioContext | null = null;

            const stopSplitResources = () => {
              if (splitInterval !== null) {
                window.clearInterval(splitInterval);
                splitInterval = null;
              }
              if (camStream) {
                camStream.getTracks().forEach((t) => t.stop());
                camStream = null;
              }
              if (splitCamStreamRef.current) {
                splitCamStreamRef.current.getTracks().forEach((t) => t.stop());
                splitCamStreamRef.current = null;
              }
              if (micStream) {
                micStream.getTracks().forEach((t) => t.stop());
                micStream = null;
              }
              if (screenStream) {
                screenStream.getTracks().forEach((t) => t.stop());
                screenStream = null;
              }
              if (audioCtx) {
                void audioCtx.close().catch(() => {});
                audioCtx = null;
              }
            };

            try {
              // 1. Capture Player Camera
              try {
                camStream = await navigator.mediaDevices.getUserMedia({
                  video: { facingMode: splitFacingRef.current, width: { ideal: 720 }, height: { ideal: 640 } },
                  audio: false,
                });
                splitCamStreamRef.current = camStream;
              } catch {
                camStream = null;
                audioOnlyFallback = true;
              }

              // 2. Capture Mic Audio (optional)
              try {
                micStream = await navigator.mediaDevices.getUserMedia({
                  audio: true,
                  video: false,
                });
              } catch {
                micStream = null;
              }

              // 3. Capture Game / Screen Share
              if (isNativeAndroidScreenShareSupported()) {
                const session = await startNativeScreenShareSession({
                  includeAudio: !initialMuted,
                  onEnded: () => {
                    if (!cancelled) {
                      setDevicePrompt('Game screen sharing stopped. Tap Retry Split Live or switch mode.');
                      setHasActiveVideo(false);
                    }
                  },
                });
                nativeScreenSessionRef.current = session;
                screenStream = session.stream;
              } else {
                screenStream = await navigator.mediaDevices.getDisplayMedia({
                  video: { frameRate: { ideal: 30 } },
                  audio: !initialMuted,
                });
              }

              if (cancelled || !screenStream) {
                stopSplitResources();
                return;
              }

              // 4. Composite 50/50 vertical canvas (720x1280)
              const canvas = document.createElement('canvas');
              canvas.width = 720;
              canvas.height = 1280;
              const ctx = canvas.getContext('2d');
              if (!ctx) {
                stopSplitResources();
                throw new Error('Unable to initialize split-screen video.');
              }

              const camVideo = document.createElement('video');
              camVideo.muted = true;
              camVideo.playsInline = true;
              camVideo.autoplay = true;
              if (camStream) {
                camVideo.srcObject = camStream;
                void camVideo.play().catch(() => {});
              }
              splitCamVideoRef.current = camVideo;

              const screenVideo = document.createElement('video');
              screenVideo.muted = true;
              screenVideo.playsInline = true;
              screenVideo.autoplay = true;
              screenVideo.srcObject = screenStream;
              void screenVideo.play().catch(() => {});

              const halfH = 638;
              const dividerH = 4;
              const bottomY = halfH + dividerH;
              const bottomH = canvas.height - bottomY;

              const drawSplitFrame = () => {
                ctx.fillStyle = '#0A0A0C';
                ctx.fillRect(0, 0, canvas.width, canvas.height);

                // TOP HALF: Player Camera (cover crop)
                if (!splitCamOffRef.current && camVideo.readyState >= 2 && camVideo.videoWidth > 0) {
                  const vw = camVideo.videoWidth;
                  const vh = camVideo.videoHeight;
                  const scale = Math.max(canvas.width / vw, halfH / vh);
                  const dw = vw * scale;
                  const dh = vh * scale;
                  const dx = (canvas.width - dw) / 2;
                  const dy = (halfH - dh) / 2;

                  ctx.save();
                  ctx.beginPath();
                  ctx.rect(0, 0, canvas.width, halfH);
                  ctx.clip();
                  if (splitFacingRef.current === 'user') {
                    ctx.translate(canvas.width, 0);
                    ctx.scale(-1, 1);
                  }
                  ctx.drawImage(camVideo, dx, dy, dw, dh);
                  ctx.restore();
                } else {
                  ctx.fillStyle = '#141418';
                  ctx.fillRect(0, 0, canvas.width, halfH);
                  ctx.fillStyle = 'rgba(255,255,255,0.6)';
                  ctx.font = 'bold 26px sans-serif';
                  ctx.textAlign = 'center';
                  ctx.fillText(
                    splitCamOffRef.current ? 'Camera Paused' : 'Player Camera',
                    canvas.width / 2,
                    halfH / 2
                  );
                }

                // DIVIDER BAR
                ctx.fillStyle = 'rgba(255,255,255,0.28)';
                ctx.fillRect(0, halfH, canvas.width, dividerH);

                // BOTTOM HALF: Game / Screen Share (contain fit so full HUD stays visible)
                ctx.fillStyle = '#000000';
                ctx.fillRect(0, bottomY, canvas.width, bottomH);
                if (screenVideo.readyState >= 2 && screenVideo.videoWidth > 0) {
                  const sw = screenVideo.videoWidth;
                  const sh = screenVideo.videoHeight;
                  const scale = Math.min(canvas.width / sw, bottomH / sh);
                  const dw = sw * scale;
                  const dh = sh * scale;
                  const dx = (canvas.width - dw) / 2;
                  const dy = bottomY + (bottomH - dh) / 2;
                  ctx.drawImage(screenVideo, dx, dy, dw, dh);
                }
              };

              drawSplitFrame();
              splitInterval = window.setInterval(drawSplitFrame, 40);

              const composedStream = canvas.captureStream(25);
              const micTrack = micStream?.getAudioTracks()[0];
              const screenTrackAudio = screenStream.getAudioTracks()[0];

              if (micTrack && screenTrackAudio) {
                try {
                  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
                  audioCtx = new AudioCtx();
                  const dest = audioCtx.createMediaStreamDestination();
                  audioCtx.createMediaStreamSource(new MediaStream([micTrack])).connect(dest);
                  audioCtx.createMediaStreamSource(new MediaStream([screenTrackAudio])).connect(dest);
                  dest.stream.getAudioTracks().forEach((t) => composedStream.addTrack(t));
                } catch {
                  composedStream.addTrack(micTrack);
                }
              } else if (micTrack) {
                composedStream.addTrack(micTrack);
              } else if (screenTrackAudio) {
                composedStream.addTrack(screenTrackAudio);
              }

              const screenVidTrack = screenStream.getVideoTracks()[0];
              if (screenVidTrack) {
                screenVidTrack.onended = () => {
                  if (!cancelled) {
                    setDevicePrompt('Game screen sharing stopped. Tap Retry Split Live or switch mode.');
                    setHasActiveVideo(false);
                  }
                };
              }

              splitExtraCleanupRef.current = stopSplitResources;
              localStream = await zg.createStream({
                custom: {
                  source: composedStream,
                  bitrate: 1800,
                  videoOptimizationMode: 'motion',
                },
              });
            } catch {
              stopSplitResources();
              if (nativeScreenSessionRef.current) {
                await nativeScreenSessionRef.current.stop();
                nativeScreenSessionRef.current = null;
              }
              if (!cancelled) {
                setDevicePrompt(
                  'Allow screen sharing (and camera if available) for Split Cam + Game mode, or switch to Camera / Screenshare.'
                );
                onStatusChangeRef.current?.('connected');
              }
              return;
            }
          } else if (activeSource === 'screen') {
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
            if (localStream) {
              try {
                zg.destroyStream(localStream);
              } catch {
                localStream.getTracks().forEach((t) => t.stop());
              }
            }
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
    const next = !camOff;
    if (activeSource === 'split') {
      splitCamOffRef.current = next;
      splitCamStreamRef.current?.getVideoTracks().forEach((t) => {
        t.enabled = !next;
      });
      setCamOff(next);
      return;
    }

    const zg = engineRef.current;
    const stream = localStreamRef.current;
    if (!zg || !stream) return;
    zg.mutePublishStreamVideo(stream, next);
    setCamOff(next);
    setHasActiveVideo(!next && stream.getVideoTracks().length > 0);
  };

  const handleSwitchCamera = async () => {
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    if (activeSource === 'split') {
      try {
        const nextCam = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: nextFacing, width: { ideal: 720 }, height: { ideal: 640 } },
          audio: false,
        });
        splitCamStreamRef.current?.getTracks().forEach((t) => t.stop());
        splitCamStreamRef.current = nextCam;
        if (splitCamVideoRef.current) {
          splitCamVideoRef.current.srcObject = nextCam;
          void splitCamVideoRef.current.play().catch(() => {});
        }
        splitFacingRef.current = nextFacing;
        setFacingMode(nextFacing);
      } catch {
        // Ignore if device only has one camera
      }
      return;
    }

    const zg = engineRef.current;
    const stream = localStreamRef.current;
    if (!zg || !stream) return;
    const nextFront = nextFacing === 'user';
    try {
      await zg.useFrontCamera(stream, nextFront);
      setFacingMode(nextFacing);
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
          activeSource === 'screen' || activeSource === 'split'
            ? 'object-contain bg-black'
            : 'object-cover'
        } ${hasActiveVideo ? 'opacity-100' : 'opacity-0 pointer-events-none'} ${
          isHost && activeSource === 'camera' && facingMode === 'user' ? 'scale-x-[-1]' : ''
        }`}
      />

      {/* Native Kodax Permission / Screen Share Prompt */}
      {isHost && devicePrompt && (
        <div className="absolute inset-0 z-20 flex items-center justify-center p-6 bg-black/55 backdrop-blur-md">
          <div className="max-w-sm w-full rounded-3xl bg-white text-[#0A0A0C] p-6 text-center space-y-4 shadow-2xl">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-[#0A0A0C] text-white flex items-center justify-center">
              {activeSource === 'split' ? (
                <Columns2 className="w-6 h-6" />
              ) : activeSource === 'screen' ? (
                <MonitorUp className="w-6 h-6" />
              ) : (
                <Video className="w-6 h-6" />
              )}
            </div>
            <div className="space-y-1.5">
              <h3 className="font-display text-lg font-bold">
                {activeSource === 'split'
                  ? 'Split Cam + Game Access'
                  : activeSource === 'screen'
                    ? 'Screen Share Access'
                    : 'Camera & Mic Access'}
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
                <span>
                  {activeSource === 'split'
                    ? 'Retry Split Live'
                    : activeSource === 'screen'
                      ? 'Retry Screen Share'
                      : 'Enable & Retry'}
                </span>
              </button>
              {activeSource !== 'camera' && (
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

          {(activeSource === 'camera' || activeSource === 'split') && (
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

          {(activeSource === 'camera' || activeSource === 'split') && (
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
            onClick={() =>
              handleSwitchSource(activeSource === 'split' ? 'camera' : 'split')
            }
            aria-label={
              activeSource === 'split' ? 'Switch to camera only' : 'Split camera and game screen'
            }
            title={
              activeSource === 'split' ? 'Camera only' : 'Split Cam + Game'
            }
            className={`w-10 h-10 rounded-full backdrop-blur-xl border flex items-center justify-center transition-colors ${
              activeSource === 'split'
                ? 'bg-white border-white text-[#0A0A0C]'
                : 'bg-black/50 border-white/20 text-white hover:bg-black/75'
            }`}
          >
            <Columns2 className="w-4 h-4" />
          </button>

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
