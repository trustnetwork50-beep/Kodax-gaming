import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowLeft,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Crown,
  Gamepad2,
  Image as ImageIcon,
  KeyRound,
  MessageCircle,
  Plus,
  Radio,
  Shield,
  Swords,
  Trash2,
  Trophy,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  GamerDirectoryEntry,
  Tournament,
  TournamentFormat,
  TournamentMatch,
  TournamentParticipant,
  TournamentStatus,
  UserProfile,
  VALIDATION_LIMITS,
} from '../types';
import { uploadToCloudinary } from '../utils/cloudinary';
import { formatRelativeTime } from '../utils/media';

interface ArenaViewProps {
  currentUserId: string | null;
  profile: UserProfile | null;
  isAdmin: boolean;
  onRequireAuth: () => void;
  onStartDirectChat: (gamer: GamerDirectoryEntry) => void;
  onGoLiveForMatch: (payload: {
    title: string;
    gameTitle: string;
    tournamentId: string;
    tournamentTitle: string;
  }) => void;
  requestedTournamentId?: string | null;
  onClearRequestedTournamentId?: () => void;
}

const ARENA_GAMES = [
  'DLS 27',
  'Free Fire',
  'PUBG Mobile',
  'eFootball',
  'FC Mobile',
  'COD Mobile',
  'Valorant',
  'Tekken 8',
];

const SLOT_OPTIONS = [2, 4, 8, 16, 32] as const;

function getRoundLabel(round: number, totalRounds: number): string {
  const fromEnd = totalRounds - round;
  if (fromEnd === 0) return 'Final';
  if (fromEnd === 1) return 'Semifinals';
  if (fromEnd === 2) return 'Quarterfinals';
  const count = Math.pow(2, fromEnd + 1);
  return `Round of ${count}`;
}

function makeRoundMatchId(round: number, matchIndex: number): string {
  return `r${round}_m${matchIndex}`;
}

