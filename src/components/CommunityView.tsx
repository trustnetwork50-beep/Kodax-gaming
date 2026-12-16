import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  arrayRemove,
  arrayUnion,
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
  Camera,
  Check,
  CheckCheck,
  CirclePlus,
  Copy,
  Film,
  Globe,
  Image as ImageIcon,
  Link2,
  Lock,
  LogIn,
  MessageCircle,
  Mic,
  Pencil,
  Plus,
  RefreshCw,
  Reply,
  Search,
  Send,
  Settings,
  Shield,
  ShieldCheck,
  Sticker,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  ChatMember,
  ChatMessage,
  ChatMessageType,
  ChatThread,
  ChatTyping,
  GamerDirectoryEntry,
  UserProfile,
  VALIDATION_LIMITS,
} from '../types';
import { uploadToCloudinary } from '../utils/cloudinary';
import { canStartDirectMessage } from '../utils/follows';
import { formatChatListTime, formatChatTime } from '../utils/media';

interface CommunityViewProps {
  currentUserId: string | null;
  profile: UserProfile | null;
  onRequireAuth: () => void;
  onWatchStream?: (streamId: string) => void;
  requestedDmUser?: GamerDirectoryEntry | null;
  onClearRequestedDmUser?: () => void;
  requestedChatId?: string | null;
  onClearRequestedChatId?: () => void;
}

function generateInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'KDX-';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

type ChatFilterTab = 'all' | 'direct' | 'group' | 'discover';

