import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowLeft,
  CheckCircle2,
  Crown,
  Eye,
  MessageCircle,
  Radio,
  RefreshCw,
  Search,
  Server,
  Shield,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { auth, db } from '../firebase';
import {
  ChatThread,
  FeedPost,
  GamerDirectoryEntry,
  LiveStream,
  Tournament,
  TournamentMatch,
  UserProfile,
} from '../types';
import {
  apiUrl,
  isPrivatePreviewProxyUrl,
  normalizeApiBaseUrl,
  setRuntimeApiBaseUrl,
} from '../utils/api';
import {
  clearIntegrationStatusCache,
  getIntegrationStatus,
  ServerIntegrationStatus,
} from '../utils/cloudinary';
import { formatRelativeTime } from '../utils/media';
import {
  adminPurgeAllStreams,
  extractTimestampMs,
  isStreamFreshlyLive,
  terminateStreamDocument,
} from '../utils/streams';

interface AdminDashboardModalProps {
  open: boolean;
  isAdmin: boolean;
  onClose: () => void;
  onOpenTournament: (tournamentId: string) => void;
  onWatchStream: (streamId: string) => void;
  onStartDirectChat: (gamer: GamerDirectoryEntry) => void;
}

type AdminTab = 'approvals' | 'accounts' | 'posts' | 'live' | 'chats' | 'server';

interface PendingMatchRow {
  tournament: Tournament;
  match: TournamentMatch;
  totalRounds: number;
  allMatches: TournamentMatch[];
}

function makeRoundMatchId(round: number, matchIndex: number): string {
  return `r${round}_m${matchIndex}`;
}

