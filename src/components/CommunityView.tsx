import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowLeft,
  Camera,
  CheckCheck,
  Film,
  Image as ImageIcon,
  LogIn,
  MessageCircle,
  Plus,
  Reply,
  Search,
  Send,
  Trash2,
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
  GamerDirectoryEntry,
  UserProfile,
  VALIDATION_LIMITS,
} from '../types';
import { uploadToCloudinary } from '../utils/cloudinary';
import { formatChatListTime, formatChatTime } from '../utils/media';

interface CommunityViewProps {
  currentUserId: string | null;
  profile: UserProfile | null;
  onRequireAuth: () => void;
  onWatchStream?: (streamId: string) => void;
  requestedDmUser?: GamerDirectoryEntry | null;
  onClearRequestedDmUser?: () => void;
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

export function CommunityView({
  currentUserId,
  profile,
  onRequireAuth,
  requestedDmUser = null,
  onClearRequestedDmUser,
}: CommunityViewProps) {
  const [chats, setChats] = useState<ChatThread[]>([]);
  const [publicGroups, setPublicGroups] = useState<ChatThread[]>([]);
  const [directory, setDirectory] = useState<GamerDirectoryEntry[]>([]);
  const [loadingChats, setLoadingChats] = useState(true);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);

  const [filterTab, setFilterTab] = useState<ChatFilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Active conversation messages & members
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatMembers, setChatMembers] = useState<ChatMember[]>([]);
  const [msgText, setMsgText] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [expandedImageUrl, setExpandedImageUrl] = useState<string | null>(null);

  // Modals: New DM, New Group, Group Info
  const [newDmOpen, setNewDmOpen] = useState(false);
  const [dmSearch, setDmSearch] = useState('');
  const [creatingChat, setCreatingChat] = useState(false);

  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [groupAvatarUrl, setGroupAvatarUrl] = useState('');
  const [groupPublic, setGroupPublic] = useState(true);
  const [selectedMemberUids, setSelectedMemberUids] = useState<Set<string>>(new Set());
  const [uploadingGroupAvatar, setUploadingGroupAvatar] = useState(false);

  const [groupInfoOpen, setGroupInfoOpen] = useState(false);
  const [busyAction, setBusyAction] = useState(false);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const groupAvatarInputRef = useRef<HTMLInputElement | null>(null);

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
            avatarUrl: data.avatarUrl ? String(data.avatarUrl) : undefined,
            isPublicGroup: Boolean(data.isPublicGroup),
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
            avatarUrl: data.avatarUrl ? String(data.avatarUrl) : undefined,
            isPublicGroup: true,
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
        const list: ChatMessage[] = snap.docs.map((d) => {
          const data = d.data();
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
          };
        });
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

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeChatId]);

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

    setCreatingChat(true);
    const sorted = [currentUserId, target.uid].sort();
    const dmId = `dm_${sorted[0]}_${sorted[1]}`;
    const chatRef = doc(db, 'chats', dmId);

    try {
      const existingSnap = await getDoc(chatRef);
      if (!existingSnap.exists()) {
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
        createdBy: currentUserId,
        participantIds,
        adminIds: [currentUserId],
        lastMessageText: `Created group "${cleanName}"`,
        lastMessageSenderName: profile.displayName.slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX),
        lastMessageAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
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

  const handleLeaveGroup = async (group: ChatThread) => {
    if (!currentUserId || group.createdBy === currentUserId) return;
    setBusyAction(true);
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'chats', group.id, 'members', currentUserId));
      batch.update(doc(db, 'chats', group.id), {
        participantIds: arrayRemove(currentUserId),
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
        replyingTo.text || (replyingTo.type === 'video' ? 'Video' : 'Photo')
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

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!msgText.trim() || sendingMsg) return;
    setMediaError(null);
    setSendingMsg(true);
    try {
      await sendMessagePayload('text', msgText);
      setMsgText('');
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `chats/${activeChat?.id}/messages`);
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
    if (!activeChat || !currentUserId || msg.senderId !== currentUserId) return;
    try {
      await deleteDoc(doc(db, 'chats', activeChat.id, 'messages', msg.id));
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

  return (
    <div className="max-w-6xl mx-auto md:px-4 md:pt-3 pb-16 md:pb-20">
      <div className="h-[calc(100dvh-120px)] md:h-[calc(100dvh-144px)] bg-white md:border md:border-black/10 md:rounded-3xl md:shadow-sm overflow-hidden flex">
        {/* LEFT PANE: WhatsApp Chats List */}
        <aside
          className={`w-full md:w-[360px] lg:w-[390px] shrink-0 border-r border-black/10 flex flex-col bg-white ${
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
                    <button
                      type="button"
                      onClick={() => {
                        if (isDiscoverRow) {
                          void handleJoinPublicGroup(thread);
                        } else {
                          setActiveChatId(thread.id);
                        }
                      }}
                      className="flex-1 min-w-0 flex items-center gap-3.5 text-left"
                    >
                      <div className="w-12 h-12 rounded-full bg-[#0A0A0C] text-white flex items-center justify-center text-sm font-bold shrink-0 overflow-hidden">
                        {meta.avatarUrl ? (
                          <img
                            src={meta.avatarUrl}
                            alt={meta.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : thread.type === 'group' ? (
                          <Users className="w-5 h-5" />
                        ) : (
                          meta.initials
                        )}
                      </div>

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

        {/* RIGHT PANE: WhatsApp Active Conversation */}
        <section
          className={`flex-1 flex flex-col min-w-0 ${
            activeChatId ? 'flex' : 'hidden md:flex'
          }`}
        >
          {activeChat && activeMeta ? (
            <>
              {/* Conversation Header */}
              <div className="h-16 px-3 sm:px-4 bg-white border-b border-black/10 flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setActiveChatId(null)}
                    aria-label="Back to chats"
                    className="md:hidden min-h-[44px] min-w-[44px] -ml-1 flex items-center justify-center rounded-full hover:bg-black/5 text-[#0A0A0C]"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>

                  <div className="w-10 h-10 rounded-full bg-[#0A0A0C] text-white flex items-center justify-center text-sm font-bold shrink-0 overflow-hidden">
                    {activeMeta.avatarUrl ? (
                      <img
                        src={activeMeta.avatarUrl}
                        alt={activeMeta.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : activeChat.type === 'group' ? (
                      <Users className="w-5 h-5" />
                    ) : (
                      activeMeta.initials
                    )}
                  </div>

                  <div className="min-w-0">
                    <h2 className="font-display text-base font-bold text-[#0A0A0C] truncate">
                      {activeMeta.title}
                    </h2>
                    <p className="text-xs text-zinc-500 font-mono-nums truncate">
                      {activeMeta.subtitle}
                    </p>
                  </div>
                </div>

                {activeChat.type === 'group' && (
                  <button
                    type="button"
                    onClick={() => setGroupInfoOpen(true)}
                    aria-label="Group info and members"
                    className="min-h-[42px] px-3.5 rounded-full bg-zinc-100 hover:bg-zinc-200 text-[#0A0A0C] text-xs font-semibold flex items-center gap-1.5 shrink-0"
                  >
                    <Users className="w-4 h-4" />
                    <span className="font-mono-nums">{activeChat.participantIds.length}</span>
                  </button>
                )}
              </div>

              {/* Scrollable WhatsApp Messages Wallpaper Area */}
              <div className="flex-1 overflow-y-auto whatsapp-chat-bg px-3 sm:px-5 py-4 space-y-2.5">
                {messages.length === 0 ? (
                  <div className="h-full flex items-center justify-center">
                    <div className="bg-white/90 backdrop-blur-md rounded-2xl px-5 py-3 text-sm text-zinc-600 shadow-sm text-center">
                      No messages yet. Say hello to start chatting!
                    </div>
                  </div>
                ) : (
                  messages.map((msg, idx) => {
                    const isMine = msg.senderId === currentUserId;
                    const prevMsg = idx > 0 ? messages[idx - 1] : null;
                    const showDatePill =
                      !prevMsg ||
                      formatDateBadge(prevMsg.createdAtMs) !== formatDateBadge(msg.createdAtMs);

                    return (
                      <React.Fragment key={msg.id}>
                        {showDatePill && (
                          <div className="flex justify-center py-2">
                            <span className="px-3.5 py-1 rounded-full bg-white/90 text-xs font-semibold text-zinc-600 shadow-sm font-mono-nums">
                              {formatDateBadge(msg.createdAtMs)}
                            </span>
                          </div>
                        )}

                        <div
                          className={`flex items-end gap-1.5 group ${
                            isMine ? 'justify-end' : 'justify-start'
                          }`}
                        >
                          {!isMine && activeChat.type === 'group' && (
                            <div className="w-7 h-7 rounded-full bg-[#0A0A0C] text-white flex items-center justify-center text-[10px] font-bold shrink-0 overflow-hidden mb-1">
                              {msg.senderAvatar ? (
                                <img
                                  src={msg.senderAvatar}
                                  alt={msg.senderName}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                msg.senderName.slice(0, 2).toUpperCase()
                              )}
                            </div>
                          )}

                          <div
                            className={`relative max-w-[82%] sm:max-w-[70%] rounded-2xl px-3.5 py-2.5 shadow-sm ${
                              isMine
                                ? 'bg-[#0A0A0C] text-white rounded-br-sm'
                                : 'bg-white text-[#0A0A0C] rounded-bl-sm'
                            }`}
                          >
                            {!isMine && activeChat.type === 'group' && (
                              <p className="text-xs font-bold text-emerald-700 mb-1">
                                {msg.senderName}
                              </p>
                            )}

                            {msg.replyToSnippet && (
                              <div
                                className={`mb-2 rounded-xl px-2.5 py-1.5 text-xs border-l-2 ${
                                  isMine
                                    ? 'bg-white/10 border-emerald-400 text-white/85'
                                    : 'bg-zinc-100 border-[#0A0A0C] text-zinc-700'
                                }`}
                              >
                                <p className="font-bold truncate">{msg.replyToSender}</p>
                                <p className="truncate opacity-85">{msg.replyToSnippet}</p>
                              </div>
                            )}

                            {msg.type === 'image' && msg.mediaUrl && (
                              <button
                                type="button"
                                onClick={() => setExpandedImageUrl(msg.mediaUrl || null)}
                                className="block mb-1.5 rounded-xl overflow-hidden bg-black/10"
                              >
                                <img
                                  src={msg.mediaUrl}
                                  alt="Chat attachment"
                                  referrerPolicy="no-referrer"
                                  className="max-h-64 w-full object-cover"
                                />
                              </button>
                            )}

                            {msg.type === 'video' && msg.mediaUrl && (
                              <div className="mb-1.5 rounded-xl overflow-hidden bg-black">
                                <video
                                  src={msg.mediaUrl}
                                  controls
                                  playsInline
                                  preload="metadata"
                                  className="max-h-64 w-full object-contain"
                                />
                              </div>
                            )}

                            {msg.text && (
                              <p className="text-[15.5px] leading-snug whitespace-pre-wrap break-words">
                                {msg.text}
                              </p>
                            )}

                            <div
                              className={`mt-1 flex items-center justify-end gap-1 text-[11px] font-mono-nums ${
                                isMine ? 'text-white/70' : 'text-zinc-400'
                              }`}
                            >
                              <span>{formatChatTime(msg.createdAtMs)}</span>
                              {isMine && <CheckCheck className="w-3.5 h-3.5 text-emerald-400" />}
                            </div>
                          </div>

                          {/* Hover / Touch Reply & Delete */}
                          <div className="flex items-center gap-0.5 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity mb-1">
                            <button
                              type="button"
                              onClick={() => setReplyingTo(msg)}
                              aria-label="Reply"
                              className="w-8 h-8 rounded-full bg-white/85 hover:bg-white text-zinc-700 flex items-center justify-center shadow-sm"
                            >
                              <Reply className="w-3.5 h-3.5" />
                            </button>
                            {isMine && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteMessage(msg)}
                                aria-label="Delete message"
                                className="w-8 h-8 rounded-full bg-white/85 hover:bg-white text-red-600 flex items-center justify-center shadow-sm"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      </React.Fragment>
                    );
                  })
                )}
                <div ref={chatEndRef} />
              </div>

              {/* Bottom Chat Composer or Join Bar */}
              {isParticipant ? (
                <div className="bg-white border-t border-black/10 p-2.5 sm:p-3 space-y-2 shrink-0">
                  {replyingTo && (
                    <div className="flex items-center justify-between gap-2 bg-zinc-100 rounded-xl px-3 py-2 text-sm">
                      <div className="min-w-0">
                        <p className="font-bold text-xs text-[#0A0A0C]">
                          Replying to {replyingTo.senderName}
                        </p>
                        <p className="text-xs text-zinc-600 truncate">
                          {replyingTo.text || (replyingTo.type === 'video' ? 'Video' : 'Photo')}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setReplyingTo(null)}
                        className="w-8 h-8 rounded-full hover:bg-black/5 flex items-center justify-center shrink-0"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                  {mediaError && (
                    <p className="text-xs text-red-600 font-medium px-2">{mediaError}</p>
                  )}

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

                  <form onSubmit={handleSendText} className="flex items-center gap-1.5 sm:gap-2">
                    <button
                      type="button"
                      disabled={uploadingMedia}
                      onClick={() => imageInputRef.current?.click()}
                      aria-label="Send photo"
                      className="min-h-[44px] min-w-[44px] rounded-full hover:bg-zinc-100 text-zinc-700 flex items-center justify-center shrink-0 transition-colors"
                    >
                      <ImageIcon className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      disabled={uploadingMedia}
                      onClick={() => videoInputRef.current?.click()}
                      aria-label="Send video"
                      className="min-h-[44px] min-w-[44px] rounded-full hover:bg-zinc-100 text-zinc-700 flex items-center justify-center shrink-0 transition-colors"
                    >
                      <Film className="w-5 h-5" />
                    </button>

                    <input
                      type="text"
                      value={msgText}
                      onChange={(e) => setMsgText(e.target.value)}
                      maxLength={VALIDATION_LIMITS.CHAT_MSG_MAX}
                      placeholder="Message..."
                      className="flex-1 min-h-[46px] rounded-full bg-zinc-100 px-4 text-base text-[#0A0A0C] placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                    />

                    <button
                      type="submit"
                      disabled={sendingMsg || uploadingMedia || !msgText.trim()}
                      aria-label="Send message"
                      className="min-h-[46px] min-w-[46px] rounded-full bg-[#0A0A0C] text-white flex items-center justify-center hover:bg-zinc-800 disabled:opacity-40 transition-colors shrink-0"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </form>
                </div>
              ) : (
                <div className="bg-white border-t border-black/10 p-4 text-center">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => void handleJoinPublicGroup(activeChat)}
                    className="min-h-[46px] px-7 rounded-full bg-[#0A0A0C] text-white text-base font-bold hover:bg-zinc-800 transition-colors"
                  >
                    {busyAction ? 'Joining...' : 'Join Group to Chat'}
                  </button>
                </div>
              )}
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

              <div className="py-3">
                <input
                  type="text"
                  value={dmSearch}
                  onChange={(e) => setDmSearch(e.target.value)}
                  placeholder="Search gamer name or @handle..."
                  className="w-full min-h-[44px] rounded-full bg-zinc-100 px-4 text-base focus:outline-none focus:ring-2 focus:ring-[#0A0A0C]"
                />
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
                  .map((gamer) => (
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
                    </button>
                  ))}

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

      {/* Modal: Group Members & Info */}
      <AnimatePresence>
        {groupInfoOpen && activeChat && activeChat.type === 'group' && (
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
              className="w-full sm:max-w-md max-h-[82dvh] flex flex-col bg-white rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl space-y-4"
            >
              <div className="flex items-center justify-between border-b border-black/10 pb-3">
                <div>
                  <h2 className="font-display text-xl font-bold text-[#0A0A0C]">
                    {activeChat.name}
                  </h2>
                  <p className="text-xs text-zinc-500 font-mono-nums">
                    {activeChat.participantIds.length} participants
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setGroupInfoOpen(false)}
                  aria-label="Close"
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-black/5"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto space-y-4">
                <div className="divide-y divide-black/5">
                  {chatMembers.map((m) => (
                    <div key={m.userId} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-full bg-[#0A0A0C] text-white flex items-center justify-center text-xs font-bold shrink-0 overflow-hidden">
                          {m.avatarUrl ? (
                            <img
                              src={m.avatarUrl}
                              alt={m.displayName}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            m.displayName.slice(0, 2).toUpperCase()
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[#0A0A0C] truncate">
                            {m.displayName}
                          </p>
                          <p className="text-xs text-zinc-500 truncate">@{m.handle}</p>
                        </div>
                      </div>
                      <span className="text-xs font-semibold text-zinc-500 capitalize">
                        {m.role}
                      </span>
                    </div>
                  ))}
                </div>

                {activeChat.adminIds.includes(currentUserId) &&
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
                  className="w-full min-h-[46px] rounded-full bg-red-50 text-red-700 text-sm font-bold hover:bg-red-100"
                >
                  Leave Group
                </button>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Lightbox for Chat Photos */}
      <AnimatePresence>
        {expandedImageUrl && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setExpandedImageUrl(null)}
            className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4"
          >
            <img
              src={expandedImageUrl}
              alt="Full view"
              referrerPolicy="no-referrer"
              className="max-w-full max-h-full object-contain rounded-xl"
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