function formatDateBadge(timestampMs: number): string {
  const now = new Date();
  const date = new Date(timestampMs);
  const sameDay =
    now.getFullYear() === date.getFullYear() &&
    now.getMonth() === date.getMonth() &&
    now.getDate() === date.getDate();
  if (sameDay) return 'Today';

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    yesterday.getFullYear() === date.getFullYear() &&
    yesterday.getMonth() === date.getMonth() &&
    yesterday.getDate() === date.getDate()
  ) {
    return 'Yesterday';
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

const CHAT_QUICK_REACTIONS = ['🔥', '🎮', '⚽', '🏆', '😂', '👏', '💯', '❤️'];

function formatRecordingTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

interface SwipeableChatRowProps {
  message: ChatMessage;
  isMine: boolean;
  isGroup: boolean;
  isViewed?: boolean;
  onSwipeReply: (msg: ChatMessage) => void;
  onLongPress: (msg: ChatMessage) => void;
  onOpenImage: (url: string) => void;
}

function SwipeableChatRow({
  message,
  isMine,
  isGroup,
  isViewed = false,
  onSwipeReply,
  onLongPress,
  onOpenImage,
}: SwipeableChatRowProps) {
  const [swipeX, setSwipeX] = useState(0);
  const touchStartRef = useRef<{ x: number; y: number; swiping: boolean } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressFiredRef = useRef(false);

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  useEffect(() => clearLongPress, []);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY, swiping: false };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!touchStartRef.current || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - touchStartRef.current.x;
    const dy = t.clientY - touchStartRef.current.y;

    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
      clearLongPress();
    }

    if (!touchStartRef.current.swiping) {
      if (dx < -10 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        touchStartRef.current.swiping = true;
      } else {
        return;
      }
    }

    const clamped = Math.max(-64, Math.min(0, dx));
    setSwipeX(clamped);
  };

  const handleTouchEnd = () => {
    if (touchStartRef.current?.swiping && swipeX <= -42) {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(12);
      }
      onSwipeReply(message);
    }
    touchStartRef.current = null;
    setSwipeX(0);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button === 2) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('audio, video, button')) return;
    longPressFiredRef.current = false;
    clearLongPress();
    const startX = e.clientX;
    const startY = e.clientY;
    longPressTimerRef.current = window.setTimeout(() => {
      longPressFiredRef.current = true;
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(14);
      }
      onLongPress(message);
    }, 450);
    // Cancel timer if mouse/pointer moves significantly
    const onMove = (ev: PointerEvent) => {
      if (Math.abs(ev.clientX - startX) > 10 || Math.abs(ev.clientY - startY) > 10) {
        clearLongPress();
        window.removeEventListener('pointermove', onMove);
      }
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', () => window.removeEventListener('pointermove', onMove), {
      once: true,
    });
  };

  const replyProgress = Math.min(1, Math.abs(swipeX) / 42);

  return (
    <div
      className="relative overflow-hidden touch-pan-y select-none"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={() => {
        touchStartRef.current = null;
        setSwipeX(0);
        clearLongPress();
      }}
    >
      {/* Swipe-left Reply Indicator */}
      <div
        className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white/95 text-[#0A0A0C] flex items-center justify-center shadow-sm transition-opacity"
        style={{
          opacity: replyProgress,
          transform: `translateY(-50%) scale(${0.7 + replyProgress * 0.3})`,
        }}
      >
        <Reply className="w-4 h-4" />
      </div>

      <div
        onPointerDown={handlePointerDown}
        onPointerUp={clearLongPress}
        onPointerCancel={clearLongPress}
        onContextMenu={(e) => {
          e.preventDefault();
          clearLongPress();
          onLongPress(message);
        }}
        style={{
          transform: swipeX ? `translateX(${swipeX}px)` : undefined,
          transition: swipeX === 0 ? 'transform 180ms ease-out' : 'none',
        }}
        className={`flex items-end gap-1.5 ${isMine ? 'justify-end' : 'justify-start'}`}
      >
        {!isMine && isGroup && (
          message.senderAvatar ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenImage(message.senderAvatar!);
              }}
              aria-label={`View ${message.senderName} profile picture`}
              className="w-6 h-6 rounded-full bg-[#0A0A0C] text-white flex items-center justify-center text-[9px] font-bold shrink-0 overflow-hidden mb-0.5 cursor-zoom-in"
            >
              <img
                src={message.senderAvatar}
                alt={message.senderName}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </button>
          ) : (
            <div className="w-6 h-6 rounded-full bg-[#0A0A0C] text-white flex items-center justify-center text-[9px] font-bold shrink-0 overflow-hidden mb-0.5">
              {message.senderName.slice(0, 2).toUpperCase()}
            </div>
          )
        )}

        <div
          className={`relative max-w-[74%] sm:max-w-[58%] rounded-2xl px-3 py-1.5 shadow-sm ${
            isMine
              ? 'bg-[#0A0A0C] text-white rounded-br-sm'
              : 'bg-white text-[#0A0A0C] rounded-bl-sm'
          }`}
        >
          {!isMine && isGroup && (
            <p className="text-[11px] font-bold text-emerald-700 mb-0.5">
              {message.senderName}
            </p>
          )}

          {message.replyToSnippet && (
            <div
              className={`mb-1 rounded-lg px-2 py-1 text-[11px] border-l-2 ${
                isMine
                  ? 'bg-white/10 border-emerald-400 text-white/85'
                  : 'bg-zinc-100 border-[#0A0A0C] text-zinc-700'
              }`}
            >
              <p className="font-bold truncate">{message.replyToSender}</p>
              <p className="truncate opacity-85">{message.replyToSnippet}</p>
            </div>
          )}

          {message.type === 'image' && message.mediaUrl && (
            <button
              type="button"
              onClick={() => {
                if (!longPressFiredRef.current) {
                  onOpenImage(message.mediaUrl || '');
                }
              }}
              className="block mb-1 rounded-xl overflow-hidden bg-black/10"
            >
              <img
                src={message.mediaUrl}
                alt="Chat attachment"
                referrerPolicy="no-referrer"
                className="max-h-56 w-full object-cover"
              />
            </button>
          )}

          {message.type === 'video' && message.mediaUrl && (
            <div className="mb-1 rounded-xl overflow-hidden bg-black">
              <video
                src={message.mediaUrl}
                controls
                playsInline
                preload="metadata"
                className="max-h-56 w-full object-contain"
              />
            </div>
          )}

          {message.type === 'audio' && message.mediaUrl && (
            <div className="py-0.5">
              <audio
                src={message.mediaUrl}
                controls
                preload="metadata"
                className="w-52 max-w-full sm:w-60 h-9"
              />
            </div>
          )}

          {message.text && (
            <p className="text-[14.5px] leading-snug whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
              {message.text}
            </p>
          )}

          <div
            className={`mt-0.5 flex items-center justify-end gap-1 text-[10.5px] font-mono-nums ${
              isMine ? 'text-white/70' : 'text-zinc-400'
            }`}
          >
            {message.editedAtMs && <span className="italic opacity-80">edited</span>}
            <span>{formatChatTime(message.createdAtMs)}</span>
            {isMine &&
              (isViewed ? (
                <CheckCheck className="w-3.5 h-3.5 text-white" aria-label="Viewed" />
              ) : (
                <Check className="w-3.5 h-3.5 text-zinc-400" aria-label="Sent" />
              ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function CommunityView({
  currentUserId,
  profile,
  onRequireAuth,
  requestedDmUser = null,
  onClearRequestedDmUser,
  requestedChatId = null,
  onClearRequestedChatId,
}: CommunityViewProps) {
  const [chats, setChats] = useState<ChatThread[]>([]);
  const [publicGroups, setPublicGroups] = useState<ChatThread[]>([]);
  const [directory, setDirectory] = useState<GamerDirectoryEntry[]>([]);
  const [loadingChats, setLoadingChats] = useState(true);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);

  const [filterTab, setFilterTab] = useState<ChatFilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Active conversation messages, members & typing presence
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pendingMessageIds, setPendingMessageIds] = useState<Set<string>>(new Set());
  const [chatMembers, setChatMembers] = useState<ChatMember[]>([]);
  const [typingRecords, setTypingRecords] = useState<ChatTyping[]>([]);
  const [typingNowTick, setTypingNowTick] = useState(() => Date.now());
  const [msgText, setMsgText] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const [editingMessage, setEditingMessage] = useState<ChatMessage | null>(null);
  const [contextMsg, setContextMsg] = useState<ChatMessage | null>(null);
  const [stickerTrayOpen, setStickerTrayOpen] = useState(false);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [recordingAudio, setRecordingAudio] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [expandedImageUrl, setExpandedImageUrl] = useState<string | null>(null);

  // Modals: New DM, New Group, Group Info & WhatsApp Settings
  const [newDmOpen, setNewDmOpen] = useState(false);
  const [dmSearch, setDmSearch] = useState('');
  const [dmNotice, setDmNotice] = useState<string | null>(null);
  const [creatingChat, setCreatingChat] = useState(false);
  const [followingIds, setFollowingIds] = useState<Set<string>>(new Set());
  const [followerIds, setFollowerIds] = useState<Set<string>>(new Set());

  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [groupDescription, setGroupDescription] = useState('');
  const [groupAvatarUrl, setGroupAvatarUrl] = useState('');
  const [groupPublic, setGroupPublic] = useState(true);
  const [selectedMemberUids, setSelectedMemberUids] = useState<Set<string>>(new Set());
  const [uploadingGroupAvatar, setUploadingGroupAvatar] = useState(false);

  const [groupInfoOpen, setGroupInfoOpen] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [editGroupName, setEditGroupName] = useState('');
  const [editGroupDesc, setEditGroupDesc] = useState('');
  const [groupSettingsNotice, setGroupSettingsNotice] = useState<string | null>(null);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [joinCodeError, setJoinCodeError] = useState<string | null>(null);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const groupAvatarInputRef = useRef<HTMLInputElement | null>(null);
  const editGroupAvatarInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const discardAudioRef = useRef(false);
  const lastMarkedReadRef = useRef<{ chatId: string; ts: number }>({ chatId: '', ts: 0 });
  const typingTimeoutRef = useRef<number | null>(null);
  const lastTypingSentAtRef = useRef<number>(0);
  const isTypingSentRef = useRef<boolean>(false);

  // Subscribe to gamer directory (for 1-on-1 DMs & peer display names)
  useEffect(() => {
    if (!currentUserId) {
      setDirectory([]);
      return;
    }

    const q = query(
      collection(db, 'gamerDirectory'),
      where('searchable', '==', true),
      limit(60)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: GamerDirectoryEntry[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            uid: String(data.uid || d.id),
            displayName: String(data.displayName || 'Player'),
            handle: String(data.handle || 'kodax'),
            avatarUrl: data.avatarUrl ? String(data.avatarUrl) : undefined,
            favoriteGame: data.favoriteGame ? String(data.favoriteGame) : undefined,
            dmPrivacy: data.dmPrivacy === 'mutuals' ? 'mutuals' : 'everyone',
            searchable: true,
            updatedAtMs:
              data.updatedAt && typeof data.updatedAt.toMillis === 'function'
                ? data.updatedAt.toMillis()
                : Date.now(),
          };
        });
        setDirectory(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'gamerDirectory');
      }
    );

    return unsub;
  }, [currentUserId]);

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
      unsubFollowing();
      unsubFollowers();
    };
  }, [currentUserId]);

  const directoryByUid = useMemo(() => {
    const map = new Map<string, GamerDirectoryEntry>();
    directory.forEach((entry) => map.set(entry.uid, entry));
    return map;
  }, [directory]);

  // Subscribe to chats user participates in
  useEffect(() => {
    if (!currentUserId) {
      setChats([]);
      setPublicGroups([]);
      setLoadingChats(false);
      return;
    }

    setLoadingChats(true);
    const myChatsQuery = query(
      collection(db, 'chats'),
      where('participantIds', 'array-contains', currentUserId),
      limit(50)
    );

    const unsubMine = onSnapshot(
      myChatsQuery,
      (snap) => {
        const list: ChatThread[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            type: data.type === 'direct' ? 'direct' : 'group',
            name: String(data.name || 'Chat'),
            description: data.description ? String(data.description) : undefined,
            avatarUrl: data.avatarUrl ? String(data.avatarUrl) : undefined,
            isPublicGroup: Boolean(data.isPublicGroup),
            onlyAdminsCanSend: Boolean(data.onlyAdminsCanSend),
            onlyAdminsCanEditInfo: Boolean(data.onlyAdminsCanEditInfo),
            approveNewMembers: Boolean(data.approveNewMembers),
            inviteLinkEnabled: Boolean(data.inviteLinkEnabled),
            inviteCode: data.inviteCode ? String(data.inviteCode) : undefined,
            createdBy: String(data.createdBy || ''),
            participantIds: Array.isArray(data.participantIds)
              ? (data.participantIds as string[])
              : [],
            adminIds: Array.isArray(data.adminIds) ? (data.adminIds as string[]) : [],
            lastMessageText: String(data.lastMessageText || 'Say hello!'),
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
        });
        list.sort((a, b) => b.lastMessageAtMs - a.lastMessageAtMs);
        setChats(list);
        setLoadingChats(false);
      },
      (error) => {
        setLoadingChats(false);
        handleFirestoreError(error, OperationType.LIST, 'chats');
      }
    );

    const publicGroupsQuery = query(
      collection(db, 'chats'),
      where('isPublicGroup', '==', true),
      limit(30)
    );

    const unsubPublic = onSnapshot(
      publicGroupsQuery,
      (snap) => {
        const list: ChatThread[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            type: 'group',
            name: String(data.name || 'Group Chat'),
            description: data.description ? String(data.description) : undefined,
            avatarUrl: data.avatarUrl ? String(data.avatarUrl) : undefined,
            isPublicGroup: true,
            onlyAdminsCanSend: Boolean(data.onlyAdminsCanSend),
            onlyAdminsCanEditInfo: Boolean(data.onlyAdminsCanEditInfo),
            approveNewMembers: Boolean(data.approveNewMembers),
            inviteLinkEnabled: Boolean(data.inviteLinkEnabled),
            inviteCode: data.inviteCode ? String(data.inviteCode) : undefined,
            createdBy: String(data.createdBy || ''),
            participantIds: Array.isArray(data.participantIds)
              ? (data.participantIds as string[])
              : [],
            adminIds: Array.isArray(data.adminIds) ? (data.adminIds as string[]) : [],
            lastMessageText: String(data.lastMessageText || 'Tap to join group'),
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
        });
        list.sort((a, b) => b.participantIds.length - a.participantIds.length);
        setPublicGroups(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'chats');
      }
    );

    return () => {
      unsubMine();
      unsubPublic();
    };
  }, [currentUserId]);

  const activeChat = useMemo(
    () =>
      chats.find((c) => c.id === activeChatId) ||
      publicGroups.find((c) => c.id === activeChatId) ||
      null,
    [chats, publicGroups, activeChatId]
  );

  useEffect(() => {
    if (!requestedChatId) return;
    setActiveChatId(requestedChatId);
    onClearRequestedChatId?.();
  }, [requestedChatId, onClearRequestedChatId]);

  useEffect(() => {
    if (!groupInfoOpen || !activeChat) return;
    setEditGroupName(activeChat.name);
    setEditGroupDesc(activeChat.description || '');
    setGroupSettingsNotice(null);
  }, [groupInfoOpen, activeChat?.id]);

  // Subscribe to messages & members for active chat
  useEffect(() => {
    if (!activeChatId || !currentUserId) {
      setMessages([]);
      setChatMembers([]);
      return;
    }

    const msgQuery = query(
      collection(db, 'chats', activeChatId, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(100)
    );

    const unsubMsgs = onSnapshot(
      msgQuery,
      (snap) => {
        const nextPending = new Set<string>();
        const list: ChatMessage[] = snap.docs.map((d) => {
          const data = d.data();
          if (d.metadata.hasPendingWrites || !data.createdAt) {
            nextPending.add(d.id);
          }
          return {
            id: d.id,
            chatId: activeChatId,
            senderId: String(data.senderId || ''),
            senderName: String(data.senderName || 'Player'),
            senderHandle: data.senderHandle ? String(data.senderHandle) : undefined,
            senderAvatar: data.senderAvatar ? String(data.senderAvatar) : undefined,
            type: (data.type as ChatMessageType) || 'text',
            text: String(data.text || ''),
            mediaUrl: data.mediaUrl ? String(data.mediaUrl) : undefined,
            replyToId: data.replyToId ? String(data.replyToId) : undefined,
            replyToSender: data.replyToSender ? String(data.replyToSender) : undefined,
            replyToSnippet: data.replyToSnippet ? String(data.replyToSnippet) : undefined,
            createdAtMs:
              data.createdAt && typeof data.createdAt.toMillis === 'function'
                ? data.createdAt.toMillis()
                : Date.now(),
            editedAtMs:
              data.editedAt && typeof data.editedAt.toMillis === 'function'
                ? data.editedAt.toMillis()
                : undefined,
          };
        });
        setPendingMessageIds(nextPending);
        setMessages(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, `chats/${activeChatId}/messages`);
      }
    );

    const memQuery = query(collection(db, 'chats', activeChatId, 'members'), limit(50));
    const unsubMembers = onSnapshot(
      memQuery,
      (snap) => {
        const list: ChatMember[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            userId: String(data.userId || d.id),
            chatId: activeChatId,
            displayName: String(data.displayName || 'Player'),
            handle: String(data.handle || 'kodax'),
            avatarUrl: data.avatarUrl ? String(data.avatarUrl) : undefined,
            role: data.role === 'admin' ? 'admin' : 'member',
            joinedAtMs:
              data.joinedAt && typeof data.joinedAt.toMillis === 'function'
                ? data.joinedAt.toMillis()
                : Date.now(),
            lastReadAtMs:
              data.lastReadAt && typeof data.lastReadAt.toMillis === 'function'
                ? data.lastReadAt.toMillis()
                : Date.now(),
          };
        });
        setChatMembers(list);
      },
      () => {
        // Ignore non-member public read errors cleanly
      }
    );

    return () => {
      unsubMsgs();
      unsubMembers();
    };
  }, [activeChatId, currentUserId]);

  // Subscribe to typing indicators for active chat when user is a participant
  const isActiveChatParticipant = Boolean(
    activeChat && currentUserId && activeChat.participantIds.includes(currentUserId)
  );

  useEffect(() => {
    if (!activeChatId || !currentUserId || !isActiveChatParticipant) {
      setTypingRecords([]);
      return;
    }

    const typingQuery = query(collection(db, 'chats', activeChatId, 'typing'), limit(10));
    const unsubTyping = onSnapshot(
      typingQuery,
      (snap) => {
        const list: ChatTyping[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            userId: String(data.userId || d.id),
            chatId: activeChatId,
            displayName: String(data.displayName || 'Player'),
            isTyping: Boolean(data.isTyping),
            updatedAtMs:
              data.updatedAt && typeof data.updatedAt.toMillis === 'function'
                ? data.updatedAt.toMillis()
                : Date.now(),
          };
        });
        setTypingRecords(list);
        setTypingNowTick(Date.now());
      },
      () => {
        // Ignore transient typing listener errors
      }
    );

    return () => {
      unsubTyping();
    };
  }, [activeChatId, currentUserId, isActiveChatParticipant]);

  // Expire stale typing states locally after 6s
  useEffect(() => {
    if (!typingRecords.some((t) => t.isTyping)) return;
    const interval = window.setInterval(() => {
      setTypingNowTick(Date.now());
    }, 2000);
    return () => window.clearInterval(interval);
  }, [typingRecords]);

  // Mark active chat as read so sender sees white checkmarks when viewed
  useEffect(() => {
    if (!activeChatId || !currentUserId || !isActiveChatParticipant) return;
    const latestOtherMsgTs = messages.reduce((max, m) => {
      if (m.senderId === currentUserId) return max;
      return Math.max(max, m.createdAtMs);
    }, 0);
    const myMember = chatMembers.find((m) => m.userId === currentUserId);
    const myLastReadMs = myMember?.lastReadAtMs ?? 0;

    const alreadyMarkedSameChat =
      lastMarkedReadRef.current.chatId === activeChatId &&
      lastMarkedReadRef.current.ts >= latestOtherMsgTs &&
      latestOtherMsgTs <= myLastReadMs;

    const needsReadSync =
      lastMarkedReadRef.current.chatId !== activeChatId ||
      (latestOtherMsgTs > 0 && latestOtherMsgTs > myLastReadMs && latestOtherMsgTs > lastMarkedReadRef.current.ts);

    if (!needsReadSync || alreadyMarkedSameChat) return;

    lastMarkedReadRef.current = {
      chatId: activeChatId,
      ts: Math.max(latestOtherMsgTs, Date.now()),
    };

    void updateDoc(doc(db, 'chats', activeChatId, 'members', currentUserId), {
      lastReadAt: serverTimestamp(),
    }).catch(() => {
      // Ignore if member doc hasn't propagated yet
    });
  }, [activeChatId, currentUserId, isActiveChatParticipant, messages, chatMembers]);

  const publishTypingStatus = (chatId: string, typing: boolean) => {
    if (!currentUserId || !profile || !chatId) return;
    if (typing) {
      lastTypingSentAtRef.current = Date.now();
      isTypingSentRef.current = true;
    } else {
      isTypingSentRef.current = false;
    }
    const safeName = (profile.displayName || 'Player').slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX);
    void setDoc(doc(db, 'chats', chatId, 'typing', currentUserId), {
      userId: currentUserId,
      chatId,
      displayName: safeName,
      isTyping: typing,
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  };

  const clearTypingPresence = (chatId: string | null) => {
    if (typingTimeoutRef.current !== null) {
      window.clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = null;
    }
    if (chatId && isTypingSentRef.current) {
      publishTypingStatus(chatId, false);
    } else {
      isTypingSentRef.current = false;
    }
  };

  useEffect(() => {
    return () => {
      clearTypingPresence(activeChatId);
    };
  }, [activeChatId]);

  const handleMessageInputChange = (nextValue: string) => {
    setMsgText(nextValue);
    if (!activeChatId || !isActiveChatParticipant) return;

    if (nextValue.trim().length > 0) {
      if (typingTimeoutRef.current !== null) {
        window.clearTimeout(typingTimeoutRef.current);
      }
      if (!isTypingSentRef.current || Date.now() - lastTypingSentAtRef.current >= 3200) {
        publishTypingStatus(activeChatId, true);
      }
      typingTimeoutRef.current = window.setTimeout(() => {
        typingTimeoutRef.current = null;
        if (isTypingSentRef.current) {
          publishTypingStatus(activeChatId, false);
        }
      }, 2800);
    } else {
      clearTypingPresence(activeChatId);
    }
  };

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeChatId, typingRecords.length]);

  const resolveChatMeta = (chat: ChatThread) => {
    if (chat.type === 'group') {
      return {
        title: chat.name,
        subtitle: `${chat.participantIds.length} ${chat.participantIds.length === 1 ? 'member' : 'members'} · ${chat.isPublicGroup ? 'Public Group' : 'Private Group'}`,
        avatarUrl: chat.avatarUrl,
        initials: chat.name.slice(0, 2).toUpperCase(),
      };
    }

    const peerId = chat.participantIds.find((id) => id !== currentUserId) || '';
    const peerFromDir = directoryByUid.get(peerId);
    const peerFromMembers = chatMembers.find((m) => m.userId === peerId);
    const title = peerFromDir?.displayName || peerFromMembers?.displayName || chat.name;
    const handle = peerFromDir?.handle || peerFromMembers?.handle;

    return {
      title,
      subtitle: handle ? `@${handle}` : 'Direct Chat',
      avatarUrl: peerFromDir?.avatarUrl || peerFromMembers?.avatarUrl || chat.avatarUrl,
      initials: title.slice(0, 2).toUpperCase(),
    };
  };

  const handleOpenOrCreateDirectChat = async (target: GamerDirectoryEntry) => {
    if (!currentUserId || !profile) {
      onRequireAuth();
      return;
    }
    if (target.uid === currentUserId) return;

    setDmNotice(null);
    setCreatingChat(true);
    const sorted = [currentUserId, target.uid].sort();
    const dmId = `dm_${sorted[0]}_${sorted[1]}`;
    const chatRef = doc(db, 'chats', dmId);

    try {
      const existingSnap = await getDoc(chatRef);
      if (!existingSnap.exists()) {
        const dirEntry = directoryByUid.get(target.uid);
        const effectivePrivacy = target.dmPrivacy || dirEntry?.dmPrivacy || 'everyone';
        const isMutual = followingIds.has(target.uid) && followerIds.has(target.uid);
        if (!canStartDirectMessage(effectivePrivacy, isMutual)) {
          setDmNotice(`@${target.handle} only accepts DMs from mutual followers.`);
          setCreatingChat(false);
          return;
        }
        const batch = writeBatch(db);
        batch.set(chatRef, {
          type: 'direct',
          name: `${profile.displayName} & ${target.displayName}`.slice(0, VALIDATION_LIMITS.CHAT_NAME_MAX),
          isPublicGroup: false,
          createdBy: currentUserId,
          participantIds: sorted,
          adminIds: sorted,
          lastMessageText: 'Started a direct chat',
          lastMessageSenderName: profile.displayName.slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX),
          lastMessageAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        const mySafeName = (profile.displayName || 'Player').slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX);
        const mySafeHandle =
          profile.handle && profile.handle.length >= 2
            ? profile.handle.slice(0, VALIDATION_LIMITS.HANDLE_MAX)
            : 'kodax_player';
        const peerSafeName = (target.displayName || 'Player').slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX);
        const peerSafeHandle =
          target.handle && target.handle.length >= 2
            ? target.handle.slice(0, VALIDATION_LIMITS.HANDLE_MAX)
            : 'kodax_player';

        const meMember: Record<string, unknown> = {
          userId: currentUserId,
          chatId: dmId,
          displayName: mySafeName,
          handle: mySafeHandle,
          role: 'admin',
          joinedAt: serverTimestamp(),
          lastReadAt: serverTimestamp(),
        };
        if (profile.avatarUrl && profile.avatarUrl.length <= VALIDATION_LIMITS.MEDIA_URL_MAX) {
          meMember.avatarUrl = profile.avatarUrl;
        }
        batch.set(doc(db, 'chats', dmId, 'members', currentUserId), meMember);

        const peerMember: Record<string, unknown> = {
          userId: target.uid,
          chatId: dmId,
          displayName: peerSafeName,
          handle: peerSafeHandle,
          role: 'admin',
          joinedAt: serverTimestamp(),
          lastReadAt: serverTimestamp(),
        };
        if (target.avatarUrl && target.avatarUrl.length <= VALIDATION_LIMITS.MEDIA_URL_MAX) {
          peerMember.avatarUrl = target.avatarUrl;
        }
        batch.set(doc(db, 'chats', dmId, 'members', target.uid), peerMember);

        await batch.commit();
      }
      setNewDmOpen(false);
      setDmSearch('');
      setActiveChatId(dmId);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `chats/${dmId}`);
    } finally {
      setCreatingChat(false);
    }
  };

  useEffect(() => {
    if (!requestedDmUser || !currentUserId || !profile) return;
    if (requestedDmUser.uid === currentUserId) {
      onClearRequestedDmUser?.();
      return;
    }
    const target = requestedDmUser;
    onClearRequestedDmUser?.();
    void handleOpenOrCreateDirectChat(target);
  }, [requestedDmUser, currentUserId, profile]);

  const handleGroupAvatarPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingGroupAvatar(true);
    try {
      const res = await uploadToCloudinary(file, {
        folder: 'kodax/chats',
        resourceType: 'image',
      });
      setGroupAvatarUrl(res.secureUrl);
    } catch (err) {
      setMediaError(err instanceof Error ? err.message : 'Unable to upload group photo.');
    } finally {
      setUploadingGroupAvatar(false);
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserId || !profile) {
      onRequireAuth();
      return;
    }

    const cleanName = groupName.trim();
    if (!cleanName || cleanName.length > VALIDATION_LIMITS.CHAT_NAME_MAX) return;

    setCreatingChat(true);
    const groupRef = doc(collection(db, 'chats'));
    const participantIds = Array.from(
      new Set([currentUserId, ...Array.from(selectedMemberUids)])
    ).slice(0, 50);

    try {
      const batch = writeBatch(db);
      const chatPayload: Record<string, unknown> = {
        type: 'group',
        name: cleanName,
        isPublicGroup: groupPublic,
        onlyAdminsCanSend: false,
        onlyAdminsCanEditInfo: true,
        inviteLinkEnabled: true,
        inviteCode: generateInviteCode(),
        createdBy: currentUserId,
        participantIds,
        adminIds: [currentUserId],
        lastMessageText: `Created group "${cleanName}"`,
        lastMessageSenderName: profile.displayName.slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX),
        lastMessageAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      const cleanDesc = groupDescription.trim().slice(0, 300);
      if (cleanDesc) {
        chatPayload.description = cleanDesc;
      }
      if (groupAvatarUrl) {
        chatPayload.avatarUrl = groupAvatarUrl;
      }
      batch.set(groupRef, chatPayload);

      participantIds.forEach((uid) => {
        const entry =
          uid === currentUserId
            ? {
                displayName: profile.displayName,
                handle: profile.handle,
                avatarUrl: profile.avatarUrl,
              }
            : directoryByUid.get(uid);
        const memberPayload: Record<string, unknown> = {
          userId: uid,
          chatId: groupRef.id,
          displayName: (entry?.displayName || 'Player').slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX),
          handle: (entry?.handle || 'kodax').slice(0, VALIDATION_LIMITS.HANDLE_MAX),
          role: uid === currentUserId ? 'admin' : 'member',
          joinedAt: serverTimestamp(),
          lastReadAt: serverTimestamp(),
        };
        if (entry?.avatarUrl && entry.avatarUrl.length <= VALIDATION_LIMITS.MEDIA_URL_MAX) {
          memberPayload.avatarUrl = entry.avatarUrl;
        }
        batch.set(doc(db, 'chats', groupRef.id, 'members', uid), memberPayload);
      });

      await batch.commit();
      setGroupName('');
      setGroupDescription('');
      setGroupAvatarUrl('');
      setSelectedMemberUids(new Set());
      setNewGroupOpen(false);
      setFilterTab('all');
      setActiveChatId(groupRef.id);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `chats/${groupRef.id}`);
    } finally {
      setCreatingChat(false);
    }
  };

  const handleJoinPublicGroup = async (group: ChatThread) => {
    if (!currentUserId || !profile) {
      onRequireAuth();
      return;
    }
    if (group.participantIds.includes(currentUserId)) {
      setActiveChatId(group.id);
      return;
    }

    setBusyAction(true);
    try {
      const batch = writeBatch(db);
      const memberPayload: Record<string, unknown> = {
        userId: currentUserId,
        chatId: group.id,
        displayName: profile.displayName.slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX),
        handle: profile.handle.slice(0, VALIDATION_LIMITS.HANDLE_MAX),
        role: 'member',
        joinedAt: serverTimestamp(),
        lastReadAt: serverTimestamp(),
      };
      if (profile.avatarUrl && profile.avatarUrl.length <= VALIDATION_LIMITS.MEDIA_URL_MAX) {
        memberPayload.avatarUrl = profile.avatarUrl;
      }
      batch.set(doc(db, 'chats', group.id, 'members', currentUserId), memberPayload);
      batch.update(doc(db, 'chats', group.id), {
        participantIds: arrayUnion(currentUserId),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setFilterTab('all');
      setActiveChatId(group.id);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `chats/${group.id}/members/${currentUserId}`);
    } finally {
      setBusyAction(false);
    }
  };

  const handleJoinByInviteCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUserId || !profile) {
      onRequireAuth();
      return;
    }
    const cleanCode = joinCodeInput.trim().toUpperCase();
    if (!cleanCode) return;

    setJoinCodeError(null);
    setBusyAction(true);
    try {
      const snap = await getDocs(
        query(
          collection(db, 'chats'),
          where('inviteCode', '==', cleanCode),
          where('inviteLinkEnabled', '==', true),
          limit(1)
        )
      );
      if (snap.empty) {
        setJoinCodeError('No active group found with that invite code.');
        return;
      }
      const d = snap.docs[0];
      const data = d.data();
      const targetGroup: ChatThread = {
        id: d.id,
        type: 'group',
        name: String(data.name || 'Group'),
        isPublicGroup: Boolean(data.isPublicGroup),
        createdBy: String(data.createdBy || ''),
        participantIds: Array.isArray(data.participantIds) ? (data.participantIds as string[]) : [],
        adminIds: Array.isArray(data.adminIds) ? (data.adminIds as string[]) : [],
        lastMessageText: String(data.lastMessageText || ''),
        lastMessageSenderName: String(data.lastMessageSenderName || ''),
        lastMessageAtMs: Date.now(),
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
      };
      await handleJoinPublicGroup(targetGroup);
      setJoinCodeInput('');
    } catch (error) {
      setJoinCodeError('Unable to join with that code right now.');
      handleFirestoreError(error, OperationType.LIST, 'chats');
    } finally {
      setBusyAction(false);
    }
  };

  const handleLeaveGroup = async (group: ChatThread) => {
    if (!currentUserId || group.createdBy === currentUserId) return;
    setBusyAction(true);
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'chats', group.id, 'members', currentUserId));
      batch.update(doc(db, 'chats', group.id), {
        participantIds: arrayRemove(currentUserId),
        adminIds: arrayRemove(currentUserId),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setGroupInfoOpen(false);
      setActiveChatId(null);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `chats/${group.id}/members/${currentUserId}`);
    } finally {
      setBusyAction(false);
    }
  };

  const handleAddGroupMember = async (group: ChatThread, target: GamerDirectoryEntry) => {
    if (!currentUserId || group.participantIds.includes(target.uid)) return;
    setBusyAction(true);
    try {
      const batch = writeBatch(db);
      const memberPayload: Record<string, unknown> = {
        userId: target.uid,
        chatId: group.id,
        displayName: target.displayName.slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX),
        handle: target.handle.slice(0, VALIDATION_LIMITS.HANDLE_MAX),
        role: 'member',
        joinedAt: serverTimestamp(),
        lastReadAt: serverTimestamp(),
      };
      if (target.avatarUrl && target.avatarUrl.length <= VALIDATION_LIMITS.MEDIA_URL_MAX) {
        memberPayload.avatarUrl = target.avatarUrl;
      }
      batch.set(doc(db, 'chats', group.id, 'members', target.uid), memberPayload);
      batch.update(doc(db, 'chats', group.id), {
        participantIds: arrayUnion(target.uid),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `chats/${group.id}/members/${target.uid}`);
    } finally {
      setBusyAction(false);
    }
  };

  const handleToggleMemberAdmin = async (group: ChatThread, member: ChatMember) => {
    if (!currentUserId || !group.adminIds.includes(currentUserId)) return;
    if (member.userId === group.createdBy) return;

    const makeAdmin = !group.adminIds.includes(member.userId);
    setBusyAction(true);
    setGroupSettingsNotice(null);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'chats', group.id), {
        adminIds: makeAdmin ? arrayUnion(member.userId) : arrayRemove(member.userId),
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'chats', group.id, 'members', member.userId), {
        role: makeAdmin ? 'admin' : 'member',
      });
      await batch.commit();
      setGroupSettingsNotice(
        makeAdmin
          ? `${member.displayName} is now a group admin.`
          : `${member.displayName} is no longer an admin.`
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `chats/${group.id}`);
    } finally {
      setBusyAction(false);
    }
  };

  const handleRemoveGroupMember = async (group: ChatThread, member: ChatMember) => {
    if (!currentUserId || !group.adminIds.includes(currentUserId)) return;
    if (member.userId === group.createdBy) return;

    setBusyAction(true);
    setGroupSettingsNotice(null);
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'chats', group.id, 'members', member.userId));
      batch.update(doc(db, 'chats', group.id), {
        participantIds: arrayRemove(member.userId),
        adminIds: arrayRemove(member.userId),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setGroupSettingsNotice(`Removed ${member.displayName} from the group.`);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `chats/${group.id}/members/${member.userId}`);
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveGroupInfo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeChat || activeChat.type !== 'group' || !currentUserId) return;
    const isAdminUser = activeChat.adminIds.includes(currentUserId);
    if (!isAdminUser && activeChat.onlyAdminsCanEditInfo) return;

    const cleanName = editGroupName.trim().slice(0, VALIDATION_LIMITS.CHAT_NAME_MAX);
    const cleanDesc = editGroupDesc.trim().slice(0, 300);
    if (!cleanName) return;

    setBusyAction(true);
    setGroupSettingsNotice(null);
    try {
      await updateDoc(doc(db, 'chats', activeChat.id), {
        name: cleanName,
        description: cleanDesc,
        updatedAt: serverTimestamp(),
      });
      setGroupSettingsNotice('Group info updated.');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `chats/${activeChat.id}`);
    } finally {
      setBusyAction(false);
    }
  };

  const handleUpdateGroupIcon = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeChat || activeChat.type !== 'group' || !currentUserId) return;
    const isAdminUser = activeChat.adminIds.includes(currentUserId);
    if (!isAdminUser && activeChat.onlyAdminsCanEditInfo) return;

    setBusyAction(true);
    setGroupSettingsNotice(null);
    try {
      const res = await uploadToCloudinary(file, {
        folder: 'kodax/chats',
        resourceType: 'image',
      });
      await updateDoc(doc(db, 'chats', activeChat.id), {
        avatarUrl: res.secureUrl,
        updatedAt: serverTimestamp(),
      });
      setGroupSettingsNotice('Group photo updated.');
    } catch (err) {
      setGroupSettingsNotice(
        err instanceof Error ? err.message : 'Unable to update group photo.'
      );
    } finally {
      setBusyAction(false);
    }
  };

  const handleToggleGroupSetting = async (
    field: 'onlyAdminsCanSend' | 'onlyAdminsCanEditInfo' | 'isPublicGroup' | 'inviteLinkEnabled',
    nextValue: boolean
  ) => {
    if (!activeChat || activeChat.type !== 'group' || !currentUserId) return;
    if (!activeChat.adminIds.includes(currentUserId)) return;

    setBusyAction(true);
    setGroupSettingsNotice(null);
    try {
      const payload: Record<string, unknown> = {
        [field]: nextValue,
        updatedAt: serverTimestamp(),
      };
      if (field === 'inviteLinkEnabled' && nextValue && !activeChat.inviteCode) {
        payload.inviteCode = generateInviteCode();
      }
      await updateDoc(doc(db, 'chats', activeChat.id), payload);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `chats/${activeChat.id}`);
    } finally {
      setBusyAction(false);
    }
  };

  const handleResetInviteCode = async () => {
    if (!activeChat || activeChat.type !== 'group' || !currentUserId) return;
    if (!activeChat.adminIds.includes(currentUserId)) return;

    setBusyAction(true);
    setGroupSettingsNotice(null);
    try {
      await updateDoc(doc(db, 'chats', activeChat.id), {
        inviteLinkEnabled: true,
        inviteCode: generateInviteCode(),
        updatedAt: serverTimestamp(),
      });
      setGroupSettingsNotice('New group invite code generated.');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `chats/${activeChat.id}`);
    } finally {
      setBusyAction(false);
    }
  };

  const sendMessagePayload = async (
    type: ChatMessageType,
    text: string,
    mediaUrl?: string
  ) => {
    if (!activeChat || !currentUserId || !profile) return;
    const cleanText = text.trim().slice(0, VALIDATION_LIMITS.CHAT_MSG_MAX);
    if (!cleanText && !mediaUrl) return;

    const summarySnippet =
      type === 'image'
        ? cleanText || 'Photo'
        : type === 'video'
          ? cleanText || 'Video'
          : type === 'audio'
            ? 'Voice note'
            : cleanText;

    const batch = writeBatch(db);
    const msgRef = doc(collection(db, 'chats', activeChat.id, 'messages'));
    const payload: Record<string, unknown> = {
      chatId: activeChat.id,
      senderId: currentUserId,
      senderName: profile.displayName.slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX),
      senderHandle: profile.handle.slice(0, VALIDATION_LIMITS.HANDLE_MAX),
      type,
      text: cleanText,
      createdAt: serverTimestamp(),
    };
    if (profile.avatarUrl && profile.avatarUrl.length <= VALIDATION_LIMITS.MEDIA_URL_MAX) {
      payload.senderAvatar = profile.avatarUrl;
    }
    if (mediaUrl) {
      payload.mediaUrl = mediaUrl;
    }
    if (replyingTo) {
      payload.replyToId = replyingTo.id;
      payload.replyToSender = replyingTo.senderName.slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX);
      payload.replyToSnippet = (
        replyingTo.text ||
        (replyingTo.type === 'video'
          ? 'Video'
          : replyingTo.type === 'audio'
            ? 'Voice note'
            : 'Photo')
      ).slice(0, 140);
    }

    batch.set(msgRef, payload);
    batch.update(doc(db, 'chats', activeChat.id), {
      lastMessageText: summarySnippet.slice(0, 120),
      lastMessageSenderName: profile.displayName.slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX),
      lastMessageAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    setReplyingTo(null);
  };

  const cleanupAudioRecorder = () => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    audioStreamRef.current?.getTracks().forEach((track) => track.stop());
    audioStreamRef.current = null;
    mediaRecorderRef.current = null;
    audioChunksRef.current = [];
    setRecordingAudio(false);
    setRecordingSeconds(0);
  };

  useEffect(() => {
    return () => {
      discardAudioRef.current = true;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      cleanupAudioRecorder();
    };
  }, [activeChatId]);

  const handleStartVoiceNote = async () => {
    if (!activeChat || !currentUserId || recordingAudio || uploadingMedia) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setMediaError('Voice recording is not supported on this device.');
      return;
    }

    setMediaError(null);
    setStickerTrayOpen(false);
    setAttachMenuOpen(false);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      audioStreamRef.current = stream;
      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];
      discardAudioRef.current = false;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const shouldDiscard = discardAudioRef.current;
        const rawChunks = [...audioChunksRef.current];
        const finalType = recorder.mimeType || 'audio/webm';
        cleanupAudioRecorder();

        if (shouldDiscard || rawChunks.length === 0) return;

        const blob = new Blob(rawChunks, { type: finalType });
        const ext = finalType.includes('mp4') ? 'm4a' : 'webm';
        const file = new File([blob], `voice-${Date.now()}.${ext}`, { type: finalType });

        setUploadingMedia(true);
        setUploadPercent(10);
        try {
          const uploaded = await uploadToCloudinary(file, {
            folder: 'kodax/chats',
            resourceType: 'video',
            onProgress: (pct) => setUploadPercent(pct),
          });
          await sendMessagePayload('audio', '', uploaded.secureUrl);
        } catch (err) {
          setMediaError(err instanceof Error ? err.message : 'Unable to send voice note.');
        } finally {
          setUploadingMedia(false);
          setUploadPercent(0);
        }
      };

      recorder.start();
      setRecordingAudio(true);
      setRecordingSeconds(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((prev) => prev + 1);
      }, 1000);
    } catch {
      cleanupAudioRecorder();
      setMediaError('Microphone permission is required for voice notes.');
    }
  };

  const handleStopVoiceNote = (cancel: boolean) => {
    discardAudioRef.current = cancel;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      cleanupAudioRecorder();
    }
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = msgText.trim();
    if (!trimmed || sendingMsg || !activeChat || !currentUserId) return;
    setMediaError(null);
    setStickerTrayOpen(false);
    setAttachMenuOpen(false);
    clearTypingPresence(activeChat.id);
    setSendingMsg(true);
    try {
      if (editingMessage) {
        if (editingMessage.senderId === currentUserId && editingMessage.type === 'text') {
          await updateDoc(doc(db, 'chats', activeChat.id, 'messages', editingMessage.id), {
            text: trimmed.slice(0, VALIDATION_LIMITS.CHAT_MSG_MAX),
            editedAt: serverTimestamp(),
          });
        }
        setEditingMessage(null);
        setMsgText('');
      } else {
        await sendMessagePayload('text', trimmed);
        setMsgText('');
      }
    } catch (error) {
      handleFirestoreError(
        error,
        editingMessage ? OperationType.UPDATE : OperationType.CREATE,
        editingMessage
          ? `chats/${activeChat.id}/messages/${editingMessage.id}`
          : `chats/${activeChat.id}/messages`
      );
    } finally {
      setSendingMsg(false);
    }
  };

  const handleSendChatMedia = async (
    e: React.ChangeEvent<HTMLInputElement>,
    kind: 'image' | 'video'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeChat || !currentUserId) return;

    setMediaError(null);
    setStickerTrayOpen(false);
    setAttachMenuOpen(false);
    setUploadingMedia(true);
    setUploadPercent(5);

    try {
      const uploaded = await uploadToCloudinary(file, {
        folder: 'kodax/chats',
        resourceType: kind,
        onProgress: (pct) => setUploadPercent(pct),
      });
      await sendMessagePayload(kind, msgText, uploaded.secureUrl);
      setMsgText('');
    } catch (err) {
      setMediaError(
        err instanceof Error ? err.message : `Unable to upload ${kind}. Please try again.`
      );
    } finally {
      setUploadingMedia(false);
      setUploadPercent(0);
    }
  };

  const handleDeleteMessage = async (msg: ChatMessage) => {
    if (!activeChat || !currentUserId) return;
    const isAdminInGroup =
      activeChat.type === 'group' && activeChat.adminIds.includes(currentUserId);
    if (msg.senderId !== currentUserId && !isAdminInGroup) return;
    try {
      await deleteDoc(doc(db, 'chats', activeChat.id, 'messages', msg.id));
      if (editingMessage?.id === msg.id) {
        setEditingMessage(null);
        setMsgText('');
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `chats/${activeChat.id}/messages/${msg.id}`);
    }
  };

  if (!currentUserId || !profile) {
    return (
      <div className="max-w-xl mx-auto px-4 pt-8 pb-24">
        <div className="glass-surface rounded-3xl p-8 text-center space-y-4">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-[#0A0A0C] text-white flex items-center justify-center shadow-sm">
            <MessageCircle className="w-8 h-8" />
          </div>
          <h1 className="font-display text-2xl font-bold text-[#0A0A0C]">
            Kodax Chats
          </h1>
          <p className="text-base text-zinc-600 leading-relaxed">
            Sign in with Google for WhatsApp-style direct chats, group squads, and fast photo & video messaging.
          </p>
          <button
            type="button"
            onClick={onRequireAuth}
            className="min-h-[48px] px-7 rounded-full bg-[#0A0A0C] text-white text-base font-semibold inline-flex items-center gap-2 hover:bg-zinc-800 transition-colors"
          >
            <LogIn className="w-4 h-4" />
            <span>Sign in with Google</span>
          </button>
        </div>
      </div>
    );
  }

  const visibleThreads = (
    filterTab === 'discover'
      ? publicGroups.filter((g) => !g.participantIds.includes(currentUserId))
      : chats.filter((c) => (filterTab === 'all' ? true : c.type === filterTab))
  ).filter((c) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    const meta = resolveChatMeta(c);
    return (
      meta.title.toLowerCase().includes(q) ||
      c.lastMessageText.toLowerCase().includes(q)
    );
  });

  const activeMeta = activeChat ? resolveChatMeta(activeChat) : null;
  const isParticipant = activeChat ? activeChat.participantIds.includes(currentUserId) : false;
  const maxOtherReadAtMs = chatMembers
    .filter((m) => m.userId !== currentUserId)
    .reduce((max, m) => Math.max(max, m.lastReadAtMs), 0);
  const activeTypers = typingRecords.filter(
    (t) =>
      t.userId !== currentUserId &&
      t.isTyping &&
      typingNowTick - t.updatedAtMs < 6500
  );
  const typingStatusText =
    activeTypers.length === 0
      ? null
      : activeTypers.length === 1
        ? activeChat?.type === 'direct'
          ? 'typing...'
          : `${activeTypers[0].displayName} is typing...`
        : `${activeTypers[0].displayName} +${activeTypers.length - 1} typing...`;

  return (
    <div className="w-full max-w-6xl mx-auto md:px-3 md:pt-2 pb-20 md:pb-2 overflow-x-clip">
      <div className="h-[calc(100dvh-134px)] md:h-[calc(100dvh-138px)] bg-white md:border md:border-black/10 md:rounded-3xl md:shadow-sm overflow-hidden flex">
        {/* LEFT PANE: WhatsApp Chats List */}
        <aside
          className={`w-full md:w-[340px] lg:w-[370px] shrink-0 border-r border-black/10 flex flex-col bg-white ${
            activeChatId ? 'hidden md:flex' : 'flex'
          }`}
        >
          {/* Chats Top Bar */}
          <div className="px-4 pt-4 pb-3 flex items-center justify-between gap-2 border-b border-black/5">
            <h1 className="font-display text-2xl font-bold text-[#0A0A0C]">Chats</h1>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setNewDmOpen(true)}
                aria-label="New direct chat"
                title="New Direct Chat"
                className="min-h-[42px] px-3 rounded-full bg-zinc-100 hover:bg-zinc-200 text-[#0A0A0C] text-sm font-semibold flex items-center gap-1.5 transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>Chat</span>
              </button>
              <button
                type="button"
                onClick={() => setNewGroupOpen(true)}
                aria-label="New group chat"
                title="New Group"
                className="min-h-[42px] px-3 rounded-full bg-[#0A0A0C] hover:bg-zinc-800 text-white text-sm font-semibold flex items-center gap-1.5 transition-colors"
              >
                <Users className="w-4 h-4" />
                <span>Group</span>
              </button>
            </div>
          </div>

          {/* Search & WhatsApp Filter Chips */}
          <div className="px-3.5 py-2.5 space-y-2.5 border-b border-black/5">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search chats..."
                className="w-full min-h-[42px] rounded-full bg-zinc-100 pl-10 pr-4 text-sm text-[#0A0A0C] placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
              />
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'direct', label: 'Direct' },
                  { id: 'group', label: 'Groups' },
                  { id: 'discover', label: 'Public Groups' },
                ] as { id: ChatFilterTab; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterTab(tab.id)}
                  className={`min-h-[34px] px-3.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    filterTab === tab.id
                      ? 'bg-[#0A0A0C] text-white'
                      : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Join Private or Public Group via Invite Code */}
            {filterTab === 'discover' && (
              <form onSubmit={(e) => void handleJoinByInviteCode(e)} className="space-y-1.5 pt-1">
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    maxLength={24}
                    value={joinCodeInput}
                    onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                    placeholder="Join with invite code (e.g. KDX-7M9P2A)"
                    className="flex-1 min-h-[38px] rounded-full bg-zinc-100 px-3.5 text-xs font-mono-nums text-[#0A0A0C] placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                  />
                  <button
                    type="submit"
                    disabled={busyAction || !joinCodeInput.trim()}
                    className="min-h-[38px] px-3.5 rounded-full bg-[#0A0A0C] text-white text-xs font-bold hover:bg-zinc-800 disabled:opacity-45 shrink-0"
                  >
                    Join
                  </button>
                </div>
                {joinCodeError && (
                  <p className="text-[11px] font-medium text-red-600 px-1">{joinCodeError}</p>
                )}
              </form>
            )}
          </div>

          {/* Conversation Rows */}
          <div className="flex-1 overflow-y-auto divide-y divide-black/5">
            {loadingChats ? (
              <div className="p-6 text-center text-sm text-zinc-500">Loading chats...</div>
            ) : visibleThreads.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <p className="font-display text-lg font-bold text-[#0A0A0C]">
                  {filterTab === 'discover' ? 'No new public groups' : 'No chats yet'}
                </p>
                <p className="text-sm text-zinc-500">
                  {filterTab === 'discover'
                    ? 'Create a new public group or start a 1-on-1 chat with another gamer.'
                    : 'Tap "+ Chat" to message a player directly or "Group" to start a squad room.'}
                </p>
              </div>
            ) : (
              visibleThreads.map((thread) => {
                const meta = resolveChatMeta(thread);
                const selected = activeChatId === thread.id;
                const isDiscoverRow = filterTab === 'discover';
                return (
                  <div
                    key={thread.id}
                    className={`w-full px-4 py-3.5 flex items-center gap-3.5 transition-colors ${
                      selected ? 'bg-zinc-100' : 'hover:bg-zinc-50'
                    }`}
                  >
                    {meta.avatarUrl ? (
                      <button
                        type="button"
                        onClick={() => setExpandedImageUrl(meta.avatarUrl!)}
                        aria-label={`View ${meta.title} profile picture`}
                        className="w-12 h-12 rounded-full bg-[#0A0A0C] text-white flex items-center justify-center text-sm font-bold shrink-0 overflow-hidden cursor-zoom-in"
                      >
                        <img
                          src={meta.avatarUrl}
                          alt={meta.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ) : (
                      <div className="w-12 h-12 rounded-full bg-[#0A0A0C] text-white flex items-center justify-center text-sm font-bold shrink-0 overflow-hidden">
                        {thread.type === 'group' ? (
                          <Users className="w-5 h-5" />
                        ) : (
                          meta.initials
                        )}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        if (isDiscoverRow) {
                          void handleJoinPublicGroup(thread);
                        } else {
                          setActiveChatId(thread.id);
                        }
                      }}
                      className="flex-1 min-w-0 flex items-center text-left"
                    >
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-display text-base font-bold text-[#0A0A0C] truncate">
                            {meta.title}
                          </span>
                          <span className="text-xs text-zinc-500 font-mono-nums shrink-0">
                            {formatChatListTime(thread.lastMessageAtMs)}
                          </span>
                        </div>
                        <p className="text-sm text-zinc-500 truncate mt-0.5">
                          {thread.lastMessageSenderName && thread.type === 'group'
                            ? `${thread.lastMessageSenderName}: ${thread.lastMessageText}`
                            : thread.lastMessageText}
                        </p>
                      </div>
                    </button>

                    {isDiscoverRow && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleJoinPublicGroup(thread)}
                        className="min-h-[38px] px-4 rounded-full bg-[#0A0A0C] text-white text-xs font-bold hover:bg-zinc-800 shrink-0"
                      >
                        Join
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* RIGHT PANE: Maximized Active Conversation */}
        <section
          className={`flex-1 flex flex-col min-w-0 overflow-x-hidden ${
            activeChatId
              ? 'fixed inset-0 z-50 w-full h-dvh bg-white md:static md:inset-auto md:z-auto md:h-auto flex'
              : 'hidden md:flex'
          }`}
        >
          {activeChat && activeMeta ? (
            <>
              {/* Conversation Header */}
              <div className="h-[calc(3.5rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] px-2.5 sm:px-4 bg-white border-b border-black/10 flex items-center justify-between gap-2.5 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveChatId(null);
                      setEditingMessage(null);
                      setReplyingTo(null);
                      setStickerTrayOpen(false);
                      setAttachMenuOpen(false);
                    }}
                    aria-label="Back to chats"
                    className="md:hidden min-h-[44px] min-w-[44px] -ml-1 flex items-center justify-center rounded-full hover:bg-black/5 text-[#0A0A0C]"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>

                  {activeMeta.avatarUrl ? (
                    <button
                      type="button"
                      onClick={() => setExpandedImageUrl(activeMeta.avatarUrl!)}
                      aria-label={`View ${activeMeta.title} profile picture`}
                      className="w-9 h-9 rounded-full bg-[#0A0A0C] text-white flex items-center justify-center text-xs font-bold shrink-0 overflow-hidden cursor-zoom-in"
                    >
                      <img
                        src={activeMeta.avatarUrl}
                        alt={activeMeta.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </button>
                  ) : (
                    <div className="w-9 h-9 rounded-full bg-[#0A0A0C] text-white flex items-center justify-center text-xs font-bold shrink-0 overflow-hidden">
                      {activeChat.type === 'group' ? (
                        <Users className="w-4 h-4" />
                      ) : (
                        activeMeta.initials
                      )}
                    </div>
                  )}

                  <div className="min-w-0">
                    <h2 className="font-display text-[15px] font-bold text-[#0A0A0C] truncate leading-tight">
                      {activeMeta.title}
                    </h2>
                    {typingStatusText ? (
                      <p className="text-[11px] font-semibold text-emerald-600 truncate animate-pulse">
                        {typingStatusText}
                      </p>
                    ) : (
                      <p className="text-[11px] text-zinc-500 font-mono-nums truncate">
                        {activeMeta.subtitle}
                      </p>
                    )}
                  </div>
                </div>

                {activeChat.type === 'group' && (
                  <button
                    type="button"
                    onClick={() => setGroupInfoOpen(true)}
                    aria-label="Group info and settings"
                    className="min-h-[40px] px-3 rounded-full bg-zinc-100 hover:bg-zinc-200 text-[#0A0A0C] text-xs font-semibold flex items-center gap-1.5 shrink-0"
                  >
                    <Settings className="w-3.5 h-3.5" />
                    <span className="font-mono-nums">{activeChat.participantIds.length}</span>
                  </button>
                )}
              </div>

              {/* Chat Canvas + Floating Input Bar */}
              <div className="relative flex-1 flex flex-col min-h-0 overflow-hidden whatsapp-chat-bg">
                {/* Scrollable Messages Area (Maximized space, compact bubbles) */}
                <div className="flex-1 overflow-y-auto px-2.5 sm:px-4 pt-2.5 pb-24 space-y-1.5">
                  {activeChat.type === 'group' && activeChat.description && (
                    <div className="flex justify-center pb-1">
                      <div className="max-w-sm px-3.5 py-1.5 rounded-2xl bg-white/85 backdrop-blur-sm text-[11px] text-zinc-600 text-center shadow-xs">
                        {activeChat.description}
                      </div>
                    </div>
                  )}

                  {messages.length === 0 ? (
                    <div className="h-full flex items-center justify-center">
                      <div className="bg-white/90 backdrop-blur-md rounded-2xl px-4 py-2.5 text-sm text-zinc-600 shadow-sm text-center">
                        No messages yet. Say hello to start chatting!
                      </div>
                    </div>
                  ) : (
                    messages.map((msg, idx) => {
                      const isMine = msg.senderId === currentUserId;
                      const isViewed =
                        isMine &&
                        !pendingMessageIds.has(msg.id) &&
                        maxOtherReadAtMs >= msg.createdAtMs;
                      const prevMsg = idx > 0 ? messages[idx - 1] : null;
                      const showDatePill =
                        !prevMsg ||
                        formatDateBadge(prevMsg.createdAtMs) !== formatDateBadge(msg.createdAtMs);

                      return (
                        <React.Fragment key={msg.id}>
                          {showDatePill && (
                            <div className="flex justify-center py-1">
                              <span className="px-3 py-0.5 rounded-full bg-white/90 text-[11px] font-semibold text-zinc-600 shadow-sm font-mono-nums">
                                {formatDateBadge(msg.createdAtMs)}
                              </span>
                            </div>
                          )}

                          <SwipeableChatRow
                            message={msg}
                            isMine={isMine}
                            isGroup={activeChat.type === 'group'}
                            isViewed={isViewed}
                            onSwipeReply={(targetMsg) => {
                              setEditingMessage(null);
                              setReplyingTo(targetMsg);
                              textInputRef.current?.focus();
                            }}
                            onLongPress={(targetMsg) => setContextMsg(targetMsg)}
                            onOpenImage={(url) => setExpandedImageUrl(url)}
                          />
                        </React.Fragment>
                      );
                    })
                  )}

                  {activeTypers.length > 0 && (
                    <div className="flex items-end gap-1.5 justify-start pt-0.5">
                      <div className="rounded-2xl rounded-bl-sm bg-white px-3.5 py-2 shadow-sm inline-flex items-center gap-2">
                        {activeChat.type === 'group' && (
                          <span className="text-[11px] font-bold text-emerald-700">
                            {activeTypers[0].displayName}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1" aria-label={typingStatusText || 'Typing'}>
                          <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 animate-bounce [animation-delay:0ms]" />
                          <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 animate-bounce [animation-delay:150ms]" />
                          <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 animate-bounce [animation-delay:300ms]" />
                        </span>
                      </div>
                    </div>
                  )}
                  <div ref={chatEndRef} />
                </div>

                {/* Floating Chat Composer (respects onlyAdminsCanSend) */}
                {isParticipant ? (
                  activeChat.type === 'group' &&
                  activeChat.onlyAdminsCanSend &&
                  !activeChat.adminIds.includes(currentUserId) ? (
                    <div className="absolute inset-x-0 bottom-0 z-10 px-4 pb-[max(0.85rem,env(safe-area-inset-bottom))] flex justify-center pointer-events-none">
                      <div className="pointer-events-auto rounded-full bg-[#242529]/95 text-zinc-200 px-5 py-2.5 text-xs font-semibold flex items-center gap-2 shadow-lg border border-white/10">
                        <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span>Only group admins can send messages</span>
                      </div>
                    </div>
                  ) : (
                  <div className="absolute inset-x-0 bottom-0 z-10 pointer-events-none px-2.5 pt-2 pb-[max(0.65rem,env(safe-area-inset-bottom))] space-y-2">
                    {(replyingTo || editingMessage) && (
                      <div className="pointer-events-auto flex items-center justify-between gap-2 bg-[#1D1E22] text-white rounded-2xl px-3 py-2 text-xs shadow-lg border border-white/10">
                      <div className="min-w-0">
                        <p className="font-bold text-[#8E98FF]">
                          {editingMessage
                            ? 'Editing message'
                            : `Replying to ${replyingTo?.senderName}`}
                        </p>
                        <p className="text-zinc-300 truncate">
                          {editingMessage
                            ? editingMessage.text
                            : replyingTo?.text ||
                              (replyingTo?.type === 'video'
                                ? 'Video'
                                : replyingTo?.type === 'audio'
                                  ? 'Voice note'
                                  : 'Photo')}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setReplyingTo(null);
                          if (editingMessage) {
                            setEditingMessage(null);
                            setMsgText('');
                          }
                        }}
                        aria-label="Cancel action"
                        className="w-8 h-8 rounded-full hover:bg-white/10 flex items-center justify-center shrink-0"
                      >
                        <X className="w-4 h-4 text-zinc-300" />
                      </button>
                    </div>
                  )}

                    {stickerTrayOpen && (
                      <div className="pointer-events-auto flex items-center justify-between gap-1 bg-[#1D1E22] rounded-2xl px-2.5 py-2 overflow-x-auto no-scrollbar shadow-lg border border-white/10">
                        {CHAT_QUICK_REACTIONS.map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => {
                              setMsgText((prev) => `${prev}${emoji}`);
                              setStickerTrayOpen(false);
                              textInputRef.current?.focus();
                            }}
                            className="min-w-[38px] min-h-[38px] rounded-xl hover:bg-white/10 text-xl flex items-center justify-center transition-colors shrink-0"
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    )}

                    {attachMenuOpen && (
                      <div className="pointer-events-auto grid grid-cols-3 gap-2 bg-[#1D1E22] rounded-2xl p-2 shadow-lg border border-white/10">
                      <button
                        type="button"
                        onClick={() => {
                          setAttachMenuOpen(false);
                          imageInputRef.current?.click();
                        }}
                        className="min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                      >
                        <ImageIcon className="w-4 h-4 text-[#8E98FF]" />
                        <span>Photo</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAttachMenuOpen(false);
                          videoInputRef.current?.click();
                        }}
                        className="min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                      >
                        <Film className="w-4 h-4 text-emerald-400" />
                        <span>Video</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAttachMenuOpen(false);
                          cameraInputRef.current?.click();
                        }}
                        className="min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                      >
                        <Camera className="w-4 h-4 text-amber-400" />
                        <span>Camera</span>
                      </button>
                    </div>
                  )}

                    {uploadingMedia && (
                      <div className="pointer-events-auto px-3 py-1.5 rounded-full bg-[#1D1E22]/95 flex items-center gap-2 text-xs text-zinc-200 font-mono-nums shadow-md">
                        <div className="flex-1 h-1 bg-white/15 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#4F5DFF] transition-all"
                            style={{ width: `${Math.max(8, uploadPercent)}%` }}
                          />
                        </div>
                        <span>{uploadPercent}%</span>
                      </div>
                    )}

                    {mediaError && (
                      <p className="pointer-events-auto text-xs text-red-200 bg-red-950/90 rounded-xl font-medium px-3 py-1.5 shadow-md">
                        {mediaError}
                      </p>
                    )}

                    <input
                      ref={cameraInputRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={(e) => void handleSendChatMedia(e, 'image')}
                      className="hidden"
                    />
                    <input
                      ref={imageInputRef}
                      type="file"
                      accept="image/*"
                      onChange={(e) => void handleSendChatMedia(e, 'image')}
                      className="hidden"
                    />
                    <input
                      ref={videoInputRef}
                      type="file"
                      accept="video/*"
                      onChange={(e) => void handleSendChatMedia(e, 'video')}
                      className="hidden"
                    />

                    {/* Floating Dark Pill Input Bar (Camera | Message... | Mic | Gallery | Sticker | Plus) */}
                    <form
                      onSubmit={handleSendText}
                      className="pointer-events-auto bg-[#242529] rounded-full p-1.5 flex items-center gap-1 shadow-[0_8px_24px_rgba(0,0,0,0.34)] border border-white/10"
                    >
                    <button
                      type="button"
                      disabled={uploadingMedia || recordingAudio}
                      onClick={() => cameraInputRef.current?.click()}
                      aria-label="Open camera"
                      className="w-10 h-10 rounded-full bg-[#4F5DFF] hover:bg-[#404EEB] text-white flex items-center justify-center shrink-0 transition-colors disabled:opacity-50"
                    >
                      <Camera className="w-[19px] h-[19px]" />
                    </button>

                    {recordingAudio ? (
                      <>
                        <div className="flex-1 min-w-0 px-2 flex items-center gap-2 text-white">
                          <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse shrink-0" />
                          <span className="text-sm font-medium truncate">Recording</span>
                          <span className="text-xs text-zinc-300 font-mono-nums ml-auto">
                            {formatRecordingTimer(recordingSeconds)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleStopVoiceNote(true)}
                          aria-label="Cancel voice recording"
                          className="w-10 h-10 rounded-full text-zinc-300 hover:text-white flex items-center justify-center shrink-0"
                        >
                          <X className="w-5 h-5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleStopVoiceNote(false)}
                          aria-label="Send voice note"
                          className="w-10 h-10 rounded-full bg-[#4F5DFF] hover:bg-[#404EEB] text-white flex items-center justify-center shrink-0"
                        >
                          <Send className="w-[18px] h-[18px]" />
                        </button>
                      </>
                    ) : (
                      <>
                        <input
                          ref={textInputRef}
                          type="text"
                          value={msgText}
                          onChange={(e) => handleMessageInputChange(e.target.value)}
                          onBlur={() => clearTypingPresence(activeChat.id)}
                          maxLength={VALIDATION_LIMITS.CHAT_MSG_MAX}
                          placeholder={editingMessage ? 'Edit message...' : 'Message...'}
                          className="flex-1 min-w-0 bg-transparent px-2.5 py-2 text-[15px] text-white placeholder:text-zinc-400 focus:outline-none"
                        />

                        {msgText.trim() || editingMessage ? (
                          <button
                            type="submit"
                            disabled={sendingMsg || uploadingMedia || !msgText.trim()}
                            aria-label={editingMessage ? 'Save edited message' : 'Send message'}
                            className="w-10 h-10 rounded-full bg-[#4F5DFF] hover:bg-[#404EEB] text-white flex items-center justify-center disabled:opacity-40 transition-colors shrink-0"
                          >
                            {editingMessage ? (
                              <Check className="w-[18px] h-[18px]" />
                            ) : (
                              <Send className="w-[18px] h-[18px]" />
                            )}
                          </button>
                        ) : (
                          <div className="flex items-center shrink-0">
                            <button
                              type="button"
                              disabled={uploadingMedia}
                              onClick={() => void handleStartVoiceNote()}
                              aria-label="Record voice note"
                              className="w-10 h-10 rounded-full text-white hover:bg-white/10 flex items-center justify-center transition-colors disabled:opacity-40"
                            >
                              <Mic className="w-[20px] h-[20px]" />
                            </button>
                            <button
                              type="button"
                              disabled={uploadingMedia}
                              onClick={() => imageInputRef.current?.click()}
                              aria-label="Send photo from gallery"
                              className="w-10 h-10 rounded-full text-white hover:bg-white/10 flex items-center justify-center transition-colors disabled:opacity-40"
                            >
                              <ImageIcon className="w-[20px] h-[20px]" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setAttachMenuOpen(false);
                                setStickerTrayOpen((v) => !v);
                              }}
                              aria-label="Emojis and reactions"
                              className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors ${
                                stickerTrayOpen
                                  ? 'bg-white/15 text-[#8E98FF]'
                                  : 'text-white hover:bg-white/10'
                              }`}
                            >
                              <Sticker className="w-[20px] h-[20px]" />
                            </button>
                            <button
                              type="button"
                              disabled={uploadingMedia}
                              onClick={() => {
                                setStickerTrayOpen(false);
                                setAttachMenuOpen((v) => !v);
                              }}
                              aria-label="More attachments"
                              className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors disabled:opacity-40 ${
                                attachMenuOpen
                                  ? 'bg-white/15 text-[#8E98FF]'
                                  : 'text-white hover:bg-white/10'
                              }`}
                            >
                              <CirclePlus className="w-[20px] h-[20px]" />
                            </button>
                          </div>
                        )}
                      </>
                    )}
                    </form>
                  </div>
                  )
                ) : (
                  <div className="absolute inset-x-0 bottom-0 z-10 px-4 pb-[max(0.85rem,env(safe-area-inset-bottom))] flex justify-center pointer-events-none">
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => void handleJoinPublicGroup(activeChat)}
                      className="pointer-events-auto min-h-[46px] px-7 rounded-full bg-[#0A0A0C] text-white text-base font-bold hover:bg-zinc-800 shadow-lg transition-colors"
                    >
                      {busyAction ? 'Joining...' : 'Join Group to Chat'}
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="flex-1 whatsapp-chat-bg flex flex-col items-center justify-center p-8 text-center">
              <div className="bg-white/92 backdrop-blur-md rounded-3xl p-8 max-w-sm space-y-3 shadow-sm">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-[#0A0A0C] text-white flex items-center justify-center">
                  <MessageCircle className="w-7 h-7" />
                </div>
                <h2 className="font-display text-xl font-bold text-[#0A0A0C]">
                  Kodax WhatsApp Chat
                </h2>
                <p className="text-sm text-zinc-600 leading-relaxed">
                  Select a chat on the left, message a gamer directly, or spin up a squad group chat.
                </p>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Modal: New Direct Chat */}
      <AnimatePresence>
        {newDmOpen && (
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
              className="w-full sm:max-w-md max-h-[82dvh] flex flex-col bg-white rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl"
            >
              <div className="flex items-center justify-between pb-3 border-b border-black/10">
                <h2 className="font-display text-xl font-bold text-[#0A0A0C]">
                  New Direct Chat
                </h2>
                <button
                  type="button"
                  onClick={() => setNewDmOpen(false)}
                  aria-label="Close"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-black/5"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="py-3 space-y-2">
                <input
                  type="text"
                  value={dmSearch}
                  onChange={(e) => setDmSearch(e.target.value)}
                  placeholder="Search gamer name or @handle..."
                  className="w-full min-h-[44px] rounded-full bg-zinc-100 px-4 text-base focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                />
                {dmNotice && (
                  <p className="text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                    {dmNotice}
                  </p>
                )}
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-black/5">
                {directory
                  .filter((u) => u.uid !== currentUserId)
                  .filter((u) => {
                    if (!dmSearch.trim()) return true;
                    const q = dmSearch.toLowerCase();
                    return (
                      u.displayName.toLowerCase().includes(q) ||
                      u.handle.toLowerCase().includes(q)
                    );
                  })
                  .map((gamer) => {
                    const isMutual = followingIds.has(gamer.uid) && followerIds.has(gamer.uid);
                    const restricted = gamer.dmPrivacy === 'mutuals' && !isMutual;
                    return (
                      <button
                        key={gamer.uid}
                        type="button"
                        disabled={creatingChat}
                        onClick={() => void handleOpenOrCreateDirectChat(gamer)}
                        className="w-full py-3 px-2 flex items-center gap-3 hover:bg-zinc-50 text-left"
                      >
                        <div className="w-11 h-11 rounded-full bg-[#0A0A0C] text-white flex items-center justify-center text-sm font-bold shrink-0 overflow-hidden">
                          {gamer.avatarUrl ? (
                            <img
                              src={gamer.avatarUrl}
                              alt={gamer.displayName}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            gamer.displayName.slice(0, 2).toUpperCase()
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="font-display text-base font-bold text-[#0A0A0C] truncate">
                            {gamer.displayName}
                          </p>
                          <p className="text-sm text-zinc-500 truncate">
                            @{gamer.handle}
                            {gamer.favoriteGame ? ` · ${gamer.favoriteGame}` : ''}
                          </p>
                        </div>
                        {restricted && (
                          <span className="text-[11px] font-semibold text-zinc-500 bg-zinc-100 px-2.5 py-1 rounded-full shrink-0">
                            Mutuals only
                          </span>
                        )}
                      </button>
                    );
                  })}

                {directory.filter((u) => u.uid !== currentUserId).length === 0 && (
                  <p className="text-sm text-zinc-500 text-center py-8">
                    Other signed-in Kodax players will appear here automatically.
                  </p>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal: New Group Chat */}
      <AnimatePresence>
        {newGroupOpen && (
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
              className="w-full sm:max-w-md max-h-[86dvh] flex flex-col bg-white rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl"
            >
              <div className="flex items-center justify-between pb-3 border-b border-black/10">
                <h2 className="font-display text-xl font-bold text-[#0A0A0C]">
                  New Group Chat
                </h2>
                <button
                  type="button"
                  onClick={() => setNewGroupOpen(false)}
                  aria-label="Close"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-black/5"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleCreateGroup} className="flex-1 overflow-y-auto pt-4 space-y-4">
                <input
                  ref={groupAvatarInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => void handleGroupAvatarPick(e)}
                  className="hidden"
                />

                <div className="flex items-center gap-3.5">
                  <button
                    type="button"
                    disabled={uploadingGroupAvatar}
                    onClick={() => groupAvatarInputRef.current?.click()}
                    className="w-14 h-14 rounded-full bg-zinc-100 border border-black/10 flex items-center justify-center overflow-hidden shrink-0"
                  >
                    {groupAvatarUrl ? (
                      <img
                        src={groupAvatarUrl}
                        alt="Group icon"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Camera className="w-5 h-5 text-zinc-600" />
                    )}
                  </button>

                  <input
                    type="text"
                    required
                    maxLength={VALIDATION_LIMITS.CHAT_NAME_MAX}
                    value={groupName}
                    onChange={(e) => setGroupName(e.target.value)}
                    placeholder="Group name (e.g. Dar Free Fire Squad)"
                    className="flex-1 min-h-[46px] rounded-2xl bg-zinc-100 px-4 text-base focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                  />
                </div>

                <div>
                  <input
                    type="text"
                    maxLength={200}
                    value={groupDescription}
                    onChange={(e) => setGroupDescription(e.target.value)}
                    placeholder="Group description (optional)"
                    className="w-full min-h-[42px] rounded-2xl bg-zinc-100 px-4 text-sm focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                  />
                </div>

                <label className="flex items-center justify-between rounded-2xl bg-zinc-50 border border-black/10 px-4 py-3 cursor-pointer">
                  <div>
                    <p className="text-sm font-bold text-[#0A0A0C]">Public Group</p>
                    <p className="text-xs text-zinc-500">
                      Anyone on Kodax can discover and join
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={groupPublic}
                    onChange={() => setGroupPublic((v) => !v)}
                    className="w-4 h-4 accent-[#0A0A0C]"
                  />
                </label>

                {directory.filter((u) => u.uid !== currentUserId).length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-bold text-zinc-500">
                      Add Participants ({selectedMemberUids.size})
                    </p>
                    <div className="max-h-40 overflow-y-auto divide-y divide-black/5 border border-black/10 rounded-2xl">
                      {directory
                        .filter((u) => u.uid !== currentUserId)
                        .map((gamer) => {
                          const checked = selectedMemberUids.has(gamer.uid);
                          return (
                            <label
                              key={gamer.uid}
                              className="flex items-center justify-between px-3.5 py-2.5 cursor-pointer hover:bg-zinc-50"
                            >
                              <span className="text-sm font-medium text-[#0A0A0C] truncate">
                                {gamer.displayName} (@{gamer.handle})
                              </span>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => {
                                  setSelectedMemberUids((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(gamer.uid)) next.delete(gamer.uid);
                                    else next.add(gamer.uid);
                                    return next;
                                  });
                                }}
                                className="w-4 h-4 accent-[#0A0A0C]"
                              />
                            </label>
                          );
                        })}
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={creatingChat || uploadingGroupAvatar || !groupName.trim()}
                  className="w-full min-h-[50px] rounded-full bg-[#0A0A0C] text-white text-base font-bold hover:bg-zinc-800 disabled:opacity-50"
                >
                  {creatingChat ? 'Creating Group...' : 'Create Group Chat'}
                </button>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal: WhatsApp-Style Group Info, Permissions & Member Settings */}
      <AnimatePresence>
        {groupInfoOpen && activeChat && activeChat.type === 'group' && (() => {
          const isGroupAdmin = activeChat.adminIds.includes(currentUserId);
          const canEditInfo = isGroupAdmin || !activeChat.onlyAdminsCanEditInfo;

          return (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
            >
              <motion.div
                initial={{ y: 40, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                exit={{ y: 40, opacity: 0 }}
                className="w-full sm:max-w-lg max-h-[88dvh] flex flex-col bg-white rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl space-y-4"
              >
                <div className="flex items-center justify-between border-b border-black/10 pb-3 shrink-0">
                  <div className="flex items-center gap-3 min-w-0">
                    <input
                      ref={editGroupAvatarInputRef}
                      type="file"
                      accept="image/*"
                      onChange={(e) => void handleUpdateGroupIcon(e)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={!canEditInfo || busyAction}
                      onClick={() => editGroupAvatarInputRef.current?.click()}
                      aria-label="Change group icon"
                      className="relative w-12 h-12 rounded-full bg-[#0A0A0C] text-white flex items-center justify-center overflow-hidden shrink-0"
                    >
                      {activeChat.avatarUrl ? (
                        <img
                          src={activeChat.avatarUrl}
                          alt={activeChat.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Users className="w-5 h-5" />
                      )}
                      {canEditInfo && (
                        <span className="absolute inset-0 bg-black/35 opacity-0 hover:opacity-100 flex items-center justify-center transition-opacity">
                          <Camera className="w-4 h-4 text-white" />
                        </span>
                      )}
                    </button>
                    <div className="min-w-0">
                      <h2 className="font-display text-lg font-bold text-[#0A0A0C] truncate">
                        {activeChat.name}
                      </h2>
                      <p className="text-xs text-zinc-500 font-mono-nums">
                        {activeChat.participantIds.length} participants ·{' '}
                        {activeChat.isPublicGroup ? 'Public' : 'Private'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setGroupInfoOpen(false)}
                    aria-label="Close"
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-black/5 shrink-0"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {groupSettingsNotice && (
                  <p className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2 shrink-0">
                    {groupSettingsNotice}
                  </p>
                )}

                <div className="flex-1 overflow-y-auto space-y-5 pr-0.5">
                  {/* Group Name & Description */}
                  {canEditInfo ? (
                    <form onSubmit={(e) => void handleSaveGroupInfo(e)} className="space-y-2.5 bg-zinc-50 border border-black/10 rounded-2xl p-3.5">
                      <p className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                        Group Info
                      </p>
                      <input
                        type="text"
                        required
                        maxLength={VALIDATION_LIMITS.CHAT_NAME_MAX}
                        value={editGroupName}
                        onChange={(e) => setEditGroupName(e.target.value)}
                        placeholder="Group name"
                        className="w-full min-h-[42px] rounded-xl bg-white border border-black/10 px-3 text-sm font-semibold text-[#0A0A0C]"
                      />
                      <textarea
                        rows={2}
                        maxLength={300}
                        value={editGroupDesc}
                        onChange={(e) => setEditGroupDesc(e.target.value)}
                        placeholder="Add group description or rules..."
                        className="w-full rounded-xl bg-white border border-black/10 p-3 text-xs text-[#0A0A0C]"
                      />
                      <button
                        type="submit"
                        disabled={busyAction || !editGroupName.trim()}
                        className="min-h-[38px] px-4 rounded-full bg-[#0A0A0C] text-white text-xs font-bold hover:bg-zinc-800 disabled:opacity-50"
                      >
                        Save Group Info
                      </button>
                    </form>
                  ) : (
                    activeChat.description && (
                      <div className="bg-zinc-50 border border-black/10 rounded-2xl p-3.5 space-y-1">
                        <p className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                          Description
                        </p>
                        <p className="text-sm text-zinc-700">{activeChat.description}</p>
                      </div>
                    )
                  )}

                  {/* WhatsApp Group Permissions (Admins Only) */}
                  {isGroupAdmin && (
                    <div className="space-y-2 bg-zinc-50 border border-black/10 rounded-2xl p-3.5">
                      <p className="text-xs font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                        <Shield className="w-3.5 h-3.5" />
                        <span>Group Permissions</span>
                      </p>

                      <label className="flex items-center justify-between py-2 cursor-pointer">
                        <div className="pr-3">
                          <p className="text-sm font-semibold text-[#0A0A0C]">
                            Only Admins Can Send Messages
                          </p>
                          <p className="text-xs text-zinc-500">
                            Members can read messages, admins broadcast updates
                          </p>
                        </div>
                        <input
                          type="checkbox"
                          disabled={busyAction}
                          checked={Boolean(activeChat.onlyAdminsCanSend)}
                          onChange={(e) =>
                            void handleToggleGroupSetting('onlyAdminsCanSend', e.target.checked)
                          }
                          className="w-4 h-4 accent-[#0A0A0C] shrink-0"
                        />
                      </label>

                      <label className="flex items-center justify-between py-2 border-t border-black/5 cursor-pointer">
                        <div className="pr-3">
                          <p className="text-sm font-semibold text-[#0A0A0C]">
                            Only Admins Can Edit Group Info
                          </p>
                          <p className="text-xs text-zinc-500">
                            Restrict changing name, icon, and description
                          </p>
                        </div>
                        <input
                          type="checkbox"
                          disabled={busyAction}
                          checked={Boolean(activeChat.onlyAdminsCanEditInfo)}
                          onChange={(e) =>
                            void handleToggleGroupSetting('onlyAdminsCanEditInfo', e.target.checked)
                          }
                          className="w-4 h-4 accent-[#0A0A0C] shrink-0"
                        />
                      </label>

                      <label className="flex items-center justify-between py-2 border-t border-black/5 cursor-pointer">
                        <div className="pr-3">
                          <p className="text-sm font-semibold text-[#0A0A0C] flex items-center gap-1.5">
                            <Globe className="w-3.5 h-3.5 text-zinc-500" />
                            <span>Public Group Discovery</span>
                          </p>
                          <p className="text-xs text-zinc-500">
                            List this group in Public Groups for anyone to join
                          </p>
                        </div>
                        <input
                          type="checkbox"
                          disabled={busyAction}
                          checked={activeChat.isPublicGroup}
                          onChange={(e) =>
                            void handleToggleGroupSetting('isPublicGroup', e.target.checked)
                          }
                          className="w-4 h-4 accent-[#0A0A0C] shrink-0"
                        />
                      </label>
                    </div>
                  )}

                  {/* Invite Code Section */}
                  {isGroupAdmin && (
                    <div className="space-y-2.5 bg-zinc-50 border border-black/10 rounded-2xl p-3.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                          <Link2 className="w-3.5 h-3.5" />
                          <span>Invite via Code</span>
                        </span>
                        <input
                          type="checkbox"
                          disabled={busyAction}
                          checked={Boolean(activeChat.inviteLinkEnabled)}
                          onChange={(e) =>
                            void handleToggleGroupSetting('inviteLinkEnabled', e.target.checked)
                          }
                          aria-label="Enable invite code"
                          className="w-4 h-4 accent-[#0A0A0C]"
                        />
                      </div>

                      {activeChat.inviteLinkEnabled && activeChat.inviteCode && (
                        <div className="flex items-center justify-between gap-2 bg-white border border-black/10 rounded-xl px-3 py-2">
                          <span className="font-mono-nums text-sm font-bold tracking-wider text-[#0A0A0C]">
                            {activeChat.inviteCode}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                if (typeof navigator !== 'undefined' && navigator.clipboard) {
                                  void navigator.clipboard.writeText(activeChat.inviteCode || '');
                                  setInviteCopied(true);
                                  window.setTimeout(() => setInviteCopied(false), 1800);
                                }
                              }}
                              className="min-h-[32px] px-2.5 rounded-full bg-zinc-100 hover:bg-zinc-200 text-xs font-bold flex items-center gap-1"
                            >
                              {inviteCopied ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              <span>{inviteCopied ? 'Copied' : 'Copy'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={busyAction}
                              onClick={() => void handleResetInviteCode()}
                              aria-label="Reset invite code"
                              className="min-h-[32px] min-w-[32px] rounded-full bg-zinc-100 hover:bg-zinc-200 flex items-center justify-center"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Members List + Admin Promote/Demote/Remove */}
                  <div className="space-y-1.5">
                    <p className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                      Members ({chatMembers.length || activeChat.participantIds.length})
                    </p>
                    <div className="divide-y divide-black/5">
                      {chatMembers.map((m) => {
                        const memberIsCreator = m.userId === activeChat.createdBy;
                        const memberIsAdmin = activeChat.adminIds.includes(m.userId);
                        const canManageMember =
                          isGroupAdmin && !memberIsCreator && m.userId !== currentUserId;

                        return (
                          <div
                            key={m.userId}
                            className="py-2.5 flex items-center justify-between gap-2.5"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              {m.avatarUrl ? (
                                <button
                                  type="button"
                                  onClick={() => setExpandedImageUrl(m.avatarUrl!)}
                                  aria-label={`View ${m.displayName} profile picture`}
                                  className="w-10 h-10 rounded-full bg-[#0A0A0C] text-white flex items-center justify-center text-xs font-bold shrink-0 overflow-hidden cursor-zoom-in"
                                >
                                  <img
                                    src={m.avatarUrl}
                                    alt={m.displayName}
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                </button>
                              ) : (
                                <div className="w-10 h-10 rounded-full bg-[#0A0A0C] text-white flex items-center justify-center text-xs font-bold shrink-0 overflow-hidden">
                                  {m.displayName.slice(0, 2).toUpperCase()}
                                </div>
                              )}
                              <div className="min-w-0">
                                <p className="text-sm font-bold text-[#0A0A0C] truncate">
                                  {m.displayName}
                                </p>
                                <p className="text-xs text-zinc-500 truncate">
                                  @{m.handle} ·{' '}
                                  {memberIsCreator
                                    ? 'Owner'
                                    : memberIsAdmin
                                      ? 'Admin'
                                      : 'Member'}
                                </p>
                              </div>
                            </div>

                            {canManageMember && (
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => void handleToggleMemberAdmin(activeChat, m)}
                                  title={memberIsAdmin ? 'Dismiss admin' : 'Make group admin'}
                                  className="min-h-[34px] px-2.5 rounded-full bg-zinc-100 hover:bg-zinc-200 text-[11px] font-bold text-[#0A0A0C] flex items-center gap-1"
                                >
                                  <ShieldCheck className="w-3.5 h-3.5" />
                                  <span>{memberIsAdmin ? 'Dismiss' : 'Admin'}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => void handleRemoveGroupMember(activeChat, m)}
                                  aria-label={`Remove ${m.displayName}`}
                                  className="min-h-[34px] min-w-[34px] rounded-full bg-red-50 hover:bg-red-100 text-red-600 flex items-center justify-center"
                                >
                                  <UserMinus className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {isGroupAdmin &&
                    directory.some((u) => !activeChat.participantIds.includes(u.uid)) && (
                      <div className="space-y-2 pt-2 border-t border-black/10">
                        <p className="text-xs font-bold text-zinc-500">Add Gamer to Group</p>
                        <div className="space-y-1.5">
                          {directory
                            .filter((u) => !activeChat.participantIds.includes(u.uid))
                            .slice(0, 8)
                            .map((u) => (
                              <div
                                key={u.uid}
                                className="flex items-center justify-between py-1.5"
                              >
                                <span className="text-sm text-[#0A0A0C] truncate">
                                  {u.displayName} (@{u.handle})
                                </span>
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => void handleAddGroupMember(activeChat, u)}
                                  className="min-h-[34px] px-3 rounded-full bg-zinc-100 hover:bg-zinc-200 text-xs font-bold flex items-center gap-1"
                                >
                                  <UserPlus className="w-3.5 h-3.5" />
                                  <span>Add</span>
                                </button>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}
                </div>

                {activeChat.createdBy !== currentUserId && isParticipant && (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => void handleLeaveGroup(activeChat)}
                    className="w-full min-h-[46px] rounded-full bg-red-50 text-red-700 text-sm font-bold hover:bg-red-100 shrink-0"
                  >
                    Leave Group
                  </button>
                )}
              </motion.div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* Lightbox for Chat Photos & Profile Pictures */}
      <AnimatePresence>
        {expandedImageUrl && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setExpandedImageUrl(null)}
            className="fixed inset-0 z-[70] bg-black/95 flex items-center justify-center p-4"
          >
            <button
              type="button"
              onClick={() => setExpandedImageUrl(null)}
              aria-label="Close image preview"
              className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src={expandedImageUrl}
              alt="Full view"
              referrerPolicy="no-referrer"
              onClick={(e) => e.stopPropagation()}
              className="max-w-full max-h-[85dvh] object-contain rounded-2xl shadow-2xl"
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Long-Press Message Action Sheet */}
      <AnimatePresence>
        {contextMsg && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setContextMsg(null)}
            className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <motion.div
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-3xl p-4 shadow-2xl space-y-2"
            >
              <div className="px-2 pb-2 border-b border-black/10">
                <p className="text-xs font-bold text-[#0A0A0C] truncate">
                  {contextMsg.senderName}
                </p>
                <p className="text-xs text-zinc-500 truncate mt-0.5">
                  {contextMsg.text ||
                    (contextMsg.type === 'video'
                      ? 'Video clip'
                      : contextMsg.type === 'audio'
                        ? 'Voice note'
                        : 'Photo')}
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  const target = contextMsg;
                  setContextMsg(null);
                  setEditingMessage(null);
                  setReplyingTo(target);
                  textInputRef.current?.focus();
                }}
                className="w-full min-h-[46px] px-3 rounded-2xl hover:bg-zinc-100 text-[#0A0A0C] text-sm font-semibold flex items-center gap-3"
              >
                <Reply className="w-4 h-4 text-zinc-600" />
                <span>Reply</span>
              </button>

              {contextMsg.text && (
                <button
                  type="button"
                  onClick={() => {
                    const txt = contextMsg.text;
                    setContextMsg(null);
                    if (typeof navigator !== 'undefined' && navigator.clipboard) {
                      void navigator.clipboard.writeText(txt);
                    }
                  }}
                  className="w-full min-h-[46px] px-3 rounded-2xl hover:bg-zinc-100 text-[#0A0A0C] text-sm font-semibold flex items-center gap-3"
                >
                  <Copy className="w-4 h-4 text-zinc-600" />
                  <span>Copy text</span>
                </button>
              )}

              {contextMsg.senderId === currentUserId && contextMsg.type === 'text' && (
                <button
                  type="button"
                  onClick={() => {
                    const target = contextMsg;
                    setContextMsg(null);
                    setReplyingTo(null);
                    setEditingMessage(target);
                    setMsgText(target.text);
                    textInputRef.current?.focus();
                  }}
                  className="w-full min-h-[46px] px-3 rounded-2xl hover:bg-zinc-100 text-[#0A0A0C] text-sm font-semibold flex items-center gap-3"
                >
                  <Pencil className="w-4 h-4 text-[#4F5DFF]" />
                  <span>Edit message</span>
                </button>
              )}

              {(contextMsg.senderId === currentUserId ||
                (activeChat?.type === 'group' &&
                  activeChat.adminIds.includes(currentUserId))) && (
                <button
                  type="button"
                  onClick={() => {
                    const target = contextMsg;
                    setContextMsg(null);
                    void handleDeleteMessage(target);
                  }}
                  className="w-full min-h-[46px] px-3 rounded-2xl hover:bg-red-50 text-red-600 text-sm font-semibold flex items-center gap-3"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Delete message</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setContextMsg(null)}
                className="w-full min-h-[44px] rounded-2xl bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-sm font-semibold"
              >
                Cancel
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