export function AdminDashboardModal({
  open,
  isAdmin,
  onClose,
  onOpenTournament,
  onWatchStream,
  onStartDirectChat,
}: AdminDashboardModalProps) {
  const [tab, setTab] = useState<AdminTab>('approvals');
  const [searchText, setSearchText] = useState('');
  const [loadingMatches, setLoadingMatches] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [accounts, setAccounts] = useState<UserProfile[]>([]);
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [streams, setStreams] = useState<LiveStream[]>([]);
  const [chats, setChats] = useState<ChatThread[]>([]);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [matchRows, setMatchRows] = useState<PendingMatchRow[]>([]);
  const [scoreDrafts, setScoreDrafts] = useState<Record<string, { a: string; b: string }>>({});
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [apkServerUrlInput, setApkServerUrlInput] = useState('');
  const [apkServerSavedUrl, setApkServerSavedUrl] = useState('');
  const [apkServerStatus, setApkServerStatus] = useState<ServerIntegrationStatus | null>(null);
  const [apkServerTesting, setApkServerTesting] = useState(false);
  const [apkServerSaving, setApkServerSaving] = useState(false);

  // Load current APK server configuration & live service status when Admin opens dashboard
  useEffect(() => {
    if (!open || !isAdmin) return;
    let cancelled = false;
    void getDoc(doc(db, 'appConfig', 'runtime'))
      .then((snap) => {
        if (cancelled) return;
        const saved = snap.exists() ? String(snap.data().apiBaseUrl || '') : '';
        setApkServerSavedUrl(saved);
        setApkServerUrlInput(saved || 'https://kodaxapp.ai.studio');
      })
      .catch(() => {});
    void getIntegrationStatus(true)
      .then((status) => {
        if (!cancelled) setApkServerStatus(status);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, isAdmin]);

  // Real-time collections visible ONLY when Admin opens dashboard
  useEffect(() => {
    if (!open || !isAdmin) return;

    const unsubUsers = onSnapshot(
      query(collection(db, 'users'), limit(120)),
      (snap) => {
        const list: UserProfile[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            uid: String(data.uid || d.id),
            displayName: String(data.displayName || 'Player'),
            handle: String(data.handle || 'player'),
            bio: data.bio ? String(data.bio) : '',
            avatarUrl: data.avatarUrl ? String(data.avatarUrl) : undefined,
            favoriteGame: data.favoriteGame ? String(data.favoriteGame) : '',
            region: data.region ? String(data.region) : '',
            experienceLevel: data.experienceLevel ? String(data.experienceLevel) : '',
            playStyle: data.playStyle ? String(data.playStyle) : '',
            dmPrivacy: data.dmPrivacy === 'mutuals' ? 'mutuals' : 'everyone',
            onboardingCompleted: Boolean(data.onboardingCompleted),
          };
        });
        setAccounts(list);
      },
      (err) => setErrorMsg(err.message)
    );

    const unsubPosts = onSnapshot(
      query(collection(db, 'posts'), orderBy('createdAt', 'desc'), limit(80)),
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
              mediaUrl: data.mediaUrl ? String(data.mediaUrl) : undefined,
              gameTag: String(data.gameTag || 'Gaming'),
              visibility: 'public',
              likeCount: Number(data.likeCount || 0),
              commentCount: Number(data.commentCount || 0),
              createdAtMs:
                data.createdAt && typeof data.createdAt.toMillis === 'function'
                  ? data.createdAt.toMillis()
                  : Date.now(),
            };
          });
        setPosts(list);
      },
      (err) => setErrorMsg(err.message)
    );

    const unsubStreams = onSnapshot(
      query(collection(db, 'streams'), limit(80)),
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
              title: String(data.title || 'Live'),
              gameTitle: String(data.gameTitle || 'Gaming'),
              videoMode: (data.videoMode as LiveStream['videoMode']) || 'zego',
              posterUrl: String(data.posterUrl || ''),
              visibility: (data.visibility === 'private' ? 'private' : 'public') as
                | 'public'
                | 'private',
              audience: data.audience as LiveStream['audience'],
              isLive: Boolean(data.isLive),
              viewerCount: Number(data.viewerCount || 0),
              startedAtMs:
                data.startedAt && typeof data.startedAt.toMillis === 'function'
                  ? data.startedAt.toMillis()
                  : Date.now(),
              updatedAtMs: extractTimestampMs(data.updatedAt),
            };
          })
          .filter((s) => !s.id.startsWith('starter-stream-'))
          .sort((a, b) => Number(b.isLive) - Number(a.isLive) || b.startedAtMs - a.startedAtMs);
        setStreams(list);
      },
      (err) => setErrorMsg(err.message)
    );

    const unsubChats = onSnapshot(
      query(collection(db, 'chats'), limit(80)),
      (snap) => {
        const list: ChatThread[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              type: (data.type === 'group' ? 'group' : 'direct') as ChatThread['type'],
              name: String(data.name || 'Chat'),
              description: data.description ? String(data.description) : undefined,
              isPublicGroup: Boolean(data.isPublicGroup),
              onlyAdminsCanSend: Boolean(data.onlyAdminsCanSend),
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
          .sort((a, b) => b.lastMessageAtMs - a.lastMessageAtMs);
        setChats(list);
      },
      (err) => setErrorMsg(err.message)
    );

    const unsubTournaments = onSnapshot(
      query(collection(db, 'tournaments'), limit(50)),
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
              championId: data.championId ? String(data.championId) : undefined,
              championName: data.championName ? String(data.championName) : undefined,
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
      (err) => setErrorMsg(err.message)
    );

    return () => {
      unsubUsers();
      unsubPosts();
      unsubStreams();
      unsubChats();
      unsubTournaments();
    };
  }, [open, isAdmin]);

  const loadMatchesForTournaments = useCallback(async (tourList: Tournament[]) => {
    const activeOnes = tourList.filter((t) => t.status === 'active' || t.status === 'completed');
    if (activeOnes.length === 0) {
      setMatchRows([]);
      return;
    }

    setLoadingMatches(true);
    try {
      const results = await Promise.all(
        activeOnes.slice(0, 25).map(async (t) => {
          const snap = await getDocs(
            query(
              collection(db, 'tournaments', t.id, 'matches'),
              where('tournamentId', '==', t.id),
              limit(64)
            )
          );
          const allMatches: TournamentMatch[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              tournamentId: String(data.tournamentId || t.id),
              round: Number(data.round || 1),
              roundLabel: String(data.roundLabel || 'Round 1'),
              matchIndex: Number(data.matchIndex || 0),
              playerAId: data.playerAId ? String(data.playerAId) : undefined,
              playerAName: data.playerAName ? String(data.playerAName) : undefined,
              playerBId: data.playerBId ? String(data.playerBId) : undefined,
              playerBName: data.playerBName ? String(data.playerBName) : undefined,
              scoreA: typeof data.scoreA === 'number' ? data.scoreA : undefined,
              scoreB: typeof data.scoreB === 'number' ? data.scoreB : undefined,
              winnerId: data.winnerId ? String(data.winnerId) : undefined,
              winnerName: data.winnerName ? String(data.winnerName) : undefined,
              roomCode: data.roomCode ? String(data.roomCode) : undefined,
              proofUrl: data.proofUrl ? String(data.proofUrl) : undefined,
              proofSubmittedBy: data.proofSubmittedBy ? String(data.proofSubmittedBy) : undefined,
              proofSubmittedByName: data.proofSubmittedByName
                ? String(data.proofSubmittedByName)
                : undefined,
              proofNote: data.proofNote ? String(data.proofNote) : undefined,
              proofSubmittedAtMs:
                data.proofSubmittedAt && typeof data.proofSubmittedAt.toMillis === 'function'
                  ? data.proofSubmittedAt.toMillis()
                  : undefined,
              approvedByEmail: data.approvedByEmail ? String(data.approvedByEmail) : undefined,
              status: (data.status as TournamentMatch['status']) || 'pending',
              createdAtMs:
                data.createdAt && typeof data.createdAt.toMillis === 'function'
                  ? data.createdAt.toMillis()
                  : Date.now(),
              updatedAtMs:
                data.updatedAt && typeof data.updatedAt.toMillis === 'function'
                  ? data.updatedAt.toMillis()
                  : Date.now(),
            };
          });
          const totalRounds = allMatches.reduce((mx, m) => Math.max(mx, m.round), 1);
          return allMatches
            .filter(
              (m) =>
                m.status !== 'completed' &&
                Boolean(m.playerAId && m.playerBId)
            )
            .map((match) => ({
              tournament: t,
              match,
              totalRounds,
              allMatches,
            }));
        })
      );

      const flat = results
        .flat()
        .sort((a, b) => Number(Boolean(b.match.proofUrl)) - Number(Boolean(a.match.proofUrl)));
      setMatchRows(flat);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load tournament matches.');
    } finally {
      setLoadingMatches(false);
    }
  }, []);

  useEffect(() => {
    if (!open || !isAdmin) return;
    void loadMatchesForTournaments(tournaments);
  }, [open, isAdmin, tournaments, loadMatchesForTournaments]);

  const handleApproveMatch = async (row: PendingMatchRow, winnerSide: 'A' | 'B') => {
    const adminEmail = auth.currentUser?.email;
    if (!isAdmin || !adminEmail) return;

    const { tournament, match, totalRounds, allMatches } = row;
    const winnerId = winnerSide === 'A' ? match.playerAId : match.playerBId;
    const winnerName = winnerSide === 'A' ? match.playerAName : match.playerBName;
    if (!winnerId || !winnerName) return;

    const key = `${tournament.id}:${match.id}`;
    const draft = scoreDrafts[key] || {
      a: String(match.scoreA ?? 0),
      b: String(match.scoreB ?? 0),
    };
    const scoreA = Math.max(0, Math.min(999, Number(draft.a) || 0));
    const scoreB = Math.max(0, Math.min(999, Number(draft.b) || 0));

    setBusyKey(key);
    setErrorMsg(null);
    setNotice(null);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'tournaments', tournament.id, 'matches', match.id), {
        scoreA,
        scoreB,
        winnerId,
        winnerName,
        approvedByEmail: adminEmail,
        approvedAt: serverTimestamp(),
        status: 'completed',
        updatedAt: serverTimestamp(),
      });

      if (match.round < totalRounds) {
        const nextRound = match.round + 1;
        const nextMatchIdx = Math.floor(match.matchIndex / 2);
        const nextMatchId = makeRoundMatchId(nextRound, nextMatchIdx);
        const nextMatch = allMatches.find((m) => m.id === nextMatchId);
        const nextUpdate: Record<string, unknown> = {
          updatedAt: serverTimestamp(),
        };
        if (match.matchIndex % 2 === 0) {
          nextUpdate.playerAId = winnerId;
          nextUpdate.playerAName = winnerName;
          if (nextMatch?.playerBId) nextUpdate.status = 'live';
        } else {
          nextUpdate.playerBId = winnerId;
          nextUpdate.playerBName = winnerName;
          if (nextMatch?.playerAId) nextUpdate.status = 'live';
        }
        batch.update(doc(db, 'tournaments', tournament.id, 'matches', nextMatchId), nextUpdate);
      } else {
        batch.update(doc(db, 'tournaments', tournament.id), {
          status: 'completed',
          championId: winnerId,
          championName: winnerName,
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
      setNotice(`Approved ${winnerName} as winner for ${tournament.title}.`);
      await loadMatchesForTournaments(tournaments);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeletePost = async (postId: string) => {
    setBusyKey(`post:${postId}`);
    try {
      await deleteDoc(doc(db, 'posts', postId));
      setNotice('Post removed by Admin.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete post.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleEndOrDeleteStream = async (stream: LiveStream, removeDoc: boolean) => {
    setBusyKey(`stream:${stream.id}`);
    try {
      if (removeDoc) {
        await terminateStreamDocument(stream.id);
        setNotice(`Deleted stream "${stream.title}".`);
      } else {
        await updateDoc(doc(db, 'streams', stream.id), {
          isLive: false,
          updatedAt: serverTimestamp(),
        });
        setNotice(`Ended live broadcast for @${stream.hostHandle}.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update stream.');
    } finally {
      setBusyKey(null);
    }
  };

  const handlePurgeAllStreams = async () => {
    setBusyKey('stream:purge_all');
    setErrorMsg(null);
    try {
      const removed = await adminPurgeAllStreams();
      setNotice(
        removed > 0
          ? `Cleared ${removed} live stream record${removed === 1 ? '' : 's'}.`
          : 'No live stream records needed clearing.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to clear live streams.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteChat = async (chat: ChatThread) => {
    setBusyKey(`chat:${chat.id}`);
    try {
      await deleteDoc(doc(db, 'chats', chat.id));
      setNotice(`Removed chat "${chat.name}".`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete chat.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteTournament = async (t: Tournament) => {
    setBusyKey(`tour:${t.id}`);
    try {
      await deleteDoc(doc(db, 'tournaments', t.id));
      setNotice(`Removed tournament "${t.title}".`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete tournament.');
    } finally {
      setBusyKey(null);
    }
  };

  const probeServerUrl = async (candidateOrigin: string): Promise<ServerIntegrationStatus> => {
    const endpoint = candidateOrigin
      ? `${candidateOrigin}/api/config/status`
      : apiUrl('/api/config/status');
    const res = await fetch(endpoint, { headers: { Accept: 'application/json' } });
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      return {
        cloudinary: { configured: false, cloudName: '', signed: false, hasPreset: false },
        zegocloud: { configured: false, appId: null },
        authProxyBlocked: true,
      };
    }
    return (await res.json()) as ServerIntegrationStatus;
  };

  const handleTestApkServer = async () => {
    setErrorMsg(null);
    setNotice(null);
    const trimmed = apkServerUrlInput.trim();
    const normalized = trimmed ? normalizeApiBaseUrl(trimmed) : '';
    if (trimmed && !normalized) {
      setErrorMsg('Enter a valid https:// server URL (e.g. https://kodax-app-xxxx.run.app).');
      return;
    }
    if (normalized && isPrivatePreviewProxyUrl(normalized)) {
      setErrorMsg(
        'That is a private AI Studio preview URL (ais-pre / ais-dev). Deploy the app first to get a public Cloud Run URL.'
      );
      return;
    }
    setApkServerTesting(true);
    try {
      const probed = await probeServerUrl(normalized);
      setApkServerStatus(probed);
      if (probed.authProxyBlocked) {
        setErrorMsg('Server returned a login/proxy page instead of JSON API. Use your deployed public URL.');
      } else if (probed.zegocloud.configured) {
        setNotice('Connection verified! Live streaming & media uploads are ready on this URL.');
      } else {
        setErrorMsg('Server responded, but ZegoCloud Live keys are not configured on that server.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach that server URL.');
    } finally {
      setApkServerTesting(false);
    }
  };

  const handleSaveApkServer = async (e: React.FormEvent) => {
    e.preventDefault();
    const adminEmail = auth.currentUser?.email;
    if (!isAdmin || !adminEmail) return;
    setErrorMsg(null);
    setNotice(null);

    const trimmed = apkServerUrlInput.trim();
    const normalized = trimmed ? normalizeApiBaseUrl(trimmed) : '';
    if (trimmed && !normalized) {
      setErrorMsg('Enter a valid https:// server URL or leave blank to clear.');
      return;
    }
    if (normalized && isPrivatePreviewProxyUrl(normalized)) {
      setErrorMsg(
        'Cannot save an ais-pre / ais-dev preview URL because Android APKs cannot pass AI Studio login cookies.'
      );
      return;
    }

    setApkServerSaving(true);
    try {
      await setDoc(doc(db, 'appConfig', 'runtime'), {
        apiBaseUrl: normalized,
        updatedByEmail: adminEmail,
        updatedAt: serverTimestamp(),
      });
      setApkServerSavedUrl(normalized);
      setApkServerUrlInput(normalized);
      setRuntimeApiBaseUrl(normalized);
      clearIntegrationStatusCache();
      const refreshed = await getIntegrationStatus(true);
      setApkServerStatus(refreshed);
      setNotice(
        normalized
          ? 'Public APK Server URL saved! All Kodax Android APKs now connect to this backend.'
          : 'APK Server URL cleared.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save APK Server URL.');
    } finally {
      setApkServerSaving(false);
    }
  };

  const qLower = searchText.trim().toLowerCase();

  const filteredMatches = useMemo(
    () =>
      matchRows.filter(
        (r) =>
          !qLower ||
          r.tournament.title.toLowerCase().includes(qLower) ||
          (r.match.playerAName || '').toLowerCase().includes(qLower) ||
          (r.match.playerBName || '').toLowerCase().includes(qLower)
      ),
    [matchRows, qLower]
  );

  const filteredAccounts = useMemo(
    () =>
      accounts.filter(
        (u) =>
          !qLower ||
          u.displayName.toLowerCase().includes(qLower) ||
          u.handle.toLowerCase().includes(qLower) ||
          u.uid.toLowerCase().includes(qLower) ||
          (u.favoriteGame || '').toLowerCase().includes(qLower)
      ),
    [accounts, qLower]
  );

  const filteredPosts = useMemo(
    () =>
      posts.filter(
        (p) =>
          !qLower ||
          p.content.toLowerCase().includes(qLower) ||
          p.authorHandle.toLowerCase().includes(qLower) ||
          p.gameTag.toLowerCase().includes(qLower)
      ),
    [posts, qLower]
  );

  const filteredStreams = useMemo(
    () =>
      streams.filter(
        (s) =>
          !qLower ||
          s.title.toLowerCase().includes(qLower) ||
          s.hostHandle.toLowerCase().includes(qLower) ||
          s.gameTitle.toLowerCase().includes(qLower)
      ),
    [streams, qLower]
  );

  const filteredChats = useMemo(
    () =>
      chats.filter(
        (c) =>
          !qLower ||
          c.name.toLowerCase().includes(qLower) ||
          c.lastMessageText.toLowerCase().includes(qLower)
      ),
    [chats, qLower]
  );

  const filteredTournaments = useMemo(
    () =>
      tournaments.filter(
        (t) =>
          !qLower ||
          t.title.toLowerCase().includes(qLower) ||
          t.gameTitle.toLowerCase().includes(qLower) ||
          t.organizerHandle.toLowerCase().includes(qLower)
      ),
    [tournaments, qLower]
  );

  if (!open || !isAdmin) return null;

  const pendingProofCount = matchRows.filter((r) => Boolean(r.match.proofUrl)).length;
  const activeLiveCount = streams.filter((s) => s.isLive).length;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 20 }}
        transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
        className="fixed inset-0 z-50 bg-white flex flex-col w-full h-dvh overflow-hidden pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
      >
        {/* Top Bar */}
        <div className="h-14 px-4 border-b border-black/10 bg-white/95 backdrop-blur-xl flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Admin Console"
              className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-full hover:bg-black/5 text-[#0A0A0C]"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <Shield className="w-4 h-4 text-[#0A0A0C] shrink-0" />
                <h2 className="font-display text-base sm:text-lg font-bold text-[#0A0A0C] truncate">
                  Kodax Admin Oversight
                </h2>
              </div>
              <p className="text-[11px] text-zinc-500 truncate">
                {auth.currentUser?.email}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={loadingMatches}
            onClick={() => void loadMatchesForTournaments(tournaments)}
            aria-label="Refresh match approvals"
            className="min-h-[40px] px-3 rounded-full bg-zinc-100 hover:bg-zinc-200 text-xs font-bold text-[#0A0A0C] flex items-center gap-1.5 shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingMatches ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {/* Summary Strip & Filter */}
        <div className="px-4 pt-3 pb-2 border-b border-black/8 space-y-2.5 bg-zinc-50/80 shrink-0">
          <div className="max-w-4xl mx-auto space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Filter accounts, matches, posts, live streams, groups..."
                className="w-full min-h-[42px] rounded-full bg-white border border-black/10 pl-10 pr-9 text-sm text-[#0A0A0C] placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
              />
              {searchText && (
                <button
                  type="button"
                  onClick={() => setSearchText('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-[#0A0A0C]"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {(
                [
                  {
                    id: 'approvals',
                    label: `Approvals (${pendingProofCount}/${matchRows.length})`,
                  },
                  { id: 'accounts', label: `Accounts (${accounts.length})` },
                  { id: 'posts', label: `Posts (${posts.length})` },
                  { id: 'live', label: `Live (${activeLiveCount}/${streams.length})` },
                  {
                    id: 'chats',
                    label: `Groups & Arena (${chats.length + tournaments.length})`,
                  },
                  { id: 'server', label: 'APK Server' },
                ] as { id: AdminTab; label: string }[]
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`min-h-[38px] px-3.5 rounded-full text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
                    tab === item.id
                      ? 'bg-[#0A0A0C] text-white'
                      : 'bg-white border border-black/10 text-zinc-600 hover:text-[#0A0A0C]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 py-4">
          <div className="max-w-4xl mx-auto space-y-4 pb-12">
            {notice && (
              <div className="rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-2.5 text-xs font-semibold text-emerald-800 flex items-center justify-between gap-2">
                <span>{notice}</span>
                <button type="button" onClick={() => setNotice(null)}>
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {errorMsg && (
              <div className="rounded-2xl bg-red-50 border border-red-200 px-4 py-2.5 text-xs font-semibold text-red-700 flex items-center justify-between gap-2">
                <span>{errorMsg}</span>
                <button type="button" onClick={() => setErrorMsg(null)}>
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* TAB 1: MATCH SCREENSHOT APPROVALS */}
            {tab === 'approvals' && (
              <div className="space-y-3">
                {filteredMatches.length === 0 ? (
                  <div className="rounded-3xl bg-zinc-50 border border-black/10 p-10 text-center space-y-2">
                    <Trophy className="w-8 h-8 mx-auto text-zinc-400" />
                    <p className="font-display text-base font-bold text-[#0A0A0C]">
                      No pending matches to approve
                    </p>
                    <p className="text-sm text-zinc-500">
                      When players submit post-match screenshots in Arena, they will appear here for your approval.
                    </p>
                  </div>
                ) : (
                  filteredMatches.map((row) => {
                    const key = `${row.tournament.id}:${row.match.id}`;
                    const draft = scoreDrafts[key] || {
                      a: String(row.match.scoreA ?? 0),
                      b: String(row.match.scoreB ?? 0),
                    };
                    const isBusy = busyKey === key;

                    return (
                      <div
                        key={key}
                        className="rounded-3xl border border-black/10 bg-white p-4 space-y-3 shadow-sm"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-zinc-500 truncate">
                              {row.tournament.gameTitle} · {row.match.roundLabel} · Match{' '}
                              {row.match.matchIndex + 1}
                            </p>
                            <h3 className="font-display text-base font-bold text-[#0A0A0C] truncate">
                              {row.tournament.title}
                            </h3>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenTournament(row.tournament.id);
                            }}
                            className="min-h-[34px] px-3 rounded-full bg-zinc-100 hover:bg-zinc-200 text-xs font-bold text-[#0A0A0C] shrink-0"
                          >
                            Open Bracket
                          </button>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-sm">
                          <div className="rounded-2xl bg-zinc-50 px-3 py-2 font-semibold text-[#0A0A0C] truncate">
                            {row.match.playerAName || 'TBD'}
                          </div>
                          <div className="rounded-2xl bg-zinc-50 px-3 py-2 font-semibold text-[#0A0A0C] truncate">
                            {row.match.playerBName || 'TBD'}
                          </div>
                        </div>

                        {row.match.proofUrl ? (
                          <div className="rounded-2xl bg-amber-50/70 border border-amber-200 p-3 space-y-2">
                            <div className="flex items-center justify-between text-xs font-bold text-amber-900">
                              <span>
                                Screenshot by {row.match.proofSubmittedByName || 'Player'}
                              </span>
                              {row.match.proofSubmittedAtMs && (
                                <span className="font-mono-nums text-amber-700">
                                  {formatRelativeTime(row.match.proofSubmittedAtMs)}
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => setLightboxUrl(row.match.proofUrl!)}
                              className="w-full rounded-xl overflow-hidden border border-black/10 bg-white max-h-56"
                            >
                              <img
                                src={row.match.proofUrl}
                                alt="Match proof"
                                referrerPolicy="no-referrer"
                                className="w-full max-h-56 object-contain"
                              />
                            </button>
                            {row.match.proofNote && (
                              <p className="text-xs text-zinc-700">
                                Note: “{row.match.proofNote}”
                              </p>
                            )}
                          </div>
                        ) : (
                          <p className="text-xs text-zinc-500">
                            No screenshot uploaded yet — players can submit evidence from Arena.
                          </p>
                        )}

                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="number"
                            min={0}
                            max={999}
                            value={draft.a}
                            onChange={(e) =>
                              setScoreDrafts((prev) => ({
                                ...prev,
                                [key]: { ...draft, a: e.target.value },
                              }))
                            }
                            aria-label="Player A score"
                            placeholder={`${row.match.playerAName} score`}
                            className="min-h-[40px] rounded-xl bg-zinc-50 border border-black/10 px-3 text-sm font-mono-nums"
                          />
                          <input
                            type="number"
                            min={0}
                            max={999}
                            value={draft.b}
                            onChange={(e) =>
                              setScoreDrafts((prev) => ({
                                ...prev,
                                [key]: { ...draft, b: e.target.value },
                              }))
                            }
                            aria-label="Player B score"
                            placeholder={`${row.match.playerBName} score`}
                            className="min-h-[40px] rounded-xl bg-zinc-50 border border-black/10 px-3 text-sm font-mono-nums"
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleApproveMatch(row, 'A')}
                            className="min-h-[42px] px-3 rounded-full bg-[#0A0A0C] hover:bg-zinc-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 truncate disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">
                              Approve {row.match.playerAName}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleApproveMatch(row, 'B')}
                            className="min-h-[42px] px-3 rounded-full bg-[#0A0A0C] hover:bg-zinc-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 truncate disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">
                              Approve {row.match.playerBName}
                            </span>
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* TAB 2: ACCOUNTS */}
            {tab === 'accounts' && (
              <div className="divide-y divide-black/5 rounded-3xl border border-black/10 overflow-hidden bg-white">
                {filteredAccounts.length === 0 ? (
                  <p className="p-8 text-center text-sm text-zinc-500">No matching accounts.</p>
                ) : (
                  filteredAccounts.map((u) => (
                    <div
                      key={u.uid}
                      className="flex items-center justify-between gap-3 px-4 py-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-full bg-[#0A0A0C] text-white flex items-center justify-center text-xs font-bold shrink-0 overflow-hidden">
                          {u.avatarUrl ? (
                            <img
                              src={u.avatarUrl}
                              alt={u.displayName}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            u.displayName.slice(0, 2).toUpperCase()
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[#0A0A0C] truncate">
                            {u.displayName}
                          </p>
                          <p className="text-xs text-zinc-500 truncate">
                            @{u.handle}
                            {u.favoriteGame ? ` · ${u.favoriteGame}` : ''}
                            {u.region ? ` · ${u.region}` : ''}
                          </p>
                          <p className="text-[10px] text-zinc-400 truncate font-mono-nums">
                            UID: {u.uid}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onStartDirectChat({
                            uid: u.uid,
                            displayName: u.displayName,
                            handle: u.handle,
                            avatarUrl: u.avatarUrl,
                            favoriteGame: u.favoriteGame,
                            dmPrivacy: u.dmPrivacy,
                            searchable: true,
                            updatedAtMs: Date.now(),
                          });
                        }}
                        className="min-h-[36px] px-3 rounded-full bg-zinc-100 hover:bg-zinc-200 text-xs font-bold text-[#0A0A0C] inline-flex items-center gap-1 shrink-0"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>DM</span>
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* TAB 3: POSTS */}
            {tab === 'posts' && (
              <div className="space-y-2.5">
                {filteredPosts.length === 0 ? (
                  <p className="p-8 text-center text-sm text-zinc-500">No posts found.</p>
                ) : (
                  filteredPosts.map((post) => (
                    <div
                      key={post.id}
                      className="rounded-2xl border border-black/10 bg-white p-3.5 flex items-start justify-between gap-3"
                    >
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        {post.mediaUrl && post.type === 'image' && (
                          <img
                            src={post.mediaUrl}
                            alt={post.content}
                            referrerPolicy="no-referrer"
                            className="w-14 h-14 rounded-xl object-cover shrink-0 bg-zinc-100"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-[#0A0A0C] truncate">
                            @{post.authorHandle} · {post.gameTag} · {post.type.toUpperCase()}
                          </p>
                          <p className="text-sm text-zinc-700 line-clamp-2 mt-0.5">
                            {post.content}
                          </p>
                          <p className="text-[11px] text-zinc-400 font-mono-nums mt-1">
                            {post.likeCount} likes · {post.commentCount} comments ·{' '}
                            {formatRelativeTime(post.createdAtMs)}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={busyKey === `post:${post.id}`}
                        onClick={() => void handleDeletePost(post.id)}
                        aria-label="Delete post"
                        className="min-h-[38px] min-w-[38px] rounded-full hover:bg-red-50 text-red-600 flex items-center justify-center shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}

            {/* TAB 4: LIVE ACTIVITIES */}
            {tab === 'live' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-black/10 bg-white px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#0A0A0C]">
                      Recorded Streams ({streams.length})
                    </p>
                    <p className="text-[11px] text-zinc-500">
                      Purge stale or finished broadcasts from Following &amp; Live feeds.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyKey === 'stream:purge_all' || streams.length === 0}
                    onClick={() => void handlePurgeAllStreams()}
                    className="min-h-[36px] px-3.5 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{busyKey === 'stream:purge_all' ? 'Clearing...' : 'Clear All Live'}</span>
                  </button>
                </div>

                {filteredStreams.length === 0 ? (
                  <p className="p-8 text-center text-sm text-zinc-500">
                    No live streams recorded yet.
                  </p>
                ) : (
                  filteredStreams.map((s) => {
                    const fresh = isStreamFreshlyLive(s);
                    return (
                      <div
                        key={s.id}
                        className="rounded-2xl border border-black/10 bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2 text-xs font-bold">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] ${
                                fresh
                                  ? 'bg-red-600 text-white'
                                  : s.isLive
                                    ? 'bg-amber-500 text-white'
                                    : 'bg-zinc-200 text-zinc-700'
                              }`}
                            >
                              {fresh ? 'LIVE' : s.isLive ? 'STALE' : 'ENDED'}
                            </span>
                            <span className="text-zinc-500 uppercase">
                              {s.visibility} {s.audience ? `· ${s.audience}` : ''}
                            </span>
                          </div>
                          <p className="text-sm font-bold text-[#0A0A0C] truncate">
                            {s.title}
                          </p>
                          <p className="text-xs text-zinc-500 truncate">
                            @{s.hostHandle} · {s.gameTitle} · {s.viewerCount} watching ·{' '}
                            {formatRelativeTime(s.startedAtMs)}
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {s.isLive && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onWatchStream(s.id);
                                }}
                                className="min-h-[36px] px-3 rounded-full bg-[#0A0A0C] text-white text-xs font-bold inline-flex items-center gap-1"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>Watch</span>
                              </button>
                              <button
                                type="button"
                                disabled={busyKey === `stream:${s.id}`}
                                onClick={() => void handleEndOrDeleteStream(s, false)}
                                className="min-h-[36px] px-3 rounded-full bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-bold"
                              >
                                End Live
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            disabled={busyKey === `stream:${s.id}`}
                            onClick={() => void handleEndOrDeleteStream(s, true)}
                            aria-label="Delete stream"
                            className="min-h-[36px] min-w-[36px] rounded-full hover:bg-red-50 text-red-600 flex items-center justify-center"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* TAB 5: CHATS & ARENA */}
            {tab === 'chats' && (
              <div className="space-y-6">
                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                    Arena Tournaments ({filteredTournaments.length})
                  </h3>
                  <div className="space-y-2">
                    {filteredTournaments.map((t) => (
                      <div
                        key={t.id}
                        className="rounded-2xl border border-black/10 bg-white p-3.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[#0A0A0C] truncate">
                            {t.title}
                          </p>
                          <p className="text-xs text-zinc-500 truncate">
                            {t.gameTitle} · {t.status.toUpperCase()} · {t.participantCount}/
                            {t.maxParticipants} · @{t.organizerHandle}
                          </p>
                          {t.championName && (
                            <p className="text-xs font-semibold text-amber-700 inline-flex items-center gap-1 mt-0.5">
                              <Crown className="w-3 h-3" />
                              <span>Champion: {t.championName}</span>
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenTournament(t.id);
                            }}
                            className="min-h-[36px] px-3 rounded-full bg-zinc-100 hover:bg-zinc-200 text-xs font-bold text-[#0A0A0C]"
                          >
                            Inspect
                          </button>
                          <button
                            type="button"
                            disabled={busyKey === `tour:${t.id}`}
                            onClick={() => void handleDeleteTournament(t)}
                            aria-label="Delete tournament"
                            className="min-h-[36px] min-w-[36px] rounded-full hover:bg-red-50 text-red-600 flex items-center justify-center"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                    Groups & Chats ({filteredChats.length})
                  </h3>
                  <div className="space-y-2">
                    {filteredChats.map((c) => (
                      <div
                        key={c.id}
                        className="rounded-2xl border border-black/10 bg-white p-3.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[#0A0A0C] truncate">
                            {c.name}
                          </p>
                          <p className="text-xs text-zinc-500 truncate">
                            {c.type === 'group'
                              ? c.isPublicGroup
                                ? 'Public Group'
                                : 'Private Group'
                              : 'Direct Chat'}{' '}
                            · {c.participantIds.length} members
                            {c.onlyAdminsCanSend ? ' · Admins-only send' : ''}
                          </p>
                          {c.lastMessageText && (
                            <p className="text-xs text-zinc-600 truncate mt-0.5">
                              {c.lastMessageSenderName}: {c.lastMessageText}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={busyKey === `chat:${c.id}`}
                          onClick={() => void handleDeleteChat(c)}
                          aria-label="Delete chat"
                          className="min-h-[36px] min-w-[36px] rounded-full hover:bg-red-50 text-red-600 flex items-center justify-center shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 6: ANDROID APK BACKEND SERVER */}
            {tab === 'server' && (
              <div className="space-y-4">
                <div className="rounded-3xl border border-black/10 bg-white p-5 space-y-4 shadow-sm">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-[#0A0A0C] text-white flex items-center justify-center shrink-0">
                      <Server className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <h3 className="font-display text-base font-bold text-[#0A0A0C]">
                        Android APK Public Server URL
                      </h3>
                      <p className="text-xs text-zinc-600 leading-relaxed">
                        Standalone GitHub-built APKs cannot reach private AI Studio preview links
                        (ais-pre / ais-dev). Deploy Kodax in AI Studio to Cloud Run, then paste your
                        public deployed URL here so Live Streaming works inside every APK without
                        rebuilding.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="rounded-2xl bg-zinc-50 border border-black/8 p-3">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                        Live Video (ZegoCloud)
                      </p>
                      <p
                        className={`text-sm font-bold mt-0.5 ${
                          apkServerStatus?.zegocloud.configured
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {apkServerStatus?.zegocloud.configured
                          ? 'Ready & Reachable'
                          : apkServerStatus?.authProxyBlocked
                            ? 'Blocked by Private Preview Proxy'
                            : 'Not Configured / Unreachable'}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-zinc-50 border border-black/8 p-3">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                        Media CDN (Cloudinary)
                      </p>
                      <p
                        className={`text-sm font-bold mt-0.5 ${
                          apkServerStatus?.cloudinary.configured
                            ? 'text-emerald-700'
                            : 'text-zinc-700'
                        }`}
                      >
                        {apkServerStatus?.cloudinary.configured
                          ? `Ready (${apkServerStatus.cloudinary.cloudName})`
                          : 'Using On-Device Fallback'}
                      </p>
                    </div>
                  </div>

                  <form onSubmit={handleSaveApkServer} className="space-y-3">
                    <div>
                      <label className="block text-xs font-bold text-zinc-600 mb-1.5">
                        Public Deployed Server Origin
                      </label>
                      <input
                        type="url"
                        value={apkServerUrlInput}
                        onChange={(e) => setApkServerUrlInput(e.target.value)}
                        placeholder="https://kodaxapp.ai.studio"
                        className="w-full min-h-[46px] rounded-2xl bg-zinc-50 border border-black/15 px-4 text-sm text-[#0A0A0C] focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                      />
                      {apkServerSavedUrl && (
                        <p className="text-[11px] text-zinc-500 mt-1.5 truncate">
                          Saved for APKs: {apkServerSavedUrl}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={apkServerTesting}
                        onClick={() => void handleTestApkServer()}
                        className="min-h-[42px] px-4 rounded-full bg-zinc-100 hover:bg-zinc-200 text-xs font-bold text-[#0A0A0C] disabled:opacity-50"
                      >
                        {apkServerTesting ? 'Testing...' : 'Test URL'}
                      </button>
                      <button
                        type="submit"
                        disabled={apkServerSaving}
                        className="min-h-[42px] px-5 rounded-full bg-[#0A0A0C] hover:bg-zinc-800 text-xs font-bold text-white disabled:opacity-50"
                      >
                        {apkServerSaving ? 'Saving...' : 'Save for All APKs'}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Fullscreen Screenshot Lightbox */}
        {lightboxUrl && (
          <div
            onClick={() => setLightboxUrl(null)}
            className="fixed inset-0 z-[70] bg-black/90 flex items-center justify-center p-4"
          >
            <button
              type="button"
              onClick={() => setLightboxUrl(null)}
              aria-label="Close image preview"
              className="absolute top-4 right-4 min-h-[44px] min-w-[44px] rounded-full bg-white/15 text-white flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src={lightboxUrl}
              alt="Match proof preview"
              referrerPolicy="no-referrer"
              className="max-w-full max-h-[88dvh] object-contain rounded-2xl"
              onClick={(e) => e.stopPropagation()}
            />
          </div>
        )}
      </motion.div>
    </AnimatePresence>
  );
}
