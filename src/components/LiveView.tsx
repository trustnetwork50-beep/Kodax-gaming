import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Columns2,
  Eye,
  Gamepad2,
  Globe,
  Lock,
  LogIn,
  MapPin,
  MessageCircle,
  MessageSquare,
  MessageSquareOff,
  MicOff,
  MonitorUp,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Send,
  StopCircle,
  Trophy,
  UserCheck,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { GENERATED_ASSETS } from '../data/starterData';
import {
  FeedPost,
  GamerDirectoryEntry,
  LiveComment,
  LiveStream,
  PostType,
  StreamAudience,
  StreamSource,
  StreamVideoMode,
  UserProfile,
  VALIDATION_LIMITS,
} from '../types';
import { hasPublicApiBackend, isNativeCapacitorApp } from '../utils/api';
import {
  getIntegrationStatus,
  getVideoPosterUrl,
  optimizeMediaDeliveryUrl,
} from '../utils/cloudinary';
import { canStartDirectMessage, followUser, unfollowUser } from '../utils/follows';
import { formatCompactNumber } from '../utils/media';
import {
  LIVE_HEARTBEAT_INTERVAL_MS,
  cleanupStaleLiveStreamsForActor,
  extractTimestampMs,
  isStreamFreshlyLive,
  terminateStreamDocument,
} from '../utils/streams';
import { getThoughtTheme } from '../utils/thoughtThemes';
import { ZegoLiveStage } from './ZegoLiveStage';

interface LiveViewProps {
  currentUserId: string | null;
  profile: UserProfile | null;
  onRequireAuth: () => void;
  onExitLive?: () => void;
  onStartDirectChat?: (gamer: GamerDirectoryEntry) => void;
  requestedStreamId?: string | null;
  prefillLive?: {
    title: string;
    gameTitle: string;
    tournamentId?: string;
    tournamentTitle?: string;
  } | null;
  onClearPrefillLive?: () => void;
}

