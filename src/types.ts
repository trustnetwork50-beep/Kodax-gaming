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

export type DmPrivacy = 'everyone' | 'mutuals';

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
  dmPrivacy?: DmPrivacy;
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
  dmPrivacy?: DmPrivacy;
  searchable: true;
  updatedAtMs: number;
}

export interface FollowRecord {
  uid: string;
  displayName: string;
  handle: string;
  avatarUrl?: string;
  createdAtMs: number;
}

export interface UserSettings {
  uid: string;
  streamQuality: 'Auto' | '1080p60' | '720p';
  liveNotifications: boolean;
  communityMentions: boolean;
  showOnlineStatus: boolean;
  updatedAt?: unknown;
}

export type NotificationType = 'like' | 'comment' | 'live' | 'message' | 'follow';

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
  thoughtBg?: string;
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
  parentCommentId?: string;
  replyToAuthorHandle?: string;
  replyToSnippet?: string;
  createdAtMs: number;
}

export type StreamVideoMode = 'tactical' | 'tournament' | 'circuit' | 'zego';
export type StreamSource = 'camera' | 'screen' | 'split';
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
  isTournament?: boolean;
  tournamentId?: string;
  tournamentTitle?: string;
  posterUrl: string;
  zegoRoomId?: string;
  visibility: 'public' | 'private';
  isLive: boolean;
  viewerCount: number;
  startedAtMs: number;
  updatedAtMs?: number;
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
export type ChatMessageType = 'text' | 'image' | 'video' | 'audio';

export interface ChatThread {
  id: string;
  type: ChatThreadType;
  name: string;
  description?: string;
  avatarUrl?: string;
  isPublicGroup: boolean;
  onlyAdminsCanSend?: boolean;
  onlyAdminsCanEditInfo?: boolean;
  approveNewMembers?: boolean;
  inviteLinkEnabled?: boolean;
  inviteCode?: string;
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
  editedAtMs?: number;
}

export interface ChatTyping {
  userId: string;
  chatId: string;
  displayName: string;
  isTyping: boolean;
  updatedAtMs: number;
}

export type TournamentFormat = '1v1' | 'squad';
export type TournamentStatus = 'open' | 'active' | 'completed';
export type TournamentMatchStatus = 'pending' | 'live' | 'completed';

export interface Tournament {
  id: string;
  title: string;
  gameTitle: string;
  format: TournamentFormat;
  maxParticipants: number;
  participantIds: string[];
  participantCount: number;
  organizerId: string;
  organizerName: string;
  organizerHandle: string;
  organizerAvatar?: string;
  bannerUrl?: string;
  prizeText?: string;
  rulesText?: string;
  scheduledAtText: string;
  status: TournamentStatus;
  visibility: 'public';
  championId?: string;
  championName?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface TournamentParticipant {
  userId: string;
  tournamentId: string;
  displayName: string;
  handle: string;
  avatarUrl?: string;
  teamName?: string;
  seed: number;
  joinedAtMs: number;
}

export interface TournamentMatch {
  id: string;
  tournamentId: string;
  round: number;
  roundLabel: string;
  matchIndex: number;
  playerAId?: string;
  playerAName?: string;
  playerBId?: string;
  playerBName?: string;
  scoreA?: number;
  scoreB?: number;
  winnerId?: string;
  winnerName?: string;
  roomCode?: string;
  liveStreamId?: string;
  proofUrl?: string;
  proofSubmittedBy?: string;
  proofSubmittedByName?: string;
  proofNote?: string;
  proofSubmittedAtMs?: number;
  approvedByEmail?: string;
  approvedAtMs?: number;
  status: TournamentMatchStatus;
  createdAtMs: number;
  updatedAtMs: number;
}
