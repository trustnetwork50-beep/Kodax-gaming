export type NavTab = 'home' | 'arena' | 'live' | 'community' | 'profile';

export const VALIDATION_LIMITS = {
  DISPLAY_NAME_MAX: 60,
  HANDLE_MAX: 40,
  BIO_MAX: 280,
  GAME_TAG_MAX: 40,
  POST_CONTENT_MAX: 1000,
  COMMENT_TEXT_MAX: 500,
  LIVE_COMMENT_MAX: 300,
  CHAT_NAME_MAX: 60,
  CHAT_MSG_MAX: 1000,
  MEDIA_URL_MAX: 200000,
} as const;

export interface UserProfile {
  uid: string;
  displayName: string;
  handle: string;
  bio?: string;
  avatarUrl?: string;
  coverUrl?: string;
  favoriteGame?: string;
  region?: string;
  experienceLevel?: string;
  playStyle?: string;
  onboardingCompleted?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface GamerDirectoryEntry {
  uid: string;
  displayName: string;
  handle: string;
  avatarUrl?: string;
  favoriteGame?: string;
  searchable: true;
  updatedAtMs: number;
}

export interface UserSettings {
  uid: string;
  streamQuality: 'Auto' | '1080p60' | '720p';
  liveNotifications: boolean;
  communityMentions: boolean;
  showOnlineStatus: boolean;
  updatedAt?: unknown;
}

export type NotificationType = 'like' | 'comment' | 'live' | 'message';

export interface UserNotification {
  id: string;
  recipientId: string;
  actorId: string;
  actorName: string;
  actorHandle: string;
  actorAvatar?: string;
  type: NotificationType;
  postId?: string;
  snippet?: string;
  read: boolean;
  createdAtMs: number;
}

export type PostType = 'thought' | 'image' | 'video';

export interface FeedPost {
  id: string;
  authorId: string;
  authorName: string;
  authorHandle: string;
  authorAvatar?: string;
  type: PostType;
  content: string;
  mediaUrl?: string;
  mediaChunkCount?: number;
  mediaMimeType?: string;
  gameTag: string;
  visibility: 'public';
  likeCount: number;
  commentCount: number;
  createdAtMs: number;
  isStarter?: boolean;
}

export interface PostComment {
  id: string;
  postId: string;
  authorId: string;
  authorName: string;
  authorHandle: string;
  authorAvatar?: string;
  text: string;
  createdAtMs: number;
}

export type StreamVideoMode = 'tactical' | 'tournament' | 'circuit' | 'zego';
export type StreamSource = 'camera' | 'screen';
export type StreamAudience = 'everyone' | 'gamers' | 'private';

export interface LiveStream {
  id: string;
  hostId: string;
  hostName: string;
  hostHandle: string;
  hostAvatar?: string;
  title: string;
  gameTitle: string;
  videoMode: StreamVideoMode;
  streamSource?: StreamSource;
  startMuted?: boolean;
  allowComments?: boolean;
  audience?: StreamAudience;
  posterUrl: string;
  zegoRoomId?: string;
  visibility: 'public' | 'private';
  isLive: boolean;
  viewerCount: number;
  startedAtMs: number;
  isStarter?: boolean;
}

export interface LiveComment {
  id: string;
  streamId: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAtMs: number;
}

export type ChatThreadType = 'direct' | 'group';
export type ChatMemberRole = 'admin' | 'member';
export type ChatMessageType = 'text' | 'image' | 'video';

export interface ChatThread {
  id: string;
  type: ChatThreadType;
  name: string;
  avatarUrl?: string;
  isPublicGroup: boolean;
  createdBy: string;
  participantIds: string[];
  adminIds: string[];
  lastMessageText: string;
  lastMessageSenderName: string;
  lastMessageAtMs: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ChatMember {
  userId: string;
  chatId: string;
  displayName: string;
  handle: string;
  avatarUrl?: string;
  role: ChatMemberRole;
  joinedAtMs: number;
  lastReadAtMs: number;
}

export interface ChatMessage {
  id: string;
  chatId: string;
  senderId: string;
  senderName: string;
  senderHandle?: string;
  senderAvatar?: string;
  type: ChatMessageType;
  text: string;
  mediaUrl?: string;
  replyToId?: string;
  replyToSender?: string;
  replyToSnippet?: string;
  createdAtMs: number;
}