export function ArenaView({
  currentUserId,
  profile,
  isAdmin,
  onRequireAuth,
  onStartDirectChat,
  onGoLiveForMatch,
  requestedTournamentId,
  onClearRequestedTournamentId,
}: ArenaViewProps) {
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | TournamentStatus>('all');
  const [gameFilter, setGameFilter] = useState<string>('All');

  const [selectedTournamentId, setSelectedTournamentId] = useState<string | null>(null);
  const [participants, setParticipants] = useState<TournamentParticipant[]>([]);
  const [matches, setMatches] = useState<TournamentMatch[]>([]);
  const [detailTab, setDetailTab] = useState<'bracket' | 'players' | 'info'>('bracket');

  // Create tournament modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [gameTitle, setGameTitle] = useState('DLS 27');
  const [format, setFormat] = useState<TournamentFormat>('1v1');
  const [maxParticipants, setMaxParticipants] = useState<number>(8);
  const [scheduledAtText, setScheduledAtText] = useState('Tonight · 20:00');
  const [prizeText, setPrizeText] = useState('');
  const [rulesText, setRulesText] = useState(
    'Single elimination. Start live when ready, upload match screenshot after finishing for Admin approval.'
  );
  const [joinOnCreate, setJoinOnCreate] = useState(true);
  const [bannerFile, setBannerFile] = useState<File | null>(null);
  const [bannerPreviewUrl, setBannerPreviewUrl] = useState<string | null>(null);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Join / Action states
  const [squadTeamName, setSquadTeamName] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Organizer & Admin match editor state
  const [editingMatch, setEditingMatch] = useState<TournamentMatch | null>(null);
  const [roomCodeDraft, setRoomCodeDraft] = useState('');
  const [scoreADraft, setScoreADraft] = useState('0');
  const [scoreBDraft, setScoreBDraft] = useState('0');
  const [copiedMatchId, setCopiedMatchId] = useState<string | null>(null);

  // Post-match proof screenshot upload state
  const [proofMatch, setProofMatch] = useState<TournamentMatch | null>(null);
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [proofPreviewUrl, setProofPreviewUrl] = useState<string | null>(null);
  const [proofNoteDraft, setProofNoteDraft] = useState('');
  const [proofBusy, setProofBusy] = useState(false);
  const [proofError, setProofError] = useState<string | null>(null);
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!requestedTournamentId) return;
    setSelectedTournamentId(requestedTournamentId);
    setDetailTab('bracket');
    onClearRequestedTournamentId?.();
  }, [requestedTournamentId, onClearRequestedTournamentId]);

  useEffect(() => {
    const q = query(
      collection(db, 'tournaments'),
      where('visibility', '==', 'public'),
      limit(50)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: Tournament[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              title: String(data.title || 'Tournament'),
              gameTitle: String(data.gameTitle || 'Gaming'),
              format: (data.format === 'squad' ? 'squad' : '1v1') as TournamentFormat,
              maxParticipants: Number(data.maxParticipants || 8),
              participantIds: Array.isArray(data.participantIds)
                ? data.participantIds.map(String)
                : [],
              participantCount: Number(data.participantCount || 0),
              organizerId: String(data.organizerId || ''),
              organizerName: String(data.organizerName || 'Organizer'),
              organizerHandle: String(data.organizerHandle || 'host'),
              organizerAvatar: data.organizerAvatar ? String(data.organizerAvatar) : undefined,
              bannerUrl: data.bannerUrl ? String(data.bannerUrl) : undefined,
              prizeText: data.prizeText ? String(data.prizeText) : undefined,
              rulesText: data.rulesText ? String(data.rulesText) : undefined,
              scheduledAtText: String(data.scheduledAtText || 'TBD'),
              status: (data.status as TournamentStatus) || 'open',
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
        setLoading(false);
      },
      (error) => {
        setLoading(false);
        handleFirestoreError(error, OperationType.LIST, 'tournaments');
      }
    );

    return unsub;
  }, []);

  const selectedTournament = useMemo(
    () => tournaments.find((t) => t.id === selectedTournamentId) || null,
    [tournaments, selectedTournamentId]
  );

  // Subscribe to selected tournament's participants and matches
  useEffect(() => {
    if (!selectedTournamentId) {
      setParticipants([]);
      setMatches([]);
      return;
    }

    const unsubParticipants = onSnapshot(
      query(
        collection(db, 'tournaments', selectedTournamentId, 'participants'),
        where('tournamentId', '==', selectedTournamentId),
        limit(40)
      ),
      (snap) => {
        const list: TournamentParticipant[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              userId: String(data.userId || d.id),
              tournamentId: String(data.tournamentId || selectedTournamentId),
              displayName: String(data.displayName || 'Player'),
              handle: String(data.handle || 'player'),
              avatarUrl: data.avatarUrl ? String(data.avatarUrl) : undefined,
              teamName: data.teamName ? String(data.teamName) : undefined,
              seed: Number(data.seed || 1),
              joinedAtMs:
                data.joinedAt && typeof data.joinedAt.toMillis === 'function'
                  ? data.joinedAt.toMillis()
                  : Date.now(),
            };
          })
          .sort((a, b) => a.seed - b.seed || a.joinedAtMs - b.joinedAtMs);
        setParticipants(list);
      },
      (error) => {
        handleFirestoreError(
          error,
          OperationType.LIST,
          `tournaments/${selectedTournamentId}/participants`
        );
      }
    );

    const unsubMatches = onSnapshot(
      query(
        collection(db, 'tournaments', selectedTournamentId, 'matches'),
        where('tournamentId', '==', selectedTournamentId),
        limit(64)
      ),
      (snap) => {
        const list: TournamentMatch[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              tournamentId: String(data.tournamentId || selectedTournamentId),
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
              liveStreamId: data.liveStreamId ? String(data.liveStreamId) : undefined,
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
              approvedAtMs:
                data.approvedAt && typeof data.approvedAt.toMillis === 'function'
                  ? data.approvedAt.toMillis()
                  : undefined,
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
          })
          .sort((a, b) => a.round - b.round || a.matchIndex - b.matchIndex);
        setMatches(list);
      },
      (error) => {
        handleFirestoreError(
          error,
          OperationType.LIST,
          `tournaments/${selectedTournamentId}/matches`
        );
      }
    );

    return () => {
      unsubParticipants();
      unsubMatches();
    };
  }, [selectedTournamentId]);

  const filteredTournaments = useMemo(() => {
    return tournaments.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (gameFilter !== 'All' && t.gameTitle !== gameFilter) return false;
      return true;
    });
  }, [tournaments, statusFilter, gameFilter]);

  const matchesByRound = useMemo(() => {
    const map = new Map<number, { roundLabel: string; items: TournamentMatch[] }>();
    for (const m of matches) {
      const existing = map.get(m.round);
      if (existing) {
        existing.items.push(m);
      } else {
        map.set(m.round, { roundLabel: m.roundLabel, items: [m] });
      }
    }
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0]);
  }, [matches]);

  const handleOpenCreate = () => {
    if (!currentUserId || !profile) {
      onRequireAuth();
      return;
    }
    if (bannerPreviewUrl && bannerPreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(bannerPreviewUrl);
    }
    setBannerFile(null);
    setBannerPreviewUrl(null);
    setCreateError(null);
    setCreateOpen(true);
  };

  const handleSelectBannerFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setCreateError('Please choose a valid image file for the tournament banner.');
      return;
    }
    if (bannerPreviewUrl && bannerPreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(bannerPreviewUrl);
    }
    setBannerFile(file);
    setBannerPreviewUrl(URL.createObjectURL(file));
    setCreateError(null);
  };

  const handleCreateTournament = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserId || !profile) {
      onRequireAuth();
      return;
    }

    const cleanTitle = title.trim().slice(0, 80);
    const cleanGame = gameTitle.trim().slice(0, 60);
    const cleanSchedule = scheduledAtText.trim().slice(0, 80) || 'TBD';
    const cleanPrize = prizeText.trim().slice(0, 100);
    const cleanRules = rulesText.trim().slice(0, 500);

    if (cleanTitle.length < 3) {
      setCreateError('Tournament title must be at least 3 characters.');
      return;
    }
    if (!cleanGame) {
      setCreateError('Select or enter a game title.');
      return;
    }

    setCreateBusy(true);
    setCreateError(null);

    let uploadedBannerUrl = '';
    if (bannerFile) {
      try {
        const uploaded = await uploadToCloudinary(bannerFile, {
          folder: 'kodax/posts',
          resourceType: 'image',
          maxDataUrlLength: 180000,
        });
        uploadedBannerUrl = uploaded.secureUrl;
      } catch (err) {
        setCreateError(
          err instanceof Error ? err.message : 'Unable to upload tournament image. Please try again.'
        );
        setCreateBusy(false);
        return;
      }
    }

    const newRef = doc(collection(db, 'tournaments'));
    const payload: Record<string, unknown> = {
      title: cleanTitle,
      gameTitle: cleanGame,
      format,
      maxParticipants,
      participantIds: [],
      participantCount: 0,
      organizerId: currentUserId,
      organizerName: profile.displayName.slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX),
      organizerHandle: profile.handle.slice(0, VALIDATION_LIMITS.HANDLE_MAX),
      scheduledAtText: cleanSchedule,
      status: 'open',
      visibility: 'public',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (profile.avatarUrl && profile.avatarUrl.length <= VALIDATION_LIMITS.MEDIA_URL_MAX) {
      payload.organizerAvatar = profile.avatarUrl;
    }
    if (uploadedBannerUrl && uploadedBannerUrl.length <= VALIDATION_LIMITS.MEDIA_URL_MAX) {
      payload.bannerUrl = uploadedBannerUrl;
    }
    if (cleanPrize) payload.prizeText = cleanPrize;
    if (cleanRules) payload.rulesText = cleanRules;

    try {
      await setDoc(newRef, payload);

      if (joinOnCreate) {
        const joinBatch = writeBatch(db);
        const participantPayload: Record<string, unknown> = {
          userId: currentUserId,
          tournamentId: newRef.id,
          displayName: profile.displayName.slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX),
          handle: profile.handle.slice(0, VALIDATION_LIMITS.HANDLE_MAX),
          seed: 1,
          joinedAt: serverTimestamp(),
        };
        if (profile.avatarUrl && profile.avatarUrl.length <= VALIDATION_LIMITS.MEDIA_URL_MAX) {
          participantPayload.avatarUrl = profile.avatarUrl;
        }
        joinBatch.set(
          doc(db, 'tournaments', newRef.id, 'participants', currentUserId),
          participantPayload
        );
        joinBatch.update(newRef, {
          participantIds: [currentUserId],
          participantCount: 1,
          updatedAt: serverTimestamp(),
        });
        await joinBatch.commit();
      }

      if (bannerPreviewUrl && bannerPreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(bannerPreviewUrl);
      }
      setBannerFile(null);
      setBannerPreviewUrl(null);
      setCreateOpen(false);
      setTitle('');
      setPrizeText('');
      setSelectedTournamentId(newRef.id);
      setDetailTab('players');
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `tournaments/${newRef.id}`);
    } finally {
      setCreateBusy(false);
    }
  };

  const handleJoinTournament = async (t: Tournament) => {
    if (!currentUserId || !profile) {
      onRequireAuth();
      return;
    }
    if (t.status !== 'open') return;
    if (t.participantIds.includes(currentUserId)) return;
    if (t.participantCount >= t.maxParticipants) {
      setActionError('This tournament is already full.');
      return;
    }

    setActionBusy(true);
    setActionError(null);
    try {
      const batch = writeBatch(db);
      const participantPayload: Record<string, unknown> = {
        userId: currentUserId,
        tournamentId: t.id,
        displayName: profile.displayName.slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX),
        handle: profile.handle.slice(0, VALIDATION_LIMITS.HANDLE_MAX),
        seed: Math.min(32, t.participantCount + 1),
        joinedAt: serverTimestamp(),
      };
      if (profile.avatarUrl && profile.avatarUrl.length <= VALIDATION_LIMITS.MEDIA_URL_MAX) {
        participantPayload.avatarUrl = profile.avatarUrl;
      }
      const cleanTeam = squadTeamName.trim().slice(0, 40);
      if (t.format === 'squad' && cleanTeam) {
        participantPayload.teamName = cleanTeam;
      }

      batch.set(
        doc(db, 'tournaments', t.id, 'participants', currentUserId),
        participantPayload
      );
      batch.update(doc(db, 'tournaments', t.id), {
        participantIds: [...t.participantIds, currentUserId],
        participantCount: t.participantCount + 1,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setSquadTeamName('');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `tournaments/${t.id}`);
    } finally {
      setActionBusy(false);
    }
  };

  const handleLeaveTournament = async (t: Tournament) => {
    if (!currentUserId) return;
    if (t.status !== 'open') return;
    if (!t.participantIds.includes(currentUserId)) return;

    setActionBusy(true);
    setActionError(null);
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'tournaments', t.id, 'participants', currentUserId));
      batch.update(doc(db, 'tournaments', t.id), {
        participantIds: t.participantIds.filter((id) => id !== currentUserId),
        participantCount: Math.max(0, t.participantCount - 1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `tournaments/${t.id}`);
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeleteTournament = async (t: Tournament) => {
    if (!currentUserId || t.organizerId !== currentUserId || t.status !== 'open') return;
    setActionBusy(true);
    try {
      await deleteDoc(doc(db, 'tournaments', t.id));
      setSelectedTournamentId(null);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `tournaments/${t.id}`);
    } finally {
      setActionBusy(false);
    }
  };

  const handleStartBracket = async (t: Tournament) => {
    if (!currentUserId || t.organizerId !== currentUserId) return;
    if (participants.length < 2) {
      setActionError('At least 2 registered players are needed to generate a bracket.');
      return;
    }

    setActionBusy(true);
    setActionError(null);

    try {
      // Shuffle participants gently for fair matchmaking
      const seeded = [...participants].sort(() => Math.random() - 0.5);

      let bracketSize = 2;
      while (bracketSize < seeded.length && bracketSize < 32) {
        bracketSize *= 2;
      }
      const totalRounds = Math.round(Math.log2(bracketSize));

      // Build match structures for every round
      type DraftMatch = {
        round: number;
        roundLabel: string;
        matchIndex: number;
        playerAId?: string;
        playerAName?: string;
        playerBId?: string;
        playerBName?: string;
        winnerId?: string;
        winnerName?: string;
        status: 'pending' | 'live' | 'completed';
      };

      const roundMatches = new Map<number, DraftMatch[]>();

      for (let r = 1; r <= totalRounds; r++) {
        const count = bracketSize / Math.pow(2, r);
        const list: DraftMatch[] = [];
        for (let idx = 0; idx < count; idx++) {
          list.push({
            round: r,
            roundLabel: getRoundLabel(r, totalRounds),
            matchIndex: idx,
            status: 'pending',
          });
        }
        roundMatches.set(r, list);
      }

      // Populate Round 1 and handle BYEs cleanly
      const r1 = roundMatches.get(1) || [];
      for (let i = 0; i < r1.length; i++) {
        const pA = seeded[i * 2];
        const pB = seeded[i * 2 + 1];
        const m = r1[i];
        if (pA) {
          m.playerAId = pA.userId;
          m.playerAName = (pA.teamName || pA.displayName).slice(0, 60);
        }
        if (pB) {
          m.playerBId = pB.userId;
          m.playerBName = (pB.teamName || pB.displayName).slice(0, 60);
        }

        if (pA && pB) {
          m.status = 'live';
        } else if (pA && !pB) {
          m.winnerId = m.playerAId;
          m.winnerName = m.playerAName;
          m.status = 'completed';
        } else if (!pA && pB) {
          m.winnerId = m.playerBId;
          m.winnerName = m.playerBName;
          m.status = 'completed';
        }
      }

      // Propagate Round 1 BYE winners into Round 2
      if (totalRounds >= 2) {
        const r2 = roundMatches.get(2) || [];
        for (const m of r1) {
          if (m.status === 'completed' && m.winnerId && m.winnerName) {
            const nextIdx = Math.floor(m.matchIndex / 2);
            const target = r2[nextIdx];
            if (target) {
              if (m.matchIndex % 2 === 0) {
                target.playerAId = m.winnerId;
                target.playerAName = m.winnerName;
              } else {
                target.playerBId = m.winnerId;
                target.playerBName = m.winnerName;
              }
              if (target.playerAId && target.playerBId) {
                target.status = 'live';
              }
            }
          }
        }
      }

      const batch = writeBatch(db);
      for (const [, list] of roundMatches.entries()) {
        for (const m of list) {
          const matchId = makeRoundMatchId(m.round, m.matchIndex);
          const payload: Record<string, unknown> = {
            tournamentId: t.id,
            round: m.round,
            roundLabel: m.roundLabel,
            matchIndex: m.matchIndex,
            status: m.status,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (m.playerAId) payload.playerAId = m.playerAId;
          if (m.playerAName) payload.playerAName = m.playerAName;
          if (m.playerBId) payload.playerBId = m.playerBId;
          if (m.playerBName) payload.playerBName = m.playerBName;
          if (m.winnerId) payload.winnerId = m.winnerId;
          if (m.winnerName) payload.winnerName = m.winnerName;

          batch.set(doc(db, 'tournaments', t.id, 'matches', matchId), payload);
        }
      }

      batch.update(doc(db, 'tournaments', t.id), {
        status: 'active',
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      setDetailTab('bracket');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `tournaments/${t.id}`);
    } finally {
      setActionBusy(false);
    }
  };

  const openMatchEditor = (m: TournamentMatch) => {
    setEditingMatch(m);
    setRoomCodeDraft(m.roomCode || '');
    setScoreADraft(String(m.scoreA ?? 0));
    setScoreBDraft(String(m.scoreB ?? 0));
  };

  const handleSaveMatchMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTournament || !editingMatch || !currentUserId) return;
    const isHost = selectedTournament.organizerId === currentUserId;
    if (!isHost && !isAdmin) return;

    const cleanRoom = roomCodeDraft.trim().slice(0, 60);
    const numA = Math.max(0, Math.min(999, Number(scoreADraft) || 0));
    const numB = Math.max(0, Math.min(999, Number(scoreBDraft) || 0));

    setActionBusy(true);
    try {
      const updatePayload: Record<string, unknown> = {
        roomCode: cleanRoom,
        updatedAt: serverTimestamp(),
      };
      if (isAdmin) {
        updatePayload.scoreA = numA;
        updatePayload.scoreB = numB;
      }
      await updateDoc(
        doc(db, 'tournaments', selectedTournament.id, 'matches', editingMatch.id),
        updatePayload
      );
      setEditingMatch(null);
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.UPDATE,
        `tournaments/${selectedTournament.id}/matches/${editingMatch.id}`
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleApproveMatchWinner = async (
    match: TournamentMatch,
    winnerSide: 'A' | 'B'
  ) => {
    if (!selectedTournament || !currentUserId || !isAdmin) return;
    const adminEmail = auth.currentUser?.email;
    if (!adminEmail) return;

    const winnerId = winnerSide === 'A' ? match.playerAId : match.playerBId;
    const winnerName = winnerSide === 'A' ? match.playerAName : match.playerBName;
    if (!winnerId || !winnerName) return;

    const numA = Math.max(0, Math.min(999, Number(scoreADraft) || match.scoreA || 0));
    const numB = Math.max(0, Math.min(999, Number(scoreBDraft) || match.scoreB || 0));
    const totalRounds = matchesByRound.length;

    setActionBusy(true);
    try {
      const batch = writeBatch(db);
      const currentRef = doc(db, 'tournaments', selectedTournament.id, 'matches', match.id);
      batch.update(currentRef, {
        scoreA: numA,
        scoreB: numB,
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
        const nextMatch = matches.find((m) => m.id === nextMatchId);
        const nextUpdate: Record<string, unknown> = {
          updatedAt: serverTimestamp(),
        };
        if (match.matchIndex % 2 === 0) {
          nextUpdate.playerAId = winnerId;
          nextUpdate.playerAName = winnerName;
          if (nextMatch?.playerBId) {
            nextUpdate.status = 'live';
          }
        } else {
          nextUpdate.playerBId = winnerId;
          nextUpdate.playerBName = winnerName;
          if (nextMatch?.playerAId) {
            nextUpdate.status = 'live';
          }
        }
        batch.update(
          doc(db, 'tournaments', selectedTournament.id, 'matches', nextMatchId),
          nextUpdate
        );
      } else {
        batch.update(doc(db, 'tournaments', selectedTournament.id), {
          status: 'completed',
          championId: winnerId,
          championName: winnerName,
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
      setEditingMatch(null);
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.UPDATE,
        `tournaments/${selectedTournament.id}/matches/${match.id}`
      );
    } finally {
      setActionBusy(false);
    }
  };

  const openProofUploader = (match: TournamentMatch) => {
    if (!currentUserId || !profile) {
      onRequireAuth();
      return;
    }
    if (proofPreviewUrl && proofPreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(proofPreviewUrl);
    }
    setProofMatch(match);
    setProofFile(null);
    setProofPreviewUrl(match.proofUrl || null);
    setProofNoteDraft(match.proofNote || '');
    setProofError(null);
  };

  const handleSelectProofFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setProofError('Please pick a PNG, JPG, or WebP screenshot image.');
      return;
    }
    if (proofPreviewUrl && proofPreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(proofPreviewUrl);
    }
    setProofFile(file);
    setProofPreviewUrl(URL.createObjectURL(file));
    setProofError(null);
  };

  const handleSubmitProof = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTournament || !proofMatch || !currentUserId || !profile) return;
    if (!proofFile && !proofMatch.proofUrl) {
      setProofError('Choose a match result screenshot first.');
      return;
    }

    setProofBusy(true);
    setProofError(null);
    try {
      let finalProofUrl = proofMatch.proofUrl || '';
      if (proofFile) {
        const uploaded = await uploadToCloudinary(proofFile, {
          folder: 'kodax/posts',
          resourceType: 'image',
          maxDataUrlLength: 180000,
        });
        finalProofUrl = uploaded.secureUrl;
      }

      if (!finalProofUrl) {
        setProofError('Screenshot upload failed. Try again.');
        setProofBusy(false);
        return;
      }

      await updateDoc(
        doc(db, 'tournaments', selectedTournament.id, 'matches', proofMatch.id),
        {
          proofUrl: finalProofUrl,
          proofSubmittedBy: currentUserId,
          proofSubmittedByName: profile.displayName.slice(0, 60),
          proofNote: proofNoteDraft.trim().slice(0, 300),
          proofSubmittedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }
      );

      if (proofPreviewUrl && proofPreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(proofPreviewUrl);
      }
      setProofMatch(null);
      setProofFile(null);
      setProofPreviewUrl(null);
      setProofNoteDraft('');
    } catch (error) {
      setProofError(error instanceof Error ? error.message : 'Unable to submit screenshot.');
    } finally {
      setProofBusy(false);
    }
  };

  const handleCopyRoomCode = async (matchId: string, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedMatchId(matchId);
      window.setTimeout(() => setCopiedMatchId(null), 1800);
    } catch {
      // ignore clipboard denial
    }
  };

  return (
    <div className="w-full max-w-5xl mx-auto px-4 pt-5 pb-28 space-y-5 overflow-x-clip">
      {/* Arena Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-[#0A0A0C]">
            Arena
          </h1>
          <p className="text-sm text-zinc-600">
            Create tournaments, register your squad, and battle through knockout brackets.
          </p>
        </div>

        <button
          type="button"
          onClick={handleOpenCreate}
          className="min-h-[44px] px-5 py-2.5 rounded-full bg-[#0A0A0C] text-white text-sm font-bold flex items-center justify-center gap-2 hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Create Tournament</span>
        </button>
      </div>

      {/* Status Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'all', label: 'All' },
            { id: 'open', label: 'Open Registration' },
            { id: 'active', label: 'Live Brackets' },
            { id: 'completed', label: 'Completed' },
          ] as { id: 'all' | TournamentStatus; label: string }[]
        ).map((tab) => {
          const active = statusFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`min-h-[40px] px-4 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 transition-colors ${
                active
                  ? 'bg-[#0A0A0C] text-white'
                  : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200 hover:text-[#0A0A0C]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Game Filter Strip */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
        {['All', ...ARENA_GAMES].map((game) => {
          const active = gameFilter === game;
          return (
            <button
              key={game}
              type="button"
              onClick={() => setGameFilter(game)}
              className={`min-h-[36px] px-3.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors ${
                active
                  ? 'bg-[#0A0A0C] text-white border-[#0A0A0C]'
                  : 'bg-white/80 text-zinc-600 border-black/10 hover:border-black/25 hover:text-[#0A0A0C]'
              }`}
            >
              {game}
            </button>
          );
        })}
      </div>

      {/* Tournament Cards Grid */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="glass-surface rounded-3xl p-5 space-y-3 animate-pulse"
            >
              <div className="h-5 w-2/3 bg-zinc-200 rounded-full" />
              <div className="h-4 w-1/2 bg-zinc-100 rounded-full" />
              <div className="h-10 w-full bg-zinc-100 rounded-2xl mt-2" />
            </div>
          ))}
        </div>
      ) : filteredTournaments.length === 0 ? (
        <div className="glass-surface rounded-3xl p-10 text-center space-y-4">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-[#0A0A0C] text-white flex items-center justify-center">
            <Trophy className="w-7 h-7" />
          </div>
          <div className="space-y-1.5 max-w-md mx-auto">
            <h2 className="font-display text-xl font-bold text-[#0A0A0C]">
              No tournaments found
            </h2>
            <p className="text-sm text-zinc-500">
              Launch the first {gameFilter !== 'All' ? gameFilter : ''} bracket and invite Kodax players to compete.
            </p>
          </div>
          <button
            type="button"
            onClick={handleOpenCreate}
            className="min-h-[44px] px-6 rounded-full bg-[#0A0A0C] text-white text-sm font-bold hover:bg-zinc-800 transition-colors"
          >
            Host a Tournament
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredTournaments.map((t) => {
            const isJoined = currentUserId ? t.participantIds.includes(currentUserId) : false;
            const isFull = t.participantCount >= t.maxParticipants;
            const statusText =
              t.status === 'open'
                ? 'Open'
                : t.status === 'active'
                  ? 'Live Bracket'
                  : 'Completed';

            return (
              <div
                key={t.id}
                onClick={() => {
                  setActionError(null);
                  setSelectedTournamentId(t.id);
                  setDetailTab(t.status === 'open' ? 'players' : 'bracket');
                }}
                className="glass-surface rounded-3xl overflow-hidden flex flex-col justify-between cursor-pointer hover:border-black/20 transition-colors"
              >
                {t.bannerUrl && (
                  <div className="relative h-36 w-full bg-zinc-100 overflow-hidden">
                    <img
                      src={t.bannerUrl}
                      alt={t.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}

                <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-2.5">
                    {/* Unboxed quiet metadata line */}
                    <div className="flex items-center justify-between gap-2 text-xs font-semibold text-zinc-500">
                      <span className="truncate">
                        {t.gameTitle} · {t.maxParticipants === 2 ? '1v1 Match' : t.format.toUpperCase()} · {statusText}
                      </span>
                      <span className="font-mono-nums shrink-0 text-[#0A0A0C]">
                        {t.participantCount}/{t.maxParticipants}
                      </span>
                    </div>

                    <h2 className="font-display text-xl font-bold text-[#0A0A0C] leading-snug">
                      {t.title}
                    </h2>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-600">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5 text-zinc-400" />
                        <span>{t.scheduledAtText}</span>
                      </span>
                      {t.prizeText && (
                        <span className="inline-flex items-center gap-1 font-semibold text-[#0A0A0C]">
                          <Trophy className="w-3.5 h-3.5 text-amber-500" />
                          <span>{t.prizeText}</span>
                        </span>
                      )}
                    </div>

                    {t.status === 'completed' && t.championName && (
                      <div className="rounded-2xl bg-zinc-950 text-white px-3.5 py-2.5 flex items-center gap-2 text-xs font-bold">
                        <Crown className="w-4 h-4 text-amber-400 shrink-0" />
                        <span className="truncate">Champion: {t.championName}</span>
                      </div>
                    )}
                  </div>

                  <div className="pt-3 border-t border-black/8 flex items-center justify-between gap-3">
                    <span className="text-xs text-zinc-500 truncate">
                      Host: @{t.organizerHandle}
                    </span>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setActionError(null);
                        setSelectedTournamentId(t.id);
                        setDetailTab(t.status === 'open' ? 'players' : 'bracket');
                      }}
                      className={`min-h-[38px] px-4 rounded-full text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
                        isJoined
                          ? 'bg-zinc-200 text-[#0A0A0C]'
                          : t.status === 'open' && !isFull
                            ? 'bg-[#0A0A0C] text-white hover:bg-zinc-800'
                            : 'bg-zinc-100 text-[#0A0A0C] hover:bg-zinc-200'
                      }`}
                    >
                      {isJoined
                        ? 'Joined'
                        : t.status === 'open'
                          ? isFull
                            ? 'Full'
                            : 'Join'
                          : 'View Bracket'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Full-Screen Tournament Detail & Bracket Sheet */}
      <AnimatePresence>
        {selectedTournament && (
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="fixed inset-0 z-50 bg-white flex flex-col w-full h-dvh overflow-hidden pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
          >
            {/* Top Bar */}
            <div className="h-14 px-4 border-b border-black/10 bg-white/95 backdrop-blur-xl flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTournamentId(null);
                    setEditingMatch(null);
                  }}
                  aria-label="Back to Arena"
                  className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-full hover:bg-black/5 text-[#0A0A0C]"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <div className="min-w-0">
                  <h2 className="font-display text-base sm:text-lg font-bold text-[#0A0A0C] truncate">
                    {selectedTournament.title}
                  </h2>
                  <p className="text-xs text-zinc-500 truncate">
                    {selectedTournament.gameTitle} · {selectedTournament.format.toUpperCase()} ·{' '}
                    <span className="font-mono-nums">
                      {selectedTournament.participantCount}/{selectedTournament.maxParticipants}
                    </span>
                  </p>
                </div>
              </div>

              {selectedTournament.organizerId === currentUserId &&
                selectedTournament.status === 'open' && (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleDeleteTournament(selectedTournament)}
                    aria-label="Delete tournament"
                    className="min-h-[40px] min-w-[40px] rounded-full hover:bg-red-50 text-red-600 flex items-center justify-center shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto px-4 py-4">
              <div className="max-w-3xl mx-auto space-y-5 pb-12">
                {selectedTournament.bannerUrl && (
                  <button
                    type="button"
                    onClick={() => setLightboxImageUrl(selectedTournament.bannerUrl!)}
                    className="block w-full h-44 sm:h-56 rounded-3xl overflow-hidden bg-zinc-100 border border-black/10"
                  >
                    <img
                      src={selectedTournament.bannerUrl}
                      alt={selectedTournament.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </button>
                )}

                {/* Champion Spotlight */}
                {selectedTournament.status === 'completed' &&
                  selectedTournament.championName && (
                    <div className="rounded-3xl bg-[#0A0A0C] text-white p-5 flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-12 h-12 rounded-2xl bg-amber-400/20 text-amber-300 flex items-center justify-center shrink-0">
                          <Crown className="w-6 h-6" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs text-zinc-400 font-semibold">
                            Tournament Champion
                          </p>
                          <p className="font-display text-xl font-extrabold truncate">
                            {selectedTournament.championName}
                          </p>
                        </div>
                      </div>
                      {selectedTournament.prizeText && (
                        <span className="text-xs font-bold text-amber-300 shrink-0">
                          {selectedTournament.prizeText}
                        </span>
                      )}
                    </div>
                  )}

                {/* Registration & Host Controls */}
                <div className="rounded-3xl bg-zinc-50 border border-black/10 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-600">
                    <span>
                      Schedule:{' '}
                      <strong className="text-[#0A0A0C]">
                        {selectedTournament.scheduledAtText}
                      </strong>
                    </span>
                    {selectedTournament.prizeText && (
                      <span>
                        Prize:{' '}
                        <strong className="text-[#0A0A0C]">
                          {selectedTournament.prizeText}
                        </strong>
                      </span>
                    )}
                    <span>
                      Host:{' '}
                      <strong className="text-[#0A0A0C]">
                        @{selectedTournament.organizerHandle}
                      </strong>
                    </span>
                  </div>

                  {actionError && (
                    <p className="text-xs text-red-600 font-medium bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                      {actionError}
                    </p>
                  )}

                  {selectedTournament.status === 'open' && (
                    <div className="space-y-2.5">
                      {selectedTournament.format === 'squad' &&
                        !selectedTournament.participantIds.includes(currentUserId || '') && (
                          <input
                            type="text"
                            maxLength={40}
                            value={squadTeamName}
                            onChange={(e) => setSquadTeamName(e.target.value)}
                            placeholder="Squad / Clan Name (optional)"
                            className="w-full min-h-[44px] rounded-2xl bg-white border border-black/10 px-4 text-sm text-[#0A0A0C] placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                          />
                        )}

                      <div className="flex flex-wrap gap-2">
                        {currentUserId &&
                        selectedTournament.participantIds.includes(currentUserId) ? (
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => void handleLeaveTournament(selectedTournament)}
                            className="min-h-[44px] px-5 rounded-full bg-zinc-200 hover:bg-zinc-300 text-[#0A0A0C] text-sm font-bold transition-colors disabled:opacity-50"
                          >
                            {actionBusy ? 'Updating...' : 'Leave Tournament'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={
                              actionBusy ||
                              selectedTournament.participantCount >=
                                selectedTournament.maxParticipants
                            }
                            onClick={() => void handleJoinTournament(selectedTournament)}
                            className="min-h-[44px] px-6 rounded-full bg-[#0A0A0C] hover:bg-zinc-800 text-white text-sm font-bold transition-colors disabled:opacity-50"
                          >
                            {actionBusy
                              ? 'Joining...'
                              : selectedTournament.participantCount >=
                                  selectedTournament.maxParticipants
                                ? 'Slots Full'
                                : 'Join Tournament'}
                          </button>
                        )}

                        {selectedTournament.organizerId === currentUserId && (
                          <button
                            type="button"
                            disabled={actionBusy || participants.length < 2}
                            onClick={() => void handleStartBracket(selectedTournament)}
                            className="min-h-[44px] px-5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold flex items-center gap-2 transition-colors disabled:opacity-45"
                          >
                            <Swords className="w-4 h-4" />
                            <span>Start & Generate Bracket</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {selectedTournament.organizerId !== currentUserId && (
                    <button
                      type="button"
                      onClick={() => {
                        if (!currentUserId) {
                          onRequireAuth();
                          return;
                        }
                        onStartDirectChat({
                          uid: selectedTournament.organizerId,
                          displayName: selectedTournament.organizerName,
                          handle: selectedTournament.organizerHandle,
                          avatarUrl: selectedTournament.organizerAvatar,
                          searchable: true,
                          updatedAtMs: Date.now(),
                        });
                      }}
                      className="min-h-[40px] px-4 rounded-full bg-white border border-black/10 hover:bg-zinc-100 text-xs font-bold text-[#0A0A0C] inline-flex items-center gap-1.5"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>Message Host</span>
                    </button>
                  )}
                </div>

                {/* Detail Sub-Tabs */}
                <div className="grid grid-cols-3 p-1 rounded-full bg-zinc-100">
                  {(
                    [
                      { id: 'bracket', label: 'Bracket' },
                      { id: 'players', label: `Players (${participants.length})` },
                      { id: 'info', label: 'Rules' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setDetailTab(t.id)}
                      className={`min-h-[40px] rounded-full text-xs sm:text-sm font-semibold transition-colors ${
                        detailTab === t.id
                          ? 'bg-[#0A0A0C] text-white'
                          : 'text-zinc-600 hover:text-[#0A0A0C]'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {/* Tab Content */}
                {detailTab === 'bracket' && (
                  <div className="space-y-5">
                    {matchesByRound.length === 0 ? (
                      <div className="rounded-3xl bg-zinc-50 border border-black/10 p-8 text-center space-y-2">
                        <Swords className="w-8 h-8 mx-auto text-zinc-400" />
                        <p className="font-display text-base font-bold text-[#0A0A0C]">
                          Bracket not generated yet
                        </p>
                        <p className="text-sm text-zinc-500">
                          {selectedTournament.organizerId === currentUserId
                            ? 'Once at least 2 players join, tap "Start & Generate Bracket" above.'
                            : 'The host will generate the knockout bracket once registration closes.'}
                        </p>
                      </div>
                    ) : (
                      matchesByRound.map(([roundNum, group]) => (
                        <div key={roundNum} className="space-y-2.5">
                          <h3 className="font-display text-sm font-bold text-zinc-500 uppercase tracking-wider">
                            {group.roundLabel}
                          </h3>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            {group.items.map((m) => {
                              const isHost = selectedTournament.organizerId === currentUserId;
                              const isInvolved = Boolean(
                                currentUserId &&
                                  (m.playerAId === currentUserId || m.playerBId === currentUserId)
                              );
                              const bothReady = Boolean(
                                m.status === 'live' && m.playerAId && m.playerBId
                              );
                              const canEditRoomOrApprove =
                                (isHost || isAdmin) &&
                                m.status !== 'completed' &&
                                Boolean(m.playerAId || m.playerBId);

                              return (
                                <div
                                  key={m.id}
                                  className="rounded-2xl bg-white border border-black/10 p-4 space-y-3"
                                >
                                  <div className="flex items-center justify-between text-xs text-zinc-500">
                                    <span className="font-semibold">
                                      Match {m.matchIndex + 1} ·{' '}
                                      {m.status === 'completed'
                                        ? 'Final'
                                        : m.status === 'live'
                                          ? 'Ready'
                                          : 'Waiting'}
                                    </span>
                                    {m.roomCode && (isHost || isInvolved || isAdmin) && (
                                      <button
                                        type="button"
                                        onClick={() => void handleCopyRoomCode(m.id, m.roomCode!)}
                                        className="inline-flex items-center gap-1 text-[#0A0A0C] font-bold hover:underline"
                                      >
                                        <KeyRound className="w-3 h-3" />
                                        <span className="font-mono-nums">{m.roomCode}</span>
                                        {copiedMatchId === m.id ? (
                                          <Check className="w-3 h-3 text-emerald-600" />
                                        ) : (
                                          <Copy className="w-3 h-3" />
                                        )}
                                      </button>
                                    )}
                                  </div>

                                  <div className="space-y-1.5">
                                    <div
                                      className={`flex items-center justify-between px-3 py-2 rounded-xl text-sm ${
                                        m.winnerId && m.winnerId === m.playerAId
                                          ? 'bg-[#0A0A0C] text-white font-bold'
                                          : 'bg-zinc-50 text-[#0A0A0C]'
                                      }`}
                                    >
                                      <span className="truncate">
                                        {m.playerAName || 'TBD'}
                                      </span>
                                      <span className="font-mono-nums font-bold ml-2">
                                        {typeof m.scoreA === 'number' ? m.scoreA : '-'}
                                      </span>
                                    </div>

                                    <div
                                      className={`flex items-center justify-between px-3 py-2 rounded-xl text-sm ${
                                        m.winnerId && m.winnerId === m.playerBId
                                          ? 'bg-[#0A0A0C] text-white font-bold'
                                          : 'bg-zinc-50 text-[#0A0A0C]'
                                      }`}
                                    >
                                      <span className="truncate">
                                        {m.playerBName || (m.status === 'completed' ? 'BYE' : 'TBD')}
                                      </span>
                                      <span className="font-mono-nums font-bold ml-2">
                                        {typeof m.scoreB === 'number' ? m.scoreB : '-'}
                                      </span>
                                    </div>
                                  </div>

                                  {/* Live Recommendation Banner when both players are ready */}
                                  {bothReady && (
                                    <div className="rounded-2xl bg-red-50 border border-red-200 p-3 space-y-2">
                                      <div className="flex items-start gap-2">
                                        <Radio className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                                        <div className="min-w-0">
                                          <p className="text-xs font-bold text-red-900">
                                            Players Ready — Go Live
                                          </p>
                                          <p className="text-[11px] text-red-700 leading-snug">
                                            Recommended: start a Live broadcast so spectators can watch this match.
                                          </p>
                                        </div>
                                      </div>
                                        {(isInvolved || isHost) && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              onGoLiveForMatch({
                                                title: `${selectedTournament.title}: ${m.playerAName} vs ${m.playerBName}`,
                                                gameTitle: selectedTournament.gameTitle,
                                                tournamentId: selectedTournament.id,
                                                tournamentTitle: selectedTournament.title,
                                              })
                                            }
                                            className="w-full min-h-[38px] rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
                                          >
                                            <Radio className="w-3.5 h-3.5" />
                                            <span>Start Match Live</span>
                                          </button>
                                        )}
                                    </div>
                                  )}

                                  {/* Post-Match Screenshot Proof Display */}
                                  {m.proofUrl && (
                                    <div className="rounded-2xl bg-zinc-50 border border-black/10 p-2.5 flex items-center gap-2.5">
                                      <button
                                        type="button"
                                        onClick={() => setLightboxImageUrl(m.proofUrl!)}
                                        className="w-14 h-14 rounded-xl overflow-hidden bg-zinc-200 shrink-0 border border-black/10"
                                        aria-label="View match screenshot"
                                      >
                                        <img
                                          src={m.proofUrl}
                                          alt="Match result proof"
                                          referrerPolicy="no-referrer"
                                          className="w-full h-full object-cover"
                                        />
                                      </button>
                                      <div className="flex-1 min-w-0">
                                        <p className="text-xs font-bold text-[#0A0A0C] truncate">
                                          {m.status === 'completed'
                                            ? 'Screenshot Verified'
                                            : 'Pending Admin Approval'}
                                        </p>
                                        <p className="text-[11px] text-zinc-500 truncate">
                                          Sent by {m.proofSubmittedByName || 'Player'}
                                        </p>
                                        {m.proofNote && (
                                          <p className="text-[11px] text-zinc-700 truncate mt-0.5">
                                            “{m.proofNote}”
                                          </p>
                                        )}
                                      </div>
                                    </div>
                                  )}

                                  {m.status === 'completed' && m.approvedByEmail && (
                                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700">
                                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                      <span>Approved by Kodax Admin</span>
                                    </div>
                                  )}

                                  {/* Action Buttons */}
                                  <div className="flex flex-wrap gap-2">
                                    {isInvolved && m.status !== 'completed' && m.playerAId && m.playerBId && (
                                      <button
                                        type="button"
                                        onClick={() => openProofUploader(m)}
                                        className="flex-1 min-h-[38px] px-3 rounded-full bg-[#0A0A0C] hover:bg-zinc-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
                                      >
                                        <Camera className="w-3.5 h-3.5" />
                                        <span>{m.proofUrl ? 'Update Screenshot' : 'Submit Screenshot'}</span>
                                      </button>
                                    )}

                                    {canEditRoomOrApprove && (
                                      <button
                                        type="button"
                                        onClick={() => openMatchEditor(m)}
                                        className="flex-1 min-h-[38px] px-3 rounded-full bg-zinc-100 hover:bg-zinc-200 text-xs font-bold text-[#0A0A0C] transition-colors"
                                      >
                                        {isAdmin ? 'Admin Approve / Room' : 'Set Room Code'}
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {detailTab === 'players' && (
                  <div className="space-y-2">
                    {participants.length === 0 ? (
                      <div className="rounded-3xl bg-zinc-50 border border-black/10 p-8 text-center text-sm text-zinc-500">
                        No players registered yet. Be the first to join!
                      </div>
                    ) : (
                      <div className="divide-y divide-black/5 rounded-3xl border border-black/10 overflow-hidden bg-white">
                        {participants.map((p, idx) => (
                          <div
                            key={p.userId}
                            className="flex items-center justify-between gap-3 px-4 py-3"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="w-6 text-xs font-bold text-zinc-400 font-mono-nums">
                                {idx + 1}.
                              </span>
                              <div className="w-10 h-10 rounded-full bg-[#0A0A0C] text-white flex items-center justify-center text-xs font-bold shrink-0 overflow-hidden">
                                {p.avatarUrl ? (
                                  <img
                                    src={p.avatarUrl}
                                    alt={p.displayName}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  p.displayName.slice(0, 2).toUpperCase()
                                )}
                              </div>
                              <div className="min-w-0">
                                <p className="text-sm font-bold text-[#0A0A0C] truncate">
                                  {p.teamName ? `${p.teamName} (${p.displayName})` : p.displayName}
                                </p>
                                <p className="text-xs text-zinc-500 truncate">
                                  @{p.handle} · Joined {formatRelativeTime(p.joinedAtMs)}
                                </p>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {detailTab === 'info' && (
                  <div className="rounded-3xl bg-zinc-50 border border-black/10 p-5 space-y-3">
                    <div className="flex items-center gap-2 text-sm font-bold text-[#0A0A0C]">
                      <Shield className="w-4 h-4" />
                      <span>Tournament Rules & Format</span>
                    </div>
                    <p className="text-sm text-zinc-600 leading-relaxed whitespace-pre-wrap">
                      {selectedTournament.rulesText ||
                        'Standard single elimination bracket. Players must join on time and follow fair play rules.'}
                    </p>
                  </div>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal: Host Room Code & Admin Winner Approval */}
      <AnimatePresence>
        {editingMatch && selectedTournament && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <motion.div
              initial={{ y: 36, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 36, opacity: 0 }}
              className="w-full sm:max-w-md bg-white border border-black/10 rounded-t-3xl sm:rounded-3xl p-6 space-y-4 shadow-2xl max-h-[90dvh] overflow-y-auto"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-lg font-bold text-[#0A0A0C]">
                  {isAdmin ? `Admin Review · Match ${editingMatch.matchIndex + 1}` : `Match ${editingMatch.matchIndex + 1} Room`}
                </h3>
                <button
                  type="button"
                  onClick={() => setEditingMatch(null)}
                  className="min-h-[40px] min-w-[40px] rounded-full hover:bg-black/5 flex items-center justify-center"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {editingMatch.proofUrl && (
                <div className="space-y-2">
                  <p className="text-xs font-bold text-zinc-600">
                    Submitted Match Screenshot ({editingMatch.proofSubmittedByName || 'Player'}):
                  </p>
                  <button
                    type="button"
                    onClick={() => setLightboxImageUrl(editingMatch.proofUrl!)}
                    className="w-full rounded-2xl overflow-hidden border border-black/10 bg-zinc-100 max-h-56"
                  >
                    <img
                      src={editingMatch.proofUrl}
                      alt="Match proof screenshot"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain max-h-56"
                    />
                  </button>
                  {editingMatch.proofNote && (
                    <p className="text-xs text-zinc-700 bg-zinc-50 rounded-xl px-3 py-2 border border-black/5">
                      Note: “{editingMatch.proofNote}”
                    </p>
                  )}
                </div>
              )}

              <form onSubmit={(e) => void handleSaveMatchMeta(e)} className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-zinc-600 mb-1">
                    Room Code / Lobby ID (visible to players in match)
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={roomCodeDraft}
                    onChange={(e) => setRoomCodeDraft(e.target.value)}
                    placeholder="e.g. KODAX-8492"
                    className="w-full min-h-[44px] rounded-2xl bg-zinc-50 border border-black/10 px-4 text-sm text-[#0A0A0C] focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                  />
                </div>

                {isAdmin && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-zinc-600 mb-1 truncate">
                        {editingMatch.playerAName || 'Player A'} Score
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={999}
                        value={scoreADraft}
                        onChange={(e) => setScoreADraft(e.target.value)}
                        className="w-full min-h-[44px] rounded-2xl bg-zinc-50 border border-black/10 px-4 text-sm font-mono-nums text-[#0A0A0C]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-zinc-600 mb-1 truncate">
                        {editingMatch.playerBName || 'Player B'} Score
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={999}
                        value={scoreBDraft}
                        onChange={(e) => setScoreBDraft(e.target.value)}
                        className="w-full min-h-[44px] rounded-2xl bg-zinc-50 border border-black/10 px-4 text-sm font-mono-nums text-[#0A0A0C]"
                      />
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={actionBusy}
                  className="w-full min-h-[44px] rounded-full bg-zinc-100 hover:bg-zinc-200 text-[#0A0A0C] text-sm font-bold"
                >
                  {isAdmin ? 'Save Room Code & Score' : 'Save Room Code'}
                </button>
              </form>

              {editingMatch.playerAId && editingMatch.playerBId && (
                isAdmin ? (
                  <div className="pt-3 border-t border-black/10 space-y-2">
                    <p className="text-xs font-bold text-zinc-600">
                      Kodax Admin Official Approval:
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void handleApproveMatchWinner(editingMatch, 'A')}
                        className="min-h-[44px] px-3 rounded-full bg-[#0A0A0C] text-white text-xs font-bold truncate hover:bg-zinc-800"
                      >
                        Approve {editingMatch.playerAName}
                      </button>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void handleApproveMatchWinner(editingMatch, 'B')}
                        className="min-h-[44px] px-3 rounded-full bg-[#0A0A0C] text-white text-xs font-bold truncate hover:bg-zinc-800"
                      >
                        Approve {editingMatch.playerBName}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="pt-3 border-t border-black/10 flex items-start gap-2 text-xs text-zinc-600">
                    <Shield className="w-4 h-4 text-[#0A0A0C] shrink-0 mt-0.5" />
                    <span>
                      Official match winners are verified and approved by Kodax Admins after players submit their match screenshot.
                    </span>
                  </div>
                )
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal: Player Post-Match Screenshot Upload */}
      <AnimatePresence>
        {proofMatch && selectedTournament && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <motion.div
              initial={{ y: 36, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 36, opacity: 0 }}
              className="w-full sm:max-w-md bg-white border border-black/10 rounded-t-3xl sm:rounded-3xl p-6 space-y-4 shadow-2xl max-h-[90dvh] overflow-y-auto"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-display text-lg font-bold text-[#0A0A0C]">
                    Submit Match Screenshot
                  </h3>
                  <p className="text-xs text-zinc-500">
                    {proofMatch.playerAName} vs {proofMatch.playerBName}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setProofMatch(null)}
                  aria-label="Close proof modal"
                  className="min-h-[40px] min-w-[40px] rounded-full hover:bg-black/5 flex items-center justify-center"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={(e) => void handleSubmitProof(e)} className="space-y-3.5">
                <label className="block cursor-pointer rounded-2xl border-2 border-dashed border-black/15 hover:border-black/35 bg-zinc-50 p-4 text-center transition-colors">
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleSelectProofFile}
                    className="hidden"
                  />
                  {proofPreviewUrl ? (
                    <div className="space-y-2">
                      <img
                        src={proofPreviewUrl}
                        alt="Screenshot preview"
                        className="w-full max-h-56 object-contain rounded-xl mx-auto"
                      />
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0A0A0C]">
                        <ImageIcon className="w-3.5 h-3.5" />
                        <span>Tap to change screenshot</span>
                      </span>
                    </div>
                  ) : (
                    <div className="py-6 space-y-2">
                      <Upload className="w-7 h-7 mx-auto text-zinc-500" />
                      <p className="text-sm font-bold text-[#0A0A0C]">
                        Pick Final Score Screenshot
                      </p>
                      <p className="text-xs text-zinc-500">
                        Upload clear match result evidence for Admin approval.
                      </p>
                    </div>
                  )}
                </label>

                <div>
                  <label className="block text-xs font-bold text-zinc-600 mb-1">
                    Score / Match Note (optional)
                  </label>
                  <input
                    type="text"
                    maxLength={300}
                    value={proofNoteDraft}
                    onChange={(e) => setProofNoteDraft(e.target.value)}
                    placeholder="e.g. Won 3-1 full time"
                    className="w-full min-h-[44px] rounded-2xl bg-zinc-50 border border-black/10 px-4 text-sm text-[#0A0A0C] focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                  />
                </div>

                {proofError && (
                  <p className="text-xs text-red-600 font-medium bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                    {proofError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={proofBusy}
                  className="w-full min-h-[48px] rounded-full bg-[#0A0A0C] hover:bg-zinc-800 text-white text-sm font-bold disabled:opacity-50 transition-colors"
                >
                  {proofBusy ? 'Uploading Screenshot...' : 'Send for Admin Approval'}
                </button>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Fullscreen Screenshot Lightbox */}
      <AnimatePresence>
        {lightboxImageUrl && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setLightboxImageUrl(null)}
            className="fixed inset-0 z-[70] bg-black/90 flex items-center justify-center p-4"
          >
            <button
              type="button"
              onClick={() => setLightboxImageUrl(null)}
              aria-label="Close screenshot preview"
              className="absolute top-4 right-4 min-h-[44px] min-w-[44px] rounded-full bg-white/15 text-white flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src={lightboxImageUrl}
              alt="Match proof full view"
              referrerPolicy="no-referrer"
              className="max-w-full max-h-[88dvh] object-contain rounded-2xl"
              onClick={(e) => e.stopPropagation()}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal: Create Tournament */}
      <AnimatePresence>
        {createOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <motion.div
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-3xl p-6 space-y-4 shadow-2xl max-h-[92dvh] overflow-y-auto"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Gamepad2 className="w-5 h-5 text-[#0A0A0C]" />
                  <h2 className="font-display text-xl font-bold text-[#0A0A0C]">
                    Create Tournament
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  aria-label="Close modal"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-black/5 text-zinc-600"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={(e) => void handleCreateTournament(e)} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-zinc-600 mb-1">
                    Tournament Poster / Image (optional)
                  </label>
                  <div className="space-y-2">
                    <label className="block cursor-pointer rounded-2xl border-2 border-dashed border-black/15 hover:border-black/35 bg-zinc-50 p-3 text-center transition-colors">
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleSelectBannerFile}
                        className="hidden"
                      />
                      {bannerPreviewUrl ? (
                        <div className="space-y-2">
                          <img
                            src={bannerPreviewUrl}
                            alt="Tournament poster preview"
                            className="w-full h-36 object-cover rounded-xl"
                          />
                          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0A0A0C]">
                            <ImageIcon className="w-3.5 h-3.5" />
                            <span>Tap to change image</span>
                          </span>
                        </div>
                      ) : (
                        <div className="py-4 flex flex-col items-center gap-1.5">
                          <Upload className="w-5 h-5 text-zinc-500" />
                          <span className="text-xs font-bold text-[#0A0A0C]">
                            Upload Tournament Image
                          </span>
                          <span className="text-[11px] text-zinc-500">
                            Show a custom poster on your Arena card
                          </span>
                        </div>
                      )}
                    </label>
                    {bannerPreviewUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          if (bannerPreviewUrl.startsWith('blob:')) {
                            URL.revokeObjectURL(bannerPreviewUrl);
                          }
                          setBannerFile(null);
                          setBannerPreviewUrl(null);
                        }}
                        className="text-xs font-semibold text-red-600 hover:underline"
                      >
                        Remove image
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-zinc-600 mb-1">
                    Tournament Name
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={80}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. DLS 27 Weekend Cup"
                    className="w-full min-h-[46px] rounded-2xl bg-zinc-50 border border-black/10 px-4 text-sm text-[#0A0A0C] placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                  />
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-bold text-zinc-600">
                    Game Title
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {ARENA_GAMES.map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setGameTitle(g)}
                        className={`min-h-[36px] px-3.5 rounded-full text-xs font-semibold border transition-colors ${
                          gameTitle === g
                            ? 'bg-[#0A0A0C] text-white border-[#0A0A0C]'
                            : 'bg-zinc-50 text-zinc-700 border-black/10 hover:border-black/25'
                        }`}
                      >
                        {g}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-zinc-600 mb-1">
                      Format
                    </label>
                    <div className="grid grid-cols-2 p-1 rounded-full bg-zinc-100">
                      {(['1v1', 'squad'] as TournamentFormat[]).map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          onClick={() => setFormat(fmt)}
                          className={`min-h-[36px] rounded-full text-xs font-bold uppercase transition-colors ${
                            format === fmt ? 'bg-[#0A0A0C] text-white' : 'text-zinc-600'
                          }`}
                        >
                          {fmt}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-zinc-600 mb-1">
                      Max Slots
                    </label>
                    <div className="grid grid-cols-5 p-1 rounded-full bg-zinc-100">
                      {SLOT_OPTIONS.map((slots) => (
                        <button
                          key={slots}
                          type="button"
                          onClick={() => setMaxParticipants(slots)}
                          className={`min-h-[36px] rounded-full text-xs font-bold font-mono-nums transition-colors ${
                            maxParticipants === slots
                              ? 'bg-[#0A0A0C] text-white'
                              : 'text-zinc-600'
                          }`}
                        >
                          {slots === 2 ? '1v1' : slots}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-zinc-600 mb-1">
                      Date & Time
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={80}
                      value={scheduledAtText}
                      onChange={(e) => setScheduledAtText(e.target.value)}
                      placeholder="Tonight · 20:00 EAT"
                      className="w-full min-h-[44px] rounded-2xl bg-zinc-50 border border-black/10 px-4 text-sm text-[#0A0A0C]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-zinc-600 mb-1">
                      Prize (optional)
                    </label>
                    <input
                      type="text"
                      maxLength={100}
                      value={prizeText}
                      onChange={(e) => setPrizeText(e.target.value)}
                      placeholder="e.g. 20,000 TZS or Crown"
                      className="w-full min-h-[44px] rounded-2xl bg-zinc-50 border border-black/10 px-4 text-sm text-[#0A0A0C]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-zinc-600 mb-1">
                    Rules (optional)
                  </label>
                  <textarea
                    rows={2}
                    maxLength={500}
                    value={rulesText}
                    onChange={(e) => setRulesText(e.target.value)}
                    className="w-full rounded-2xl bg-zinc-50 border border-black/10 p-3.5 text-sm text-[#0A0A0C]"
                  />
                </div>

                <label className="flex items-center gap-2.5 text-sm text-zinc-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={joinOnCreate}
                    onChange={(e) => setJoinOnCreate(e.target.checked)}
                    className="w-4 h-4 rounded accent-[#0A0A0C]"
                  />
                  <span>Also register me as a player in this tournament</span>
                </label>

                {createError && (
                  <p className="text-xs text-red-600 font-medium bg-red-50 border border-red-200 rounded-xl px-3.5 py-2">
                    {createError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={createBusy}
                  className="w-full min-h-[48px] rounded-full bg-[#0A0A0C] text-white text-sm font-bold flex items-center justify-center gap-2 hover:bg-zinc-800 disabled:opacity-50 transition-colors"
                >
                  <Users className="w-4 h-4" />
                  <span>{createBusy ? 'Creating...' : 'Launch Tournament'}</span>
                </button>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