export function LiveView({
  currentUserId,
  profile,
  onRequireAuth,
  onExitLive,
  onStartDirectChat,
  requestedStreamId = null,
  prefillLive = null,
  onClearPrefillLive,
}: LiveViewProps) {
  const [rawStreams, setRawStreams] = useState<LiveStream[]>([]);
  const [streamNowTick, setStreamNowTick] = useState(() => Date.now());
  const [streamsLoading, setStreamsLoading] = useState(true);
  const [activeIndex, setActiveIndex] = useState(0);
  const [showChat, setShowChat] = useState(true);
  const [comments, setComments] = useState<LiveComment[]>([]);
  const [commentText, setCommentText] = useState('');
  const [sending, setSending] = useState(false);

  // Live broadcast room state
  const [liveServiceReady, setLiveServiceReady] = useState<boolean>(false);
  const [liveAuthProxyBlocked, setLiveAuthProxyBlocked] = useState<boolean>(false);
  const [liveStatusChecking, setLiveStatusChecking] = useState<boolean>(false);
  const [liveNotice, setLiveNotice] = useState<string | null>(null);
  const [liveRoomViewerCount, setLiveRoomViewerCount] = useState<number | null>(null);
  const [liveRetryNonce, setLiveRetryNonce] = useState(0);

  // Go Live sheet state
  const [goLiveOpen, setGoLiveOpen] = useState(false);
  const [goLiveError, setGoLiveError] = useState<string | null>(null);
  const [streamTitle, setStreamTitle] = useState('');
  const [streamGame, setStreamGame] = useState('Free Fire');
  const [streamSource, setStreamSource] = useState<StreamSource>('camera');
  const [startMuted, setStartMuted] = useState(false);
  const [disallowComments, setDisallowComments] = useState(false);
  const [audience, setAudience] = useState<StreamAudience>('everyone');
  const [isTournamentStream, setIsTournamentStream] = useState(false);
  const [tournamentId, setTournamentId] = useState('');
  const [tournamentTitle, setTournamentTitle] = useState('');
  const [creatingStream, setCreatingStream] = useState(false);

  // Streamer profile modal state & avatar cache
  const [hostProfilesCache, setHostProfilesCache] = useState<Record<string, UserProfile>>({});
  const [streamerModalOpen, setStreamerModalOpen] = useState(false);
  const [streamerModalLoading, setStreamerModalLoading] = useState(false);
  const [streamerProfile, setStreamerProfile] = useState<UserProfile | null>(null);
  const [streamerPosts, setStreamerPosts] = useState<FeedPost[]>([]);
  const [streamerFollowersCount, setStreamerFollowersCount] = useState<number>(0);
  const [streamerDmNotice, setStreamerDmNotice] = useState<string | null>(null);
  const [streamerLightbox, setStreamerLightbox] = useState<{ url: string; label: string } | null>(
    null
  );

  // Following / followers subscriptions
  const [followingIds, setFollowingIds] = useState<Set<string>>(new Set());
  const [followerIds, setFollowerIds] = useState<Set<string>>(new Set());
  const [followBusyUid, setFollowBusyUid] = useState<string | null>(null);

  const streams = React.useMemo(
    () => rawStreams.filter((s) => isStreamFreshlyLive(s, streamNowTick)),
    [rawStreams, streamNowTick]
  );

  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const activeStream: LiveStream | null = streams[activeIndex] || streams[0] || null;
  const isHost = Boolean(currentUserId && activeStream && activeStream.hostId === currentUserId);
  const hasRealZegoRoom = Boolean(
    activeStream && activeStream.zegoRoomId && activeStream.isLive
  );
  const commentsAllowed = activeStream ? activeStream.allowComments !== false : false;
  const cachedHostProfile = activeStream?.hostId
    ? hostProfilesCache[activeStream.hostId]
    : undefined;
  const activeHostAvatar =
    activeStream?.hostAvatar ||
    cachedHostProfile?.avatarUrl ||
    (isHost ? profile?.avatarUrl : undefined);

  useEffect(() => {
    if (!prefillLive) return;
    setStreamTitle(prefillLive.title.slice(0, 120));
    setStreamGame(prefillLive.gameTitle.slice(0, 60));
    if (prefillLive.tournamentId || prefillLive.tournamentTitle) {
      setIsTournamentStream(true);
      setTournamentId(prefillLive.tournamentId || '');
      setTournamentTitle((prefillLive.tournamentTitle || prefillLive.title).slice(0, 120));
    }
    if (currentUserId && profile) {
      setGoLiveOpen(true);
    } else {
      onRequireAuth();
    }
    onClearPrefillLive?.();
  }, [prefillLive, currentUserId, profile, onRequireAuth, onClearPrefillLive]);

  const refreshLiveServiceStatus = useCallback(async (force = false) => {
    setLiveStatusChecking(true);
    try {
      const status = await getIntegrationStatus(force);
      setLiveServiceReady(status.zegocloud.configured);
      setLiveAuthProxyBlocked(Boolean(status.authProxyBlocked));
      return status;
    } catch {
      setLiveServiceReady(false);
      setLiveAuthProxyBlocked(!hasPublicApiBackend());
      return null;
    } finally {
      setLiveStatusChecking(false);
    }
  }, []);

  // Check if live video service is ready on mount & when opening Go Live sheet
  useEffect(() => {
    void refreshLiveServiceStatus(goLiveOpen);
    if (goLiveOpen) {
      setGoLiveError(null);
    }
  }, [goLiveOpen, refreshLiveServiceStatus]);

  // Subscribe to public live streams (+ own private streams if signed in)
  useEffect(() => {
    let publicDocs: LiveStream[] = [];
    let ownDocs: LiveStream[] = [];

    const parseDoc = (d: { id: string; data: () => Record<string, unknown> }): LiveStream => {
      const data = d.data();
      const started = data.startedAt as { toMillis?: () => number } | undefined;
      return {
        id: d.id,
        hostId: String(data.hostId || ''),
        hostName: String(data.hostName || 'Streamer'),
        hostHandle: String(data.hostHandle || 'live'),
        hostAvatar: data.hostAvatar ? String(data.hostAvatar) : undefined,
        title: String(data.title || 'Live Broadcast'),
        gameTitle: String(data.gameTitle || 'Gaming'),
        videoMode: (data.videoMode as StreamVideoMode) || 'zego',
        streamSource:
          data.streamSource === 'split'
            ? 'split'
            : data.streamSource === 'screen'
              ? 'screen'
              : 'camera',
        startMuted: Boolean(data.startMuted),
        allowComments: typeof data.allowComments === 'boolean' ? data.allowComments : true,
        audience:
          data.audience === 'gamers' || data.audience === 'private'
            ? (data.audience as StreamAudience)
            : 'everyone',
        isTournament: Boolean(data.isTournament),
        tournamentId: data.tournamentId ? String(data.tournamentId) : undefined,
        tournamentTitle: data.tournamentTitle ? String(data.tournamentTitle) : undefined,
        posterUrl: String(data.posterUrl || GENERATED_ASSETS.liveStreamStage),
        zegoRoomId: data.zegoRoomId ? String(data.zegoRoomId) : undefined,
        visibility: data.visibility === 'private' ? 'private' : 'public',
        isLive: Boolean(data.isLive),
        viewerCount: Number(data.viewerCount || 0),
        startedAtMs:
          started && typeof started.toMillis === 'function' ? started.toMillis() : Date.now(),
        updatedAtMs: extractTimestampMs(data.updatedAt),
      };
    };

    const syncCombined = () => {
      const mergedMap = new Map<string, LiveStream>();
      ownDocs.forEach((s) => {
        if (s.isLive && !s.id.startsWith('starter-stream-')) mergedMap.set(s.id, s);
      });
      publicDocs.forEach((s) => {
        if (s.isLive && !s.id.startsWith('starter-stream-')) mergedMap.set(s.id, s);
      });
      const liveOnly = Array.from(mergedMap.values()).sort(
        (a, b) => b.startedAtMs - a.startedAtMs
      );
      setStreamsLoading(false);
      setRawStreams(liveOnly);
      if (liveOnly.length === 0) {
        setActiveIndex(0);
        setLiveNotice(null);
        setLiveRoomViewerCount(null);
        return;
      }
      setActiveIndex((prev) => (prev >= liveOnly.length ? 0 : prev));
    };

    const publicQuery = query(
      collection(db, 'streams'),
      where('visibility', '==', 'public'),
      orderBy('startedAt', 'desc'),
      limit(15)
    );

    const unsubPublic = onSnapshot(
      publicQuery,
      (snapshot) => {
        publicDocs = snapshot.docs.map((d) => parseDoc(d));
        syncCombined();
      },
      (error) => {
        setStreamsLoading(false);
        handleFirestoreError(error, OperationType.LIST, 'streams');
      }
    );

    let unsubOwn: (() => void) | null = null;
    if (currentUserId) {
      const ownQuery = query(
        collection(db, 'streams'),
        where('hostId', '==', currentUserId),
        limit(5)
      );
      unsubOwn = onSnapshot(
        ownQuery,
        (snapshot) => {
          ownDocs = snapshot.docs.map((d) => parseDoc(d));
          syncCombined();
        },
        () => {
          // Ignore transient own-stream listener errors
        }
      );
    }

    return () => {
      unsubPublic();
      unsubOwn?.();
    };
  }, [currentUserId]);

  // Periodically advance clock so ended/stale streams disappear without manual reload
  useEffect(() => {
    const timer = window.setInterval(() => {
      setStreamNowTick(Date.now());
    }, 20_000);
    return () => window.clearInterval(timer);
  }, []);

  // Clean up current user's own abandoned live streams when entering LiveView
  useEffect(() => {
    if (!currentUserId) return;
    void cleanupStaleLiveStreamsForActor({ uid: currentUserId, isAdmin: false });
  }, [currentUserId]);

  // Keep active host broadcast alive with a periodic heartbeat & end best-effort on tab/app close
  useEffect(() => {
    if (!currentUserId || !activeStream || activeStream.isStarter || !isHost || !activeStream.isLive) {
      return;
    }

    const streamId = activeStream.id;
    const heartbeat = window.setInterval(() => {
      void updateDoc(doc(db, 'streams', streamId), {
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }, LIVE_HEARTBEAT_INTERVAL_MS);

    const handlePageHide = () => {
      void terminateStreamDocument(streamId);
    };

    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);

    return () => {
      window.clearInterval(heartbeat);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
    };
  }, [currentUserId, activeStream?.id, activeStream?.isStarter, activeStream?.isLive, isHost]);

  // Reset transient stream UI state when switching active stream & preload host profile avatar
  useEffect(() => {
    setLiveNotice(null);
    setLiveRoomViewerCount(null);

    const hostId = activeStream?.hostId;
    if (!hostId || activeStream.isStarter || hostProfilesCache[hostId]) return;

    let cancelled = false;
    void getDoc(doc(db, 'users', hostId))
      .then((snap) => {
        if (cancelled || !snap.exists()) return;
        const data = snap.data();
        const loaded: UserProfile = {
          uid: snap.id,
          displayName: String(data.displayName || activeStream.hostName),
          handle: String(data.handle || activeStream.hostHandle),
          bio: data.bio ? String(data.bio) : '',
          avatarUrl: data.avatarUrl ? String(data.avatarUrl) : undefined,
          coverUrl: data.coverUrl ? String(data.coverUrl) : undefined,
          favoriteGame: data.favoriteGame ? String(data.favoriteGame) : 'Free Fire',
          region: data.region ? String(data.region) : 'Global',
          dmPrivacy: data.dmPrivacy === 'mutuals' ? 'mutuals' : 'everyone',
        };
        setHostProfilesCache((prev) => ({ ...prev, [hostId]: loaded }));
      })
      .catch(() => {
        // Ignore profile preload failure cleanly
      });

    return () => {
      cancelled = true;
    };
  }, [activeStream?.id, activeStream?.hostId, activeStream?.isStarter]);

  // Subscribe to current user's following & followers sets
  useEffect(() => {
    if (!currentUserId) {
      setFollowingIds(new Set());
      setFollowerIds(new Set());
      return;
    }

    const unsubFollowing = onSnapshot(
      query(
        collection(db, 'users', currentUserId, 'following'),
        where('userId', '==', currentUserId),
        limit(200)
      ),
      (snap) => {
        setFollowingIds(new Set(snap.docs.map((d) => d.id)));
      },
      () => {}
    );

    const unsubFollowers = onSnapshot(
      query(
        collection(db, 'users', currentUserId, 'followers'),
        where('userId', '==', currentUserId),
        limit(200)
      ),
      (snap) => {
        setFollowerIds(new Set(snap.docs.map((d) => d.id)));
      },
      () => {}
    );

    return () => {
      unsubFollowing();
      unsubFollowers();
    };
  }, [currentUserId]);

  // Jump to requested stream when navigated externally
  useEffect(() => {
    if (!requestedStreamId) return;
    const idx = streams.findIndex((s) => s.id === requestedStreamId);
    if (idx >= 0) {
      setActiveIndex(idx);
    }
  }, [requestedStreamId, streams]);

  // Track real-time viewer presence on active non-starter stream (for viewers)
  useEffect(() => {
    if (
      !currentUserId ||
      !activeStream ||
      activeStream.isStarter ||
      !activeStream.isLive ||
      activeStream.hostId === currentUserId
    ) {
      return;
    }

    const streamRef = doc(db, 'streams', activeStream.id);
    let joined = false;

    void updateDoc(streamRef, {
      viewerCount: increment(1),
      updatedAt: serverTimestamp(),
    })
      .then(() => {
        joined = true;
      })
      .catch(() => {
        // Ignore transient view counter errors
      });

    return () => {
      if (!joined) return;
      void updateDoc(streamRef, {
        viewerCount: increment(-1),
        updatedAt: serverTimestamp(),
      }).catch(() => {
        // Ignore cleanup errors
      });
    };
  }, [currentUserId, activeStream?.id, activeStream?.isStarter, activeStream?.isLive]);

  // Subscribe to live comments on active stream
  useEffect(() => {
    if (!activeStream) {
      setComments([]);
      return;
    }

    const commentsQuery = query(
      collection(db, 'streams', activeStream.id, 'comments'),
      orderBy('createdAt', 'asc'),
      limit(60)
    );

    const unsubscribe = onSnapshot(
      commentsQuery,
      (snapshot) => {
        const loaded: LiveComment[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            streamId: activeStream.id,
            authorId: String(data.authorId || ''),
            authorName: String(data.authorName || 'Viewer'),
            text: String(data.text || ''),
            createdAtMs:
              data.createdAt && typeof data.createdAt.toMillis === 'function'
                ? data.createdAt.toMillis()
                : Date.now(),
          };
        });
        setComments(loaded);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, `streams/${activeStream.id}/comments`);
      }
    );

    return unsubscribe;
  }, [activeStream?.id, activeStream?.isStarter]);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [comments]);

  const handleSendComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeStream || !commentsAllowed) return;
    if (!currentUserId || !profile) {
      onRequireAuth();
      return;
    }

    const trimmed = commentText.trim();
    if (!trimmed || trimmed.length > VALIDATION_LIMITS.LIVE_COMMENT_MAX) return;

    if (activeStream.isStarter) {
      setComments((prev) => [
        ...prev,
        {
          id: `local-${Date.now()}`,
          streamId: activeStream.id,
          authorId: currentUserId,
          authorName: profile.displayName,
          text: trimmed,
          createdAtMs: Date.now(),
        },
      ]);
      setCommentText('');
      return;
    }

    setSending(true);
    try {
      await addDoc(collection(db, 'streams', activeStream.id, 'comments'), {
        streamId: activeStream.id,
        authorId: currentUserId,
        authorName: profile.displayName.slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX),
        text: trimmed,
        createdAt: serverTimestamp(),
      });
      setCommentText('');
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.CREATE,
        `streams/${activeStream.id}/comments`
      );
    } finally {
      setSending(false);
    }
  };

  const handleToggleAllowComments = async () => {
    if (!activeStream || activeStream.isStarter || !isHost) return;
    try {
      await updateDoc(doc(db, 'streams', activeStream.id), {
        allowComments: !commentsAllowed,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `streams/${activeStream.id}`);
    }
  };

  const handleToggleFollowStreamer = async () => {
    if (!streamerProfile) return;
    if (!currentUserId || !profile) {
      setStreamerModalOpen(false);
      onRequireAuth();
      return;
    }
    if (streamerProfile.uid === currentUserId || followBusyUid === streamerProfile.uid) return;

    const alreadyFollowing = followingIds.has(streamerProfile.uid);
    setFollowBusyUid(streamerProfile.uid);
    setStreamerDmNotice(null);
    try {
      if (alreadyFollowing) {
        await unfollowUser(currentUserId, streamerProfile.uid);
        setStreamerFollowersCount((c) => Math.max(0, c - 1));
      } else {
        await followUser(currentUserId, profile, {
          uid: streamerProfile.uid,
          displayName: streamerProfile.displayName,
          handle: streamerProfile.handle,
          avatarUrl: streamerProfile.avatarUrl,
        });
        setStreamerFollowersCount((c) => c + 1);
      }
    } finally {
      setFollowBusyUid(null);
    }
  };

  const handleOpenStreamerProfile = async () => {
    if (!activeStream) return;
    setStreamerDmNotice(null);
    setStreamerModalOpen(true);

    if (activeStream.isStarter) {
      setStreamerProfile({
        uid: activeStream.hostId,
        displayName: activeStream.hostName,
        handle: activeStream.hostHandle,
        bio: `Streaming ${activeStream.gameTitle} live on Kodax.`,
        avatarUrl: activeHostAvatar,
        favoriteGame: activeStream.gameTitle,
        region: 'Global',
      });
      setStreamerPosts([]);
      setStreamerFollowersCount(0);
      setStreamerModalLoading(false);
      return;
    }

    const cached = hostProfilesCache[activeStream.hostId];
    setStreamerProfile(
      cached || {
        uid: activeStream.hostId,
        displayName: activeStream.hostName,
        handle: activeStream.hostHandle,
        avatarUrl: activeHostAvatar,
        favoriteGame: activeStream.gameTitle,
      }
    );
    setStreamerModalLoading(true);

    try {
      const [userSnap, postsSnap, followersSnap] = await Promise.all([
        cached ? Promise.resolve(null) : getDoc(doc(db, 'users', activeStream.hostId)),
        getDocs(
          query(
            collection(db, 'posts'),
            where('visibility', '==', 'public'),
            orderBy('createdAt', 'desc'),
            limit(30)
          )
        ),
        getDocs(
          query(
            collection(db, 'users', activeStream.hostId, 'followers'),
            where('userId', '==', activeStream.hostId),
            limit(200)
          )
        ),
      ]);

      setStreamerFollowersCount(followersSnap.size);

      if (userSnap && userSnap.exists()) {
        const data = userSnap.data();
        const loadedUser: UserProfile = {
          uid: userSnap.id,
          displayName: String(data.displayName || activeStream.hostName),
          handle: String(data.handle || activeStream.hostHandle),
          bio: data.bio ? String(data.bio) : '',
          avatarUrl: data.avatarUrl ? String(data.avatarUrl) : activeHostAvatar,
          coverUrl: data.coverUrl ? String(data.coverUrl) : undefined,
          favoriteGame: data.favoriteGame ? String(data.favoriteGame) : activeStream.gameTitle,
          region: data.region ? String(data.region) : 'Global',
          dmPrivacy: data.dmPrivacy === 'mutuals' ? 'mutuals' : 'everyone',
        };
        setHostProfilesCache((prev) => ({ ...prev, [activeStream.hostId]: loadedUser }));
        setStreamerProfile(loadedUser);
      }

      const authorPosts: FeedPost[] = postsSnap.docs
        .filter((d) => !d.id.startsWith('starter-post-'))
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            authorId: String(data.authorId || ''),
            authorName: String(data.authorName || 'Player'),
            authorHandle: String(data.authorHandle || 'kodax'),
            authorAvatar: data.authorAvatar ? String(data.authorAvatar) : undefined,
            type: (data.type as PostType) || 'thought',
            content: String(data.content || ''),
            thoughtBg: data.thoughtBg ? String(data.thoughtBg) : undefined,
            mediaUrl: data.mediaUrl ? String(data.mediaUrl) : undefined,
            mediaChunkCount:
              typeof data.mediaChunkCount === 'number' ? data.mediaChunkCount : undefined,
            mediaMimeType: data.mediaMimeType ? String(data.mediaMimeType) : undefined,
            gameTag: String(data.gameTag || 'Gaming'),
            visibility: 'public' as const,
            likeCount: Number(data.likeCount || 0),
            commentCount: Number(data.commentCount || 0),
            createdAtMs:
              data.createdAt && typeof data.createdAt.toMillis === 'function'
                ? data.createdAt.toMillis()
                : Date.now(),
          };
        })
        .filter((p) => p.authorId === activeStream.hostId);
      setStreamerPosts(authorPosts);
    } catch {
      // Show cached basic profile cleanly if query fails
    } finally {
      setStreamerModalLoading(false);
    }
  };

  const handleCreateStream = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserId || !profile) {
      onRequireAuth();
      return;
    }
    const cleanTitle = streamTitle.trim();
    if (!cleanTitle) return;

    setGoLiveError(null);
    setCreatingStream(true);

    const status = await refreshLiveServiceStatus(true);
    if (!status || !status.zegocloud.configured) {
      const blocked = Boolean(status?.authProxyBlocked) || (isNativeCapacitorApp() && !hasPublicApiBackend());
      setGoLiveError(
        blocked
          ? 'Live streaming inside the standalone Android APK needs your public deployed backend URL. Deploy Kodax to Cloud Run and paste that URL once in Admin Oversight -> APK Server.'
          : 'Live streaming server is currently unavailable. Check your internet connection or APK Server URL in Admin Oversight.'
      );
      setCreatingStream(false);
      return;
    }

    const zegoRoomId = `kodax_${currentUserId.slice(0, 8)}_${Date.now()}`;

    const streamPayload: Record<string, unknown> = {
      hostId: currentUserId,
      hostName: profile.displayName.slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX),
      hostHandle: profile.handle.slice(0, VALIDATION_LIMITS.HANDLE_MAX),
      title: cleanTitle.slice(0, 120),
      gameTitle: streamGame.trim().slice(0, 60) || 'Free Fire',
      videoMode: 'zego',
      streamSource,
      startMuted,
      allowComments: !disallowComments,
      audience,
      isTournament: isTournamentStream,
      posterUrl: GENERATED_ASSETS.liveStreamStage,
      zegoRoomId,
      visibility: audience === 'private' ? 'private' : 'public',
      isLive: true,
      viewerCount: 1,
      startedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (isTournamentStream) {
      const cleanTournamentId = tournamentId.trim();
      if (cleanTournamentId && /^[a-zA-Z0-9_-]+$/.test(cleanTournamentId)) {
        streamPayload.tournamentId = cleanTournamentId;
      }
      const cleanTournamentTitle = (tournamentTitle.trim() || cleanTitle).slice(0, 120);
      if (cleanTournamentTitle) {
        streamPayload.tournamentTitle = cleanTournamentTitle;
      }
    }
    if (profile.avatarUrl && profile.avatarUrl.length <= VALIDATION_LIMITS.MEDIA_URL_MAX) {
      streamPayload.hostAvatar = profile.avatarUrl;
    }

    try {
      await cleanupStaleLiveStreamsForActor({ uid: currentUserId, isAdmin: false });
      await addDoc(collection(db, 'streams'), streamPayload);
      setStreamTitle('');
      setStreamSource('camera');
      setStartMuted(false);
      setDisallowComments(false);
      setAudience('everyone');
      setIsTournamentStream(false);
      setTournamentId('');
      setTournamentTitle('');
      setGoLiveError(null);
      setGoLiveOpen(false);
      setActiveIndex(0);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'streams');
    } finally {
      setCreatingStream(false);
    }
  };

  const handleEndStream = async () => {
    if (!currentUserId || !activeStream || activeStream.isStarter || !isHost) return;
    const streamId = activeStream.id;

    // Immediately clear local live state so nothing stale lingers
    setComments([]);
    setLiveNotice(null);
    setLiveRoomViewerCount(null);
    setActiveIndex(0);
    setRawStreams((prev) => prev.filter((s) => s.id !== streamId));

    await terminateStreamDocument(streamId);
  };

  return (
    <div className="relative h-dvh w-full max-w-full overflow-hidden bg-[#0A0A0C] text-white select-none">
      {!activeStream ? (
        <div className="relative h-full w-full flex flex-col justify-between px-4 pb-4 pt-[calc(1rem+env(safe-area-inset-top))] bg-[#0A0A0C]">
          <div className="flex items-center justify-between">
            {onExitLive ? (
              <button
                type="button"
                onClick={onExitLive}
                aria-label="Exit live"
                className="w-10 h-10 rounded-full bg-white/10 border border-white/15 flex items-center justify-center text-white hover:bg-white/20 transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            ) : (
              <div />
            )}

            <button
              type="button"
              onClick={() => {
                if (!currentUserId) {
                  onRequireAuth();
                  return;
                }
                setGoLiveOpen(true);
              }}
              className="min-h-[40px] px-4 rounded-full bg-white text-[#0A0A0C] text-xs font-bold flex items-center gap-1.5 hover:bg-zinc-200 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Go Live</span>
            </button>
          </div>

          <div className="max-w-sm mx-auto text-center space-y-4 px-4">
            <div className="w-16 h-16 mx-auto rounded-3xl bg-white/10 border border-white/15 flex items-center justify-center">
              <Radio className="w-8 h-8 text-white/80" />
            </div>
            <div className="space-y-1.5">
              <h2 className="font-display text-2xl font-extrabold text-white">
                {streamsLoading ? 'Checking live broadcasts...' : 'No live streams right now'}
              </h2>
              <p className="text-sm text-zinc-400 leading-relaxed">
                {streamsLoading
                  ? 'Looking for real-time player streams on Kodax.'
                  : 'Only real player broadcasts appear here. Start your camera or screen share to stream an Arena match or gameplay.'}
              </p>
            </div>
            {!streamsLoading && (
              <button
                type="button"
                onClick={() => {
                  if (!currentUserId) {
                    onRequireAuth();
                    return;
                  }
                  setGoLiveOpen(true);
                }}
                className="min-h-[48px] px-7 rounded-full bg-white text-[#0A0A0C] text-sm font-bold inline-flex items-center gap-2 hover:bg-zinc-200 transition-colors"
              >
                <Radio className="w-4 h-4 text-red-600" />
                <span>Start Live Broadcast</span>
              </button>
            )}
          </div>

          <div className="h-8" />
        </div>
      ) : (
        <>
          {/* Poster / Fallback Stage */}
          <motion.img
            key={activeStream.id}
            initial={{ opacity: 0.6, scale: 1.03 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.35 }}
            src={activeStream.posterUrl}
            alt={activeStream.title}
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover"
          />

          {/* Real-Time Live WebRTC Stage */}
          {hasRealZegoRoom &&
            liveServiceReady &&
            currentUserId &&
            profile &&
            activeStream.zegoRoomId &&
            (isHost || activeStream.audience !== 'private') && (
              <ZegoLiveStage
                key={`${activeStream.zegoRoomId}_${isHost ? 'host' : 'audience'}_${liveRetryNonce}`}
                roomId={activeStream.zegoRoomId}
                isHost={isHost}
                userId={currentUserId}
                userName={profile.displayName}
                streamSource={activeStream.streamSource || 'camera'}
                initialMuted={Boolean(activeStream.startMuted)}
                onStreamSourceChange={(nextSource) => {
                  if (!isHost) return;
                  void updateDoc(doc(db, 'streams', activeStream.id), {
                    streamSource: nextSource,
                    updatedAt: serverTimestamp(),
                  }).catch(() => {});
                }}
                onStatusChange={(_status, msg) => {
                  setLiveNotice(msg || null);
                }}
                onViewerCountChange={(count) => setLiveRoomViewerCount(count)}
                onLeaveRoom={() => {
                  if (isHost) void handleEndStream();
                }}
              />
            )}

          {/* Contrast Scrims */}
          <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/70 via-black/25 to-transparent pointer-events-none z-10" />
          <div className="absolute inset-x-0 bottom-0 h-52 bg-gradient-to-t from-black/85 via-black/40 to-transparent pointer-events-none z-10" />

          {/* Sign-in Prompt for Audience joining Live Room */}
          {hasRealZegoRoom && !currentUserId && (
            <div className="absolute inset-0 z-20 flex items-center justify-center p-6 pointer-events-none">
              <button
                type="button"
                onClick={onRequireAuth}
                className="pointer-events-auto min-h-[48px] px-6 rounded-full bg-white text-[#0A0A0C] text-base font-bold flex items-center gap-2 shadow-2xl hover:bg-zinc-200 transition-colors"
              >
                <LogIn className="w-5 h-5" />
                <span>
                  {activeStream.audience === 'gamers'
                    ? 'Sign in (Kodax Gamers Only)'
                    : 'Sign in to Watch Live Feed'}
                </span>
              </button>
            </div>
          )}

          {/* Compact Top Overlay */}
          <div className="relative z-20 px-3 pt-[calc(0.75rem+env(safe-area-inset-top))] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {onExitLive && (
                <button
                  type="button"
                  onClick={onExitLive}
                  aria-label="Exit live"
                  className="w-9 h-9 rounded-full bg-black/50 backdrop-blur-xl border border-white/15 flex items-center justify-center text-white hover:bg-black/75 transition-colors shrink-0"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
              )}

              {/* Streamer Profile Picture & Name (Tap to view streamer profile) */}
              <button
                type="button"
                onClick={() => void handleOpenStreamerProfile()}
                aria-label={`View ${activeStream.hostName} profile`}
                className="flex items-center gap-2 min-w-0 bg-black/45 hover:bg-black/65 backdrop-blur-xl border border-white/15 rounded-full py-1 pl-1 pr-3 transition-colors text-left"
              >
                <div className="w-8 h-8 rounded-full bg-white text-[#0A0A0C] flex items-center justify-center text-[11px] font-bold shrink-0 overflow-hidden ring-1 ring-white/40">
                  {activeHostAvatar ? (
                    <img
                      src={activeHostAvatar}
                      alt={activeStream.hostName}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    activeStream.hostName.slice(0, 2).toUpperCase()
                  )}
                </div>
                <div className="min-w-0 flex items-center gap-1.5">
                  <span className="font-display text-xs sm:text-sm font-bold truncate text-white max-w-[96px] sm:max-w-[180px]">
                    {activeStream.hostName}
                  </span>
                  {activeStream.isLive && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-red-400 shrink-0">
                      <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse" />
                      LIVE
                    </span>
                  )}
                </div>
              </button>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {/* Audience Count */}
              <div
                aria-label="Audience count"
                className="h-9 px-2.5 rounded-full bg-black/50 backdrop-blur-xl border border-white/15 flex items-center gap-1 text-xs font-bold text-white"
              >
                <Eye className="w-3.5 h-3.5 text-white/80" />
                <span className="font-mono-nums">
                  {formatCompactNumber(
                    liveRoomViewerCount && liveRoomViewerCount > activeStream.viewerCount
                      ? liveRoomViewerCount
                      : activeStream.viewerCount
                  )}
                </span>
              </div>

              <button
                type="button"
                onClick={() => setShowChat((s) => !s)}
                aria-label={showChat ? 'Hide live comments' : 'Show live comments'}
                className="w-9 h-9 rounded-full bg-black/50 backdrop-blur-xl border border-white/15 flex items-center justify-center text-white hover:bg-black/75 transition-colors"
              >
                {showChat ? (
                  <MessageSquare className="w-4 h-4" />
                ) : (
                  <MessageSquareOff className="w-4 h-4" />
                )}
              </button>

              {isHost && activeStream.isLive ? (
                <button
                  type="button"
                  onClick={() => void handleEndStream()}
                  className="h-9 px-3 rounded-full bg-red-600 text-white text-xs font-bold flex items-center gap-1 hover:bg-red-500 transition-colors whitespace-nowrap"
                >
                  <StopCircle className="w-3.5 h-3.5" />
                  <span>End</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (!currentUserId) {
                      onRequireAuth();
                      return;
                    }
                    setGoLiveOpen(true);
                  }}
                  className="h-9 px-3 rounded-full bg-white text-[#0A0A0C] text-xs font-bold flex items-center gap-1 hover:bg-zinc-200 transition-colors whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Live</span>
                </button>
              )}
            </div>
          </div>

          {/* Tournament Broadcast Banner */}
          {(activeStream.isTournament ||
            activeStream.tournamentId ||
            activeStream.tournamentTitle) && (
            <div className="relative z-20 px-3 mt-2 pr-14">
              <div className="inline-flex items-center gap-2 rounded-2xl bg-gradient-to-r from-amber-500/95 via-orange-500/95 to-red-600/95 text-white px-3 py-1.5 shadow-lg border border-white/25 max-w-full">
                <Trophy className="w-3.5 h-3.5 shrink-0" />
                <span className="text-[10px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded bg-black/25 shrink-0">
                  Tournament
                </span>
                <span className="text-xs font-bold truncate">
                  {activeStream.tournamentTitle || activeStream.title}
                </span>
              </div>
            </div>
          )}

          {/* Live Connection Notice / Retry Banner */}
          {((!liveServiceReady && hasRealZegoRoom) || liveNotice) && (
            <div className="relative z-20 px-3 mt-2 pr-14">
              <div className="inline-flex flex-wrap items-center gap-2 rounded-2xl bg-black/70 backdrop-blur-md border border-white/15 px-3 py-1.5 text-xs text-white/95 max-w-full">
                <Radio className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span className="leading-snug">
                  {liveNotice ||
                    (liveAuthProxyBlocked || (isNativeCapacitorApp() && !hasPublicApiBackend())
                      ? 'APK Live requires your public deployed backend URL in Admin Oversight -> APK Server.'
                      : 'Live video service is currently unavailable.')}
                </span>
                {hasRealZegoRoom && (!liveServiceReady || liveNotice) && (
                  <button
                    type="button"
                    disabled={liveStatusChecking}
                    onClick={() => {
                      setLiveNotice(null);
                      void refreshLiveServiceStatus(true).then(() => {
                        setLiveRetryNonce((n) => n + 1);
                      });
                    }}
                    className="px-2.5 py-1 rounded-full bg-white text-[#0A0A0C] text-[11px] font-bold hover:bg-zinc-200 disabled:opacity-50 transition-colors shrink-0"
                  >
                    {liveStatusChecking ? 'Checking...' : 'Retry'}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Slim Upper-Right Stream Switcher */}
          {streams.length > 1 && (
            <div className="absolute right-3 top-[calc(4rem+env(safe-area-inset-top))] z-20 flex flex-col items-center gap-1">
              <button
                type="button"
                onClick={() => setActiveIndex((i) => (i - 1 + streams.length) % streams.length)}
                aria-label="Previous live stream"
                className="w-9 h-9 rounded-full bg-black/50 backdrop-blur-xl border border-white/15 flex items-center justify-center text-white hover:bg-black/75 transition-colors"
              >
                <ChevronUp className="w-4 h-4" />
              </button>
              <span className="text-[11px] font-bold font-mono-nums text-white/85 px-1.5 py-0.5 rounded-full bg-black/40">
                {activeIndex + 1}/{streams.length}
              </span>
              <button
                type="button"
                onClick={() => setActiveIndex((i) => (i + 1) % streams.length)}
                aria-label="Next live stream"
                className="w-9 h-9 rounded-full bg-black/50 backdrop-blur-xl border border-white/15 flex items-center justify-center text-white hover:bg-black/75 transition-colors"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* TikTok-style Boundary-Free Bottom Comments & Title Bar */}
          <div className="absolute inset-x-0 bottom-3 pb-[env(safe-area-inset-bottom)] z-20 max-w-2xl mx-auto px-3.5 space-y-2">
            {showChat && commentsAllowed && (
              <div
                ref={chatScrollRef}
                className="max-h-32 sm:max-h-36 overflow-y-auto no-scrollbar space-y-1.5 pr-14"
              >
                {comments.map((c) => (
                  <div
                    key={c.id}
                    className="text-[13.5px] sm:text-sm leading-snug drop-shadow-[0_1.5px_6px_rgba(0,0,0,0.95)]"
                  >
                    <span className="font-bold text-white/80 mr-1.5">{c.authorName}</span>
                    <span className="text-white font-medium break-words">{c.text}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pr-14">
              <p className="text-xs sm:text-sm font-semibold text-white truncate drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)]">
                {activeStream.title} · {activeStream.gameTitle}
                {activeStream.audience === 'private' ? ' · Private' : ''}
              </p>
            </div>

            {commentsAllowed ? (
              <form onSubmit={handleSendComment} className="flex items-center gap-2 max-w-md pr-12">
                <input
                  type="text"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  maxLength={VALIDATION_LIMITS.LIVE_COMMENT_MAX}
                  placeholder={currentUserId ? 'Add comment...' : 'Sign in to comment...'}
                  className="flex-1 min-h-[42px] rounded-full bg-black/40 backdrop-blur-md px-4 text-sm text-white placeholder:text-white/65 focus:outline-none focus:ring-2 focus:ring-white/50"
                />
                <button
                  type="submit"
                  disabled={sending || !commentText.trim()}
                  aria-label="Send live comment"
                  className="w-[42px] h-[42px] rounded-full bg-white text-[#0A0A0C] flex items-center justify-center hover:bg-zinc-200 disabled:opacity-45 transition-colors shrink-0"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            ) : (
              <div className="flex items-center gap-3 pr-14 py-1">
                <span className="text-xs font-medium text-white/80 drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)]">
                  Comments are turned off
                </span>
                {isHost && (
                  <button
                    type="button"
                    onClick={() => void handleToggleAllowComments()}
                    className="text-xs font-bold text-white underline underline-offset-2 hover:text-white/80"
                  >
                    Enable comments
                  </button>
                )}
              </div>
            )}
          </div>
        </>
      )}

      {/* Go Live Modal (with Screenshare, Mute, Disallow Comments, Audience) */}
      <AnimatePresence>
        {goLiveOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <motion.div
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              className="w-full sm:max-w-md max-h-[88dvh] flex flex-col bg-white text-[#0A0A0C] rounded-t-3xl sm:rounded-3xl p-6 space-y-4 shadow-2xl overflow-y-auto no-scrollbar"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Radio className="w-5 h-5 text-[#0A0A0C]" />
                  <h2 className="font-display text-xl font-bold">Start Live Stream</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setGoLiveOpen(false)}
                  aria-label="Close"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-black/5"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleCreateStream} className="space-y-4">
                {!liveServiceReady && !goLiveError && (
                  <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 flex items-start justify-between gap-2">
                    <span className="leading-relaxed">
                      {liveAuthProxyBlocked || (isNativeCapacitorApp() && !hasPublicApiBackend())
                        ? 'APK Live needs your public deployed backend URL (Admin Oversight -> APK Server) because private preview links block mobile apps.'
                        : 'Live streaming backend is currently unreachable.'}
                    </span>
                    <button
                      type="button"
                      disabled={liveStatusChecking}
                      onClick={() => void refreshLiveServiceStatus(true)}
                      className="min-h-[30px] px-2.5 rounded-full bg-amber-900 text-white font-bold shrink-0 inline-flex items-center gap-1"
                    >
                      <RefreshCw className={`w-3 h-3 ${liveStatusChecking ? 'animate-spin' : ''}`} />
                      <span>Check</span>
                    </button>
                  </div>
                )}

                {goLiveError && (
                  <div className="rounded-2xl bg-red-50 border border-red-200 p-3 text-xs font-medium text-red-700 leading-relaxed">
                    {goLiveError}
                  </div>
                )}

                <div>
                  <label className="block text-sm font-medium text-zinc-600 mb-1.5">
                    Stream Title
                  </label>
                  <input
                    type="text"
                    required
                    value={streamTitle}
                    onChange={(e) => setStreamTitle(e.target.value)}
                    maxLength={120}
                    placeholder="Ranked Grind — Road to Grandmaster"
                    className="w-full min-h-[46px] rounded-2xl bg-zinc-100 border border-black/10 px-4 text-base focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-zinc-600 mb-1.5">
                    Game Title
                  </label>
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-2">
                    {['Free Fire', 'PUBG Mobile', 'DLS 27', 'eFootball', 'FC Mobile', 'COD Mobile'].map(
                      (g) => (
                        <button
                          key={g}
                          type="button"
                          onClick={() => setStreamGame(g)}
                          className={`min-h-[34px] px-3 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors ${
                            streamGame === g
                              ? 'bg-[#0A0A0C] text-white border-[#0A0A0C]'
                              : 'bg-zinc-100 text-zinc-700 border-transparent hover:border-black/15'
                          }`}
                        >
                          {g}
                        </button>
                      )
                    )}
                  </div>
                  <input
                    type="text"
                    required
                    value={streamGame}
                    onChange={(e) => setStreamGame(e.target.value)}
                    maxLength={60}
                    className="w-full min-h-[46px] rounded-2xl bg-zinc-100 border border-black/10 px-4 text-base focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                  />
                </div>

                {/* Broadcast Source: Camera, Screen Share, or Optional 50/50 Split */}
                <div>
                  <label className="block text-sm font-medium text-zinc-600 mb-1.5">
                    Broadcast Source
                  </label>
                  <div className="grid grid-cols-3 gap-1.5 p-1 bg-zinc-100 rounded-2xl">
                    <button
                      type="button"
                      onClick={() => setStreamSource('camera')}
                      className={`min-h-[42px] px-2 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                        streamSource === 'camera'
                          ? 'bg-[#0A0A0C] text-white'
                          : 'text-zinc-600 hover:text-[#0A0A0C]'
                      }`}
                    >
                      <Video className="w-4 h-4 shrink-0" />
                      <span>Camera</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setStreamSource('screen')}
                      className={`min-h-[42px] px-2 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                        streamSource === 'screen'
                          ? 'bg-[#0A0A0C] text-white'
                          : 'text-zinc-600 hover:text-[#0A0A0C]'
                      }`}
                    >
                      <MonitorUp className="w-4 h-4 shrink-0" />
                      <span>Screen</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setStreamSource('split')}
                      className={`min-h-[42px] px-2 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                        streamSource === 'split'
                          ? 'bg-[#0A0A0C] text-white'
                          : 'text-zinc-600 hover:text-[#0A0A0C]'
                      }`}
                    >
                      <Columns2 className="w-4 h-4 shrink-0" />
                      <span>Split 50/50</span>
                    </button>
                  </div>
                  {streamSource === 'split' && (
                    <p className="text-[11px] font-medium text-zinc-500 mt-1.5 px-1">
                      Top half shows your camera · Bottom half shares your game screen.
                    </p>
                  )}
                </div>

                {/* Audience */}
                <div>
                  <label className="block text-sm font-medium text-zinc-600 mb-1.5">
                    Audience
                  </label>
                  <div className="grid grid-cols-3 gap-1.5 p-1 bg-zinc-100 rounded-2xl">
                    {(
                      [
                        { id: 'everyone', label: 'Everyone', icon: Globe },
                        { id: 'gamers', label: 'Gamers', icon: Users },
                        { id: 'private', label: 'Only Me', icon: Lock },
                      ] as { id: StreamAudience; label: string; icon: typeof Globe }[]
                    ).map((opt) => {
                      const Icon = opt.icon;
                      const active = audience === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setAudience(opt.id)}
                          className={`min-h-[40px] px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                            active
                              ? 'bg-[#0A0A0C] text-white'
                              : 'text-zinc-600 hover:text-[#0A0A0C]'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Toggles: Mute & Disallow Comments */}
                <div className="space-y-2">
                  <label className="flex items-center justify-between min-h-[48px] px-4 rounded-2xl bg-zinc-100 cursor-pointer">
                    <span className="flex items-center gap-2.5 text-sm font-semibold text-[#0A0A0C]">
                      <MicOff className="w-4 h-4 text-zinc-600" />
                      <span>Start Muted</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={startMuted}
                      onChange={() => setStartMuted((v) => !v)}
                      className="w-4 h-4 accent-[#0A0A0C]"
                    />
                  </label>

                  <label className="flex items-center justify-between min-h-[48px] px-4 rounded-2xl bg-zinc-100 cursor-pointer">
                    <span className="flex items-center gap-2.5 text-sm font-semibold text-[#0A0A0C]">
                      <MessageSquareOff className="w-4 h-4 text-zinc-600" />
                      <span>Disallow Comments</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={disallowComments}
                      onChange={() => setDisallowComments((v) => !v)}
                      className="w-4 h-4 accent-[#0A0A0C]"
                    />
                  </label>

                  <label className="flex items-center justify-between min-h-[48px] px-4 rounded-2xl bg-zinc-100 cursor-pointer">
                    <span className="flex items-center gap-2.5 text-sm font-semibold text-[#0A0A0C]">
                      <Trophy className="w-4 h-4 text-amber-600" />
                      <span>Tournament Match Live</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={isTournamentStream}
                      onChange={() => setIsTournamentStream((v) => !v)}
                      className="w-4 h-4 accent-[#0A0A0C]"
                    />
                  </label>

                  {isTournamentStream && (
                    <input
                      type="text"
                      value={tournamentTitle}
                      onChange={(e) => setTournamentTitle(e.target.value)}
                      maxLength={120}
                      placeholder="Tournament name (e.g. Kodax Cup Quarterfinal)"
                      className="w-full min-h-[44px] rounded-2xl bg-zinc-100 border border-amber-300 px-4 text-sm focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                    />
                  )}
                </div>

                <button
                  type="submit"
                  disabled={creatingStream || !streamTitle.trim()}
                  className="w-full min-h-[50px] rounded-full bg-[#0A0A0C] text-white text-base font-bold hover:bg-zinc-800 disabled:opacity-50 transition-colors"
                >
                  {creatingStream ? 'Starting Broadcast...' : 'Go Live Now'}
                </button>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Streamer Profile Modal (opened by tapping top-left streamer avatar) */}
      <AnimatePresence>
        {streamerModalOpen && streamerProfile && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <motion.div
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="w-full sm:max-w-md max-h-[86dvh] flex flex-col bg-white text-[#0A0A0C] rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl"
            >
              {streamerProfile.coverUrl ? (
                <div className="relative h-28 w-full bg-zinc-100 shrink-0 overflow-hidden">
                  <button
                    type="button"
                    onClick={() =>
                      setStreamerLightbox({
                        url: streamerProfile.coverUrl!,
                        label: `${streamerProfile.displayName} cover`,
                      })
                    }
                    aria-label="View streamer cover fullscreen"
                    className="w-full h-full block cursor-zoom-in"
                  >
                    <img
                      src={streamerProfile.coverUrl}
                      alt={`${streamerProfile.displayName} cover`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => setStreamerModalOpen(false)}
                    aria-label="Close streamer profile"
                    className="absolute top-3 right-3 w-9 h-9 rounded-full bg-black/50 text-white flex items-center justify-center hover:bg-black/75 transition-colors z-10"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-end px-4 pt-3 shrink-0">
                  <button
                    type="button"
                    onClick={() => setStreamerModalOpen(false)}
                    aria-label="Close streamer profile"
                    className="w-9 h-9 rounded-full bg-zinc-100 text-[#0A0A0C] flex items-center justify-center hover:bg-zinc-200 transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              <div className="flex-1 overflow-y-auto px-5 pb-6 no-scrollbar">
                <div
                  className={`relative flex flex-col items-center text-center space-y-2.5 ${
                    streamerProfile.coverUrl ? '-mt-10' : 'pt-1'
                  }`}
                >
                  {streamerProfile.avatarUrl ? (
                    <button
                      type="button"
                      onClick={() =>
                        setStreamerLightbox({
                          url: streamerProfile.avatarUrl!,
                          label: streamerProfile.displayName,
                        })
                      }
                      aria-label="View streamer profile picture fullscreen"
                      className="w-20 h-20 rounded-full bg-[#0A0A0C] text-white border-4 border-white overflow-hidden flex items-center justify-center text-xl font-display font-bold shadow-md cursor-zoom-in"
                    >
                      <img
                        src={streamerProfile.avatarUrl}
                        alt={streamerProfile.displayName}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </button>
                  ) : (
                    <div className="w-20 h-20 rounded-full bg-[#0A0A0C] text-white border-4 border-white overflow-hidden flex items-center justify-center text-xl font-display font-bold shadow-md">
                      {streamerProfile.displayName.slice(0, 2).toUpperCase()}
                    </div>
                  )}

                  <div>
                    <div className="flex items-center justify-center gap-1.5">
                      <h3 className="font-display text-xl font-bold text-[#0A0A0C]">
                        {streamerProfile.displayName}
                      </h3>
                      {followingIds.has(streamerProfile.uid) &&
                        followerIds.has(streamerProfile.uid) && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                            Mutual
                          </span>
                        )}
                    </div>
                    <p className="text-sm text-zinc-500">
                      @{streamerProfile.handle}
                      {' · '}
                      <span className="font-semibold text-[#0A0A0C] font-mono-nums">
                        {formatCompactNumber(streamerFollowersCount)}
                      </span>{' '}
                      followers
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-zinc-600">
                    {streamerProfile.favoriteGame && (
                      <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-zinc-100 font-semibold text-[#0A0A0C]">
                        <Gamepad2 className="w-3.5 h-3.5" />
                        {streamerProfile.favoriteGame}
                      </span>
                    )}
                    {streamerProfile.region && (
                      <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-zinc-100 font-medium">
                        <MapPin className="w-3.5 h-3.5" />
                        {streamerProfile.region}
                      </span>
                    )}
                  </div>

                  {streamerProfile.bio && (
                    <p className="text-sm text-zinc-700 leading-relaxed max-w-sm">
                      {streamerProfile.bio}
                    </p>
                  )}

                  {streamerProfile.uid !== currentUserId && (() => {
                    const isFollowingStreamer = followingIds.has(streamerProfile.uid);
                    const isFollowerStreamer = followerIds.has(streamerProfile.uid);
                    const isMutual = isFollowingStreamer && isFollowerStreamer;
                    const dmRestricted = !canStartDirectMessage(
                      streamerProfile.dmPrivacy,
                      isMutual
                    );

                    return (
                      <div className="w-full space-y-2 mt-1">
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            disabled={followBusyUid === streamerProfile.uid}
                            onClick={() => void handleToggleFollowStreamer()}
                            className={`min-h-[44px] rounded-full text-sm font-bold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 ${
                              isFollowingStreamer
                                ? 'bg-zinc-100 hover:bg-zinc-200 text-[#0A0A0C]'
                                : 'bg-[#0A0A0C] hover:bg-zinc-800 text-white'
                            }`}
                          >
                            {isFollowingStreamer ? (
                              <>
                                <UserCheck className="w-4 h-4" />
                                <span>Following</span>
                              </>
                            ) : (
                              <>
                                <UserPlus className="w-4 h-4" />
                                <span>{isFollowerStreamer ? 'Follow Back' : 'Follow'}</span>
                              </>
                            )}
                          </button>

                          {onStartDirectChat && (
                            <button
                              type="button"
                              onClick={() => {
                                if (!currentUserId) {
                                  setStreamerModalOpen(false);
                                  onRequireAuth();
                                  return;
                                }
                                if (dmRestricted) {
                                  setStreamerDmNotice(
                                    `@${streamerProfile.handle} only accepts new DMs from Mutual Follows.`
                                  );
                                  return;
                                }
                                setStreamerModalOpen(false);
                                onStartDirectChat({
                                  uid: streamerProfile.uid,
                                  displayName: streamerProfile.displayName,
                                  handle: streamerProfile.handle,
                                  avatarUrl: streamerProfile.avatarUrl,
                                  favoriteGame: streamerProfile.favoriteGame,
                                  dmPrivacy: streamerProfile.dmPrivacy || 'everyone',
                                  searchable: true,
                                  updatedAtMs: Date.now(),
                                });
                              }}
                              className={`min-h-[44px] rounded-full text-sm font-bold flex items-center justify-center gap-1.5 transition-colors ${
                                dmRestricted
                                  ? 'bg-zinc-100 text-zinc-500 hover:bg-zinc-200'
                                  : 'bg-[#0A0A0C] text-white hover:bg-zinc-800'
                              }`}
                            >
                              {dmRestricted ? (
                                <Lock className="w-4 h-4" />
                              ) : (
                                <MessageCircle className="w-4 h-4" />
                              )}
                              <span>Message</span>
                            </button>
                          )}
                        </div>

                        {streamerDmNotice && (
                          <p className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                            {streamerDmNotice}
                          </p>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {/* Streamer's Posts */}
                <div className="mt-5 pt-4 border-t border-black/10 space-y-2.5">
                  <p className="text-xs font-bold text-zinc-500 uppercase tracking-wider">
                    Posts ({streamerPosts.length})
                  </p>
                  {streamerModalLoading ? (
                    <p className="text-sm text-zinc-500 py-4 text-center">Loading posts...</p>
                  ) : streamerPosts.length === 0 ? (
                    <p className="text-sm text-zinc-500 py-4 text-center">
                      No public posts shared yet.
                    </p>
                  ) : (
                    <div className="grid grid-cols-3 gap-1.5">
                      {streamerPosts.slice(0, 9).map((post) => {
                        const poster =
                          post.type === 'video' ? getVideoPosterUrl(post.mediaUrl) : '';
                        return (
                          <div
                            key={post.id}
                            className="relative aspect-[3/4] rounded-xl overflow-hidden bg-zinc-900"
                          >
                            {post.type === 'image' && post.mediaUrl ? (
                              <img
                                src={optimizeMediaDeliveryUrl(post.mediaUrl, 'image')}
                                alt={post.content}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : post.type === 'video' ? (
                              <>
                                {poster ? (
                                  <img
                                    src={poster}
                                    alt={post.content}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                ) : post.mediaUrl ? (
                                  <video
                                    src={`${optimizeMediaDeliveryUrl(post.mediaUrl, 'video')}#t=0.1`}
                                    muted
                                    playsInline
                                    preload="metadata"
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <div className="w-full h-full bg-zinc-900 flex items-center justify-center">
                                    <Play className="w-6 h-6 text-white/80" fill="currentColor" />
                                  </div>
                                )}
                                <div className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/55 text-white flex items-center justify-center">
                                  <Play className="w-3 h-3 ml-0.5" fill="currentColor" />
                                </div>
                              </>
                            ) : (
                              (() => {
                                const tTheme = getThoughtTheme(post.thoughtBg);
                                return (
                                  <div
                                    className={`w-full h-full ${tTheme.cardClass} ${tTheme.textClass} p-2 flex items-center justify-center`}
                                  >
                                    <p className="text-[11px] font-medium line-clamp-4">
                                      {post.content}
                                    </p>
                                  </div>
                                );
                              })()
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Fullscreen Streamer Avatar / Cover Lightbox */}
      <AnimatePresence>
        {streamerLightbox && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setStreamerLightbox(null)}
            className="fixed inset-0 z-[70] bg-black/95 flex flex-col items-center justify-center p-4"
          >
            <button
              type="button"
              onClick={() => setStreamerLightbox(null)}
              aria-label="Close image preview"
              className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src={streamerLightbox.url}
              alt={streamerLightbox.label}
              referrerPolicy="no-referrer"
              onClick={(e) => e.stopPropagation()}
              className="max-w-full max-h-[82dvh] object-contain rounded-2xl shadow-2xl"
            />
            <p className="mt-3 text-sm font-semibold text-white/85">{streamerLightbox.label}</p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
