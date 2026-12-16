import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  ArrowLeft,
  Clock,
  Film,
  Gamepad2,
  Heart,
  Lock,
  MessageCircle,
  Play,
  Radio,
  Search,
  Trophy,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { db } from '../firebase';
import {
  ChatThread,
  FeedPost,
  GamerDirectoryEntry,
  LiveStream,
  Tournament,
  UserProfile,
} from '../types';
import { getVideoPosterUrl, optimizeMediaDeliveryUrl } from '../utils/cloudinary';
import { canStartDirectMessage, followUser, unfollowUser } from '../utils/follows';
import { formatRelativeTime } from '../utils/media';
import { extractTimestampMs, isStreamFreshlyLive } from '../utils/streams';
import { getThoughtTheme } from '../utils/thoughtThemes';
import { FeedVideoPlayer } from './FeedVideoPlayer';

interface FullScreenSearchModalProps {
  open: boolean;
  currentUserId: string | null;
  profile: UserProfile | null;
  onClose: () => void;
  onRequireAuth: () => void;
  onStartDirectChat: (gamer: GamerDirectoryEntry) => void;
  onOpenTournament: (tournamentId: string) => void;
  onWatchStream: (streamId: string) => void;
  onOpenGroup: (chatId: string) => void;
  onOpenHomeFeed: () => void;
}

type SearchTab = 'top' | 'accounts' | 'posts' | 'arena' | 'live' | 'groups';

const RECENT_SEARCHES_KEY = 'kodax_recent_searches_v1';
const MAX_RECENT_SEARCHES = 8;

function loadRecentSearches(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => String(item || '').trim())
      .filter(Boolean)
      .slice(0, MAX_RECENT_SEARCHES);
  } catch {
    return [];
  }
}

