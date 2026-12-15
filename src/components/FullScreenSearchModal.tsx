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
  Gamepad2,
  Lock,
  MessageCircle,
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
import { canStartDirectMessage, followUser, unfollowUser } from '../utils/follows';
import { formatRelativeTime } from '../utils/media';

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

type SearchCategory = 'all' | 'gamers' | 'posts' | 'tournaments' | 'live' | 'groups';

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
  const [category, setCategory] = useState<SearchCategory>('all');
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
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [open]);

  // Public collections (posts, tournaments, streams)
  useEffect(() => {
    if (!open) return;

    const unsubPosts = onSnapshot(
      query(collection(db, 'posts'), where('visibility', '==', 'public'), limit(45)),
      (snap) => {
        const list: FeedPost[] = snap.docs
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
              mediaUrl: data.mediaUrl ? String(data.mediaUrl) : undefined,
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
            };
          })
          .filter((s) => s.isLive && !s.id.startsWith('starter-stream-'));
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
      query(collection(db, 'gamerDirectory'), where('searchable', '==', true), limit(60)),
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
    onClose();
    onStartDirectChat(gamer);
  };

  const q = searchQuery.trim().toLowerCase();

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

  if (!open) return null;

  const totalResults =
    filteredGamers.length +
    filteredPosts.length +
    filteredTournaments.length +
    filteredStreams.length +
    filteredGroups.length;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 16 }}
        transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
        className="fixed inset-0 z-50 bg-white flex flex-col w-full h-dvh overflow-hidden"
      >
        {/* Full-Screen Sticky Search Header */}
        <div className="px-4 pt-3 pb-2 border-b border-black/10 bg-white/95 backdrop-blur-xl space-y-2.5 shrink-0">
          <div className="max-w-3xl mx-auto flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close global search"
              className="min-h-[44px] min-w-[44px] -ml-2 rounded-full hover:bg-black/5 text-[#0A0A0C] flex items-center justify-center shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>

            <div className="relative flex-1">
              <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                ref={inputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search gamers, posts, Arena, live, groups..."
                className="w-full min-h-[44px] rounded-full bg-zinc-100 pl-10 pr-10 text-base text-[#0A0A0C] placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search query"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center text-zinc-500 hover:text-[#0A0A0C]"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* Category Filter Chips */}
          <div className="max-w-3xl mx-auto flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {(
              [
                { id: 'all', label: `All (${totalResults})` },
                { id: 'gamers', label: `Gamers (${filteredGamers.length})` },
                { id: 'tournaments', label: `Arena (${filteredTournaments.length})` },
                { id: 'live', label: `Live (${filteredStreams.length})` },
                { id: 'groups', label: `Groups (${filteredGroups.length})` },
                { id: 'posts', label: `Posts (${filteredPosts.length})` },
              ] as { id: SearchCategory; label: string }[]
            ).map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setCategory(chip.id)}
                className={`min-h-[36px] px-3.5 rounded-full text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
                  category === chip.id
                    ? 'bg-[#0A0A0C] text-white'
                    : 'bg-zinc-100 text-zinc-600 hover:text-[#0A0A0C]'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>
        </div>

        {/* Results Feed */}
        <div className="flex-1 overflow-y-auto px-4 py-4">
          <div className="max-w-3xl mx-auto space-y-6 pb-14">
            {statusNotice && (
              <div className="rounded-2xl bg-zinc-100 border border-black/10 px-4 py-2.5 text-xs font-semibold text-[#0A0A0C] flex items-center justify-between gap-2">
                <span>{statusNotice}</span>
                <button type="button" onClick={() => setStatusNotice(null)}>
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {totalResults === 0 && (
              <div className="rounded-3xl bg-zinc-50 border border-black/10 p-10 text-center space-y-2">
                <Search className="w-8 h-8 mx-auto text-zinc-400" />
                <p className="font-display text-base font-bold text-[#0A0A0C]">
                  No matching results
                </p>
                <p className="text-sm text-zinc-500">
                  {currentUserId
                    ? 'Try searching a player name, @handle, game like DLS 27, or group.'
                    : 'Sign in to also search gamers and public groups.'}
                </p>
              </div>
            )}

            {/* LIVE STREAMS */}
            {(category === 'all' || category === 'live') && filteredStreams.length > 0 && (
              <section className="space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                  <Radio className="w-3.5 h-3.5 text-red-600" />
                  <span>Live Now</span>
                </h3>
                <div className="space-y-2">
                  {filteredStreams.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => {
                        onClose();
                        onWatchStream(s.id);
                      }}
                      className="w-full p-3.5 rounded-2xl bg-zinc-950 text-white flex items-center justify-between gap-3 text-left hover:bg-zinc-900 transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold truncate">{s.title}</p>
                        <p className="text-xs text-zinc-400 truncate">
                          @{s.hostHandle} · {s.gameTitle} · {s.viewerCount} watching
                        </p>
                      </div>
                      <span className="px-3 py-1 rounded-full bg-red-600 text-white text-xs font-bold shrink-0">
                        Watch
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* GAMERS */}
            {(category === 'all' || category === 'gamers') && (
              <section className="space-y-2.5">
                {(!currentUserId && category === 'gamers') ? (
                  <div className="rounded-3xl bg-zinc-50 border border-black/10 p-6 text-center space-y-2">
                    <p className="text-sm font-bold text-[#0A0A0C]">
                      Sign in to search gamers
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onRequireAuth();
                      }}
                      className="min-h-[40px] px-5 rounded-full bg-[#0A0A0C] text-white text-xs font-bold"
                    >
                      Sign In
                    </button>
                  </div>
                ) : filteredGamers.length > 0 && (
                  <>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5" />
                      <span>Gamers</span>
                    </h3>
                    <div className="divide-y divide-black/5 rounded-3xl border border-black/10 bg-white overflow-hidden">
                      {filteredGamers.slice(0, category === 'all' ? 6 : 40).map((g) => {
                        const isFollowing = followingIds.has(g.uid);
                        const isFollower = followerIds.has(g.uid);
                        const isMutual = isFollowing && isFollower;
                        const dmLocked = !canStartDirectMessage(g.dmPrivacy, isMutual);

                        return (
                          <div
                            key={g.uid}
                            className="flex items-center justify-between gap-3 px-4 py-3"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-11 h-11 rounded-full bg-[#0A0A0C] text-white flex items-center justify-center text-xs font-bold shrink-0 overflow-hidden">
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
                                  {g.displayName}
                                </p>
                                <p className="text-xs text-zinc-500 truncate">
                                  @{g.handle}
                                  {g.favoriteGame ? ` · ${g.favoriteGame}` : ''}
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={followBusyUid === g.uid}
                                onClick={() => void handleToggleFollow(g)}
                                className={`min-h-[36px] px-3 rounded-full text-xs font-bold inline-flex items-center gap-1 transition-colors ${
                                  isFollowing
                                    ? 'bg-zinc-100 text-[#0A0A0C]'
                                    : 'bg-[#0A0A0C] text-white'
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
                                className="min-h-[36px] min-w-[36px] rounded-full bg-zinc-100 hover:bg-zinc-200 text-[#0A0A0C] flex items-center justify-center"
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
                      })}
                    </div>
                  </>
                )}
              </section>
            )}

            {/* ARENA TOURNAMENTS */}
            {(category === 'all' || category === 'tournaments') &&
              filteredTournaments.length > 0 && (
                <section className="space-y-2.5">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                    <Trophy className="w-3.5 h-3.5" />
                    <span>Arena Tournaments</span>
                  </h3>
                  <div className="space-y-2">
                    {filteredTournaments
                      .slice(0, category === 'all' ? 5 : 30)
                      .map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenTournament(t.id);
                          }}
                          className="w-full p-3.5 rounded-2xl border border-black/10 bg-white hover:bg-zinc-50 flex items-center justify-between gap-3 text-left transition-colors"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-[#0A0A0C] truncate">
                              {t.title}
                            </p>
                            <p className="text-xs text-zinc-500 truncate">
                              {t.gameTitle} · {t.maxParticipants === 2 ? '1v1 Match' : t.format.toUpperCase()} ·{' '}
                              {t.participantCount}/{t.maxParticipants} · {t.status.toUpperCase()}
                            </p>
                          </div>
                          <span className="px-3 py-1.5 rounded-full bg-[#0A0A0C] text-white text-xs font-bold shrink-0">
                            Open
                          </span>
                        </button>
                      ))}
                  </div>
                </section>
              )}

            {/* PUBLIC GROUPS */}
            {(category === 'all' || category === 'groups') && filteredGroups.length > 0 && (
              <section className="space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                  <Gamepad2 className="w-3.5 h-3.5" />
                  <span>Public Groups</span>
                </h3>
                <div className="space-y-2">
                  {filteredGroups.slice(0, category === 'all' ? 5 : 30).map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenGroup(g.id);
                      }}
                      className="w-full p-3.5 rounded-2xl border border-black/10 bg-white hover:bg-zinc-50 flex items-center justify-between gap-3 text-left transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#0A0A0C] truncate">
                          {g.name}
                        </p>
                        <p className="text-xs text-zinc-500 truncate">
                          {g.participantIds.length} members
                          {g.description ? ` · ${g.description}` : ''}
                        </p>
                      </div>
                      <span className="px-3 py-1.5 rounded-full bg-zinc-100 text-[#0A0A0C] text-xs font-bold shrink-0">
                        Open
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* POSTS */}
            {(category === 'all' || category === 'posts') && filteredPosts.length > 0 && (
              <section className="space-y-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                  Posts
                </h3>
                <div className="space-y-2">
                  {filteredPosts.slice(0, category === 'all' ? 6 : 30).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenHomeFeed();
                      }}
                      className="w-full p-3.5 rounded-2xl border border-black/10 bg-white hover:bg-zinc-50 flex items-start gap-3 text-left transition-colors"
                    >
                      {p.mediaUrl && p.type === 'image' && (
                        <img
                          src={p.mediaUrl}
                          alt={p.content}
                          referrerPolicy="no-referrer"
                          className="w-12 h-12 rounded-xl object-cover shrink-0 bg-zinc-100"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-[#0A0A0C] truncate">
                          @{p.authorHandle} · {p.gameTag} · {formatRelativeTime(p.createdAtMs)}
                        </p>
                        <p className="text-sm text-zinc-700 line-clamp-2 mt-0.5">
                          {p.content}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