function persistRecentSearches(items: string[]) {
  try {
    window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export function FullScreenSearchModal({
  open,
  currentUserId,
  profile,
  onClose,
  onRequireAuth,
  onStartDirectChat,
  onOpenTournament,
  onWatchStream,
  onOpenGroup,
  onOpenHomeFeed,
}: FullScreenSearchModalProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<SearchTab>('top');
  const [recentSearches, setRecentSearches] = useState<string[]>(() => loadRecentSearches());
  const [selectedPost, setSelectedPost] = useState<FeedPost | null>(null);
  const [selectedGamer, setSelectedGamer] = useState<GamerDirectoryEntry | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);

  const [gamers, setGamers] = useState<GamerDirectoryEntry[]>([]);
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [streams, setStreams] = useState<LiveStream[]>([]);
  const [groups, setGroups] = useState<ChatThread[]>([]);

  const [followingIds, setFollowingIds] = useState<Set<string>>(new Set());
  const [followerIds, setFollowerIds] = useState<Set<string>>(new Set());
  const [followBusyUid, setFollowBusyUid] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStatusNotice(null);
    setSelectedPost(null);
    setSelectedGamer(null);
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [open]);

  // Public collections (posts, tournaments, streams)
  useEffect(() => {
    if (!open) return;

    const unsubPosts = onSnapshot(
      query(collection(db, 'posts'), where('visibility', '==', 'public'), limit(60)),
      (snap) => {
        const list: FeedPost[] = snap.docs
          .filter((d) => !d.id.startsWith('starter-post-'))
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              authorId: String(data.authorId || ''),
              authorName: String(data.authorName || 'Player'),
              authorHandle: String(data.authorHandle || 'player'),
              authorAvatar: data.authorAvatar ? String(data.authorAvatar) : undefined,
              type: (data.type as FeedPost['type']) || 'thought',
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
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        setPosts(list);
      },
      () => {}
    );

    const unsubTournaments = onSnapshot(
      query(collection(db, 'tournaments'), where('visibility', '==', 'public'), limit(40)),
      (snap) => {
        const list: Tournament[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              title: String(data.title || 'Tournament'),
              gameTitle: String(data.gameTitle || 'Gaming'),
              format: (data.format === 'squad' ? 'squad' : '1v1') as Tournament['format'],
              maxParticipants: Number(data.maxParticipants || 8),
              participantIds: Array.isArray(data.participantIds)
                ? data.participantIds.map(String)
                : [],
              participantCount: Number(data.participantCount || 0),
              organizerId: String(data.organizerId || ''),
              organizerName: String(data.organizerName || 'Organizer'),
              organizerHandle: String(data.organizerHandle || 'host'),
              bannerUrl: data.bannerUrl ? String(data.bannerUrl) : undefined,
              scheduledAtText: String(data.scheduledAtText || 'TBD'),
              status: (data.status as Tournament['status']) || 'open',
              visibility: 'public' as const,
              createdAtMs:
                data.createdAt && typeof data.createdAt.toMillis === 'function'
                  ? data.createdAt.toMillis()
                  : Date.now(),
              updatedAtMs:
                data.updatedAt && typeof data.updatedAt.toMillis === 'function'
                  ? data.updatedAt.toMillis()
                  : Date.now(),
            };
          })
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        setTournaments(list);
      },
      () => {}
    );

    const unsubStreams = onSnapshot(
      query(collection(db, 'streams'), where('visibility', '==', 'public'), limit(25)),
      (snap) => {
        const nowMs = Date.now();
        const list: LiveStream[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              hostId: String(data.hostId || ''),
              hostName: String(data.hostName || 'Streamer'),
              hostHandle: String(data.hostHandle || 'live'),
              hostAvatar: data.hostAvatar ? String(data.hostAvatar) : undefined,
              title: String(data.title || 'Live Match'),
              gameTitle: String(data.gameTitle || 'Gaming'),
              videoMode: (data.videoMode as LiveStream['videoMode']) || 'zego',
              posterUrl: String(data.posterUrl || ''),
              visibility: 'public' as const,
              isLive: Boolean(data.isLive),
              viewerCount: Number(data.viewerCount || 0),
              startedAtMs:
                data.startedAt && typeof data.startedAt.toMillis === 'function'
                  ? data.startedAt.toMillis()
                  : Date.now(),
              updatedAtMs: extractTimestampMs(data.updatedAt),
            };
          })
          .filter((s) => isStreamFreshlyLive(s, nowMs));
        setStreams(list);
      },
      () => {}
    );

    return () => {
      unsubPosts();
      unsubTournaments();
      unsubStreams();
    };
  }, [open]);

  // Signed-in collections (gamerDirectory, public groups, follows)
  useEffect(() => {
    if (!open || !currentUserId) {
      setGamers([]);
      setGroups([]);
      setFollowingIds(new Set());
      setFollowerIds(new Set());
      return;
    }

    const unsubGamers = onSnapshot(
      query(collection(db, 'gamerDirectory'), where('searchable', '==', true), limit(80)),
      (snap) => {
        const list: GamerDirectoryEntry[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              uid: String(data.uid || d.id),
              displayName: String(data.displayName || 'Player'),
              handle: String(data.handle || 'player'),
              avatarUrl: data.avatarUrl ? String(data.avatarUrl) : undefined,
              favoriteGame: data.favoriteGame ? String(data.favoriteGame) : undefined,
              dmPrivacy: data.dmPrivacy === 'mutuals' ? ('mutuals' as const) : ('everyone' as const),
              searchable: true as const,
              updatedAtMs:
                data.updatedAt && typeof data.updatedAt.toMillis === 'function'
                  ? data.updatedAt.toMillis()
                  : Date.now(),
            };
          })
          .filter((g) => g.uid !== currentUserId);
        setGamers(list);
      },
      () => {}
    );

    const unsubGroups = onSnapshot(
      query(collection(db, 'chats'), where('isPublicGroup', '==', true), limit(30)),
      (snap) => {
        const list: ChatThread[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              type: (data.type === 'group' ? 'group' : 'direct') as ChatThread['type'],
              name: String(data.name || 'Group'),
              description: data.description ? String(data.description) : undefined,
              avatarUrl: data.avatarUrl ? String(data.avatarUrl) : undefined,
              isPublicGroup: Boolean(data.isPublicGroup),
              createdBy: String(data.createdBy || ''),
              participantIds: Array.isArray(data.participantIds)
                ? data.participantIds.map(String)
                : [],
              adminIds: Array.isArray(data.adminIds) ? data.adminIds.map(String) : [],
              lastMessageText: String(data.lastMessageText || ''),
              lastMessageSenderName: String(data.lastMessageSenderName || ''),
              lastMessageAtMs:
                data.lastMessageAt && typeof data.lastMessageAt.toMillis === 'function'
                  ? data.lastMessageAt.toMillis()
                  : Date.now(),
              createdAtMs:
                data.createdAt && typeof data.createdAt.toMillis === 'function'
                  ? data.createdAt.toMillis()
                  : Date.now(),
              updatedAtMs:
                data.updatedAt && typeof data.updatedAt.toMillis === 'function'
                  ? data.updatedAt.toMillis()
                  : Date.now(),
            };
          })
          .filter((c) => c.type === 'group');
        setGroups(list);
      },
      () => {}
    );

    const unsubFollowing = onSnapshot(
      query(
        collection(db, 'users', currentUserId, 'following'),
        where('userId', '==', currentUserId),
        limit(200)
      ),
      (snap) => setFollowingIds(new Set(snap.docs.map((d) => d.id))),
      () => {}
    );

    const unsubFollowers = onSnapshot(
      query(
        collection(db, 'users', currentUserId, 'followers'),
        where('userId', '==', currentUserId),
        limit(200)
      ),
      (snap) => setFollowerIds(new Set(snap.docs.map((d) => d.id))),
      () => {}
    );

    return () => {
      unsubGamers();
      unsubGroups();
      unsubFollowing();
      unsubFollowers();
    };
  }, [open, currentUserId]);

  const saveRecentSearch = (term: string) => {
    const cleaned = term.trim();
    if (!cleaned) return;
    setRecentSearches((prev) => {
      const next = [
        cleaned,
        ...prev.filter((item) => item.toLowerCase() !== cleaned.toLowerCase()),
      ].slice(0, MAX_RECENT_SEARCHES);
      persistRecentSearches(next);
      return next;
    });
  };

  const removeRecentSearch = (term: string) => {
    setRecentSearches((prev) => {
      const next = prev.filter((item) => item !== term);
      persistRecentSearches(next);
      return next;
    });
  };

  const clearAllRecentSearches = () => {
    setRecentSearches([]);
    persistRecentSearches([]);
  };

  const handleToggleFollow = async (gamer: GamerDirectoryEntry) => {
    if (!currentUserId || !profile) {
      onRequireAuth();
      return;
    }
    setFollowBusyUid(gamer.uid);
    try {
      if (followingIds.has(gamer.uid)) {
        await unfollowUser(currentUserId, gamer.uid);
      } else {
        await followUser(currentUserId, profile, {
          uid: gamer.uid,
          displayName: gamer.displayName,
          handle: gamer.handle,
          avatarUrl: gamer.avatarUrl,
        });
      }
    } finally {
      setFollowBusyUid(null);
    }
  };

  const handleDirectChat = (gamer: GamerDirectoryEntry) => {
    if (!currentUserId) {
      onRequireAuth();
      return;
    }
    const isMutual = followingIds.has(gamer.uid) && followerIds.has(gamer.uid);
    if (!canStartDirectMessage(gamer.dmPrivacy, isMutual)) {
      setStatusNotice(`@${gamer.handle} only accepts messages from mutual followers.`);
      return;
    }
    saveRecentSearch(`@${gamer.handle}`);
    onClose();
    onStartDirectChat(gamer);
  };

  const q = searchQuery.trim().toLowerCase();
  const hasQuery = q.length > 0;

  const filteredGamers = useMemo(
    () =>
      gamers.filter(
        (g) =>
          !q ||
          g.displayName.toLowerCase().includes(q) ||
          g.handle.toLowerCase().includes(q) ||
          (g.favoriteGame || '').toLowerCase().includes(q)
      ),
    [gamers, q]
  );

  const filteredPosts = useMemo(
    () =>
      posts.filter(
        (p) =>
          !q ||
          p.content.toLowerCase().includes(q) ||
          p.authorName.toLowerCase().includes(q) ||
          p.authorHandle.toLowerCase().includes(q) ||
          p.gameTag.toLowerCase().includes(q)
      ),
    [posts, q]
  );

  const filteredTournaments = useMemo(
    () =>
      tournaments.filter(
        (t) =>
          !q ||
          t.title.toLowerCase().includes(q) ||
          t.gameTitle.toLowerCase().includes(q) ||
          t.organizerHandle.toLowerCase().includes(q)
      ),
    [tournaments, q]
  );

  const filteredStreams = useMemo(
    () =>
      streams.filter(
        (s) =>
          !q ||
          s.title.toLowerCase().includes(q) ||
          s.gameTitle.toLowerCase().includes(q) ||
          s.hostHandle.toLowerCase().includes(q)
      ),
    [streams, q]
  );

  const filteredGroups = useMemo(
    () =>
      groups.filter(
        (g) =>
          !q ||
          g.name.toLowerCase().includes(q) ||
          (g.description || '').toLowerCase().includes(q)
      ),
    [groups, q]
  );

  // Instagram Explore feed merges active live streams + public posts
  const explorePosts = useMemo(() => {
    const mediaFirst = posts.filter((p) => p.type !== 'thought' || p.content.trim().length > 0);
    return mediaFirst.slice(0, 45);
  }, [posts]);

  if (!open) return null;

  const totalResults =
    filteredGamers.length +
    filteredPosts.length +
    filteredTournaments.length +
    filteredStreams.length +
    filteredGroups.length;

  const renderPostGridTile = (p: FeedPost) => {
    const theme = getThoughtTheme(p.thoughtBg);
    const posterUrl =
      p.type === 'video' ? getVideoPosterUrl(p.mediaUrl) : null;
    const imageUrl =
      p.type === 'image' && p.mediaUrl
        ? optimizeMediaDeliveryUrl(p.mediaUrl, 'image')
        : null;

    return (
      <button
        key={p.id}
        type="button"
        onClick={() => {
          if (hasQuery) saveRecentSearch(searchQuery);
          setSelectedPost(p);
        }}
        className="relative aspect-square bg-zinc-100 overflow-hidden group text-left focus:outline-none"
      >
        {p.type === 'image' && imageUrl ? (
          <img
            src={imageUrl}
            alt={p.content || p.gameTag}
            referrerPolicy="no-referrer"
            loading="lazy"
            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
          />
        ) : p.type === 'video' ? (
          posterUrl ? (
            <img
              src={posterUrl}
              alt={p.content || p.gameTag}
              referrerPolicy="no-referrer"
              loading="lazy"
              className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
            />
          ) : (
            <div className="w-full h-full bg-[#111218] text-white flex flex-col items-center justify-center p-2 text-center">
              <Film className="w-5 h-5 text-zinc-400 mb-1" />
              <span className="text-[10px] font-semibold text-zinc-300 line-clamp-2">
                {p.content || p.gameTag}
              </span>
            </div>
          )
        ) : (
          <div
            className={`w-full h-full ${theme.cardClass} ${theme.textClass} p-2.5 flex flex-col justify-between`}
          >
            <span className="text-[9px] font-bold uppercase tracking-wider opacity-75 truncate">
              {p.gameTag}
            </span>
            <p className="text-[11px] sm:text-xs font-bold leading-snug line-clamp-4">
              {p.content}
            </p>
            <span className="text-[9px] opacity-70 truncate">@{p.authorHandle}</span>
          </div>
        )}

        {p.type === 'video' && (
          <span className="absolute top-1.5 right-1.5 w-6 h-6 rounded-md bg-black/55 backdrop-blur-sm text-white flex items-center justify-center">
            <Play className="w-3 h-3 fill-white ml-0.5" />
          </span>
        )}
      </button>
    );
  };

  const renderGamerRow = (g: GamerDirectoryEntry) => {
    const isFollowing = followingIds.has(g.uid);
    const isFollower = followerIds.has(g.uid);
    const isMutual = isFollowing && isFollower;
    const dmLocked = !canStartDirectMessage(g.dmPrivacy, isMutual);

    return (
      <div
        key={g.uid}
        className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-zinc-50 transition-colors"
      >
        <button
          type="button"
          onClick={() => {
            saveRecentSearch(`@${g.handle}`);
            setSelectedGamer(g);
          }}
          className="flex items-center gap-3 min-w-0 flex-1 text-left"
        >
          <div className="w-12 h-12 rounded-full bg-zinc-900 text-white flex items-center justify-center text-xs font-bold shrink-0 overflow-hidden ring-1 ring-black/10">
            {g.avatarUrl ? (
              <img
                src={g.avatarUrl}
                alt={g.displayName}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              g.displayName.slice(0, 2).toUpperCase()
            )}
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-[#0A0A0C] truncate">
              {g.handle}
            </p>
            <p className="text-xs text-zinc-500 truncate">
              {g.displayName}
              {g.favoriteGame ? ` · ${g.favoriteGame}` : ''}
            </p>
          </div>
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={followBusyUid === g.uid}
            onClick={() => void handleToggleFollow(g)}
            className={`min-h-[34px] px-3.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 transition-colors ${
              isFollowing
                ? 'bg-zinc-100 text-[#0A0A0C] hover:bg-zinc-200'
                : 'bg-[#0095F6] text-white hover:bg-[#0081D6]'
            }`}
          >
            {isFollowing ? (
              <UserCheck className="w-3.5 h-3.5" />
            ) : (
              <UserPlus className="w-3.5 h-3.5" />
            )}
            <span>{isFollowing ? 'Following' : 'Follow'}</span>
          </button>
          <button
            type="button"
            onClick={() => handleDirectChat(g)}
            aria-label={`Message ${g.displayName}`}
            className="min-h-[34px] min-w-[34px] rounded-lg bg-zinc-100 hover:bg-zinc-200 text-[#0A0A0C] flex items-center justify-center"
          >
            {dmLocked ? (
              <Lock className="w-3.5 h-3.5 text-zinc-400" />
            ) : (
              <MessageCircle className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>
    );
  };

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 12 }}
        transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
        className="fixed inset-0 z-50 bg-white flex flex-col w-full h-dvh overflow-hidden pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
      >
        {/* Instagram-style Sticky Search Header */}
        <div className="bg-white border-b border-black/10 shrink-0">
          <div className="max-w-3xl mx-auto px-3 pt-2.5 pb-2.5 flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (selectedPost) {
                  setSelectedPost(null);
                } else {
                  onClose();
                }
              }}
              aria-label={selectedPost ? 'Back to search' : 'Close search'}
              className="min-h-[40px] min-w-[40px] -ml-1 rounded-full hover:bg-black/5 text-[#0A0A0C] flex items-center justify-center shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>

            {selectedPost ? (
              <div className="flex-1 min-w-0">
                <p className="text-base font-bold text-[#0A0A0C] truncate">Explore</p>
              </div>
            ) : (
              <>
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={inputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && searchQuery.trim()) {
                        saveRecentSearch(searchQuery);
                      }
                    }}
                    placeholder="Search"
                    className="w-full h-9 rounded-xl bg-zinc-100 pl-9 pr-8 text-sm text-[#0A0A0C] placeholder:text-zinc-500 focus:outline-none"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search query"
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-zinc-300/80 text-zinc-700 flex items-center justify-center"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {hasQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="px-2 py-1 text-sm font-medium text-[#0A0A0C] shrink-0"
                  >
                    Cancel
                  </button>
                )}
              </>
            )}
          </div>

          {/* Instagram-style Underlined Tabs (only shown when typing a query) */}
          {!selectedPost && hasQuery && (
            <div className="max-w-3xl mx-auto flex items-center overflow-x-auto no-scrollbar border-t border-black/5">
              {(
                [
                  { id: 'top', label: 'Top' },
                  { id: 'accounts', label: 'Accounts' },
                  { id: 'posts', label: 'Posts' },
                  { id: 'arena', label: 'Arena' },
                  { id: 'live', label: 'Live' },
                  { id: 'groups', label: 'Groups' },
                ] as { id: SearchTab; label: string }[]
              ).map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`flex-1 min-w-[72px] py-2.5 text-xs font-bold whitespace-nowrap border-b-2 transition-colors ${
                      isActive
                        ? 'border-[#0A0A0C] text-[#0A0A0C]'
                        : 'border-transparent text-zinc-500 hover:text-[#0A0A0C]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto bg-white">
          {selectedPost ? (
            /* Instagram Explore Post Detail View */
            <div className="max-w-xl mx-auto pb-12">
              <div className="px-4 py-3 flex items-center justify-between gap-3 border-b border-black/5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-zinc-900 text-white flex items-center justify-center text-xs font-bold overflow-hidden shrink-0">
                    {selectedPost.authorAvatar ? (
                      <img
                        src={selectedPost.authorAvatar}
                        alt={selectedPost.authorName}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      selectedPost.authorName.slice(0, 2).toUpperCase()
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#0A0A0C] truncate">
                      {selectedPost.authorHandle}
                    </p>
                    <p className="text-[11px] text-zinc-500 truncate">
                      {selectedPost.gameTag} · {formatRelativeTime(selectedPost.createdAtMs)}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenHomeFeed();
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#0A0A0C] text-white text-xs font-bold shrink-0"
                >
                  Open in Feed
                </button>
              </div>

              {selectedPost.type === 'image' && selectedPost.mediaUrl ? (
                <div className="w-full bg-black max-h-[65vh] flex items-center justify-center overflow-hidden">
                  <img
                    src={optimizeMediaDeliveryUrl(selectedPost.mediaUrl, 'image')}
                    alt={selectedPost.content}
                    referrerPolicy="no-referrer"
                    className="w-full max-h-[65vh] object-contain"
                  />
                </div>
              ) : selectedPost.type === 'video' ? (
                <div className="w-full aspect-[4/5] max-h-[65vh] bg-black overflow-hidden">
                  <FeedVideoPlayer
                    postId={selectedPost.id}
                    mediaUrl={selectedPost.mediaUrl}
                    mediaChunkCount={selectedPost.mediaChunkCount}
                  />
                </div>
              ) : (
                <div
                  className={`w-full aspect-square max-h-[420px] p-8 flex flex-col justify-center ${getThoughtTheme(selectedPost.thoughtBg).cardClass} ${getThoughtTheme(selectedPost.thoughtBg).textClass}`}
                >
                  <p className="text-xs font-bold uppercase tracking-wider opacity-75 mb-2">
                    {selectedPost.gameTag}
                  </p>
                  <p className="text-xl font-bold leading-snug">{selectedPost.content}</p>
                </div>
              )}

              <div className="px-4 py-3 space-y-2">
                <div className="flex items-center gap-4 text-xs font-semibold text-zinc-700">
                  <span className="inline-flex items-center gap-1.5">
                    <Heart className="w-4 h-4" />
                    {selectedPost.likeCount} likes
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <MessageCircle className="w-4 h-4" />
                    {selectedPost.commentCount} comments
                  </span>
                </div>
                {selectedPost.type !== 'thought' && selectedPost.content && (
                  <p className="text-sm text-[#0A0A0C]">
                    <span className="font-bold mr-1.5">{selectedPost.authorHandle}</span>
                    {selectedPost.content}
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="max-w-3xl mx-auto pb-14">
              {statusNotice && (
                <div className="mx-3 mt-3 rounded-xl bg-zinc-100 border border-black/10 px-3.5 py-2 text-xs font-semibold text-[#0A0A0C] flex items-center justify-between gap-2">
                  <span>{statusNotice}</span>
                  <button type="button" onClick={() => setStatusNotice(null)}>
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {!hasQuery ? (
                /* DEFAULT STATE: Instagram Recent Searches + Explore Mosaic Grid */
                <div>
                  {recentSearches.length > 0 && (
                    <section className="px-4 py-3 border-b border-black/5">
                      <div className="flex items-center justify-between mb-2">
                        <h3 className="text-xs font-bold text-[#0A0A0C]">Recent</h3>
                        <button
                          type="button"
                          onClick={clearAllRecentSearches}
                          className="text-xs font-semibold text-[#0095F6]"
                        >
                          Clear all
                        </button>
                      </div>
                      <div className="space-y-1">
                        {recentSearches.map((term) => (
                          <div
                            key={term}
                            className="flex items-center justify-between gap-2 py-1"
                          >
                            <button
                              type="button"
                              onClick={() => setSearchQuery(term)}
                              className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                            >
                              <div className="w-8 h-8 rounded-full border border-black/10 flex items-center justify-center text-zinc-500 shrink-0">
                                <Clock className="w-4 h-4" />
                              </div>
                              <span className="text-sm text-[#0A0A0C] truncate">{term}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => removeRecentSearch(term)}
                              aria-label={`Remove ${term}`}
                              className="w-7 h-7 flex items-center justify-center text-zinc-400 hover:text-zinc-700"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Instagram 3-column Explore Grid */}
                  {streams.length === 0 && explorePosts.length === 0 ? (
                    <div className="px-4 py-16 text-center space-y-2">
                      <Search className="w-8 h-8 mx-auto text-zinc-300" />
                      <p className="text-sm font-bold text-[#0A0A0C]">Explore is quiet</p>
                      <p className="text-xs text-zinc-500">
                        Search players, tournaments, groups, or posts above.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-[2px] bg-white pt-[2px]">
                      {streams.map((s) => (
                        <button
                          key={`explore-live-${s.id}`}
                          type="button"
                          onClick={() => {
                            saveRecentSearch(s.title);
                            onClose();
                            onWatchStream(s.id);
                          }}
                          className="relative aspect-square bg-zinc-950 overflow-hidden group text-left"
                        >
                          {s.posterUrl ? (
                            <img
                              src={s.posterUrl}
                              alt={s.title}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover opacity-85 group-hover:scale-[1.03] transition-transform duration-300"
                            />
                          ) : (
                            <div className="w-full h-full bg-gradient-to-br from-zinc-900 to-black" />
                          )}
                          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/30" />
                          <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-red-600 text-white text-[9px] font-extrabold uppercase tracking-wider flex items-center gap-1">
                            <Radio className="w-2.5 h-2.5" />
                            LIVE
                          </span>
                          <div className="absolute bottom-1.5 inset-x-1.5 text-white">
                            <p className="text-[11px] font-bold truncate">{s.title}</p>
                            <p className="text-[9px] text-zinc-300 truncate">
                              @{s.hostHandle} · {s.viewerCount}
                            </p>
                          </div>
                        </button>
                      ))}
                      {explorePosts.map(renderPostGridTile)}
                    </div>
                  )}
                </div>
              ) : (
                /* ACTIVE SEARCH STATE */
                <div className="pt-1">
                  {totalResults === 0 && (
                    <div className="px-6 py-16 text-center space-y-2">
                      <Search className="w-8 h-8 mx-auto text-zinc-300" />
                      <p className="text-sm font-bold text-[#0A0A0C]">
                        No results found for "{searchQuery.trim()}"
                      </p>
                      <p className="text-xs text-zinc-500">
                        {currentUserId
                          ? 'Try searching a @handle, game like DLS 27, group, or tournament.'
                          : 'Sign in to also search gamer accounts and public groups.'}
                      </p>
                    </div>
                  )}

                  {/* TOP TAB */}
                  {activeTab === 'top' && (
                    <div className="space-y-4">
                      {filteredGamers.length > 0 && (
                        <div className="divide-y divide-black/5">
                          {filteredGamers.slice(0, 6).map(renderGamerRow)}
                        </div>
                      )}

                      {filteredStreams.length > 0 && (
                        <section className="px-3 space-y-2">
                          <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500 px-1">
                            Live Now
                          </h3>
                          <div className="space-y-1.5">
                            {filteredStreams.slice(0, 4).map((s) => (
                              <button
                                key={s.id}
                                type="button"
                                onClick={() => {
                                  saveRecentSearch(searchQuery);
                                  onClose();
                                  onWatchStream(s.id);
                                }}
                                className="w-full p-3 rounded-xl bg-zinc-950 text-white flex items-center justify-between gap-3 text-left"
                              >
                                <div className="min-w-0">
                                  <p className="text-sm font-bold truncate">{s.title}</p>
                                  <p className="text-xs text-zinc-400 truncate">
                                    @{s.hostHandle} · {s.gameTitle} · {s.viewerCount} watching
                                  </p>
                                </div>
                                <span className="px-2.5 py-1 rounded-md bg-red-600 text-white text-[11px] font-bold shrink-0">
                                  LIVE
                                </span>
                              </button>
                            ))}
                          </div>
                        </section>
                      )}

                      {filteredTournaments.length > 0 && (
                        <section className="px-3 space-y-1.5">
                          <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500 px-1">
                            Arena
                          </h3>
                          {filteredTournaments.slice(0, 4).map((t) => (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => {
                                saveRecentSearch(searchQuery);
                                onClose();
                                onOpenTournament(t.id);
                              }}
                              className="w-full px-3 py-2.5 rounded-xl hover:bg-zinc-50 border border-black/5 flex items-center justify-between gap-3 text-left"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="w-10 h-10 rounded-lg bg-zinc-100 flex items-center justify-center text-[#0A0A0C] shrink-0">
                                  <Trophy className="w-4 h-4" />
                                </div>
                                <div className="min-w-0">
                                  <p className="text-sm font-bold text-[#0A0A0C] truncate">
                                    {t.title}
                                  </p>
                                  <p className="text-xs text-zinc-500 truncate">
                                    {t.gameTitle} · {t.participantCount}/{t.maxParticipants}
                                  </p>
                                </div>
                              </div>
                              <span className="text-xs font-bold text-[#0095F6] shrink-0">
                                View
                              </span>
                            </button>
                          ))}
                        </section>
                      )}

                      {filteredGroups.length > 0 && (
                        <section className="px-3 space-y-1.5">
                          <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500 px-1">
                            Groups
                          </h3>
                          {filteredGroups.slice(0, 4).map((g) => (
                            <button
                              key={g.id}
                              type="button"
                              onClick={() => {
                                saveRecentSearch(searchQuery);
                                onClose();
                                onOpenGroup(g.id);
                              }}
                              className="w-full px-3 py-2.5 rounded-xl hover:bg-zinc-50 border border-black/5 flex items-center justify-between gap-3 text-left"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="w-10 h-10 rounded-full bg-zinc-100 flex items-center justify-center text-[#0A0A0C] shrink-0 overflow-hidden">
                                  {g.avatarUrl ? (
                                    <img
                                      src={g.avatarUrl}
                                      alt={g.name}
                                      referrerPolicy="no-referrer"
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <Users className="w-4 h-4" />
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <p className="text-sm font-bold text-[#0A0A0C] truncate">
                                    {g.name}
                                  </p>
                                  <p className="text-xs text-zinc-500 truncate">
                                    {g.participantIds.length} members
                                  </p>
                                </div>
                              </div>
                              <span className="text-xs font-bold text-[#0095F6] shrink-0">
                                Open
                              </span>
                            </button>
                          ))}
                        </section>
                      )}

                      {filteredPosts.length > 0 && (
                        <section className="space-y-2">
                          <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500 px-4">
                            Posts
                          </h3>
                          <div className="grid grid-cols-3 gap-[2px]">
                            {filteredPosts.slice(0, 24).map(renderPostGridTile)}
                          </div>
                        </section>
                      )}
                    </div>
                  )}

                  {/* ACCOUNTS TAB */}
                  {activeTab === 'accounts' && (
                    <div>
                      {!currentUserId ? (
                        <div className="m-4 rounded-2xl bg-zinc-50 border border-black/10 p-6 text-center space-y-2">
                          <p className="text-sm font-bold text-[#0A0A0C]">
                            Sign in to search accounts
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onRequireAuth();
                            }}
                            className="min-h-[38px] px-5 rounded-lg bg-[#0095F6] text-white text-xs font-bold"
                          >
                            Sign In
                          </button>
                        </div>
                      ) : filteredGamers.length > 0 ? (
                        <div className="divide-y divide-black/5">
                          {filteredGamers.map(renderGamerRow)}
                        </div>
                      ) : (
                        <p className="px-4 py-10 text-center text-xs text-zinc-500">
                          No matching accounts found.
                        </p>
                      )}
                    </div>
                  )}

                  {/* POSTS TAB */}
                  {activeTab === 'posts' &&
                    (filteredPosts.length > 0 ? (
                      <div className="grid grid-cols-3 gap-[2px]">
                        {filteredPosts.map(renderPostGridTile)}
                      </div>
                    ) : (
                      <p className="px-4 py-10 text-center text-xs text-zinc-500">
                        No matching posts found.
                      </p>
                    ))}

                  {/* ARENA TAB */}
                  {activeTab === 'arena' &&
                    (filteredTournaments.length > 0 ? (
                      <div className="divide-y divide-black/5">
                        {filteredTournaments.map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => {
                              saveRecentSearch(searchQuery);
                              onClose();
                              onOpenTournament(t.id);
                            }}
                            className="w-full px-4 py-3 hover:bg-zinc-50 flex items-center justify-between gap-3 text-left"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-11 h-11 rounded-xl bg-zinc-100 flex items-center justify-center text-[#0A0A0C] shrink-0 overflow-hidden">
                                {t.bannerUrl ? (
                                  <img
                                    src={t.bannerUrl}
                                    alt={t.title}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <Trophy className="w-5 h-5" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <p className="text-sm font-bold text-[#0A0A0C] truncate">
                                  {t.title}
                                </p>
                                <p className="text-xs text-zinc-500 truncate">
                                  {t.gameTitle} · {t.maxParticipants === 2 ? '1v1 Match' : t.format.toUpperCase()} · {t.participantCount}/{t.maxParticipants} · {t.status.toUpperCase()}
                                </p>
                              </div>
                            </div>
                            <span className="px-3 py-1.5 rounded-lg bg-[#0A0A0C] text-white text-xs font-bold shrink-0">
                              Open
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="px-4 py-10 text-center text-xs text-zinc-500">
                        No matching tournaments found.
                      </p>
                    ))}

                  {/* LIVE TAB */}
                  {activeTab === 'live' &&
                    (filteredStreams.length > 0 ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 p-3">
                        {filteredStreams.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => {
                              saveRecentSearch(searchQuery);
                              onClose();
                              onWatchStream(s.id);
                            }}
                            className="relative aspect-[3/4] rounded-xl bg-zinc-950 overflow-hidden text-left group"
                          >
                            {s.posterUrl ? (
                              <img
                                src={s.posterUrl}
                                alt={s.title}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover opacity-85 group-hover:scale-105 transition-transform"
                              />
                            ) : (
                              <div className="w-full h-full bg-gradient-to-br from-zinc-900 to-black" />
                            )}
                            <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-black/25" />
                            <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-red-600 text-white text-[10px] font-extrabold uppercase flex items-center gap-1">
                              <Radio className="w-2.5 h-2.5" />
                              LIVE
                            </span>
                            <div className="absolute bottom-2 inset-x-2 text-white">
                              <p className="text-xs font-bold truncate">{s.title}</p>
                              <p className="text-[10px] text-zinc-300 truncate">
                                @{s.hostHandle} · {s.viewerCount} watching
                              </p>
                            </div>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="px-4 py-10 text-center text-xs text-zinc-500">
                        No matching live streams right now.
                      </p>
                    ))}

                  {/* GROUPS TAB */}
                  {activeTab === 'groups' &&
                    (filteredGroups.length > 0 ? (
                      <div className="divide-y divide-black/5">
                        {filteredGroups.map((g) => (
                          <button
                            key={g.id}
                            type="button"
                            onClick={() => {
                              saveRecentSearch(searchQuery);
                              onClose();
                              onOpenGroup(g.id);
                            }}
                            className="w-full px-4 py-3 hover:bg-zinc-50 flex items-center justify-between gap-3 text-left"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-11 h-11 rounded-full bg-zinc-100 flex items-center justify-center text-[#0A0A0C] shrink-0 overflow-hidden">
                                {g.avatarUrl ? (
                                  <img
                                    src={g.avatarUrl}
                                    alt={g.name}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <Gamepad2 className="w-5 h-5" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <p className="text-sm font-bold text-[#0A0A0C] truncate">
                                  {g.name}
                                </p>
                                <p className="text-xs text-zinc-500 truncate">
                                  {g.participantIds.length} members
                                  {g.description ? ` · ${g.description}` : ''}
                                </p>
                              </div>
                            </div>
                            <span className="px-3 py-1.5 rounded-lg bg-zinc-100 text-[#0A0A0C] text-xs font-bold shrink-0">
                              Open
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="px-4 py-10 text-center text-xs text-zinc-500">
                        No matching public groups found.
                      </p>
                    ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Account Preview Bottom Sheet */}
        {selectedGamer && (
          <div
            onClick={() => setSelectedGamer(null)}
            className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-2xl"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-14 h-14 rounded-full bg-zinc-900 text-white flex items-center justify-center text-sm font-bold overflow-hidden shrink-0">
                    {selectedGamer.avatarUrl ? (
                      <img
                        src={selectedGamer.avatarUrl}
                        alt={selectedGamer.displayName}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      selectedGamer.displayName.slice(0, 2).toUpperCase()
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-base font-bold text-[#0A0A0C] truncate">
                      {selectedGamer.displayName}
                    </p>
                    <p className="text-xs text-zinc-500 truncate">
                      @{selectedGamer.handle}
                      {selectedGamer.favoriteGame ? ` · ${selectedGamer.favoriteGame}` : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedGamer(null)}
                  className="w-8 h-8 rounded-full bg-zinc-100 flex items-center justify-center text-zinc-600"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={followBusyUid === selectedGamer.uid}
                  onClick={() => void handleToggleFollow(selectedGamer)}
                  className={`min-h-[42px] rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 ${
                    followingIds.has(selectedGamer.uid)
                      ? 'bg-zinc-100 text-[#0A0A0C]'
                      : 'bg-[#0095F6] text-white'
                  }`}
                >
                  {followingIds.has(selectedGamer.uid) ? (
                    <UserCheck className="w-4 h-4" />
                  ) : (
                    <UserPlus className="w-4 h-4" />
                  )}
                  <span>
                    {followingIds.has(selectedGamer.uid) ? 'Following' : 'Follow'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const g = selectedGamer;
                    setSelectedGamer(null);
                    handleDirectChat(g);
                  }}
                  className="min-h-[42px] rounded-xl bg-[#0A0A0C] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Message</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </motion.div>
    </AnimatePresence>
  );
}
